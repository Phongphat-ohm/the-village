use chrono::{Datelike, Local, Utc};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::fund::JournalEntrySpec;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;

/// Returns the list of fund_ids accessible by the authenticated user within their tenant.
/// `super_admin` and users with `fund_access_mode = 'all'` see every fund in the tenant.
pub async fn accessible_fund_ids(pool: &PgPool, ctx: &AuthContext) -> ApiResult<Vec<i64>> {
    let tenant_str = ctx.tenant_id.to_string();
    if ctx.is_super_admin {
        let ids: Vec<i64> = sqlx::query_scalar(
            "SELECT id FROM fund_entities WHERE tenant_id = $1 ORDER BY code ASC",
        )
        .bind(&tenant_str)
        .fetch_all(pool)
        .await?;
        return Ok(ids);
    }

    let mode: String = sqlx::query_scalar(
        "SELECT fund_access_mode FROM users WHERE id = $1 AND tenant_id = $2",
    )
    .bind(ctx.user_id)
    .bind(ctx.tenant_id)
    .fetch_optional(pool)
    .await?
    .unwrap_or_else(|| "selected".to_string());

    if mode == "all" {
        let ids: Vec<i64> = sqlx::query_scalar(
            "SELECT id FROM fund_entities WHERE tenant_id = $1 ORDER BY code ASC",
        )
        .bind(&tenant_str)
        .fetch_all(pool)
        .await?;
        return Ok(ids);
    }

    let ids: Vec<i64> = sqlx::query_scalar(
        "SELECT f.id
         FROM fund_entities f
         JOIN user_fund_access ufa ON ufa.fund_id = f.id
         WHERE f.tenant_id = $1 AND ufa.user_id = $2
         ORDER BY f.code ASC",
    )
    .bind(&tenant_str)
    .bind(ctx.user_id)
    .fetch_all(pool)
    .await?;
    Ok(ids)
}

/// Authoritative Per-Fund RBAC guard enforced on every server fund endpoint.
pub async fn require_fund_access(
    pool: &PgPool,
    ctx: &AuthContext,
    fund_id: i64,
) -> ApiResult<()> {
    let tenant_str = ctx.tenant_id.to_string();
    let exists: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_entities WHERE id = $1 AND tenant_id = $2",
    )
    .bind(fund_id)
    .bind(&tenant_str)
    .fetch_optional(pool)
    .await?;
    if exists.is_none() {
        return Err(ApiError::not_found("ไม่พบกองทุนที่ระบุ"));
    }

    if ctx.is_super_admin {
        return Ok(());
    }

    let mode: String = sqlx::query_scalar(
        "SELECT fund_access_mode FROM users WHERE id = $1 AND tenant_id = $2",
    )
    .bind(ctx.user_id)
    .bind(ctx.tenant_id)
    .fetch_optional(pool)
    .await?
    .unwrap_or_else(|| "selected".to_string());

    if mode == "all" {
        return Ok(());
    }

    let allowed: Option<i64> = sqlx::query_scalar(
        "SELECT fund_id FROM user_fund_access WHERE user_id = $1 AND fund_id = $2",
    )
    .bind(ctx.user_id)
    .bind(fund_id)
    .fetch_optional(pool)
    .await?;

    if allowed.is_none() {
        return Err(ApiError::forbidden("คุณไม่มีสิทธิ์เข้าถึงกองทุนนี้"));
    }
    Ok(())
}

/// Generates sequential Thai Buddhist Year running codes inside a PostgreSQL transaction.
pub async fn next_fund_running_code(
    tx: &mut Transaction<'_, Postgres>,
    tenant_str: &str,
    table: &str,
    column: &str,
    prefix: &str,
    pad_width: usize,
) -> ApiResult<String> {
    let be_year = Local::now().year() + 543;
    let full_prefix = format!("{prefix}-{be_year}-");
    let sql = format!(
        "SELECT {column} FROM {table} WHERE tenant_id = $1 AND {column} LIKE $2 ORDER BY {column} DESC LIMIT 1"
    );
    let last: Option<String> = sqlx::query_scalar(&sql)
        .bind(tenant_str)
        .bind(format!("{full_prefix}%"))
        .fetch_optional(&mut **tx)
        .await?;

    let next_num = last
        .as_deref()
        .and_then(|code| code.strip_prefix(&full_prefix))
        .and_then(|suffix| suffix.parse::<i64>().ok())
        .unwrap_or(0)
        + 1;

    Ok(format!("{full_prefix}{next_num:0pad_width$}"))
}

/// Checks whether a date falls inside a closed accounting period (blocks posting).
pub async fn ensure_open_accounting_period(
    tx: &mut Transaction<'_, Postgres>,
    fund_id: i64,
    tx_date: &str,
) -> ApiResult<()> {
    let closed_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM fund_accounting_periods
         WHERE fund_id = $1 AND status = 'closed' AND start_date <= $2 AND end_date >= $2",
    )
    .bind(fund_id)
    .bind(tx_date)
    .fetch_one(&mut **tx)
    .await?;
    if closed_cnt > 0 {
        return Err(ApiError::bad_request(format!(
            "ไม่สามารถบันทึกรายการวันที่ {tx_date} ได้ เนื่องจากอยู่ในรอบบัญชีที่ปิดแล้ว"
        )));
    }
    Ok(())
}

/// Posts a balanced double-entry journal entry into PostgreSQL (append-only, idempotent).
/// Returns `(journal_id, entry_no)`.
#[allow(clippy::too_many_arguments)]
pub async fn post_journal_entry_pg(
    tx: &mut Transaction<'_, Postgres>,
    tenant_str: &str,
    fund_id: i64,
    entry_date: &str,
    ref_type: &str,
    ref_id: &str,
    description: &str,
    spec: &JournalEntrySpec,
    idempotency_key: &str,
    created_by: &str,
) -> ApiResult<(i64, String)> {
    ensure_open_accounting_period(tx, fund_id, entry_date).await?;

    if let Some(existing) = sqlx::query(
        "SELECT id, entry_no FROM fund_journal_entries WHERE idempotency_key = $1",
    )
    .bind(idempotency_key)
    .fetch_optional(&mut **tx)
    .await?
    {
        return Ok((existing.get("id"), existing.get("entry_no")));
    }

    let total_debit: i64 = spec.lines.iter().map(|l| l.debit_satang).sum();
    let total_credit: i64 = spec.lines.iter().map(|l| l.credit_satang).sum();
    if total_debit <= 0 || total_debit != total_credit {
        return Err(ApiError::bad_request(format!(
            "ใบสำคัญบัญชีคู่ไม่สมดุล (เดบิต {total_debit} != เครดิต {total_credit})"
        )));
    }

    let entry_no = next_fund_running_code(
        tx,
        tenant_str,
        "fund_journal_entries",
        "entry_no",
        "JE",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();

    let journal_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_journal_entries (
            uuid, tenant_id, origin_device_id, version, fund_id, entry_no, entry_date,
            ref_type, ref_id, description, total_satang, idempotency_key, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(tenant_str)
    .bind(fund_id)
    .bind(&entry_no)
    .bind(entry_date)
    .bind(ref_type)
    .bind(ref_id)
    .bind(description)
    .bind(total_debit)
    .bind(idempotency_key)
    .bind(created_by)
    .bind(&now)
    .fetch_one(&mut **tx)
    .await?;

    for line in &spec.lines {
        sqlx::query(
            "INSERT INTO fund_journal_lines (
                journal_entry_id, account_code, account_name, debit_satang, credit_satang
             ) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(journal_id)
        .bind(line.account_code.code())
        .bind(line.account_code.thai_name())
        .bind(line.debit_satang)
        .bind(line.credit_satang)
        .execute(&mut **tx)
        .await?;
    }

    if let Ok(tid) = Uuid::parse_str(tenant_str) {
        let _ = super::sync_emit::emit_journal_entry(tx, tid, journal_id).await;
    }

    Ok((journal_id, entry_no))
}

/// Evaluates cash liquidity and reserve requirements for a fund.
pub async fn evaluate_fund_liquidity_pg(
    tx: &mut Transaction<'_, Postgres>,
    fund_id: i64,
    outflow_satang: i64,
) -> ApiResult<(i64, i64, i64)> {
    let total_cash: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_satang), 0)::BIGINT FROM fund_cash_accounts WHERE fund_id = $1 AND is_active = TRUE",
    )
    .bind(fund_id)
    .fetch_one(&mut **tx)
    .await?;
    let total_deposits: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_satang), 0)::BIGINT FROM fund_deposit_accounts WHERE fund_id = $1 AND status != 'closed'",
    )
    .bind(fund_id)
    .fetch_one(&mut **tx)
    .await?;
    let (policy_type, policy_val): (String, i64) = sqlx::query_as(
        "SELECT reserve_policy_type, reserve_policy_value FROM fund_entities WHERE id = $1",
    )
    .bind(fund_id)
    .fetch_one(&mut **tx)
    .await?;

    let required_reserve = match policy_type.as_str() {
        "percent_of_deposits" => (total_deposits.saturating_mul(policy_val)) / 10_000,
        "fixed_amount" => policy_val,
        _ => 0,
    };
    let available = total_cash - outflow_satang - required_reserve;
    Ok((total_cash, required_reserve, available))
}
