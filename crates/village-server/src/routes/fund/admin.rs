use axum::extract::{Path, State};
use axum::Json;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    build_capital_injection_journal, build_capital_withdrawal_journal, build_cash_transfer_journal,
    require_non_negative_satang, require_positive_satang,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::write_audit_log;
use crate::state::ServerState;

use super::helper::{
    accessible_fund_ids, ensure_open_accounting_period, evaluate_fund_liquidity_pg,
    next_fund_running_code, post_journal_entry_pg, require_fund_access,
};

#[derive(Debug, Clone, Serialize)]
pub struct FundEntityDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub description: String,
    pub fiscal_start_month: i32,
    pub fiscal_start_day: i32,
    pub entry_fee_satang: i64,
    pub reserve_policy_type: String,
    pub reserve_policy_value: i64,
    pub withdrawal_approval_threshold_satang: i64,
    pub npl_days_threshold: i32,
    pub status: String,
    pub total_cash_bank_satang: i64,
    pub total_deposits_satang: i64,
    pub active_member_count: i64,
    pub pending_approval_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct FundEntityInput {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub fiscal_start_month: i32,
    pub fiscal_start_day: i32,
    pub entry_fee_satang: i64,
    pub reserve_policy_type: String,
    pub reserve_policy_value: i64,
    pub withdrawal_approval_threshold_satang: i64,
    pub npl_days_threshold: i32,
}

#[derive(Debug, Deserialize)]
pub struct FundPeriodInput {
    pub fund_id: i64,
    pub period_label: String,
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Deserialize)]
pub struct FundCashAccountInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub account_type: String,
    #[serde(default)]
    pub bank_name: String,
    #[serde(default)]
    pub account_no: String,
}

#[derive(Debug, Deserialize)]
pub struct CapitalInjectionInput {
    pub fund_id: i64,
    pub cash_account_id: i64,
    pub amount_satang: i64,
    pub is_donation: bool,
    pub tx_date: String,
    pub description: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
pub struct CashTransferInput {
    pub fund_id: i64,
    pub from_cash_account_id: i64,
    pub to_cash_account_id: i64,
    pub amount_satang: i64,
    pub tx_date: String,
    pub description: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
pub struct CapitalWithdrawalRequestInput {
    pub fund_id: i64,
    pub cash_account_id: i64,
    pub amount_satang: i64,
    pub tx_date: String,
    pub reason: String,
}

#[derive(Debug, Deserialize)]
pub struct DecideApprovalInput {
    pub request_id: i64,
    pub approve: bool,
    #[serde(default)]
    pub note: String,
    pub idempotency_key: String,
}

async fn query_funds_by_ids(
    pool: &sqlx::PgPool,
    tenant_str: &str,
    ids: &[i64],
) -> ApiResult<Vec<FundEntityDto>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = sqlx::query(
        "SELECT f.id, f.uuid, f.code, f.name, f.description,
                f.fiscal_start_month, f.fiscal_start_day, f.entry_fee_satang,
                f.reserve_policy_type, f.reserve_policy_value,
                f.withdrawal_approval_threshold_satang, f.npl_days_threshold, f.status,
                (SELECT COALESCE(SUM(c.balance_satang), 0)::BIGINT FROM fund_cash_accounts c WHERE c.fund_id = f.id AND c.is_active = TRUE) AS cash_total,
                (SELECT COALESCE(SUM(d.balance_satang), 0)::BIGINT FROM fund_deposit_accounts d WHERE d.fund_id = f.id AND d.status != 'closed') AS dep_total,
                (SELECT COUNT(*)::BIGINT FROM fund_members m WHERE m.fund_id = f.id AND m.status = 'active') AS mem_cnt,
                (SELECT COUNT(*)::BIGINT FROM fund_approval_requests a WHERE a.fund_id = f.id AND a.status = 'pending') AS pending_cnt,
                f.created_at, f.updated_at
         FROM fund_entities f
         WHERE f.tenant_id = $1 AND f.id = ANY($2)
         ORDER BY f.code ASC",
    )
    .bind(tenant_str)
    .bind(ids)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| FundEntityDto {
            id: r.get("id"),
            uuid: r.get("uuid"),
            code: r.get("code"),
            name: r.get("name"),
            description: r.get("description"),
            fiscal_start_month: r.get("fiscal_start_month"),
            fiscal_start_day: r.get("fiscal_start_day"),
            entry_fee_satang: r.get("entry_fee_satang"),
            reserve_policy_type: r.get("reserve_policy_type"),
            reserve_policy_value: r.get("reserve_policy_value"),
            withdrawal_approval_threshold_satang: r.get("withdrawal_approval_threshold_satang"),
            npl_days_threshold: r.get("npl_days_threshold"),
            status: r.get("status"),
            total_cash_bank_satang: r.get("cash_total"),
            total_deposits_satang: r.get("dep_total"),
            active_member_count: r.get("mem_cnt"),
            pending_approval_count: r.get("pending_cnt"),
            created_at: r.get("created_at"),
            updated_at: r.get("updated_at"),
        })
        .collect())
}

pub async fn list_fund_options_for_rbac(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<FundEntityDto>>> {
    if !ctx.is_super_admin
        && !ctx.permissions.iter().any(|p| p == "settings.users" || p == "settings.roles")
    {
        return Err(ApiError::forbidden("ไม่มีสิทธิ์จัดการผู้ใช้และสิทธิ์"));
    }
    let tenant_str = ctx.tenant_id.to_string();
    let ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_entities WHERE tenant_id = $1 ORDER BY code ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(query_funds_by_ids(&state.pool, &tenant_str, &ids).await?))
}

pub async fn list_funds(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<FundEntityDto>>> {
    ctx.require_permission("fund.view")?;
    let ids = accessible_fund_ids(&state.pool, &ctx).await?;
    Ok(Json(query_funds_by_ids(&state.pool, &ctx.tenant_id.to_string(), &ids).await?))
}

pub async fn create_fund(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<FundEntityInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.manage")?;

    let code = normalize_upper_code(&input.code, "รหัสกองทุน")?;
    let name = require_trimmed(&input.name, "ชื่อกองทุน")?;
    require_non_negative_satang(input.entry_fee_satang, "ค่าธรรมเนียมแรกเข้า")?;
    require_non_negative_satang(input.reserve_policy_value, "มูลค่าเงินสำรอง")?;
    require_non_negative_satang(
        input.withdrawal_approval_threshold_satang,
        "เพดานอนุมัติถอนเงิน",
    )?;
    if input.npl_days_threshold < 1 {
        return Err(ApiError::bad_request("เกณฑ์ NPL ต้องอย่างน้อย 1 วัน"));
    }

    let now = Utc::now().to_rfc3339();
    let tenant_str = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    let fund_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_entities (
            uuid, tenant_id, origin_device_id, version, code, name, description,
            fiscal_start_month, fiscal_start_day, entry_fee_satang,
            reserve_policy_type, reserve_policy_value,
            withdrawal_approval_threshold_satang, npl_days_threshold,
            status, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, $13)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(&code)
    .bind(&name)
    .bind(input.description.trim())
    .bind(input.fiscal_start_month)
    .bind(input.fiscal_start_day)
    .bind(input.entry_fee_satang)
    .bind(&input.reserve_policy_type)
    .bind(input.reserve_policy_value)
    .bind(input.withdrawal_approval_threshold_satang)
    .bind(input.npl_days_threshold)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    // Auto-create default cash account
    let default_cash_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_cash_accounts (
            uuid, tenant_id, origin_device_id, version, fund_id, code, name,
            account_type, bank_name, account_no, balance_satang, is_active, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, 'CASH-01', 'เงินสดในมือกองทุน', 'cash', '', '', 0, TRUE, $4, $4)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(fund_id)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    // Auto-grant access to creator when creator is in 'selected' mode
    sqlx::query(
        "INSERT INTO user_fund_access (user_id, fund_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(ctx.user_id)
    .bind(fund_id)
    .execute(&mut *tx)
    .await?;

    super::sync_emit::emit_fund_entity(&mut tx, ctx.tenant_id, fund_id).await?;
    super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, default_cash_id).await?;
    let seq = super::sync_emit::emit_user_fund_access(&mut tx, ctx.tenant_id, ctx.user_id).await?;

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "fund_entity",
        &fund_id.to_string(),
        None,
        Some(&json!({ "code": code, "name": name })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "id": fund_id })))
}

pub async fn update_fund(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
    Json(input): Json<FundEntityInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.manage")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;

    let code = normalize_upper_code(&input.code, "รหัสกองทุน")?;
    let name = require_trimmed(&input.name, "ชื่อกองทุน")?;
    let now = Utc::now().to_rfc3339();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE fund_entities
         SET code = $1, name = $2, description = $3,
             fiscal_start_month = $4, fiscal_start_day = $5,
             entry_fee_satang = $6, reserve_policy_type = $7, reserve_policy_value = $8,
             withdrawal_approval_threshold_satang = $9, npl_days_threshold = $10,
             version = version + 1, updated_at = $11
         WHERE id = $12 AND tenant_id = $13",
    )
    .bind(&code)
    .bind(&name)
    .bind(input.description.trim())
    .bind(input.fiscal_start_month)
    .bind(input.fiscal_start_day)
    .bind(input.entry_fee_satang)
    .bind(&input.reserve_policy_type)
    .bind(input.reserve_policy_value)
    .bind(input.withdrawal_approval_threshold_satang)
    .bind(input.npl_days_threshold)
    .bind(&now)
    .bind(fund_id)
    .bind(ctx.tenant_id.to_string())
    .execute(&mut *tx)
    .await?;

    let seq = super::sync_emit::emit_fund_entity(&mut tx, ctx.tenant_id, fund_id).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "fund_entity",
        &fund_id.to_string(),
        None,
        Some(&json!({ "code": code, "name": name })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "ok": true })))
}

pub async fn list_periods(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, uuid, fund_id, period_label, start_date, end_date, status, closed_by, closed_at, created_at
         FROM fund_accounting_periods WHERE fund_id = $1 ORDER BY start_date DESC",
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
                    "period_label": r.get::<String, _>("period_label"),
                    "start_date": r.get::<String, _>("start_date"),
                    "end_date": r.get::<String, _>("end_date"),
                    "status": r.get::<String, _>("status"),
                    "closed_by": r.get::<Option<String>, _>("closed_by"),
                    "closed_at": r.get::<Option<String>, _>("closed_at"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn create_period(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<FundPeriodInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    let label = require_trimmed(&input.period_label, "ชื่อรอบบัญชี")?;
    validate_iso_date(&input.start_date, "วันเริ่มต้นรอบบัญชี")?;
    validate_iso_date(&input.end_date, "วันสิ้นสุดรอบบัญชี")?;
    if input.end_date < input.start_date {
        return Err(ApiError::bad_request("วันสิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น"));
    }
    let now = Utc::now().to_rfc3339();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_accounting_periods (
            uuid, tenant_id, origin_device_id, version, fund_id, period_label, start_date, end_date,
            status, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'open', $7, $7)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(&label)
    .bind(&input.start_date)
    .bind(&input.end_date)
    .bind(&now)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn close_period(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(period_id): Path<i64>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.manage")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_accounting_periods WHERE id = $1")
        .bind(period_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบรอบบัญชีที่ระบุ"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE fund_accounting_periods SET status = 'closed', closed_by = $1, closed_at = $2, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(&ctx.username)
    .bind(&now)
    .bind(period_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn list_cash_accounts(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, uuid, fund_id, code, name, account_type, bank_name, account_no, balance_satang, is_active, created_at
         FROM fund_cash_accounts WHERE fund_id = $1 ORDER BY account_type ASC, code ASC",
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
                    "account_type": r.get::<String, _>("account_type"),
                    "bank_name": r.get::<String, _>("bank_name"),
                    "account_no": r.get::<String, _>("account_no"),
                    "balance_satang": r.get::<i64, _>("balance_satang"),
                    "is_active": r.get::<bool, _>("is_active"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn create_cash_account(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<FundCashAccountInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    let code = normalize_upper_code(&input.code, "รหัสบัญชี")?;
    let name = require_trimmed(&input.name, "ชื่อบัญชี")?;
    let now = Utc::now().to_rfc3339();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_cash_accounts (
            uuid, tenant_id, origin_device_id, version, fund_id, code, name, account_type,
            bank_name, account_no, balance_satang, is_active, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, 0, TRUE, $9, $9)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(&code)
    .bind(&name)
    .bind(&input.account_type)
    .bind(input.bank_name.trim())
    .bind(input.account_no.trim())
    .bind(&now)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn record_capital_injection(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CapitalInjectionInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.capital.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงิน")?;
    validate_iso_date(&input.tx_date, "วันที่ทำรายการ")?;

    let mut tx = state.pool.begin().await?;
    let acc_type: String = sqlx::query_scalar(
        "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.cash_account_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินสด/ธนาคารที่เลือก"))?;

    let lines = build_capital_injection_journal(
        acc_type == "bank",
        input.is_donation,
        input.amount_satang,
        &input.description,
    )?;
    let (_, entry_no) = post_journal_entry_pg(
        &mut tx,
        &ctx.tenant_id.to_string(),
        input.fund_id,
        &input.tx_date,
        if input.is_donation { "donation" } else { "capital_injection" },
        &input.cash_account_id.to_string(),
        &input.description,
        &lines,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(Utc::now().to_rfc3339())
    .bind(input.cash_account_id)
    .execute(&mut *tx)
    .await?;
    let seq = super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, input.cash_account_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "entry_no": entry_no })))
}

pub async fn transfer_cash(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CashTransferInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.capital.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงินโอน")?;
    validate_iso_date(&input.tx_date, "วันที่โอน")?;
    if input.from_cash_account_id == input.to_cash_account_id {
        return Err(ApiError::bad_request("บัญชีต้นทางและปลายทางต้องไม่ซ้ำกัน"));
    }

    let mut tx = state.pool.begin().await?;
    let (from_type, from_bal): (String, i64) = sqlx::query_as(
        "SELECT account_type, balance_satang FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.from_cash_account_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีต้นทาง"))?;
    let to_type: String = sqlx::query_scalar(
        "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.to_cash_account_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีปลายทาง"))?;
    if from_bal < input.amount_satang {
        return Err(ApiError::bad_request("ยอดเงินในบัญชีต้นทางไม่เพียงพอ"));
    }

    let lines = build_cash_transfer_journal(
        from_type == "bank",
        to_type == "bank",
        input.amount_satang,
        &input.description,
    )?;
    let (_, entry_no) = post_journal_entry_pg(
        &mut tx,
        &ctx.tenant_id.to_string(),
        input.fund_id,
        &input.tx_date,
        "cash_transfer",
        &input.from_cash_account_id.to_string(),
        &input.description,
        &lines,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang - $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(&now)
    .bind(input.from_cash_account_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(&now)
    .bind(input.to_cash_account_id)
    .execute(&mut *tx)
    .await?;
    super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, input.from_cash_account_id).await?;
    let seq = super::sync_emit::emit_cash_account(&mut tx, ctx.tenant_id, input.to_cash_account_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "entry_no": entry_no })))
}

pub async fn request_capital_withdrawal(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CapitalWithdrawalRequestInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.capital.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงิน")?;
    validate_iso_date(&input.tx_date, "วันที่ทำรายการ")?;
    let reason = require_trimmed(&input.reason, "เหตุผลในการลดทุน")?;

    let mut tx = state.pool.begin().await?;
    ensure_open_accounting_period(&mut tx, input.fund_id, &input.tx_date).await?;
    let request_no = next_fund_running_code(
        &mut tx,
        &ctx.tenant_id.to_string(),
        "fund_approval_requests",
        "request_no",
        "APV",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let payload = json!({
        "cash_account_id": input.cash_account_id,
        "amount_satang": input.amount_satang,
        "tx_date": input.tx_date,
        "reason": reason,
    })
    .to_string();

    sqlx::query(
        "INSERT INTO fund_approval_requests (
            uuid, tenant_id, origin_device_id, version, fund_id, request_no, request_type,
            entity_type, entity_id, amount_satang, payload_json, reason, status,
            maker_user_id, maker_username, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, 'capital_withdrawal', 'fund_cash_accounts', $5, $6, $7, $8, 'pending', $9, $10, $11, $11)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(&request_no)
    .bind(input.cash_account_id.to_string())
    .bind(input.amount_satang)
    .bind(&payload)
    .bind(&reason)
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "request_no": request_no })))
}

pub async fn list_approval_requests(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, uuid, fund_id, request_no, request_type, entity_type, entity_id,
                amount_satang, payload_json, reason, status,
                maker_user_id, maker_username, checker_user_id, checker_username,
                checker_note, decided_at, created_at
         FROM fund_approval_requests WHERE fund_id = $1 ORDER BY id DESC LIMIT 200",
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
                    "request_no": r.get::<String, _>("request_no"),
                    "request_type": r.get::<String, _>("request_type"),
                    "entity_type": r.get::<String, _>("entity_type"),
                    "entity_id": r.get::<String, _>("entity_id"),
                    "amount_satang": r.get::<i64, _>("amount_satang"),
                    "payload_json": r.get::<String, _>("payload_json"),
                    "reason": r.get::<String, _>("reason"),
                    "status": r.get::<String, _>("status"),
                    "maker_user_id": 0,
                    "maker_username": r.get::<String, _>("maker_username"),
                    "checker_user_id": r.get::<Option<Uuid>, _>("checker_user_id").map(|_| 0),
                    "checker_username": r.get::<Option<String>, _>("checker_username"),
                    "checker_note": r.get::<String, _>("checker_note"),
                    "decided_at": r.get::<Option<String>, _>("decided_at"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn decide_approval_request(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<DecideApprovalInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.approvals.act")?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT fund_id, request_type, status, maker_user_id, payload_json
         FROM fund_approval_requests WHERE id = $1",
    )
    .bind(input.request_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบคำขออนุมัติที่ระบุ"))?;

    let fund_id: i64 = row.get("fund_id");
    let status: String = row.get("status");
    let req_type: String = row.get("request_type");
    let maker_user_id: Uuid = row.get("maker_user_id");
    let payload_str: String = row.get("payload_json");

    require_fund_access(&state.pool, &ctx, fund_id).await?;
    if status != "pending" {
        return Err(ApiError::bad_request("คำขอนี้ถูกพิจารณาไปแล้ว"));
    }
    if maker_user_id == ctx.user_id {
        return Err(ApiError::bad_request(
            "ผิดหลัก Maker-Checker: ผู้สร้างคำขอไม่สามารถอนุมัติรายการของตนเองได้",
        ));
    }

    let now = Utc::now().to_rfc3339();
    let mut ref_no: Option<String> = None;

    if !input.approve {
        sqlx::query(
            "UPDATE fund_approval_requests
             SET status = 'rejected', checker_user_id = $1, checker_username = $2,
                 checker_note = $3, decided_at = $4, version = version + 1, updated_at = $4
             WHERE id = $5",
        )
        .bind(ctx.user_id)
        .bind(&ctx.username)
        .bind(input.note.trim())
        .bind(&now)
        .bind(input.request_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(Json(json!({ "reference_no": null })));
    }

    let payload: serde_json::Value = serde_json::from_str(&payload_str)
        .map_err(|_| ApiError::internal("ไม่สามารถอ่าน payload คำขออนุมัติได้"))?;

    if req_type == "capital_withdrawal" {
        let cash_id = payload["cash_account_id"].as_i64().unwrap_or(0);
        let amount = payload["amount_satang"].as_i64().unwrap_or(0);
        let tx_date = payload["tx_date"].as_str().unwrap_or("");
        let reason = payload["reason"].as_str().unwrap_or("");
        let (_, _, avail) = evaluate_fund_liquidity_pg(&mut tx, fund_id, amount).await?;
        if avail < 0 {
            return Err(ApiError::bad_request("สภาพคล่องไม่เพียงพอหลังหักเงินสำรองขั้นต่ำ"));
        }
        let acc_type: String = sqlx::query_scalar(
            "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
        )
        .bind(cash_id)
        .bind(fund_id)
        .fetch_one(&mut *tx)
        .await?;
        let lines = build_capital_withdrawal_journal(acc_type == "bank", amount, reason)?;
        let (_, entry_no) = post_journal_entry_pg(
            &mut tx,
            &ctx.tenant_id.to_string(),
            fund_id,
            tx_date,
            "capital_withdrawal",
            &input.request_id.to_string(),
            reason,
            &lines,
            &input.idempotency_key,
            &ctx.username,
        )
        .await?;
        sqlx::query(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang - $1, version = version + 1, updated_at = $2 WHERE id = $3",
        )
        .bind(amount)
        .bind(&now)
        .bind(cash_id)
        .execute(&mut *tx)
        .await?;
        ref_no = Some(entry_no);
    }

    sqlx::query(
        "UPDATE fund_approval_requests
         SET status = 'approved', checker_user_id = $1, checker_username = $2,
             checker_note = $3, decided_at = $4, version = version + 1, updated_at = $4
         WHERE id = $5",
    )
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(input.note.trim())
    .bind(&now)
    .bind(input.request_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "reference_no": ref_no })))
}

pub async fn list_journal_entries(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, uuid, fund_id, entry_no, entry_date, ref_type, ref_id, description,
                total_satang, reversed_entry_id, created_by, created_at
         FROM fund_journal_entries WHERE fund_id = $1 ORDER BY id DESC LIMIT 200",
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
                    "entry_no": r.get::<String, _>("entry_no"),
                    "entry_date": r.get::<String, _>("entry_date"),
                    "ref_type": r.get::<String, _>("ref_type"),
                    "ref_id": r.get::<String, _>("ref_id"),
                    "description": r.get::<String, _>("description"),
                    "total_satang": r.get::<i64, _>("total_satang"),
                    "reversed_entry_id": r.get::<Option<i64>, _>("reversed_entry_id"),
                    "created_by": r.get::<String, _>("created_by"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}
