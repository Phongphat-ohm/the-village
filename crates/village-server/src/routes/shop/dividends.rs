use std::collections::HashMap;

use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::shop::{calculate_dividend_payouts, round2, DividendMemberInput};
use village_core::sync_rules::validate_dividend_period_transition;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopDividendPayoutDto {
    pub id: i64,
    pub period_id: i64,
    pub member_id: i64,
    pub member_code_snapshot: String,
    pub member_name_snapshot: String,
    pub share_units_snapshot: i64,
    pub share_capital_snapshot: f64,
    pub eligible_purchase_amount: f64,
    pub share_dividend_amount: f64,
    pub patronage_refund_amount: f64,
    pub total_payout: f64,
    pub status: String,
    pub paid_at: Option<String>,
    pub paid_by: Option<String>,
    pub payout_method: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopDividendPeriodDto {
    pub id: i64,
    pub uuid: String,
    pub period_code: String,
    pub fiscal_year_be: i64,
    pub start_date: String,
    pub end_date: String,
    pub share_dividend_rate_pct: f64,
    pub patronage_refund_rate_pct: f64,
    pub total_share_capital: f64,
    pub total_eligible_purchases: f64,
    pub total_share_dividend: f64,
    pub total_patronage_refund: f64,
    pub grand_total_payout: f64,
    pub status: String,
    pub approved_by: Option<String>,
    pub approved_at: Option<String>,
    pub note: String,
    pub created_by: String,
    pub created_at: String,
    pub payouts: Vec<ShopDividendPayoutDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateDividendInput {
    pub fiscal_year_be: i64,
    pub start_date: String,
    pub end_date: String,
    pub share_dividend_rate_pct: f64,
    pub patronage_refund_rate_pct: f64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PayDividendPayoutInput {
    pub payout_method: String,
}

fn map_period_row(r: &sqlx::postgres::PgRow) -> ShopDividendPeriodDto {
    let created_at: DateTime<Utc> = r.get("created_at");
    ShopDividendPeriodDto {
        id: r.get("id"),
        uuid: r.get("uuid"),
        period_code: r.get("period_code"),
        fiscal_year_be: r.get("fiscal_year_be"),
        start_date: r.get("start_date"),
        end_date: r.get("end_date"),
        share_dividend_rate_pct: r.get("share_dividend_rate_pct"),
        patronage_refund_rate_pct: r.get("patronage_refund_rate_pct"),
        total_share_capital: r.get("total_share_capital"),
        total_eligible_purchases: r.get("total_eligible_purchases"),
        total_share_dividend: r.get("total_share_dividend"),
        total_patronage_refund: r.get("total_patronage_refund"),
        grand_total_payout: r.get("grand_total_payout"),
        status: r.get("status"),
        approved_by: r.get("approved_by"),
        approved_at: r.get("approved_at"),
        note: r.get("note"),
        created_by: r.get("created_by"),
        created_at: created_at.to_rfc3339(),
        payouts: vec![],
    }
}

fn map_payout_row(r: &sqlx::postgres::PgRow) -> ShopDividendPayoutDto {
    ShopDividendPayoutDto {
        id: r.get("id"),
        period_id: r.get("period_id"),
        member_id: r.get("member_id"),
        member_code_snapshot: r.get("member_code_snapshot"),
        member_name_snapshot: r.get("member_name_snapshot"),
        share_units_snapshot: r.get("share_units_snapshot"),
        share_capital_snapshot: r.get("share_capital_snapshot"),
        eligible_purchase_amount: r.get("eligible_purchase_amount"),
        share_dividend_amount: r.get("share_dividend_amount"),
        patronage_refund_amount: r.get("patronage_refund_amount"),
        total_payout: r.get("total_payout"),
        status: r.get("status"),
        paid_at: r.get("paid_at"),
        paid_by: r.get("paid_by"),
        payout_method: r.get("payout_method"),
    }
}

async fn load_period_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    period_id: i64,
) -> ApiResult<ShopDividendPeriodDto> {
    let row = sqlx::query(
        "SELECT id, uuid, period_code, fiscal_year_be, start_date, end_date,
                share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, approved_by, approved_at, note, created_by, created_at
         FROM shop_dividend_periods WHERE id = $1 AND tenant_id = $2",
    )
    .bind(period_id)
    .bind(tenant_id_str)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบรอบปันผลที่ระบุ"))?;

    let mut period = map_period_row(&row);
    let payout_rows = sqlx::query(
        "SELECT dp.id, $1::bigint AS period_id, COALESCE(m.id, 0) AS member_id,
                dp.member_code_snapshot, dp.member_name_snapshot,
                dp.share_units_snapshot, dp.share_capital_snapshot, dp.eligible_purchase_amount,
                dp.share_dividend_amount, dp.patronage_refund_amount, dp.total_payout,
                dp.status, dp.paid_at, dp.paid_by, dp.payout_method
         FROM shop_dividend_payouts dp
         LEFT JOIN shop_members m ON m.uuid = dp.member_uuid AND m.tenant_id = dp.tenant_id
         WHERE dp.period_uuid = $2 AND dp.tenant_id = $3
         ORDER BY dp.member_code_snapshot ASC",
    )
    .bind(period.id)
    .bind(&period.uuid)
    .bind(tenant_id_str)
    .fetch_all(&mut **tx)
    .await?;

    period.payouts = payout_rows.iter().map(map_payout_row).collect();
    Ok(period)
}

pub async fn list_dividend_periods(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopDividendPeriodDto>>> {
    ctx.require_permission("shop.dividends.manage")?;
    let tid = ctx.tenant_id.to_string();

    let period_rows = sqlx::query(
        "SELECT id, uuid, period_code, fiscal_year_be, start_date, end_date,
                share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, approved_by, approved_at, note, created_by, created_at
         FROM shop_dividend_periods
         WHERE tenant_id = $1
         ORDER BY fiscal_year_be DESC, id DESC",
    )
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;

    let mut periods: Vec<ShopDividendPeriodDto> =
        period_rows.iter().map(map_period_row).collect();

    if !periods.is_empty() {
        let payout_rows = sqlx::query(
            "SELECT dp.period_uuid, dp.id, COALESCE(p.id, 0) AS period_id, COALESCE(m.id, 0) AS member_id,
                    dp.member_code_snapshot, dp.member_name_snapshot,
                    dp.share_units_snapshot, dp.share_capital_snapshot, dp.eligible_purchase_amount,
                    dp.share_dividend_amount, dp.patronage_refund_amount, dp.total_payout,
                    dp.status, dp.paid_at, dp.paid_by, dp.payout_method
             FROM shop_dividend_payouts dp
             LEFT JOIN shop_dividend_periods p ON p.uuid = dp.period_uuid AND p.tenant_id = dp.tenant_id
             LEFT JOIN shop_members m ON m.uuid = dp.member_uuid AND m.tenant_id = dp.tenant_id
             WHERE dp.tenant_id = $1
             ORDER BY dp.member_code_snapshot ASC",
        )
        .bind(&tid)
        .fetch_all(&state.pool)
        .await?;

        let mut map: HashMap<String, Vec<ShopDividendPayoutDto>> =
            HashMap::with_capacity(periods.len());
        for r in &payout_rows {
            let pu: String = r.get("period_uuid");
            map.entry(pu).or_default().push(map_payout_row(r));
        }
        for p in &mut periods {
            if let Some(list) = map.remove(&p.uuid) {
                p.payouts = list;
            }
        }
    }

    Ok(Json(periods))
}

pub async fn create_or_recalculate_dividend(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateDividendInput>,
) -> ApiResult<Json<ShopDividendPeriodDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.dividends.manage")?;

    if input.start_date.trim().is_empty() || input.end_date.trim().is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุช่วงวันที่รอบปีบัญชี"));
    }

    let tid = ctx.tenant_id.to_string();
    let period_code = format!("DIV-{}", input.fiscal_year_be);
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;

    let existing = sqlx::query(
        "SELECT id, uuid, status FROM shop_dividend_periods WHERE tenant_id = $1 AND period_code = $2",
    )
    .bind(&tid)
    .bind(&period_code)
    .fetch_optional(&mut *tx)
    .await?;

    if let Some(ref r) = existing {
        let status: String = r.get("status");
        if status != "draft" {
            return Err(ApiError::bad_request(
                "รอบปันผลนี้ถูกอนุมัติแล้ว ไม่สามารถคำนวณใหม่ได้",
            ));
        }
    }

    let member_rows = sqlx::query(
        "SELECT m.id, m.uuid, m.member_code, m.full_name, m.share_units, m.share_capital,
                COALESCE((
                    SELECT SUM(s.total_amount - s.returned_amount)
                    FROM shop_sales s
                    WHERE s.tenant_id = m.tenant_id
                      AND s.member_uuid = m.uuid
                      AND s.status = 'completed'
                      AND s.payment_status = 'paid'
                      AND s.sale_date BETWEEN $2 AND $3
                ), 0)::double precision AS eligible_purchase
         FROM shop_members m
         WHERE m.tenant_id = $1 AND m.status = 'active'
         ORDER BY m.member_code ASC",
    )
    .bind(&tid)
    .bind(&input.start_date)
    .bind(&input.end_date)
    .fetch_all(&mut *tx)
    .await?;

    struct MemberDivRow {
        id: i64,
        uuid: String,
        member_code: String,
        full_name: String,
        share_units: i64,
        share_capital: f64,
        eligible_purchase: f64,
    }
    let members: Vec<MemberDivRow> = member_rows
        .into_iter()
        .map(|r| MemberDivRow {
            id: r.get("id"),
            uuid: r.get("uuid"),
            member_code: r.get("member_code"),
            full_name: r.get("full_name"),
            share_units: r.get("share_units"),
            share_capital: r.get("share_capital"),
            eligible_purchase: r.get("eligible_purchase"),
        })
        .collect();

    let calc_inputs: Vec<DividendMemberInput> = members
        .iter()
        .map(|m| DividendMemberInput {
            member_id: m.id,
            share_capital: m.share_capital,
            eligible_purchase_amount: m.eligible_purchase,
        })
        .collect();
    let computed = calculate_dividend_payouts(
        &calc_inputs,
        input.share_dividend_rate_pct,
        input.patronage_refund_rate_pct,
    )?;

    let total_share_cap = round2(members.iter().map(|m| m.share_capital).sum());
    let total_eligible = round2(members.iter().map(|m| m.eligible_purchase).sum());
    let total_share_div = round2(computed.iter().map(|c| c.share_dividend_amount).sum());
    let total_patronage = round2(computed.iter().map(|c| c.patronage_refund_amount).sum());
    let grand_total = round2(total_share_div + total_patronage);
    let note = input.note.unwrap_or_default().trim().to_string();

    let (period_id, period_uuid_str) = if let Some(r) = existing {
        let pid: i64 = r.get("id");
        let puuid: String = r.get("uuid");
        sqlx::query(
            "UPDATE shop_dividend_periods SET
                start_date = $1, end_date = $2, share_dividend_rate_pct = $3,
                patronage_refund_rate_pct = $4, total_share_capital = $5,
                total_eligible_purchases = $6, total_share_dividend = $7,
                total_patronage_refund = $8, grand_total_payout = $9,
                note = $10, version = version + 1, updated_at = $11
             WHERE id = $12 AND tenant_id = $13",
        )
        .bind(&input.start_date)
        .bind(&input.end_date)
        .bind(input.share_dividend_rate_pct)
        .bind(input.patronage_refund_rate_pct)
        .bind(total_share_cap)
        .bind(total_eligible)
        .bind(total_share_div)
        .bind(total_patronage)
        .bind(grand_total)
        .bind(&note)
        .bind(now)
        .bind(pid)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "DELETE FROM shop_dividend_payouts WHERE period_uuid = $1 AND tenant_id = $2",
        )
        .bind(&puuid)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
        (pid, puuid)
    } else {
        let puuid = Uuid::now_v7().to_string();
        let pid: i64 = sqlx::query_scalar(
            "INSERT INTO shop_dividend_periods (
                uuid, tenant_id, origin_device_id, version, period_code, fiscal_year_be,
                start_date, end_date, share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, note, created_by, created_at, updated_at
             ) VALUES (
                $1, $2, 'CLOUD', 1, $3, $4,
                $5, $6, $7, $8,
                $9, $10,
                $11, $12, $13,
                'draft', $14, $15, $16, $16
             ) RETURNING id",
        )
        .bind(&puuid)
        .bind(&tid)
        .bind(&period_code)
        .bind(input.fiscal_year_be)
        .bind(&input.start_date)
        .bind(&input.end_date)
        .bind(input.share_dividend_rate_pct)
        .bind(input.patronage_refund_rate_pct)
        .bind(total_share_cap)
        .bind(total_eligible)
        .bind(total_share_div)
        .bind(total_patronage)
        .bind(grand_total)
        .bind(&note)
        .bind(&ctx.username)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        (pid, puuid)
    };

    for (m, c) in members.iter().zip(computed.iter()) {
        sqlx::query(
            "INSERT INTO shop_dividend_payouts (
                uuid, tenant_id, version, period_uuid, member_uuid,
                member_code_snapshot, member_name_snapshot,
                share_units_snapshot, share_capital_snapshot, eligible_purchase_amount,
                share_dividend_amount, patronage_refund_amount, total_payout,
                status, updated_at
             ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'unpaid', $13)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tid)
        .bind(&period_uuid_str)
        .bind(&m.uuid)
        .bind(&m.member_code)
        .bind(&m.full_name)
        .bind(m.share_units)
        .bind(m.share_capital)
        .bind(round2(m.eligible_purchase))
        .bind(c.share_dividend_amount)
        .bind(c.patronage_refund_amount)
        .bind(c.total_payout)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }

    let dto = load_period_by_id_tx(&mut tx, &tid, period_id).await?;
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CALC_DIVIDEND",
        "shop_dividend_periods",
        &period_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&dto.uuid) {
        let seq = emit_sync_event(
            &mut tx,
            ctx.tenant_id,
            "shop_dividend_periods",
            u,
            "upsert",
            &dto_val,
        )
        .await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(dto))
}

pub async fn approve_dividend_period(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(period_id): Path<i64>,
) -> ApiResult<Json<ShopDividendPeriodDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.dividends.manage")?;

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let mut tx = state.pool.begin().await?;

    let cur: String = sqlx::query_scalar(
        "SELECT status FROM shop_dividend_periods WHERE id = $1 AND tenant_id = $2",
    )
    .bind(period_id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบรอบปันผลที่ระบุ"))?;

    validate_dividend_period_transition(&cur, "approved")?;
    sqlx::query(
        "UPDATE shop_dividend_periods
         SET status = 'approved', approved_by = $1, approved_at = $2,
             version = version + 1, updated_at = $3
         WHERE id = $4 AND tenant_id = $5",
    )
    .bind(&ctx.username)
    .bind(&now_iso)
    .bind(now)
    .bind(period_id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let dto = load_period_by_id_tx(&mut tx, &tid, period_id).await?;
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "APPROVE_DIVIDEND",
        "shop_dividend_periods",
        &period_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(dto))
}

pub async fn pay_dividend_payout(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(payout_id): Path<i64>,
    Json(input): Json<PayDividendPayoutInput>,
) -> ApiResult<Json<ShopDividendPeriodDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.dividends.manage")?;

    if input.payout_method != "cash" && input.payout_method != "transfer" {
        return Err(ApiError::bad_request("ช่องทางจ่ายเงินปันผลไม่ถูกต้อง"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let mut tx = state.pool.begin().await?;

    let row = sqlx::query(
        "SELECT d.id AS period_id, d.uuid AS period_uuid, d.status AS period_status
         FROM shop_dividend_payouts p
         JOIN shop_dividend_periods d ON d.uuid = p.period_uuid AND d.tenant_id = p.tenant_id
         WHERE p.id = $1 AND p.tenant_id = $2",
    )
    .bind(payout_id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบรายการจ่ายเงินปันผล"))?;

    let period_id: i64 = row.get("period_id");
    let period_uuid: String = row.get("period_uuid");
    let period_status: String = row.get("period_status");
    if period_status == "draft" {
        return Err(ApiError::bad_request(
            "กรุณาอนุมัติรอบปันผลก่อนบันทึกการจ่ายเงิน",
        ));
    }

    sqlx::query(
        "UPDATE shop_dividend_payouts
         SET status = 'paid', paid_at = $1, paid_by = $2, payout_method = $3,
             version = version + 1, updated_at = $4
         WHERE id = $5 AND tenant_id = $6",
    )
    .bind(&now_iso)
    .bind(&ctx.username)
    .bind(&input.payout_method)
    .bind(now)
    .bind(payout_id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let remaining: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM shop_dividend_payouts
         WHERE period_uuid = $1 AND tenant_id = $2 AND status = 'unpaid'",
    )
    .bind(&period_uuid)
    .bind(&tid)
    .fetch_one(&mut *tx)
    .await?;

    if remaining == 0 {
        sqlx::query(
            "UPDATE shop_dividend_periods SET status = 'completed', version = version + 1, updated_at = $1
             WHERE id = $2 AND tenant_id = $3",
        )
        .bind(now)
        .bind(period_id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    }

    let dto = load_period_by_id_tx(&mut tx, &tid, period_id).await?;
    tx.commit().await?;
    Ok(Json(dto))
}
