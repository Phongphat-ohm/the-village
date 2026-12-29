use axum::extract::{Path, State};
use axum::Json;
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    calculate_daily_deposit_interest, DepositBalanceChange, DepositRateEffective, InterestBasis,
};
use village_core::validation::validate_iso_date;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{next_fund_running_code, require_fund_access};

#[derive(Debug, Deserialize)]
pub struct InterestRunRequestInput {
    pub fund_id: i64,
    pub product_id: i64,
    pub period_start: String,
    pub period_end: String,
    #[serde(default)]
    pub note: String,
}

async fn compute_preview(
    pool: &sqlx::PgPool,
    fund_id: i64,
    product_id: i64,
    period_start: &str,
    period_end: &str,
) -> ApiResult<Value> {
    let start = NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("รูปแบบวันที่เริ่มต้นไม่ถูกต้อง"))?;
    let end = NaiveDate::parse_from_str(period_end, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("รูปแบบวันที่สิ้นสุดไม่ถูกต้อง"))?;

    let prod = sqlx::query(
        "SELECT name, interest_basis, wht_rate_bps FROM fund_deposit_products WHERE id = $1 AND fund_id = $2",
    )
    .bind(product_id)
    .bind(fund_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบประเภทบัญชีเงินฝาก"))?;

    let product_name: String = prod.get("name");
    let basis = if prod.get::<String, _>("interest_basis") == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };
    let wht_bps: i64 = prod.get::<i32, _>("wht_rate_bps") as i64;

    let rate_rows = sqlx::query(
        "SELECT effective_date, annual_rate_bps FROM fund_deposit_rate_history
         WHERE product_id = $1 ORDER BY effective_date ASC, id ASC",
    )
    .bind(product_id)
    .fetch_all(pool)
    .await?;

    let rates: Vec<DepositRateEffective> = rate_rows
        .into_iter()
        .filter_map(|r| {
            let d = NaiveDate::parse_from_str(&r.get::<String, _>("effective_date"), "%Y-%m-%d").ok()?;
            Some(DepositRateEffective {
                effective_date: d,
                annual_rate_bps: r.get::<i32, _>("annual_rate_bps") as i64,
            })
        })
        .collect();

    let accounts = sqlx::query(
        "SELECT da.id, da.account_no, da.balance_satang,
                r.title_name || r.first_name || ' ' || r.last_name AS member_name
         FROM fund_deposit_accounts da
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.id = fm.resident_id
         WHERE da.fund_id = $1 AND da.product_id = $2 AND da.status = 'open'
         ORDER BY da.account_no ASC",
    )
    .bind(fund_id)
    .bind(product_id)
    .fetch_all(pool)
    .await?;

    let mut total_gross = 0i64;
    let mut total_wht = 0i64;
    let mut total_net = 0i64;
    let mut items = Vec::new();

    for acc in accounts {
        let acc_id: i64 = acc.get("id");
        let acc_no: String = acc.get("account_no");
        let member_name: String = acc.get("member_name");
        let cur_bal: i64 = acc.get("balance_satang");

        let tx_rows = sqlx::query(
            "SELECT tx_date, balance_after_satang FROM fund_deposit_transactions
             WHERE account_id = $1 ORDER BY tx_date ASC, id ASC",
        )
        .bind(acc_id)
        .fetch_all(pool)
        .await?;

        let opening_bal = tx_rows
            .iter()
            .filter(|t| t.get::<String, _>("tx_date").as_str() < period_start)
            .last()
            .map(|t| t.get::<i64, _>("balance_after_satang"))
            .unwrap_or(if tx_rows.is_empty() { cur_bal } else { 0 });

        let changes: Vec<DepositBalanceChange> = tx_rows
            .into_iter()
            .filter(|t| {
                let d = t.get::<String, _>("tx_date");
                d.as_str() >= period_start && d.as_str() <= period_end
            })
            .filter_map(|t| {
                let d = NaiveDate::parse_from_str(&t.get::<String, _>("tx_date"), "%Y-%m-%d").ok()?;
                Some(DepositBalanceChange {
                    date: d,
                    balance_after_satang: t.get("balance_after_satang"),
                })
            })
            .collect();

        let res = calculate_daily_deposit_interest(
            start,
            end,
            opening_bal,
            &changes,
            &rates,
            basis,
            wht_bps,
        )?;
        total_gross += res.gross_satang;
        total_wht += res.wht_satang;
        total_net += res.net_satang;
        items.push(json!({
            "account_id": acc_id,
            "account_no": acc_no,
            "member_name": member_name,
            "gross_satang": res.gross_satang,
            "wht_satang": res.wht_satang,
            "net_satang": res.net_satang,
            "segments_count": res.segments.len(),
        }));
    }

    Ok(json!({
        "product_id": product_id,
        "product_name": product_name,
        "period_start": period_start,
        "period_end": period_end,
        "accounts_count": items.len(),
        "total_gross_satang": total_gross,
        "total_wht_satang": total_wht,
        "total_net_satang": total_net,
        "accounts": items,
    }))
}

pub async fn preview_deposit_interest(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<InterestRunRequestInput>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("fund.deposits.view")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    validate_iso_date(&input.period_start, "วันที่เริ่มต้น")?;
    validate_iso_date(&input.period_end, "วันที่สิ้นสุด")?;
    Ok(Json(
        compute_preview(
            &state.pool,
            input.fund_id,
            input.product_id,
            &input.period_start,
            &input.period_end,
        )
        .await?,
    ))
}

pub async fn list_interest_runs(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.deposits.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT r.id, r.fund_id, r.product_id, p.code AS product_code, p.name AS product_name,
                r.period_start, r.period_end, r.total_gross_satang, r.total_wht_satang,
                r.total_net_satang, r.accounts_count, r.status, r.created_by, r.approved_by, r.created_at
         FROM fund_deposit_interest_runs r
         JOIN fund_deposit_products p ON p.id = r.product_id
         WHERE r.fund_id = $1 ORDER BY r.id DESC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "product_id": r.get::<i64, _>("product_id"),
                    "product_code": r.get::<String, _>("product_code"),
                    "product_name": r.get::<String, _>("product_name"),
                    "period_start": r.get::<String, _>("period_start"),
                    "period_end": r.get::<String, _>("period_end"),
                    "total_gross_satang": r.get::<i64, _>("total_gross_satang"),
                    "total_wht_satang": r.get::<i64, _>("total_wht_satang"),
                    "total_net_satang": r.get::<i64, _>("total_net_satang"),
                    "accounts_count": r.get::<i32, _>("accounts_count"),
                    "status": r.get::<String, _>("status"),
                    "created_by": r.get::<String, _>("created_by"),
                    "approved_by": r.get::<Option<String>, _>("approved_by"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn request_interest_run(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<InterestRunRequestInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.interest.run")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    validate_iso_date(&input.period_start, "วันที่เริ่มต้น")?;
    validate_iso_date(&input.period_end, "วันที่สิ้นสุด")?;

    let preview = compute_preview(
        &state.pool,
        input.fund_id,
        input.product_id,
        &input.period_start,
        &input.period_end,
    )
    .await?;
    let total_gross = preview["total_gross_satang"].as_i64().unwrap_or(0);
    let total_wht = preview["total_wht_satang"].as_i64().unwrap_or(0);
    let total_net = preview["total_net_satang"].as_i64().unwrap_or(0);
    let count = preview["accounts_count"].as_i64().unwrap_or(0) as i32;
    let now = Utc::now().to_rfc3339();
    let tenant_str = ctx.tenant_id.to_string();

    let mut tx = state.pool.begin().await?;
    let run_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_deposit_interest_runs (
            uuid, tenant_id, origin_device_id, version, fund_id, product_id,
            period_start, period_end, total_gross_satang, total_wht_satang, total_net_satang,
            accounts_count, breakdown_json, status, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $13, $13)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(input.product_id)
    .bind(&input.period_start)
    .bind(&input.period_end)
    .bind(total_gross)
    .bind(total_wht)
    .bind(total_net)
    .bind(count)
    .bind(preview["accounts"].to_string())
    .bind(&ctx.username)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    let req_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_approval_requests",
        "request_no",
        "APV",
        5,
    )
    .await?;
    sqlx::query(
        "INSERT INTO fund_approval_requests (
            uuid, tenant_id, origin_device_id, version, fund_id, request_no, request_type,
            entity_type, entity_id, amount_satang, payload_json, reason, status,
            maker_user_id, maker_username, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, 'deposit_interest_run', 'fund_deposit_interest_runs', $5, $6, $7, $8, 'pending', $9, $10, $11, $11)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(&req_no)
    .bind(run_id.to_string())
    .bind(total_net)
    .bind(json!({ "interest_run_id": run_id }).to_string())
    .bind(input.note.trim())
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "request_no": req_no })))
}
