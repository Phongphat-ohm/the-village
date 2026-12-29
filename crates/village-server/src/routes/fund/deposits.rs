use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    build_deposit_journal, build_withdrawal_journal, require_non_negative_satang,
    require_positive_satang, validate_withdrawal, WithdrawalCheckInput,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{
    ensure_open_accounting_period, next_fund_running_code, post_journal_entry_pg,
    require_fund_access,
};

#[derive(Debug, Deserialize)]
pub struct FundDepositProductInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub archetype: String,
    pub min_opening_satang: i64,
    pub min_balance_satang: i64,
    pub max_withdrawals_per_month: Option<i32>,
    pub lock_days: i32,
    pub interest_basis: String,
    pub posting_cycle: String,
    pub wht_rate_bps: i32,
    pub dormant_after_days: i32,
    pub initial_rate_bps: i32,
    pub rate_effective_date: String,
}

#[derive(Debug, Deserialize)]
pub struct AddDepositRateInput {
    pub product_id: i64,
    pub annual_rate_bps: i32,
    pub effective_date: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Deserialize)]
pub struct OpenDepositAccountInput {
    pub fund_id: i64,
    pub member_id: i64,
    pub product_id: i64,
    pub opened_date: String,
    pub opening_amount_satang: i64,
    pub cash_account_id: Option<i64>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DepositTxInput {
    pub fund_id: i64,
    pub account_id: i64,
    pub cash_account_id: i64,
    pub amount_satang: i64,
    pub tx_date: String,
    #[serde(default)]
    pub note: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
pub struct WithdrawTxInput {
    pub fund_id: i64,
    pub account_id: i64,
    pub cash_account_id: i64,
    pub amount_satang: i64,
    pub tx_date: String,
    pub is_closure: bool,
    #[serde(default)]
    pub note: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
pub struct TxListQuery {
    pub account_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct DormantInput {
    pub dormant: bool,
}

pub async fn list_deposit_products(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.deposits.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT p.id, p.uuid, p.fund_id, p.code, p.name, p.archetype,
                p.min_opening_satang, p.min_balance_satang, p.max_withdrawals_per_month,
                p.lock_days, p.interest_basis, p.posting_cycle, p.wht_rate_bps,
                p.dormant_after_days, p.is_active, p.created_at,
                COALESCE((
                    SELECT rh.annual_rate_bps FROM fund_deposit_rate_history rh
                    WHERE rh.product_id = p.id ORDER BY rh.effective_date DESC, rh.id DESC LIMIT 1
                ), 0) AS current_rate_bps
         FROM fund_deposit_products p
         WHERE p.fund_id = $1 ORDER BY p.code ASC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "uuid": r.get::<String, _>("uuid"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "code": r.get::<String, _>("code"),
                    "name": r.get::<String, _>("name"),
                    "archetype": r.get::<String, _>("archetype"),
                    "min_opening_satang": r.get::<i64, _>("min_opening_satang"),
                    "min_balance_satang": r.get::<i64, _>("min_balance_satang"),
                    "max_withdrawals_per_month": r.get::<Option<i32>, _>("max_withdrawals_per_month"),
                    "lock_days": r.get::<i32, _>("lock_days"),
                    "interest_basis": r.get::<String, _>("interest_basis"),
                    "posting_cycle": r.get::<String, _>("posting_cycle"),
                    "wht_rate_bps": r.get::<i32, _>("wht_rate_bps"),
                    "dormant_after_days": r.get::<i32, _>("dormant_after_days"),
                    "current_rate_bps": r.get::<i32, _>("current_rate_bps"),
                    "is_active": r.get::<bool, _>("is_active"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn create_deposit_product(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<FundDepositProductInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.products.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    let code = normalize_upper_code(&input.code, "รหัสประเภทบัญชี")?;
    let name = require_trimmed(&input.name, "ชื่อประเภทบัญชี")?;
    require_non_negative_satang(input.min_opening_satang, "ยอดเปิดบัญชีขั้นต่ำ")?;
    require_non_negative_satang(input.min_balance_satang, "ยอดคงเหลือขั้นต่ำ")?;
    validate_iso_date(&input.rate_effective_date, "วันที่มีผลบังคับใช้")?;

    let now = Utc::now().to_rfc3339();
    let tenant_str = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    let prod_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_deposit_products (
            uuid, tenant_id, origin_device_id, version, fund_id, code, name, archetype,
            min_opening_satang, min_balance_satang, max_withdrawals_per_month, lock_days,
            interest_basis, posting_cycle, wht_rate_bps, dormant_after_days,
            is_active, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE, $15, $15)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(&code)
    .bind(&name)
    .bind(&input.archetype)
    .bind(input.min_opening_satang)
    .bind(input.min_balance_satang)
    .bind(input.max_withdrawals_per_month)
    .bind(input.lock_days)
    .bind(&input.interest_basis)
    .bind(&input.posting_cycle)
    .bind(input.wht_rate_bps)
    .bind(input.dormant_after_days)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO fund_deposit_rate_history (
            uuid, tenant_id, origin_device_id, version, product_id, annual_rate_bps,
            effective_date, note, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, 'อัตราดอกเบี้ยเริ่มต้น', $6, $7, $7)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(prod_id)
    .bind(input.initial_rate_bps)
    .bind(&input.rate_effective_date)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    let seq = super::sync_emit::emit_deposit_product(&mut tx, ctx.tenant_id, prod_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "id": prod_id })))
}

pub async fn add_deposit_rate(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<AddDepositRateInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.products.manage")?;
    validate_iso_date(&input.effective_date, "วันที่มีผล")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_deposit_products WHERE id = $1")
        .bind(input.product_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบประเภทบัญชีเงินฝาก"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO fund_deposit_rate_history (
            uuid, tenant_id, origin_device_id, version, product_id, annual_rate_bps,
            effective_date, note, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $8)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.product_id)
    .bind(input.annual_rate_bps)
    .bind(&input.effective_date)
    .bind(input.note.trim())
    .bind(&ctx.username)
    .bind(&now)
    .execute(&state.pool)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn list_deposit_accounts(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.deposits.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT da.id, da.uuid, da.fund_id, da.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name AS member_name,
                da.product_id, dp.code AS product_code, dp.name AS product_name,
                da.account_no, da.balance_satang, da.status,
                da.opened_date, da.last_activity_date, da.closed_date
         FROM fund_deposit_accounts da
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.uuid = fm.resident_id
         JOIN fund_deposit_products dp ON dp.id = da.product_id
         WHERE da.fund_id = $1 ORDER BY da.account_no ASC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "uuid": r.get::<String, _>("uuid"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "member_id": r.get::<i64, _>("member_id"),
                    "member_no": r.get::<String, _>("member_no"),
                    "member_name": r.get::<String, _>("member_name"),
                    "product_id": r.get::<i64, _>("product_id"),
                    "product_code": r.get::<String, _>("product_code"),
                    "product_name": r.get::<String, _>("product_name"),
                    "account_no": r.get::<String, _>("account_no"),
                    "balance_satang": r.get::<i64, _>("balance_satang"),
                    "status": r.get::<String, _>("status"),
                    "opened_date": r.get::<String, _>("opened_date"),
                    "last_activity_date": r.get::<String, _>("last_activity_date"),
                    "closed_date": r.get::<Option<String>, _>("closed_date"),
                })
            })
            .collect(),
    ))
}

pub async fn list_deposit_transactions(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
    Query(q): Query<TxListQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.deposits.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = if let Some(acc_id) = q.account_id {
        sqlx::query(
            "SELECT t.id, t.account_id, da.account_no,
                    r.title_name || r.first_name || ' ' || r.last_name AS member_name,
                    t.tx_no, t.tx_date, t.tx_type, t.channel,
                    t.amount_satang, t.balance_after_satang, t.reference_note,
                    t.created_by, t.approved_by, t.created_at
             FROM fund_deposit_transactions t
             JOIN fund_deposit_accounts da ON da.id = t.account_id
             JOIN fund_members fm ON fm.id = da.member_id
             JOIN residents r ON r.uuid = fm.resident_id
             WHERE t.fund_id = $1 AND t.account_id = $2
             ORDER BY t.id DESC LIMIT 200",
        )
        .bind(fund_id)
        .bind(acc_id)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query(
            "SELECT t.id, t.account_id, da.account_no,
                    r.title_name || r.first_name || ' ' || r.last_name AS member_name,
                    t.tx_no, t.tx_date, t.tx_type, t.channel,
                    t.amount_satang, t.balance_after_satang, t.reference_note,
                    t.created_by, t.approved_by, t.created_at
             FROM fund_deposit_transactions t
             JOIN fund_deposit_accounts da ON da.id = t.account_id
             JOIN fund_members fm ON fm.id = da.member_id
             JOIN residents r ON r.uuid = fm.resident_id
             WHERE t.fund_id = $1
             ORDER BY t.id DESC LIMIT 200",
        )
        .bind(fund_id)
        .fetch_all(&state.pool)
        .await?
    };

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "account_id": r.get::<i64, _>("account_id"),
                    "account_no": r.get::<String, _>("account_no"),
                    "member_name": r.get::<String, _>("member_name"),
                    "tx_no": r.get::<String, _>("tx_no"),
                    "tx_date": r.get::<String, _>("tx_date"),
                    "tx_type": r.get::<String, _>("tx_type"),
                    "channel": r.get::<String, _>("channel"),
                    "amount_satang": r.get::<i64, _>("amount_satang"),
                    "balance_after_satang": r.get::<i64, _>("balance_after_satang"),
                    "reference_note": r.get::<String, _>("reference_note"),
                    "created_by": r.get::<String, _>("created_by"),
                    "approved_by": r.get::<Option<String>, _>("approved_by"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn open_deposit_account(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<OpenDepositAccountInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.transact")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    validate_iso_date(&input.opened_date, "วันที่เปิดบัญชี")?;
    require_non_negative_satang(input.opening_amount_satang, "ยอดฝากเปิดบัญชี")?;

    let mut tx = state.pool.begin().await?;
    let min_open: i64 = sqlx::query_scalar(
        "SELECT min_opening_satang FROM fund_deposit_products WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.product_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบประเภทบัญชีเงินฝาก"))?;
    if input.opening_amount_satang < min_open {
        return Err(ApiError::bad_request(format!(
            "ยอดฝากเปิดบัญชีต้องไม่น้อยกว่า {:.2} บาท",
            min_open as f64 / 100.0
        )));
    }

    let tenant_str = ctx.tenant_id.to_string();
    let acc_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_deposit_accounts",
        "account_no",
        "DA",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let account_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_deposit_accounts (
            uuid, tenant_id, origin_device_id, version, fund_id, member_id, product_id,
            account_no, balance_satang, status, opened_date, last_activity_date, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, 'open', $8, $8, $9, $9)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(input.member_id)
    .bind(input.product_id)
    .bind(&acc_no)
    .bind(input.opening_amount_satang)
    .bind(&input.opened_date)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    if input.opening_amount_satang > 0 {
        let cash_id = input
            .cash_account_id
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีรับเงินฝาก"))?;
        let acc_type: String = sqlx::query_scalar(
            "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
        )
        .bind(cash_id)
        .bind(input.fund_id)
        .fetch_one(&mut *tx)
        .await?;
        let idemp = input
            .idempotency_key
            .unwrap_or_else(|| format!("OPEN-{account_id}-{acc_no}"));
        let spec = build_deposit_journal(
            acc_type == "bank",
            input.opening_amount_satang,
            &format!("เปิดบัญชี {acc_no}"),
        )?;
        let (je_id, _) = post_journal_entry_pg(
            &mut tx,
            &tenant_str,
            input.fund_id,
            &input.opened_date,
            "deposit_open",
            &account_id.to_string(),
            &format!("เปิดบัญชี {acc_no}"),
            &spec,
            &idemp,
            &ctx.username,
        )
        .await?;
        let tx_no = next_fund_running_code(
            &mut tx,
            &tenant_str,
            "fund_deposit_transactions",
            "tx_no",
            "DEP",
            5,
        )
        .await?;
        sqlx::query(
            "INSERT INTO fund_deposit_transactions (
                uuid, tenant_id, origin_device_id, version, fund_id, account_id, tx_no, tx_date,
                tx_type, channel, cash_account_id, amount_satang, balance_after_satang,
                reference_note, journal_entry_id, idempotency_key, created_by, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'deposit', $7, $8, $9, $9, 'เปิดบัญชี', $10, $11, $12, $13, $13)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tenant_str)
        .bind(input.fund_id)
        .bind(account_id)
        .bind(&tx_no)
        .bind(&input.opened_date)
        .bind(&acc_type)
        .bind(cash_id)
        .bind(input.opening_amount_satang)
        .bind(je_id)
        .bind(&idemp)
        .bind(&ctx.username)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
        )
        .bind(input.opening_amount_satang)
        .bind(&now)
        .bind(cash_id)
        .execute(&mut *tx)
        .await?;
    }

    let seq = super::sync_emit::emit_deposit_account(&mut tx, ctx.tenant_id, account_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "account_no": acc_no })))
}

pub async fn deposit_to_account(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<DepositTxInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.transact")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงินฝาก")?;
    validate_iso_date(&input.tx_date, "วันที่ฝากเงิน")?;

    let mut tx = state.pool.begin().await?;
    if let Some(existing) = sqlx::query_scalar::<_, String>(
        "SELECT tx_no FROM fund_deposit_transactions WHERE idempotency_key = $1",
    )
    .bind(&input.idempotency_key)
    .fetch_optional(&mut *tx)
    .await?
    {
        return Ok(Json(json!({ "tx_no": existing })));
    }

    let (acc_no, cur_bal, status): (String, i64, String) = sqlx::query_as(
        "SELECT account_no, balance_satang, status FROM fund_deposit_accounts WHERE id = $1 AND fund_id = $2 FOR UPDATE",
    )
    .bind(input.account_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินฝาก"))?;
    if status != "open" {
        return Err(ApiError::bad_request("บัญชีนี้ไม่อยู่ในสถานะเปิดใช้งาน"));
    }

    let acc_type: String = sqlx::query_scalar(
        "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.cash_account_id)
    .bind(input.fund_id)
    .fetch_one(&mut *tx)
    .await?;

    let tenant_str = ctx.tenant_id.to_string();
    let new_bal = cur_bal + input.amount_satang;
    let desc = if input.note.trim().is_empty() {
        format!("ฝากเงินเข้า {acc_no}")
    } else {
        format!("ฝากเงินเข้า {acc_no} — {}", input.note.trim())
    };
    let spec = build_deposit_journal(acc_type == "bank", input.amount_satang, &desc)?;
    let (je_id, _) = post_journal_entry_pg(
        &mut tx,
        &tenant_str,
        input.fund_id,
        &input.tx_date,
        "deposit",
        &input.account_id.to_string(),
        &desc,
        &spec,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;
    let tx_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_deposit_transactions",
        "tx_no",
        "DEP",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO fund_deposit_transactions (
            uuid, tenant_id, origin_device_id, version, fund_id, account_id, tx_no, tx_date,
            tx_type, channel, cash_account_id, amount_satang, balance_after_satang,
            reference_note, journal_entry_id, idempotency_key, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'deposit', $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(input.account_id)
    .bind(&tx_no)
    .bind(&input.tx_date)
    .bind(&acc_type)
    .bind(input.cash_account_id)
    .bind(input.amount_satang)
    .bind(new_bal)
    .bind(input.note.trim())
    .bind(je_id)
    .bind(&input.idempotency_key)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE fund_deposit_accounts SET balance_satang = $1, last_activity_date = $2, version = version + 1, updated_at = $3 WHERE id = $4",
    )
    .bind(new_bal)
    .bind(&input.tx_date)
    .bind(&now)
    .bind(input.account_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(&now)
    .bind(input.cash_account_id)
    .execute(&mut *tx)
    .await?;

    super::sync_emit::emit_deposit_account(&mut tx, ctx.tenant_id, input.account_id).await?;
    let seq = super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, input.cash_account_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "tx_no": tx_no })))
}

pub async fn withdraw_from_account(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<WithdrawTxInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.transact")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงินถอน")?;
    validate_iso_date(&input.tx_date, "วันที่ถอนเงิน")?;

    let mut tx = state.pool.begin().await?;
    ensure_open_accounting_period(&mut tx, input.fund_id, &input.tx_date).await?;

    let row = sqlx::query(
        "SELECT da.account_no, da.balance_satang, da.status, da.opened_date,
                dp.min_balance_satang, dp.max_withdrawals_per_month, dp.lock_days,
                f.withdrawal_approval_threshold_satang
         FROM fund_deposit_accounts da
         JOIN fund_deposit_products dp ON dp.id = da.product_id
         JOIN fund_entities f ON f.id = da.fund_id
         WHERE da.id = $1 AND da.fund_id = $2 FOR UPDATE OF da",
    )
    .bind(input.account_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินฝาก"))?;

    let acc_no: String = row.get("account_no");
    let cur_bal: i64 = row.get("balance_satang");
    let status: String = row.get("status");
    let opened_date: String = row.get("opened_date");
    let min_bal: i64 = row.get("min_balance_satang");
    let max_w: Option<i32> = row.get("max_withdrawals_per_month");
    let lock_days: i32 = row.get("lock_days");
    let threshold: i64 = row.get("withdrawal_approval_threshold_satang");

    let month_prefix = &input.tx_date[..7];
    let withdrawals_this_month: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM fund_deposit_transactions
         WHERE account_id = $1 AND tx_type = 'withdrawal' AND tx_date LIKE $2",
    )
    .bind(input.account_id)
    .bind(format!("{month_prefix}%"))
    .fetch_one(&mut *tx)
    .await?;

    let open_dt = chrono::NaiveDate::parse_from_str(&opened_date, "%Y-%m-%d")
        .map_err(|_| ApiError::internal("opened_date format invalid"))?;
    let tx_dt = chrono::NaiveDate::parse_from_str(&input.tx_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("วันที่ถอนเงินไม่ถูกต้อง"))?;
    let decision = validate_withdrawal(&WithdrawalCheckInput {
        account_status: status,
        current_balance_satang: cur_bal,
        withdraw_amount_satang: input.amount_satang,
        min_balance_satang: min_bal,
        is_closure: input.is_closure,
        opened_date: open_dt,
        transaction_date: tx_dt,
        lock_days: lock_days.max(0) as u32,
        max_withdrawals_per_month: max_w.map(|v| v.max(0) as u32),
        withdrawals_this_month: withdrawals_this_month as u32,
        approval_threshold_satang: threshold,
    })?;

    let tenant_str = ctx.tenant_id.to_string();
    let now = Utc::now().to_rfc3339();

    if decision.requires_maker_checker {
        let req_no = next_fund_running_code(
            &mut tx,
            &tenant_str,
            "fund_approval_requests",
            "request_no",
            "APV",
            5,
        )
        .await?;
        let payload = json!({
            "account_id": input.account_id,
            "cash_account_id": input.cash_account_id,
            "amount_satang": input.amount_satang,
            "tx_date": input.tx_date,
            "is_closure": input.is_closure,
            "note": input.note,
        })
        .to_string();
        sqlx::query(
            "INSERT INTO fund_approval_requests (
                uuid, tenant_id, origin_device_id, version, fund_id, request_no, request_type,
                entity_type, entity_id, amount_satang, payload_json, reason, status,
                maker_user_id, maker_username, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, 'fund_deposit_accounts', $6, $7, $8, $9, 'pending', $10, $11, $12, $12)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tenant_str)
        .bind(input.fund_id)
        .bind(&req_no)
        .bind(if input.is_closure { "deposit_closure" } else { "deposit_withdrawal" })
        .bind(input.account_id.to_string())
        .bind(input.amount_satang)
        .bind(&payload)
        .bind(input.note.trim())
        .bind(ctx.user_id)
        .bind(&ctx.username)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(Json(json!({
            "posted": false,
            "requires_approval": true,
            "reference_no": req_no,
            "balance_after_satang": cur_bal,
        })));
    }

    let (acc_type, cash_bal): (String, i64) = sqlx::query_as(
        "SELECT account_type, balance_satang FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2 FOR UPDATE",
    )
    .bind(input.cash_account_id)
    .bind(input.fund_id)
    .fetch_one(&mut *tx)
    .await?;
    if cash_bal < input.amount_satang {
        return Err(ApiError::bad_request("ยอดเงินสด/ธนาคารกองทุนไม่เพียงพอ"));
    }

    let new_bal = cur_bal - input.amount_satang;
    let desc = format!("ถอนเงินจาก {acc_no}");
    let spec = build_withdrawal_journal(acc_type == "bank", input.amount_satang, &desc)?;
    let (je_id, _) = post_journal_entry_pg(
        &mut tx,
        &tenant_str,
        input.fund_id,
        &input.tx_date,
        "withdrawal",
        &input.account_id.to_string(),
        &desc,
        &spec,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;
    let tx_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_deposit_transactions",
        "tx_no",
        "WDR",
        5,
    )
    .await?;
    sqlx::query(
        "INSERT INTO fund_deposit_transactions (
            uuid, tenant_id, origin_device_id, version, fund_id, account_id, tx_no, tx_date,
            tx_type, channel, cash_account_id, amount_satang, balance_after_satang,
            reference_note, journal_entry_id, idempotency_key, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'withdrawal', $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(input.account_id)
    .bind(&tx_no)
    .bind(&input.tx_date)
    .bind(&acc_type)
    .bind(input.cash_account_id)
    .bind(input.amount_satang)
    .bind(new_bal)
    .bind(input.note.trim())
    .bind(je_id)
    .bind(&input.idempotency_key)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE fund_deposit_accounts SET balance_satang = $1, last_activity_date = $2, version = version + 1, updated_at = $3 WHERE id = $4",
    )
    .bind(new_bal)
    .bind(&input.tx_date)
    .bind(&now)
    .bind(input.account_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang - $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(&now)
    .bind(input.cash_account_id)
    .execute(&mut *tx)
    .await?;

    super::sync_emit::emit_deposit_account(&mut tx, ctx.tenant_id, input.account_id).await?;
    let seq = super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, input.cash_account_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({
        "posted": true,
        "requires_approval": false,
        "reference_no": tx_no,
        "balance_after_satang": new_bal,
    })))
}

pub async fn set_deposit_dormant(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(account_id): Path<i64>,
    Json(input): Json<DormantInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.deposits.transact")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_deposit_accounts WHERE id = $1")
        .bind(account_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินฝาก"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    sqlx::query(
        "UPDATE fund_deposit_accounts SET status = $1, version = version + 1, updated_at = $2 WHERE id = $3 AND status != 'closed'",
    )
    .bind(if input.dormant { "dormant" } else { "open" })
    .bind(Utc::now().to_rfc3339())
    .bind(account_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(json!({ "ok": true })))
}
