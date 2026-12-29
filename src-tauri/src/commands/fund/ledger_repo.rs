use chrono::Utc;
use rusqlite::{params, Connection, Transaction};
use uuid::Uuid;
use village_core::auth::SessionUser;
use village_core::fund::{
    check_liquidity_reserve, validate_journal_entry, JournalEntrySpec, LiquidityReserveResult,
    ReservePolicyType,
};

use crate::db::next_running_code;
use crate::error::{AppError, AppResult};

/// Returns `Ok(None)` when the user can access ALL funds (`super_admin` or `fund_access_mode = 'all'`).
/// Returns `Ok(Some(fund_ids))` when restricted to specific assigned funds.
pub fn accessible_fund_ids(conn: &Connection, user: &SessionUser) -> AppResult<Option<Vec<i64>>> {
    if user.is_super_admin {
        return Ok(None);
    }
    let mode: String = conn
        .query_row(
            "SELECT fund_access_mode FROM users WHERE id = ?1",
            params![user.id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "selected".to_string());
    if mode == "all" {
        return Ok(None);
    }
    let mut stmt = conn.prepare("SELECT fund_id FROM user_fund_access WHERE user_id = ?1")?;
    let ids = stmt
        .query_map(params![user.id], |r| r.get::<_, i64>(0))?
        .filter_map(Result::ok)
        .collect();
    Ok(Some(ids))
}

/// Strictly enforce Per-Fund RBAC boundary in Rust before any fund read/write command.
pub fn require_fund_access(conn: &Connection, user: &SessionUser, fund_id: i64) -> AppResult<()> {
    if let Some(allowed) = accessible_fund_ids(conn, user)? {
        if !allowed.contains(&fund_id) {
            return Err(AppError::Forbidden(
                "คุณไม่มีสิทธิ์เข้าถึงหรือจัดการกองทุนนี้".into(),
            ));
        }
    }
    Ok(())
}

/// Helper to look up `fund_id` from a child table by primary key and verify access.
pub fn require_fund_access_by_query(
    conn: &Connection,
    user: &SessionUser,
    sql: &str,
    id: i64,
) -> AppResult<i64> {
    let fund_id: i64 = conn
        .query_row(sql, params![id], |r| r.get(0))
        .map_err(|_| AppError::NotFound("ไม่พบข้อมูลรายการที่ระบุ".into()))?;
    require_fund_access(conn, user, fund_id)?;
    Ok(fund_id)
}

/// Verify that `entry_date` falls within an `open` accounting period for `fund_id` (if periods are configured).
/// When a matching period exists and is `closed`, the operation is strictly rejected.
pub fn ensure_open_accounting_period(
    tx: &Transaction<'_>,
    fund_id: i64,
    entry_date: &str,
) -> AppResult<()> {
    let closed_match: Option<String> = tx
        .query_row(
            "SELECT period_label FROM fund_accounting_periods
             WHERE fund_id = ?1 AND start_date <= ?2 AND end_date >= ?2 AND status = 'closed'
             LIMIT 1",
            params![fund_id, entry_date],
            |r| r.get(0),
        )
        .ok();

    if let Some(label) = closed_match {
        return Err(AppError::Validation(format!(
            "ไม่สามารถบันทึกรายการวันที่ {} ได้ เนื่องจากงวดบัญชี '{}' ปิดแล้ว",
            entry_date, label
        )));
    }
    Ok(())
}

/// Insert an immutable, strictly balanced double-entry journal entry (`SUM(debit) == SUM(credit) > 0`).
/// Enforces `idempotency_key` uniqueness to prevent duplicate financial postings.
pub fn post_journal_entry(
    tx: &Transaction<'_>,
    fund_id: i64,
    entry_date: &str,
    ref_type: &str,
    ref_id: &str,
    idempotency_key: &str,
    created_by: &str,
    reversed_entry_id: Option<i64>,
    spec: &JournalEntrySpec,
) -> AppResult<(i64, String)> {
    let key = idempotency_key.trim();
    if key.is_empty() {
        return Err(AppError::Validation(
            "ต้องระบุ Idempotency Key สำหรับธุรกรรมทางการเงินทุกครั้ง".into(),
        ));
    }

    let dup: Option<String> = tx
        .query_row(
            "SELECT entry_no FROM fund_journal_entries WHERE idempotency_key = ?1",
            params![key],
            |r| r.get(0),
        )
        .ok();
    if let Some(existing_no) = dup {
        return Err(AppError::Conflict(format!(
            "รายการธุรกรรมซ้ำ (ถูกบันทึกแล้วในเลขที่ {})",
            existing_no
        )));
    }

    ensure_open_accounting_period(tx, fund_id, entry_date)?;
    let total_satang = validate_journal_entry(spec)?;
    let entry_no = next_running_code(tx, "FJV", true, 4)?;
    let now = Utc::now().to_rfc3339();
    let uuid = Uuid::now_v7().to_string();

    tx.execute(
        "INSERT INTO fund_journal_entries (
            uuid, fund_id, entry_no, entry_date, ref_type, ref_id, description,
            total_satang, reversed_entry_id, idempotency_key, created_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
        params![
            uuid,
            fund_id,
            entry_no,
            entry_date,
            ref_type,
            ref_id,
            spec.description,
            total_satang,
            reversed_entry_id,
            key,
            created_by,
            now
        ],
    )?;
    let entry_id = tx.last_insert_rowid();

    for line in &spec.lines {
        tx.execute(
            "INSERT INTO fund_journal_lines (
                journal_entry_id, account_code, account_name, debit_satang, credit_satang
            ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                entry_id,
                line.account_code.code(),
                line.account_code.thai_name(),
                line.debit_satang,
                line.credit_satang
            ],
        )?;
    }

    Ok((entry_id, entry_no))
}

pub fn parse_reserve_policy(s: &str) -> ReservePolicyType {
    match s {
        "percent_of_deposits" => ReservePolicyType::PercentOfDeposits,
        "fixed_amount" => ReservePolicyType::FixedAmount,
        _ => ReservePolicyType::None,
    }
}

/// Evaluate fund's current liquidity & minimum reserve before an outflow.
pub fn evaluate_fund_liquidity(
    tx: &Transaction<'_>,
    fund_id: i64,
    outflow_satang: i64,
) -> AppResult<LiquidityReserveResult> {
    let (policy_str, reserve_value): (String, i64) = tx.query_row(
        "SELECT reserve_policy_type, reserve_policy_value FROM fund_entities WHERE id = ?1",
        params![fund_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let total_cash_bank: i64 = tx.query_row(
        "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_cash_accounts WHERE fund_id = ?1 AND is_active = 1",
        params![fund_id],
        |r| r.get(0),
    )?;
    let total_deposits: i64 = tx.query_row(
        "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_deposit_accounts WHERE fund_id = ?1 AND status != 'closed'",
        params![fund_id],
        |r| r.get(0),
    )?;

    Ok(check_liquidity_reserve(
        total_cash_bank,
        outflow_satang,
        total_deposits,
        parse_reserve_policy(&policy_str),
        reserve_value,
    )?)
}
