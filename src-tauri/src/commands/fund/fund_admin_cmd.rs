use chrono::Utc;
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    build_capital_injection_journal, build_capital_withdrawal_journal, build_cash_transfer_journal,
    require_distinct_checker, require_non_negative_satang, require_positive_satang,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{
    accessible_fund_ids, ensure_open_accounting_period, evaluate_fund_liquidity,
    post_journal_entry, require_fund_access, require_fund_access_by_query,
};

#[derive(Debug, Clone, Serialize)]
pub struct FundEntityDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub description: String,
    pub fiscal_start_month: i64,
    pub fiscal_start_day: i64,
    pub entry_fee_satang: i64,
    pub reserve_policy_type: String,
    pub reserve_policy_value: i64,
    pub withdrawal_approval_threshold_satang: i64,
    pub npl_days_threshold: i64,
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
    pub description: Option<String>,
    pub fiscal_start_month: i64,
    pub fiscal_start_day: i64,
    pub entry_fee_satang: i64,
    pub reserve_policy_type: String,
    pub reserve_policy_value: i64,
    pub withdrawal_approval_threshold_satang: i64,
    pub npl_days_threshold: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundPeriodDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub period_label: String,
    pub start_date: String,
    pub end_date: String,
    pub status: String,
    pub closed_by: Option<String>,
    pub closed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct FundPeriodInput {
    pub fund_id: i64,
    pub period_label: String,
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundCashAccountDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub account_type: String,
    pub bank_name: String,
    pub account_no: String,
    pub balance_satang: i64,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct FundCashAccountInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub account_type: String,
    pub bank_name: Option<String>,
    pub account_no: Option<String>,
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

#[derive(Debug, Clone, Serialize)]
pub struct FundApprovalRequestDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub request_no: String,
    pub request_type: String,
    pub entity_type: String,
    pub entity_id: String,
    pub amount_satang: i64,
    pub payload_json: String,
    pub reason: String,
    pub status: String,
    pub maker_user_id: i64,
    pub maker_username: String,
    pub checker_user_id: Option<i64>,
    pub checker_username: Option<String>,
    pub checker_note: String,
    pub decided_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct DecideApprovalInput {
    pub request_id: i64,
    pub approve: bool,
    pub note: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundJournalEntryDto {
    pub id: i64,
    pub entry_no: String,
    pub entry_date: String,
    pub ref_type: String,
    pub ref_id: String,
    pub description: String,
    pub total_satang: i64,
    pub created_by: String,
    pub created_at: String,
}

#[tauri::command]
pub fn list_fund_options_for_rbac(state: State<'_, AppState>) -> AppResult<Vec<FundEntityDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = crate::security::rbac::require_any_permission(
        &state,
        &conn,
        &["settings.users", "settings.roles", "fund.view"],
    )?;
    query_funds(&conn)
}

#[tauri::command]
pub fn list_funds(state: State<'_, AppState>) -> AppResult<Vec<FundEntityDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.view")?;
    let all = query_funds(&conn)?;
    match accessible_fund_ids(&conn, &user)? {
        None => Ok(all),
        Some(allowed) => Ok(all.into_iter().filter(|f| allowed.contains(&f.id)).collect()),
    }
}

pub fn query_funds(conn: &Connection) -> AppResult<Vec<FundEntityDto>> {
    let mut stmt = conn.prepare(
        "SELECT f.id, f.uuid, f.code, f.name, f.description,
                f.fiscal_start_month, f.fiscal_start_day, f.entry_fee_satang,
                f.reserve_policy_type, f.reserve_policy_value,
                f.withdrawal_approval_threshold_satang, f.npl_days_threshold, f.status,
                (SELECT COALESCE(SUM(balance_satang), 0) FROM fund_cash_accounts c WHERE c.fund_id = f.id AND c.is_active = 1),
                (SELECT COALESCE(SUM(balance_satang), 0) FROM fund_deposit_accounts d WHERE d.fund_id = f.id AND d.status != 'closed'),
                (SELECT COUNT(*) FROM fund_members m WHERE m.fund_id = f.id AND m.status = 'active'),
                (SELECT COUNT(*) FROM fund_approval_requests a WHERE a.fund_id = f.id AND a.status = 'pending'),
                f.created_at, f.updated_at
         FROM fund_entities f
         ORDER BY f.status ASC, f.code ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(FundEntityDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            code: r.get(2)?,
            name: r.get(3)?,
            description: r.get(4)?,
            fiscal_start_month: r.get(5)?,
            fiscal_start_day: r.get(6)?,
            entry_fee_satang: r.get(7)?,
            reserve_policy_type: r.get(8)?,
            reserve_policy_value: r.get(9)?,
            withdrawal_approval_threshold_satang: r.get(10)?,
            npl_days_threshold: r.get(11)?,
            status: r.get(12)?,
            total_cash_bank_satang: r.get(13)?,
            total_deposits_satang: r.get(14)?,
            active_member_count: r.get(15)?,
            pending_approval_count: r.get(16)?,
            created_at: r.get(17)?,
            updated_at: r.get(18)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

fn validate_fund_input(input: &FundEntityInput) -> AppResult<(String, String, String)> {
    let code = normalize_upper_code(&input.code, "รหัสกองทุน")?;
    let name = require_trimmed(&input.name, "ชื่อกองทุน")?;
    let desc = input.description.clone().unwrap_or_default().trim().to_string();
    if !(1..=12).contains(&input.fiscal_start_month) {
        return Err(AppError::Validation("เดือนเริ่มรอบปีบัญชีต้องอยู่ระหว่าง 1–12".into()));
    }
    if !(1..=31).contains(&input.fiscal_start_day) {
        return Err(AppError::Validation("วันเริ่มรอบปีบัญชีต้องอยู่ระหว่าง 1–31".into()));
    }
    require_non_negative_satang(input.entry_fee_satang, "ค่าธรรมเนียมแรกเข้า")?;
    require_non_negative_satang(input.reserve_policy_value, "ค่าเงินสำรองขั้นต่ำ")?;
    require_non_negative_satang(
        input.withdrawal_approval_threshold_satang,
        "วงเงินถอนที่ต้องอนุมัติ Maker-Checker",
    )?;
    if input.npl_days_threshold < 1 {
        return Err(AppError::Validation("เกณฑ์วันผิดนัดชำระ (NPL) ต้องมากกว่าหรือเท่ากับ 1 วัน".into()));
    }
    if !["none", "percent_of_deposits", "fixed_amount"].contains(&input.reserve_policy_type.as_str())
    {
        return Err(AppError::Validation("รูปแบบนโยบายเงินสำรองไม่ถูกต้อง".into()));
    }
    if input.reserve_policy_type == "percent_of_deposits" && input.reserve_policy_value > 10_000 {
        return Err(AppError::Validation("สัดส่วนเงินสำรองขั้นต่ำต้องไม่เกิน 100%".into()));
    }
    Ok((code, name, desc))
}

#[tauri::command]
pub fn create_fund(state: State<'_, AppState>, input: FundEntityInput) -> AppResult<i64> {
    let (code, name, desc) = validate_fund_input(&input)?;
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;

    let id = with_transaction(&mut conn, &state.paths.logs_dir, "create_fund", &user.username, |tx| {
        let now = Utc::now().to_rfc3339();
        let uuid = Uuid::now_v7().to_string();
        tx.execute(
            "INSERT INTO fund_entities (
                uuid, code, name, description, fiscal_start_month, fiscal_start_day,
                entry_fee_satang, reserve_policy_type, reserve_policy_value,
                withdrawal_approval_threshold_satang, npl_days_threshold, status, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'active', ?12, ?12)",
            params![
                uuid,
                code,
                name,
                desc,
                input.fiscal_start_month,
                input.fiscal_start_day,
                input.entry_fee_satang,
                input.reserve_policy_type,
                input.reserve_policy_value,
                input.withdrawal_approval_threshold_satang,
                input.npl_days_threshold,
                now
            ],
        )
        .map_err(|e| {
            if e.to_string().contains("UNIQUE") {
                AppError::Conflict(format!("รหัสกองทุน '{}' มีอยู่ในระบบแล้ว", code))
            } else {
                AppError::Database(e.to_string())
            }
        })?;
        let fund_id = tx.last_insert_rowid();

        // Automatically create default Cash-on-Hand account for every new fund
        tx.execute(
            "INSERT INTO fund_cash_accounts (
                uuid, fund_id, code, name, account_type, balance_satang, is_active, created_at, updated_at
            ) VALUES (?1, ?2, 'CASH-01', 'เงินสดในมือ (ลิ้นชักกองทุน)', 'cash', 0, 1, ?3, ?3)",
            params![Uuid::now_v7().to_string(), fund_id, now],
        )?;

        write_audit_log(
            tx,
            &user.username,
            "FUND_CREATE",
            "fund_entities",
            &fund_id.to_string(),
            None,
            Some(&format!("{{\"code\":\"{}\",\"name\":\"{}\"}}", code, name)),
        )?;
        crate::db::fund_outbox::enqueue_fund_entity(tx, fund_id, "upsert")?;
        Ok(fund_id)
    })?;
    state.sync_notify.notify_one();
    Ok(id)
}

#[tauri::command]
pub fn update_fund(state: State<'_, AppState>, fund_id: i64, input: FundEntityInput) -> AppResult<()> {
    let (code, name, desc) = validate_fund_input(&input)?;
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, fund_id)?;

    with_transaction(&mut conn, &state.paths.logs_dir, "update_fund", &user.username, |tx| {
        let now = Utc::now().to_rfc3339();
        let affected = tx.execute(
            "UPDATE fund_entities
             SET code = ?1, name = ?2, description = ?3,
                 fiscal_start_month = ?4, fiscal_start_day = ?5,
                 entry_fee_satang = ?6, reserve_policy_type = ?7,
                 reserve_policy_value = ?8, withdrawal_approval_threshold_satang = ?9,
                 npl_days_threshold = ?10, updated_at = ?11, version = version + 1
             WHERE id = ?12",
            params![
                code,
                name,
                desc,
                input.fiscal_start_month,
                input.fiscal_start_day,
                input.entry_fee_satang,
                input.reserve_policy_type,
                input.reserve_policy_value,
                input.withdrawal_approval_threshold_satang,
                input.npl_days_threshold,
                now,
                fund_id
            ],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound("ไม่พบกองทุนที่ต้องการแก้ไข".into()));
        }
        write_audit_log(
            tx,
            &user.username,
            "FUND_UPDATE",
            "fund_entities",
            &fund_id.to_string(),
            None,
            Some(&format!("{{\"code\":\"{}\",\"name\":\"{}\"}}", code, name)),
        )?;
        crate::db::fund_outbox::enqueue_fund_entity(tx, fund_id, "upsert")?;
        Ok(())
    })?;
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub fn list_fund_periods(state: State<'_, AppState>, fund_id: i64) -> AppResult<Vec<FundPeriodDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, fund_id, period_label, start_date, end_date, status, closed_by, closed_at, created_at
         FROM fund_accounting_periods WHERE fund_id = ?1 ORDER BY start_date DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundPeriodDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            period_label: r.get(3)?,
            start_date: r.get(4)?,
            end_date: r.get(5)?,
            status: r.get(6)?,
            closed_by: r.get(7)?,
            closed_at: r.get(8)?,
            created_at: r.get(9)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn create_fund_period(state: State<'_, AppState>, input: FundPeriodInput) -> AppResult<i64> {
    let label = require_trimmed(&input.period_label, "ชื่อรอบปีบัญชี")?;
    validate_iso_date(&input.start_date, "วันเริ่มต้นรอบบัญชี")?;
    validate_iso_date(&input.end_date, "วันสิ้นสุดรอบบัญชี")?;
    if input.end_date <= input.start_date {
        return Err(AppError::Validation("วันสิ้นสุดรอบบัญชีต้องมากกว่าวันเริ่มต้น".into()));
    }
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(&mut conn, &state.paths.logs_dir, "create_fund_period", &user.username, |tx| {
        let now = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO fund_accounting_periods (uuid, fund_id, period_label, start_date, end_date, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6, ?6)",
            params![Uuid::now_v7().to_string(), input.fund_id, label, input.start_date, input.end_date, now],
        )
        .map_err(|_| AppError::Conflict(format!("รอบบัญชี '{}' มีอยู่แล้ว", label)))?;
        let pid = tx.last_insert_rowid();
        write_audit_log(
            tx,
            &user.username,
            "FUND_PERIOD_CREATE",
            "fund_accounting_periods",
            &pid.to_string(),
            None,
            Some(&format!("{{\"label\":\"{}\"}}", label)),
        )?;
        Ok(pid)
    })
}

#[tauri::command]
pub fn close_fund_period(state: State<'_, AppState>, period_id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access_by_query(
        &conn,
        &user,
        "SELECT fund_id FROM fund_accounting_periods WHERE id = ?1",
        period_id,
    )?;
    with_transaction(&mut conn, &state.paths.logs_dir, "close_fund_period", &user.username, |tx| {
        let now = Utc::now().to_rfc3339();
        let affected = tx.execute(
            "UPDATE fund_accounting_periods
             SET status = 'closed', closed_by = ?1, closed_at = ?2, updated_at = ?2, version = version + 1
             WHERE id = ?3 AND status = 'open'",
            params![user.username, now, period_id],
        )?;
        if affected == 0 {
            return Err(AppError::InvalidOperation("ไม่พบรอบบัญชีหรือรอบบัญชีถูกปิดไปแล้ว".into()));
        }
        write_audit_log(
            tx,
            &user.username,
            "FUND_PERIOD_CLOSE",
            "fund_accounting_periods",
            &period_id.to_string(),
            Some("{\"status\":\"open\"}"),
            Some("{\"status\":\"closed\"}"),
        )?;
        Ok(())
    })
}

#[tauri::command]
pub fn list_fund_cash_accounts(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundCashAccountDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, fund_id, code, name, account_type, bank_name, account_no, balance_satang, is_active, created_at
         FROM fund_cash_accounts WHERE fund_id = ?1 ORDER BY account_type DESC, code ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundCashAccountDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            code: r.get(3)?,
            name: r.get(4)?,
            account_type: r.get(5)?,
            bank_name: r.get(6)?,
            account_no: r.get(7)?,
            balance_satang: r.get(8)?,
            is_active: r.get::<_, i64>(9)? != 0,
            created_at: r.get(10)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn create_fund_cash_account(
    state: State<'_, AppState>,
    input: FundCashAccountInput,
) -> AppResult<i64> {
    let code = normalize_upper_code(&input.code, "รหัสบัญชีเงินสด/ธนาคาร")?;
    let name = require_trimmed(&input.name, "ชื่อบัญชี")?;
    if input.account_type != "cash" && input.account_type != "bank" {
        return Err(AppError::Validation("ประเภทบัญชีต้องเป็น cash หรือ bank".into()));
    }
    let bank_name = input.bank_name.unwrap_or_default().trim().to_string();
    let account_no = input.account_no.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_fund_cash_account",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_cash_accounts (
                    uuid, fund_id, code, name, account_type, bank_name, account_no, balance_satang, is_active, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 1, ?8, ?8)",
                params![
                    Uuid::now_v7().to_string(),
                    input.fund_id,
                    code,
                    name,
                    input.account_type,
                    bank_name,
                    account_no,
                    now
                ],
            )
            .map_err(|_| AppError::Conflict(format!("รหัสบัญชี '{}' ซ้ำในกองทุนนี้", code)))?;
            let cid = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "FUND_CASH_ACCOUNT_CREATE",
                "fund_cash_accounts",
                &cid.to_string(),
                None,
                Some(&format!("{{\"code\":\"{}\",\"type\":\"{}\"}}", code, input.account_type)),
            )?;
            Ok(cid)
        },
    )
}

#[tauri::command]
pub fn record_fund_capital_injection(
    state: State<'_, AppState>,
    input: CapitalInjectionInput,
) -> AppResult<String> {
    require_positive_satang(input.amount_satang, "ยอดเพิ่มทุน/บริจาค")?;
    validate_iso_date(&input.tx_date, "วันที่ทำรายการ")?;
    let desc = require_trimmed(&input.description, "รายละเอียดรายการ")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_fund_capital_injection",
        &user.username,
        |tx| {
            let (acct_type, is_active): (String, i64) = tx.query_row(
                "SELECT account_type, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![input.cash_account_id, input.fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if is_active == 0 {
                return Err(AppError::Validation("บัญชีเงินสด/ธนาคารนี้ถูกปิดใช้งานแล้ว".into()));
            }
            let spec = build_capital_injection_journal(
                acct_type == "bank",
                input.is_donation,
                input.amount_satang,
                &desc,
            )?;
            let (_entry_id, entry_no) = post_journal_entry(
                tx,
                input.fund_id,
                &input.tx_date,
                if input.is_donation { "donation" } else { "capital_injection" },
                &input.cash_account_id.to_string(),
                &input.idempotency_key,
                &user.username,
                None,
                &spec,
            )?;
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang + ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![input.amount_satang, now, input.cash_account_id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "FUND_CAPITAL_INJECTION",
                "fund_cash_accounts",
                &input.cash_account_id.to_string(),
                None,
                Some(&format!("{{\"entry_no\":\"{}\",\"amount_satang\":{}}}", entry_no, input.amount_satang)),
            )?;
            Ok(entry_no)
        },
    )
}

#[tauri::command]
pub fn transfer_fund_cash(state: State<'_, AppState>, input: CashTransferInput) -> AppResult<String> {
    require_positive_satang(input.amount_satang, "ยอดโอนย้าย")?;
    validate_iso_date(&input.tx_date, "วันที่โอนย้าย")?;
    let desc = require_trimmed(&input.description, "รายละเอียดการโอนย้าย")?;
    if input.from_cash_account_id == input.to_cash_account_id {
        return Err(AppError::Validation("บัญชีต้นทางและปลายทางต้องไม่ซ้ำกัน".into()));
    }

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "transfer_fund_cash",
        &user.username,
        |tx| {
            let (from_type, from_bal, from_active): (String, i64, i64) = tx.query_row(
                "SELECT account_type, balance_satang, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![input.from_cash_account_id, input.fund_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let (to_type, to_active): (String, i64) = tx.query_row(
                "SELECT account_type, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![input.to_cash_account_id, input.fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if from_active == 0 || to_active == 0 {
                return Err(AppError::Validation("บัญชีต้นทางหรือปลายทางถูกปิดใช้งาน".into()));
            }
            if from_bal < input.amount_satang {
                return Err(AppError::Validation("ยอดเงินในบัญชีต้นทางไม่เพียงพอสำหรับการโอนย้าย".into()));
            }
            let spec = build_cash_transfer_journal(
                from_type == "bank",
                to_type == "bank",
                input.amount_satang,
                &desc,
            )?;
            let (_eid, entry_no) = post_journal_entry(
                tx,
                input.fund_id,
                &input.tx_date,
                "cash_transfer",
                &format!("{}->{}", input.from_cash_account_id, input.to_cash_account_id),
                &input.idempotency_key,
                &user.username,
                None,
                &spec,
            )?;
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![input.amount_satang, now, input.from_cash_account_id],
            )?;
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang + ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![input.amount_satang, now, input.to_cash_account_id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "FUND_CASH_TRANSFER",
                "fund_cash_accounts",
                &input.from_cash_account_id.to_string(),
                None,
                Some(&format!("{{\"entry_no\":\"{}\",\"amount_satang\":{}}}", entry_no, input.amount_satang)),
            )?;
            Ok(entry_no)
        },
    )
}

#[tauri::command]
pub fn request_fund_capital_withdrawal(
    state: State<'_, AppState>,
    input: CapitalWithdrawalRequestInput,
) -> AppResult<String> {
    require_positive_satang(input.amount_satang, "ยอดขอลดทุน")?;
    validate_iso_date(&input.tx_date, "วันที่ทำรายการ")?;
    let reason = require_trimmed(&input.reason, "เหตุผลในการลด/ถอนทุนกองทุน")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "request_fund_capital_withdrawal",
        &user.username,
        |tx| {
            ensure_open_accounting_period(tx, input.fund_id, &input.tx_date)?;
            let reserve = evaluate_fund_liquidity(tx, input.fund_id, input.amount_satang)?;
            if !reserve.is_sufficient {
                return Err(AppError::Validation(
                    "ไม่สามารถส่งคำขอลดทุนได้ เนื่องจากจะทำให้เงินสำรองสภาพคล่องต่ำกว่าเกณฑ์ที่กำหนด".into(),
                ));
            }
            let req_no = next_running_code(tx, "FAR", true, 4)?;
            let payload = serde_json::json!({
                "cash_account_id": input.cash_account_id,
                "tx_date": input.tx_date,
                "amount_satang": input.amount_satang
            })
            .to_string();
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_approval_requests (
                    uuid, fund_id, request_no, request_type, entity_type, entity_id,
                    amount_satang, payload_json, reason, status, maker_user_id, maker_username, created_at, updated_at
                ) VALUES (?1, ?2, ?3, 'capital_withdrawal', 'fund_cash_accounts', ?4, ?5, ?6, ?7, 'pending', ?8, ?9, ?10, ?10)",
                params![
                    Uuid::now_v7().to_string(),
                    input.fund_id,
                    req_no,
                    input.cash_account_id.to_string(),
                    input.amount_satang,
                    payload,
                    reason,
                    user.id,
                    user.username,
                    now
                ],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "FUND_CAPITAL_WITHDRAWAL_REQUEST",
                "fund_approval_requests",
                &req_no,
                None,
                Some(&payload),
            )?;
            Ok(req_no)
        },
    )
}

#[tauri::command]
pub fn list_fund_approval_requests(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundApprovalRequestDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, fund_id, request_no, request_type, entity_type, entity_id,
                amount_satang, payload_json, reason, status, maker_user_id, maker_username,
                checker_user_id, checker_username, checker_note, decided_at, created_at
         FROM fund_approval_requests WHERE fund_id = ?1 ORDER BY id DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundApprovalRequestDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            request_no: r.get(3)?,
            request_type: r.get(4)?,
            entity_type: r.get(5)?,
            entity_id: r.get(6)?,
            amount_satang: r.get(7)?,
            payload_json: r.get(8)?,
            reason: r.get(9)?,
            status: r.get(10)?,
            maker_user_id: r.get(11)?,
            maker_username: r.get(12)?,
            checker_user_id: r.get(13)?,
            checker_username: r.get(14)?,
            checker_note: r.get(15)?,
            decided_at: r.get(16)?,
            created_at: r.get(17)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn list_fund_journal_entries(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundJournalEntryDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, entry_no, entry_date, ref_type, ref_id, description, total_satang, created_by, created_at
         FROM fund_journal_entries WHERE fund_id = ?1 ORDER BY id DESC LIMIT 200",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundJournalEntryDto {
            id: r.get(0)?,
            entry_no: r.get(1)?,
            entry_date: r.get(2)?,
            ref_type: r.get(3)?,
            ref_id: r.get(4)?,
            description: r.get(5)?,
            total_satang: r.get(6)?,
            created_by: r.get(7)?,
            created_at: r.get(8)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn execute_capital_withdrawal_approval(
    tx: &Transaction<'_>,
    request_id: i64,
    checker_user_id: i64,
    checker_username: &str,
    approve: bool,
    note: &str,
    idempotency_key: &str,
) -> AppResult<Option<String>> {
    let (fund_id, req_type, amount_satang, payload_json, status, maker_user_id, req_no): (
        i64,
        String,
        i64,
        String,
        String,
        i64,
        String,
    ) = tx.query_row(
        "SELECT fund_id, request_type, amount_satang, payload_json, status, maker_user_id, request_no
         FROM fund_approval_requests WHERE id = ?1",
        params![request_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
    )?;

    if status != "pending" {
        return Err(AppError::InvalidOperation("คำขออนุมัตินี้ถูกดำเนินการไปแล้ว".into()));
    }
    require_distinct_checker(maker_user_id, checker_user_id)?;

    let now = Utc::now().to_rfc3339();
    if !approve {
        tx.execute(
            "UPDATE fund_approval_requests
             SET status = 'rejected', checker_user_id = ?1, checker_username = ?2, checker_note = ?3, decided_at = ?4, updated_at = ?4, version = version + 1
             WHERE id = ?5",
            params![checker_user_id, checker_username, note, now, request_id],
        )?;
        write_audit_log(
            tx,
            checker_username,
            "FUND_APPROVAL_REJECT",
            "fund_approval_requests",
            &req_no,
            Some("{\"status\":\"pending\"}"),
            Some("{\"status\":\"rejected\"}"),
        )?;
        return Ok(None);
    }

    if req_type == "deposit_withdrawal" || req_type == "deposit_closure" {
        let payload: serde_json::Value = serde_json::from_str(&payload_json)
            .map_err(|_| AppError::Database("ข้อมูลคำขอถอนเงินไม่ถูกต้อง".into()))?;
        let account_id = payload["account_id"]
            .as_i64()
            .ok_or_else(|| AppError::Database("ไม่พบรหัสบัญชีเงินฝากในคำขอ".into()))?;
        let cash_account_id = payload["cash_account_id"]
            .as_i64()
            .ok_or_else(|| AppError::Database("ไม่พบรหัสบัญชีเงินสด/ธนาคารในคำขอ".into()))?;
        let tx_date = payload["tx_date"]
            .as_str()
            .ok_or_else(|| AppError::Database("ไม่พบวันที่ทำรายการในคำขอ".into()))?;
        let is_closure = req_type == "deposit_closure";
        let req_note = payload["note"].as_str().unwrap_or("");

        let (tx_no, _) = super::fund_deposit_cmd::post_withdrawal_tx_inner(
            tx,
            fund_id,
            account_id,
            cash_account_id,
            amount_satang,
            tx_date,
            is_closure,
            req_note,
            idempotency_key,
            checker_username,
            Some(checker_username),
        )?;
        tx.execute(
            "UPDATE fund_approval_requests
             SET status = 'approved', checker_user_id = ?1, checker_username = ?2, checker_note = ?3, decided_at = ?4, updated_at = ?4, version = version + 1
             WHERE id = ?5",
            params![checker_user_id, checker_username, note, now, request_id],
        )?;
        return Ok(Some(tx_no));
    }

    if req_type == "interest_run" {
        let payload: serde_json::Value = serde_json::from_str(&payload_json)
            .map_err(|_| AppError::Database("ข้อมูลคำขอดอกเบี้ยไม่ถูกต้อง".into()))?;
        let run_id = payload["run_id"]
            .as_i64()
            .ok_or_else(|| AppError::Database("ไม่พบรหัสรอบคำนวณดอกเบี้ย".into()))?;
        let jv_no = super::fund_interest_cmd::execute_interest_run_posting_tx(
            tx,
            run_id,
            checker_username,
            idempotency_key,
        )?;
        tx.execute(
            "UPDATE fund_approval_requests
             SET status = 'approved', checker_user_id = ?1, checker_username = ?2, checker_note = ?3, decided_at = ?4, updated_at = ?4, version = version + 1
             WHERE id = ?5",
            params![checker_user_id, checker_username, note, now, request_id],
        )?;
        return Ok(Some(jv_no));
    }

    if req_type == "tx_reversal" {
        let payload: serde_json::Value = serde_json::from_str(&payload_json)
            .map_err(|_| AppError::Database("ข้อมูลคำขอกลับรายการไม่ถูกต้อง".into()))?;
        let rep_id = payload["repayment_id"]
            .as_i64()
            .ok_or_else(|| AppError::Database("ไม่พบรหัสรายการรับชำระที่ขอกลับ".into()))?;
        let rsn = payload["reason"].as_str().unwrap_or("กลับรายการตามคำขอ");
        let jv_no = super::fund_repayment_cmd::execute_repayment_reversal_tx(
            tx,
            rep_id,
            rsn,
            checker_username,
            idempotency_key,
        )?;
        tx.execute(
            "UPDATE fund_approval_requests
             SET status = 'approved', checker_user_id = ?1, checker_username = ?2, checker_note = ?3, decided_at = ?4, updated_at = ?4, version = version + 1
             WHERE id = ?5",
            params![checker_user_id, checker_username, note, now, request_id],
        )?;
        return Ok(Some(jv_no));
    }

    if req_type != "capital_withdrawal" {
        return Err(AppError::Validation("ประเภทคำขอนี้จะรองรับในเฟสถัดไป".into()));
    }

    let payload: serde_json::Value = serde_json::from_str(&payload_json)
        .map_err(|_| AppError::Database("ข้อมูลคำขออนุมัติไม่ถูกต้อง".into()))?;
    let cash_account_id = payload["cash_account_id"]
        .as_i64()
        .ok_or_else(|| AppError::Database("ไม่พบรหัสบัญชีเงินสด/ธนาคารในคำขอ".into()))?;
    let tx_date = payload["tx_date"]
        .as_str()
        .ok_or_else(|| AppError::Database("ไม่พบวันที่ทำรายการในคำขอ".into()))?;

    let reserve = evaluate_fund_liquidity(tx, fund_id, amount_satang)?;
    if !reserve.is_sufficient {
        return Err(AppError::Validation(
            "เงินสำรองสภาพคล่องไม่เพียงพอสำหรับการอนุมัติลดทุน".into(),
        ));
    }

    let (acct_type, cur_bal): (String, i64) = tx.query_row(
        "SELECT account_type, balance_satang FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
        params![cash_account_id, fund_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if cur_bal < amount_satang {
        return Err(AppError::Validation("ยอดเงินในบัญชีที่เลือกไม่เพียงพอสำหรับการลดทุน".into()));
    }

    let spec = build_capital_withdrawal_journal(
        acct_type == "bank",
        amount_satang,
        format!("ลด/ถอนทุนกองทุนตามคำขอ {}", req_no),
    )?;
    let (_eid, entry_no) = post_journal_entry(
        tx,
        fund_id,
        tx_date,
        "capital_withdrawal",
        &req_no,
        idempotency_key,
        checker_username,
        None,
        &spec,
    )?;

    tx.execute(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
        params![amount_satang, now, cash_account_id],
    )?;
    tx.execute(
        "UPDATE fund_approval_requests
         SET status = 'approved', checker_user_id = ?1, checker_username = ?2, checker_note = ?3, decided_at = ?4, updated_at = ?4, version = version + 1
         WHERE id = ?5",
        params![checker_user_id, checker_username, note, now, request_id],
    )?;
    write_audit_log(
        tx,
        checker_username,
        "FUND_CAPITAL_WITHDRAWAL_APPROVED",
        "fund_approval_requests",
        &req_no,
        Some("{\"status\":\"pending\"}"),
        Some(&format!("{{\"status\":\"approved\",\"entry_no\":\"{}\"}}", entry_no)),
    )?;
    Ok(Some(entry_no))
}

#[tauri::command]
pub fn decide_fund_approval_request(
    state: State<'_, AppState>,
    input: DecideApprovalInput,
) -> AppResult<Option<String>> {
    let note = input.note.unwrap_or_default().trim().to_string();
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.approvals.act")?;
    require_fund_access_by_query(
        &conn,
        &user,
        "SELECT fund_id FROM fund_approval_requests WHERE id = ?1",
        input.request_id,
    )?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "decide_fund_approval_request",
        &user.username,
        |tx| {
            execute_capital_withdrawal_approval(
                tx,
                input.request_id,
                user.id,
                &user.username,
                input.approve,
                &note,
                &input.idempotency_key,
            )
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_connection;

    fn setup_db() -> (Connection, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("village_fund_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_file = dir.join("test_fund.db");
        let conn = open_connection(&db_file).unwrap();
        (conn, dir)
    }

    #[test]
    fn phase_f2_migrations_roles_double_entry_and_maker_checker_work() {
        let (mut conn, logs_dir) = setup_db();

        // All 6 system fund roles seeded
        let fund_roles: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM roles WHERE code IN ('fund_admin','fund_manager','fund_treasurer','fund_officer','fund_committee','fund_auditor')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fund_roles, 6);

        // Create two users for Maker-Checker testing
        let role_id: i64 = conn
            .query_row("SELECT id FROM roles WHERE code = 'super_admin'", [], |r| r.get(0))
            .unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, created_at, updated_at)
             VALUES ('u1', 'maker', 'hash', 'Maker User', ?1, 1, ?2, ?2)",
            params![role_id, now],
        )
        .unwrap();
        let maker_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, created_at, updated_at)
             VALUES ('u2', 'checker', 'hash', 'Checker User', ?1, 1, ?2, ?2)",
            params![role_id, now],
        )
        .unwrap();
        let checker_id = conn.last_insert_rowid();

        // Create fund + default cash account
        let fund_id = with_transaction(&mut conn, &logs_dir, "test", "maker", |tx| {
            tx.execute(
                "INSERT INTO fund_entities (uuid, code, name, fiscal_start_month, fiscal_start_day, reserve_policy_type, reserve_policy_value, created_at, updated_at)
                 VALUES ('f1', 'F01', 'กองทุนออมทรัพย์ทดสอบ', 1, 1, 'fixed_amount', 200000, ?1, ?1)",
                params![now],
            )?;
            let fid = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, is_active, created_at, updated_at)
                 VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 0, 1, ?2, ?2)",
                params![fid, now],
            )?;
            Ok(fid)
        })
        .unwrap();

        let cash_id: i64 = conn
            .query_row("SELECT id FROM fund_cash_accounts WHERE fund_id = ?1", params![fund_id], |r| r.get(0))
            .unwrap();

        // Inject capital 10,000 THB with idempotency key
        with_transaction(&mut conn, &logs_dir, "inj", "maker", |tx| {
            let spec = build_capital_injection_journal(false, false, 1_000_000, "ทุนตั้งต้น").unwrap();
            post_journal_entry(tx, fund_id, "2026-01-01", "capital_injection", "1", "IDEMP-INJ-1", "maker", None, &spec)?;
            tx.execute("UPDATE fund_cash_accounts SET balance_satang = balance_satang + 1000000 WHERE id = ?1", params![cash_id])?;
            Ok(())
        })
        .unwrap();

        // Duplicate idempotency key MUST fail
        let dup_res = with_transaction(&mut conn, &logs_dir, "inj_dup", "maker", |tx| {
            let spec = build_capital_injection_journal(false, false, 1_000_000, "ทุนซ้ำ").unwrap();
            post_journal_entry(tx, fund_id, "2026-01-01", "capital_injection", "1", "IDEMP-INJ-1", "maker", None, &spec)
        });
        assert!(dup_res.is_err());

        // Create capital withdrawal approval request (3,000 THB -> leaves 7,000 >= 2,000 reserve)
        let req_id: i64 = with_transaction(&mut conn, &logs_dir, "req", "maker", |tx| {
            tx.execute(
                "INSERT INTO fund_approval_requests (uuid, fund_id, request_no, request_type, entity_type, entity_id, amount_satang, payload_json, reason, status, maker_user_id, maker_username, created_at, updated_at)
                 VALUES ('r1', ?1, 'FAR-1', 'capital_withdrawal', 'fund_cash_accounts', ?2, 300000, ?3, 'ลดทุนตามมติ', 'pending', ?4, 'maker', ?5, ?5)",
                params![fund_id, cash_id.to_string(), format!("{{\"cash_account_id\":{},\"tx_date\":\"2026-01-02\"}}", cash_id), maker_id, now],
            )?;
            Ok(tx.last_insert_rowid())
        })
        .unwrap();

        // Maker approving own request MUST fail (Maker != Checker)
        let self_app = with_transaction(&mut conn, &logs_dir, "app_self", "maker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, maker_id, "maker", true, "อนุมัติเอง", "IDEMP-WD-1")
        });
        assert!(self_app.is_err());

        // Distinct checker succeeds
        let ok_app = with_transaction(&mut conn, &logs_dir, "app_ok", "checker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, checker_id, "checker", true, "อนุมัติตามมติ", "IDEMP-WD-1")
        });
        assert!(ok_app.is_ok());

        let bal_after: i64 = conn
            .query_row("SELECT balance_satang FROM fund_cash_accounts WHERE id = ?1", params![cash_id], |r| r.get(0))
            .unwrap();
        assert_eq!(bal_after, 700_000); // 7,000 THB

        // Assert global double-entry balance (SUM(debit) == SUM(credit))
        let (sum_dr, sum_cr): (i64, i64) = conn
            .query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(sum_dr, sum_cr);
        assert_eq!(sum_dr, 1_300_000);
    }

    #[test]
    fn phase_pf10_per_fund_rbac_scope_enforced() {
        let (conn, _logs_dir) = setup_db();
        let now = Utc::now().to_rfc3339();
        let role_id: i64 = conn
            .query_row("SELECT id FROM roles WHERE code = 'fund_officer'", [], |r| r.get(0))
            .unwrap();

        conn.execute(
            "INSERT INTO fund_entities (uuid, code, name, created_at, updated_at) VALUES ('ff1', 'F01', 'กองทุน 1', ?1, ?1)",
            params![now],
        )
        .unwrap();
        let f1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO fund_entities (uuid, code, name, created_at, updated_at) VALUES ('ff2', 'F02', 'กองทุน 2', ?1, ?1)",
            params![now],
        )
        .unwrap();
        let f2 = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, fund_access_mode, created_at, updated_at)
             VALUES ('uu1', 'officer_f1', 'hash', 'Officer F1', ?1, 1, 'selected', ?2, ?2)",
            params![role_id, now],
        )
        .unwrap();
        let u_sel = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO user_fund_access (user_id, fund_id) VALUES (?1, ?2)",
            params![u_sel, f1],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, fund_access_mode, created_at, updated_at)
             VALUES ('uu2', 'officer_all', 'hash', 'Officer All', ?1, 1, 'all', ?2, ?2)",
            params![role_id, now],
        )
        .unwrap();
        let u_all = conn.last_insert_rowid();

        let mk_user = |id: i64, is_super: bool| village_core::auth::SessionUser {
            id,
            uuid: format!("u-{id}"),
            username: "t".into(),
            full_name: "T".into(),
            role_id,
            role_code: "fund_officer".into(),
            role_name: "Officer".into(),
            is_super_admin: is_super,
            must_change_password: false,
            permissions: vec!["fund.view".into()],
        };

        // Selected user can access F1, MUST be forbidden from F2
        assert!(require_fund_access(&conn, &mk_user(u_sel, false), f1).is_ok());
        assert!(require_fund_access(&conn, &mk_user(u_sel, false), f2).is_err());

        // 'all' mode user accesses both F1 & F2
        assert!(require_fund_access(&conn, &mk_user(u_all, false), f1).is_ok());
        assert!(require_fund_access(&conn, &mk_user(u_all, false), f2).is_ok());

        // super_admin always accesses all funds
        assert!(require_fund_access(&conn, &mk_user(u_sel, true), f2).is_ok());
    }
}
