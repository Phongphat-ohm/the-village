use chrono::Utc;
use rusqlite::{params, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    build_deposit_journal, build_withdrawal_journal, require_non_negative_satang,
    require_positive_satang, validate_withdrawal, WithdrawalCheckInput,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{
    ensure_open_accounting_period, post_journal_entry, require_fund_access,
    require_fund_access_by_query,
};

#[derive(Debug, Clone, Serialize)]
pub struct FundDepositProductDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub archetype: String,
    pub min_opening_satang: i64,
    pub min_balance_satang: i64,
    pub max_withdrawals_per_month: Option<i64>,
    pub lock_days: i64,
    pub interest_basis: String,
    pub posting_cycle: String,
    pub wht_rate_bps: i64,
    pub dormant_after_days: i64,
    pub current_rate_bps: i64,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct FundDepositProductInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub archetype: String,
    pub min_opening_satang: i64,
    pub min_balance_satang: i64,
    pub max_withdrawals_per_month: Option<i64>,
    pub lock_days: i64,
    pub interest_basis: String,
    pub posting_cycle: String,
    pub wht_rate_bps: i64,
    pub dormant_after_days: i64,
    pub initial_rate_bps: i64,
    pub rate_effective_date: String,
}

#[derive(Debug, Deserialize)]
pub struct AddDepositRateInput {
    pub product_id: i64,
    pub annual_rate_bps: i64,
    pub effective_date: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundDepositAccountDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub member_id: i64,
    pub member_no: String,
    pub member_name: String,
    pub product_id: i64,
    pub product_code: String,
    pub product_name: String,
    pub account_no: String,
    pub balance_satang: i64,
    pub status: String,
    pub opened_date: String,
    pub last_activity_date: String,
    pub closed_date: Option<String>,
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
    pub note: Option<String>,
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
    pub note: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WithdrawOutcomeDto {
    pub posted: bool,
    pub requires_approval: bool,
    pub reference_no: String,
    pub balance_after_satang: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundDepositTxDto {
    pub id: i64,
    pub account_id: i64,
    pub account_no: String,
    pub member_name: String,
    pub tx_no: String,
    pub tx_date: String,
    pub tx_type: String,
    pub channel: String,
    pub amount_satang: i64,
    pub balance_after_satang: i64,
    pub reference_note: String,
    pub created_by: String,
    pub approved_by: Option<String>,
    pub created_at: String,
}

#[tauri::command]
pub fn list_fund_deposit_products(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundDepositProductDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT p.id, p.uuid, p.fund_id, p.code, p.name, p.archetype,
                p.min_opening_satang, p.min_balance_satang, p.max_withdrawals_per_month,
                p.lock_days, p.interest_basis, p.posting_cycle, p.wht_rate_bps,
                p.dormant_after_days,
                COALESCE((SELECT r.annual_rate_bps FROM fund_deposit_rate_history r
                          WHERE r.product_id = p.id ORDER BY r.effective_date DESC LIMIT 1), 0),
                p.is_active, p.created_at
         FROM fund_deposit_products p
         WHERE p.fund_id = ?1
         ORDER BY p.is_active DESC, p.code ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundDepositProductDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            code: r.get(3)?,
            name: r.get(4)?,
            archetype: r.get(5)?,
            min_opening_satang: r.get(6)?,
            min_balance_satang: r.get(7)?,
            max_withdrawals_per_month: r.get(8)?,
            lock_days: r.get(9)?,
            interest_basis: r.get(10)?,
            posting_cycle: r.get(11)?,
            wht_rate_bps: r.get(12)?,
            dormant_after_days: r.get(13)?,
            current_rate_bps: r.get(14)?,
            is_active: r.get::<_, i64>(15)? != 0,
            created_at: r.get(16)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn create_fund_deposit_product(
    state: State<'_, AppState>,
    input: FundDepositProductInput,
) -> AppResult<i64> {
    let code = normalize_upper_code(&input.code, "รหัสประเภทบัญชี")?;
    let name = require_trimmed(&input.name, "ชื่อประเภทบัญชี")?;
    if !["savings", "special_commitment"].contains(&input.archetype.as_str()) {
        return Err(AppError::Validation("รูปแบบผลิตภัณฑ์เงินฝากไม่ถูกต้อง".into()));
    }
    if !["actual_365", "actual_actual"].contains(&input.interest_basis.as_str()) {
        return Err(AppError::Validation("ฐานคำนวณดอกเบี้ยไม่ถูกต้อง".into()));
    }
    if !["monthly", "semi_annual", "annual"].contains(&input.posting_cycle.as_str()) {
        return Err(AppError::Validation("รอบการจ่ายดอกเบี้ยไม่ถูกต้อง".into()));
    }
    require_non_negative_satang(input.min_opening_satang, "ยอดเปิดบัญชีขั้นต่ำ")?;
    require_non_negative_satang(input.min_balance_satang, "ยอดคงเหลือขั้นต่ำ")?;
    if input.initial_rate_bps < 0 {
        return Err(AppError::Validation("อัตราดอกเบี้ยต้องไม่ติดลบ".into()));
    }
    validate_iso_date(&input.rate_effective_date, "วันที่มีผลบังคับใช้อัตราดอกเบี้ย")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.products.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_fund_deposit_product",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_deposit_products (
                    uuid, fund_id, code, name, archetype, min_opening_satang, min_balance_satang,
                    max_withdrawals_per_month, lock_days, interest_basis, posting_cycle,
                    wht_rate_bps, dormant_after_days, is_active, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 1, ?14, ?14)",
                params![
                    Uuid::now_v7().to_string(),
                    input.fund_id,
                    code,
                    name,
                    input.archetype,
                    input.min_opening_satang,
                    input.min_balance_satang,
                    input.max_withdrawals_per_month,
                    input.lock_days,
                    input.interest_basis,
                    input.posting_cycle,
                    input.wht_rate_bps,
                    input.dormant_after_days,
                    now
                ],
            )
            .map_err(|_| AppError::Conflict(format!("รหัสประเภทบัญชี '{}' ซ้ำในกองทุนนี้", code)))?;
            let product_id = tx.last_insert_rowid();

            tx.execute(
                "INSERT INTO fund_deposit_rate_history (
                    uuid, product_id, annual_rate_bps, effective_date, note, created_by, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, 'อัตราเริ่มต้น', ?5, ?6, ?6)",
                params![
                    Uuid::now_v7().to_string(),
                    product_id,
                    input.initial_rate_bps,
                    input.rate_effective_date,
                    user.username,
                    now
                ],
            )?;

            write_audit_log(
                tx,
                &user.username,
                "FUND_DEPOSIT_PRODUCT_CREATE",
                "fund_deposit_products",
                &product_id.to_string(),
                None,
                Some(&format!("{{\"code\":\"{}\",\"rate_bps\":{}}}", code, input.initial_rate_bps)),
            )?;
            Ok(product_id)
        },
    )
}

#[tauri::command]
pub fn add_fund_deposit_rate(state: State<'_, AppState>, input: AddDepositRateInput) -> AppResult<()> {
    if input.annual_rate_bps < 0 {
        return Err(AppError::Validation("อัตราดอกเบี้ยต้องไม่ติดลบ".into()));
    }
    validate_iso_date(&input.effective_date, "วันที่มีผลบังคับใช้")?;
    let note = input.note.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.products.manage")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_deposit_products WHERE id = ?1", input.product_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "add_fund_deposit_rate",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_deposit_rate_history (
                    uuid, product_id, annual_rate_bps, effective_date, note, created_by, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![
                    Uuid::now_v7().to_string(),
                    input.product_id,
                    input.annual_rate_bps,
                    input.effective_date,
                    note,
                    user.username,
                    now
                ],
            )
            .map_err(|_| AppError::Conflict("มีอัตราดอกเบี้ยสำหรับวันที่มีผลนี้อยู่แล้ว".into()))?;
            write_audit_log(
                tx,
                &user.username,
                "FUND_DEPOSIT_RATE_ADD",
                "fund_deposit_rate_history",
                &input.product_id.to_string(),
                None,
                Some(&format!("{{\"effective_date\":\"{}\",\"rate_bps\":{}}}", input.effective_date, input.annual_rate_bps)),
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn list_fund_deposit_accounts(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundDepositAccountDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT da.id, da.uuid, da.fund_id, da.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name,
                da.product_id, p.code, p.name, da.account_no, da.balance_satang,
                da.status, da.opened_date, da.last_activity_date, da.closed_date
         FROM fund_deposit_accounts da
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.id = fm.resident_id
         JOIN fund_deposit_products p ON p.id = da.product_id
         WHERE da.fund_id = ?1
         ORDER BY da.account_no DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundDepositAccountDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            member_id: r.get(3)?,
            member_no: r.get(4)?,
            member_name: r.get(5)?,
            product_id: r.get(6)?,
            product_code: r.get(7)?,
            product_name: r.get(8)?,
            account_no: r.get(9)?,
            balance_satang: r.get(10)?,
            status: r.get(11)?,
            opened_date: r.get(12)?,
            last_activity_date: r.get(13)?,
            closed_date: r.get(14)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn list_fund_deposit_transactions(
    state: State<'_, AppState>,
    fund_id: i64,
    account_id: Option<i64>,
) -> AppResult<Vec<FundDepositTxDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let sql = if account_id.is_some() {
        "SELECT t.id, t.account_id, da.account_no, r.title_name || r.first_name || ' ' || r.last_name,
                t.tx_no, t.tx_date, t.tx_type, t.channel, t.amount_satang, t.balance_after_satang,
                t.reference_note, t.created_by, t.approved_by, t.created_at
         FROM fund_deposit_transactions t
         JOIN fund_deposit_accounts da ON da.id = t.account_id
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.id = fm.resident_id
         WHERE t.fund_id = ?1 AND t.account_id = ?2
         ORDER BY t.id DESC LIMIT 200"
    } else {
        "SELECT t.id, t.account_id, da.account_no, r.title_name || r.first_name || ' ' || r.last_name,
                t.tx_no, t.tx_date, t.tx_type, t.channel, t.amount_satang, t.balance_after_satang,
                t.reference_note, t.created_by, t.approved_by, t.created_at
         FROM fund_deposit_transactions t
         JOIN fund_deposit_accounts da ON da.id = t.account_id
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.id = fm.resident_id
         WHERE t.fund_id = ?1
         ORDER BY t.id DESC LIMIT 200"
    };
    let mut stmt = conn.prepare(sql)?;
    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<FundDepositTxDto> {
        Ok(FundDepositTxDto {
            id: r.get(0)?,
            account_id: r.get(1)?,
            account_no: r.get(2)?,
            member_name: r.get(3)?,
            tx_no: r.get(4)?,
            tx_date: r.get(5)?,
            tx_type: r.get(6)?,
            channel: r.get(7)?,
            amount_satang: r.get(8)?,
            balance_after_satang: r.get(9)?,
            reference_note: r.get(10)?,
            created_by: r.get(11)?,
            approved_by: r.get(12)?,
            created_at: r.get(13)?,
        })
    };
    let mut list = Vec::new();
    if let Some(aid) = account_id {
        let rows = stmt.query_map(params![fund_id, aid], map_row)?;
        for row in rows {
            list.push(row?);
        }
    } else {
        let rows = stmt.query_map(params![fund_id], map_row)?;
        for row in rows {
            list.push(row?);
        }
    }
    Ok(list)
}

pub fn post_deposit_tx_inner(
    tx: &Transaction<'_>,
    fund_id: i64,
    account_id: i64,
    cash_account_id: i64,
    amount_satang: i64,
    tx_date: &str,
    note: &str,
    idempotency_key: &str,
    actor_username: &str,
    approved_by: Option<&str>,
) -> AppResult<(String, i64)> {
    require_positive_satang(amount_satang, "ยอดฝากเงิน")?;
    validate_iso_date(tx_date, "วันที่ฝากเงิน")?;

    let (status, cur_bal, account_no): (String, i64, String) = tx.query_row(
        "SELECT status, balance_satang, account_no FROM fund_deposit_accounts WHERE id = ?1 AND fund_id = ?2",
        params![account_id, fund_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if status != "open" {
        return Err(AppError::Validation(format!(
            "ไม่สามารถฝากเงินเข้าบัญชีในสถานะ '{}' ได้",
            status
        )));
    }
    let (acct_type, cash_active): (String, i64) = tx.query_row(
        "SELECT account_type, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
        params![cash_account_id, fund_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if cash_active == 0 {
        return Err(AppError::Validation("บัญชีรับเงินสด/ธนาคารถูกปิดใช้งาน".into()));
    }

    let spec = build_deposit_journal(
        acct_type == "bank",
        amount_satang,
        format!("รับฝากเงินเข้าบัญชี {} {}", account_no, note).trim().to_string(),
    )?;
    let (jv_id, _jv_no) = post_journal_entry(
        tx,
        fund_id,
        tx_date,
        "deposit",
        &account_no,
        idempotency_key,
        actor_username,
        None,
        &spec,
    )?;

    let tx_no = next_running_code(tx, "DEP", true, 4)?;
    let new_bal = cur_bal + amount_satang;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_deposit_transactions (
            uuid, fund_id, account_id, tx_no, tx_date, tx_type, channel, cash_account_id,
            amount_satang, balance_after_satang, reference_note, idempotency_key,
            journal_entry_id, created_by, approved_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'deposit', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
        params![
            Uuid::now_v7().to_string(),
            fund_id,
            account_id,
            tx_no,
            tx_date,
            acct_type,
            cash_account_id,
            amount_satang,
            new_bal,
            note,
            idempotency_key,
            jv_id,
            actor_username,
            approved_by,
            now
        ],
    )?;
    tx.execute(
        "UPDATE fund_deposit_accounts SET balance_satang = ?1, last_activity_date = ?2, updated_at = ?3, version = version + 1 WHERE id = ?4",
        params![new_bal, tx_date, now, account_id],
    )?;
    tx.execute(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang + ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
        params![amount_satang, now, cash_account_id],
    )?;
    write_audit_log(
        tx,
        actor_username,
        "FUND_DEPOSIT",
        "fund_deposit_accounts",
        &account_no,
        Some(&format!("{{\"balance_satang\":{}}}", cur_bal)),
        Some(&format!("{{\"tx_no\":\"{}\",\"balance_satang\":{}}}", tx_no, new_bal)),
    )?;
    Ok((tx_no, new_bal))
}

pub fn post_withdrawal_tx_inner(
    tx: &Transaction<'_>,
    fund_id: i64,
    account_id: i64,
    cash_account_id: i64,
    amount_satang: i64,
    tx_date: &str,
    is_closure: bool,
    note: &str,
    idempotency_key: &str,
    actor_username: &str,
    approved_by: Option<&str>,
) -> AppResult<(String, i64)> {
    let (status, cur_bal, account_no, opened_date, min_bal, lock_days, max_w_month): (
        String,
        i64,
        String,
        String,
        i64,
        i64,
        Option<i64>,
    ) = tx.query_row(
        "SELECT da.status, da.balance_satang, da.account_no, da.opened_date,
                p.min_balance_satang, p.lock_days, p.max_withdrawals_per_month
         FROM fund_deposit_accounts da
         JOIN fund_deposit_products p ON p.id = da.product_id
         WHERE da.id = ?1 AND da.fund_id = ?2",
        params![account_id, fund_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
    )?;

    let ym = &tx_date[..7];
    let withdrawals_this_month: u32 = tx.query_row(
        "SELECT COUNT(*) FROM fund_deposit_transactions
         WHERE account_id = ?1 AND tx_type = 'withdrawal' AND substr(tx_date, 1, 7) = ?2",
        params![account_id, ym],
        |r| r.get::<_, i64>(0),
    )? as u32;

    let open_dt = chrono::NaiveDate::parse_from_str(&opened_date, "%Y-%m-%d")
        .map_err(|_| AppError::Database("วันที่เปิดบัญชีไม่ถูกต้อง".into()))?;
    let tx_dt = chrono::NaiveDate::parse_from_str(tx_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่ทำรายการไม่ถูกต้อง".into()))?;

    let check = validate_withdrawal(&WithdrawalCheckInput {
        account_status: status,
        current_balance_satang: cur_bal,
        withdraw_amount_satang: amount_satang,
        min_balance_satang: min_bal,
        is_closure,
        opened_date: open_dt,
        transaction_date: tx_dt,
        lock_days: lock_days.max(0) as u32,
        max_withdrawals_per_month: max_w_month.map(|v| v.max(0) as u32),
        withdrawals_this_month,
        approval_threshold_satang: i64::MAX,
    })?;

    let (acct_type, cash_bal, cash_active): (String, i64, i64) = tx.query_row(
        "SELECT account_type, balance_satang, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
        params![cash_account_id, fund_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if cash_active == 0 {
        return Err(AppError::Validation("บัญชีเงินสด/ธนาคารถูกปิดใช้งาน".into()));
    }
    if cash_bal < amount_satang {
        return Err(AppError::Validation(
            "ยอดเงินสด/บัญชีธนาคารของกองทุนไม่เพียงพอสำหรับการจ่ายถอน".into(),
        ));
    }

    let spec = build_withdrawal_journal(
        acct_type == "bank",
        amount_satang,
        format!(
            "{}บัญชี {} {}",
            if is_closure { "ปิด" } else { "ถอนเงินจาก" },
            account_no,
            note
        )
        .trim()
        .to_string(),
    )?;
    let (jv_id, _jv_no) = post_journal_entry(
        tx,
        fund_id,
        tx_date,
        if is_closure { "deposit_closure" } else { "withdrawal" },
        &account_no,
        idempotency_key,
        actor_username,
        None,
        &spec,
    )?;

    let tx_no = next_running_code(tx, "WDR", true, 4)?;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_deposit_transactions (
            uuid, fund_id, account_id, tx_no, tx_date, tx_type, channel, cash_account_id,
            amount_satang, balance_after_satang, reference_note, idempotency_key,
            journal_entry_id, created_by, approved_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'withdrawal', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
        params![
            Uuid::now_v7().to_string(),
            fund_id,
            account_id,
            tx_no,
            tx_date,
            acct_type,
            cash_account_id,
            amount_satang,
            check.balance_after_satang,
            note,
            idempotency_key,
            jv_id,
            actor_username,
            approved_by,
            now
        ],
    )?;
    if is_closure {
        tx.execute(
            "UPDATE fund_deposit_accounts SET balance_satang = 0, status = 'closed', closed_date = ?1, last_activity_date = ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
            params![tx_date, now, account_id],
        )?;
    } else {
        tx.execute(
            "UPDATE fund_deposit_accounts SET balance_satang = ?1, last_activity_date = ?2, updated_at = ?3, version = version + 1 WHERE id = ?4",
            params![check.balance_after_satang, tx_date, now, account_id],
        )?;
    }
    tx.execute(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
        params![amount_satang, now, cash_account_id],
    )?;
    write_audit_log(
        tx,
        actor_username,
        if is_closure { "FUND_DEPOSIT_CLOSE" } else { "FUND_WITHDRAWAL" },
        "fund_deposit_accounts",
        &account_no,
        Some(&format!("{{\"balance_satang\":{}}}", cur_bal)),
        Some(&format!("{{\"tx_no\":\"{}\",\"balance_satang\":{}}}", tx_no, check.balance_after_satang)),
    )?;
    Ok((tx_no, check.balance_after_satang))
}

#[tauri::command]
pub fn open_fund_deposit_account(
    state: State<'_, AppState>,
    input: OpenDepositAccountInput,
) -> AppResult<String> {
    validate_iso_date(&input.opened_date, "วันที่เปิดบัญชี")?;
    require_non_negative_satang(input.opening_amount_satang, "ยอดฝากเปิดบัญชี")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.transact")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "open_fund_deposit_account",
        &user.username,
        |tx| {
            let mem_status: String = tx.query_row(
                "SELECT status FROM fund_members WHERE id = ?1 AND fund_id = ?2",
                params![input.member_id, input.fund_id],
                |r| r.get(0),
            )?;
            if mem_status != "active" {
                return Err(AppError::Validation("ไม่สามารถเปิดบัญชีให้สมาชิกที่ไม่ได้อยู่ในสถานะปกติได้".into()));
            }
            let min_opening: i64 = tx.query_row(
                "SELECT min_opening_satang FROM fund_deposit_products WHERE id = ?1 AND fund_id = ?2 AND is_active = 1",
                params![input.product_id, input.fund_id],
                |r| r.get(0),
            )?;
            if input.opening_amount_satang < min_opening {
                return Err(AppError::Validation(format!(
                    "ยอดฝากเปิดบัญชีต้องไม่ต่ำกว่า {:.2} บาท",
                    (min_opening as f64) / 100.0
                )));
            }

            let account_no = next_running_code(tx, "ACC", false, 6)?;
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_deposit_accounts (
                    uuid, fund_id, member_id, product_id, account_no, balance_satang,
                    status, opened_date, last_activity_date, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 'open', ?6, ?6, ?7, ?7)",
                params![
                    Uuid::now_v7().to_string(),
                    input.fund_id,
                    input.member_id,
                    input.product_id,
                    account_no,
                    input.opened_date,
                    now
                ],
            )?;
            let account_id = tx.last_insert_rowid();

            if input.opening_amount_satang > 0 {
                let cash_id = input.cash_account_id.ok_or_else(|| {
                    AppError::Validation("กรุณาเลือกบัญชีเงินสด/ธนาคารสำหรับยอดฝากเปิดบัญชี".into())
                })?;
                let idemp = input
                    .idempotency_key
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| AppError::Validation("ต้องระบุ Idempotency Key".into()))?;
                post_deposit_tx_inner(
                    tx,
                    input.fund_id,
                    account_id,
                    cash_id,
                    input.opening_amount_satang,
                    &input.opened_date,
                    "(เปิดบัญชี)",
                    idemp,
                    &user.username,
                    None,
                )?;
            }

            Ok(account_no)
        },
    )
}

#[tauri::command]
pub fn deposit_to_fund_account(
    state: State<'_, AppState>,
    input: DepositTxInput,
) -> AppResult<String> {
    let note = input.note.unwrap_or_default().trim().to_string();
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.transact")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "deposit_to_fund_account",
        &user.username,
        |tx| {
            let (tx_no, _) = post_deposit_tx_inner(
                tx,
                input.fund_id,
                input.account_id,
                input.cash_account_id,
                input.amount_satang,
                &input.tx_date,
                &note,
                &input.idempotency_key,
                &user.username,
                None,
            )?;
            Ok(tx_no)
        },
    )
}

#[tauri::command]
pub fn withdraw_from_fund_account(
    state: State<'_, AppState>,
    input: WithdrawTxInput,
) -> AppResult<WithdrawOutcomeDto> {
    let note = input.note.unwrap_or_default().trim().to_string();
    validate_iso_date(&input.tx_date, "วันที่ถอนเงิน")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.transact")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "withdraw_from_fund_account",
        &user.username,
        |tx| {
            ensure_open_accounting_period(tx, input.fund_id, &input.tx_date)?;
            let threshold: i64 = tx.query_row(
                "SELECT withdrawal_approval_threshold_satang FROM fund_entities WHERE id = ?1",
                params![input.fund_id],
                |r| r.get(0),
            )?;
            let (status, cur_bal, opened_date, min_bal, lock_days, max_w_month): (
                String,
                i64,
                String,
                i64,
                i64,
                Option<i64>,
            ) = tx.query_row(
                "SELECT da.status, da.balance_satang, da.opened_date,
                        p.min_balance_satang, p.lock_days, p.max_withdrawals_per_month
                 FROM fund_deposit_accounts da
                 JOIN fund_deposit_products p ON p.id = da.product_id
                 WHERE da.id = ?1 AND da.fund_id = ?2",
                params![input.account_id, input.fund_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )?;
            let ym = &input.tx_date[..7];
            let withdrawals_this_month: u32 = tx.query_row(
                "SELECT COUNT(*) FROM fund_deposit_transactions
                 WHERE account_id = ?1 AND tx_type = 'withdrawal' AND substr(tx_date, 1, 7) = ?2",
                params![input.account_id, ym],
                |r| r.get::<_, i64>(0),
            )? as u32;
            let open_dt = chrono::NaiveDate::parse_from_str(&opened_date, "%Y-%m-%d")
                .map_err(|_| AppError::Database("วันที่เปิดบัญชีไม่ถูกต้อง".into()))?;
            let tx_dt = chrono::NaiveDate::parse_from_str(&input.tx_date, "%Y-%m-%d")
                .map_err(|_| AppError::Validation("วันที่ทำรายการไม่ถูกต้อง".into()))?;

            let check = validate_withdrawal(&WithdrawalCheckInput {
                account_status: status,
                current_balance_satang: cur_bal,
                withdraw_amount_satang: input.amount_satang,
                min_balance_satang: min_bal,
                is_closure: input.is_closure,
                opened_date: open_dt,
                transaction_date: tx_dt,
                lock_days: lock_days.max(0) as u32,
                max_withdrawals_per_month: max_w_month.map(|v| v.max(0) as u32),
                withdrawals_this_month,
                approval_threshold_satang: threshold,
            })?;

            if check.requires_maker_checker {
                let req_no = next_running_code(tx, "FAR", true, 4)?;
                let req_type = if input.is_closure {
                    "deposit_closure"
                } else {
                    "deposit_withdrawal"
                };
                let payload = serde_json::json!({
                    "account_id": input.account_id,
                    "cash_account_id": input.cash_account_id,
                    "amount_satang": input.amount_satang,
                    "tx_date": input.tx_date,
                    "is_closure": input.is_closure,
                    "note": note,
                })
                .to_string();
                let now = Utc::now().to_rfc3339();
                tx.execute(
                    "INSERT INTO fund_approval_requests (
                        uuid, fund_id, request_no, request_type, entity_type, entity_id,
                        amount_satang, payload_json, reason, status, maker_user_id, maker_username, created_at, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, 'fund_deposit_accounts', ?5, ?6, ?7, ?8, 'pending', ?9, ?10, ?11, ?11)",
                    params![
                        Uuid::now_v7().to_string(),
                        input.fund_id,
                        req_no,
                        req_type,
                        input.account_id.to_string(),
                        input.amount_satang,
                        payload,
                        if note.is_empty() {
                            if input.is_closure { "ขอปิดบัญชีเงินฝาก" } else { "ขอถอนเงินเกินเพดาน" }
                        } else {
                            &note
                        },
                        user.id,
                        user.username,
                        now
                    ],
                )?;
                return Ok(WithdrawOutcomeDto {
                    posted: false,
                    requires_approval: true,
                    reference_no: req_no,
                    balance_after_satang: check.balance_after_satang,
                });
            }

            let (tx_no, new_bal) = post_withdrawal_tx_inner(
                tx,
                input.fund_id,
                input.account_id,
                input.cash_account_id,
                input.amount_satang,
                &input.tx_date,
                input.is_closure,
                &note,
                &input.idempotency_key,
                &user.username,
                None,
            )?;
            Ok(WithdrawOutcomeDto {
                posted: true,
                requires_approval: false,
                reference_no: tx_no,
                balance_after_satang: new_bal,
            })
        },
    )
}

#[tauri::command]
pub fn set_fund_deposit_dormant(
    state: State<'_, AppState>,
    account_id: i64,
    dormant: bool,
) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.transact")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_deposit_accounts WHERE id = ?1", account_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "set_fund_deposit_dormant",
        &user.username,
        |tx| {
            let new_status = if dormant { "dormant" } else { "open" };
            let now = Utc::now().to_rfc3339();
            let affected = tx.execute(
                "UPDATE fund_deposit_accounts SET status = ?1, updated_at = ?2, version = version + 1
                 WHERE id = ?3 AND status != 'closed'",
                params![new_status, now, account_id],
            )?;
            if affected == 0 {
                return Err(AppError::InvalidOperation("ไม่พบบัญชีหรือบัญชีถูกปิดไปแล้ว".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                "FUND_DEPOSIT_STATUS",
                "fund_deposit_accounts",
                &account_id.to_string(),
                None,
                Some(&format!("{{\"status\":\"{}\"}}", new_status)),
            )?;
            Ok(())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_connection;

    #[test]
    fn phase_f4_deposit_withdraw_min_balance_and_idempotency_work() {
        let dir = std::env::temp_dir().join(format!("village_fund_dep_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = open_connection(&dir.join("test.db")).unwrap();
        let now = Utc::now().to_rfc3339();

        conn.execute("INSERT INTO zones (uuid, code, name, created_at, updated_at) VALUES ('z1', 'Z1', 'คุ้ม 1', ?1, ?1)", params![now]).unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute("INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, created_at, updated_at) VALUES ('h1', 'HH-1', '1/1', ?1, 'owned', ?2, ?2)", params![zid, now]).unwrap();
        let hid = conn.last_insert_rowid();
        conn.execute("INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, relation_to_head, status, created_at, updated_at) VALUES ('r1', 'RES-1', ?1, 'นาย', 'ทดสอบ', 'เงินฝาก', 'male', 'head', 'active', ?2, ?2)", params![hid, now]).unwrap();
        let rid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_entities (uuid, code, name, withdrawal_approval_threshold_satang, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน', 200000, ?1, ?1)", params![now]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 0, ?2, ?2)", params![fid, now]).unwrap();
        let cid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, status, created_at, updated_at) VALUES ('m1', ?1, ?2, 'FM-0001', '2026-01-01', 'active', ?3, ?3)", params![fid, rid, now]).unwrap();
        let mid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_deposit_products (uuid, fund_id, code, name, archetype, min_opening_satang, min_balance_satang, max_withdrawals_per_month, lock_days, created_at, updated_at) VALUES ('dp1', ?1, 'SAV', 'ออมทรัพย์', 'savings', 10000, 5000, 1, 0, ?2, ?2)", params![fid, now]).unwrap();
        let pid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_deposit_accounts (uuid, fund_id, member_id, product_id, account_no, balance_satang, status, opened_date, last_activity_date, created_at, updated_at) VALUES ('da1', ?1, ?2, ?3, 'ACC-000001', 0, 'open', '2026-01-01', '2026-01-01', ?4, ?4)", params![fid, mid, pid, now]).unwrap();
        let aid = conn.last_insert_rowid();

        // Deposit 1,000 THB
        with_transaction(&mut conn, &dir, "dep1", "officer", |tx| {
            post_deposit_tx_inner(tx, fid, aid, cid, 100_000, "2026-01-02", "ฝากครั้งแรก", "DEP-K1", "officer", None)
        }).unwrap();

        // Duplicate idempotency MUST fail
        assert!(with_transaction(&mut conn, &dir, "dep1_dup", "officer", |tx| {
            post_deposit_tx_inner(tx, fid, aid, cid, 100_000, "2026-01-02", "ซ้ำ", "DEP-K1", "officer", None)
        }).is_err());

        // Withdraw 980 THB leaving 20 THB (< 50 THB min balance) MUST fail
        assert!(with_transaction(&mut conn, &dir, "wdr_min", "officer", |tx| {
            post_withdrawal_tx_inner(tx, fid, aid, cid, 98_000, "2026-01-03", false, "", "WDR-K1", "officer", None)
        }).is_err());

        // Valid withdraw 500 THB -> leaves 500 THB
        with_transaction(&mut conn, &dir, "wdr_ok", "officer", |tx| {
            post_withdrawal_tx_inner(tx, fid, aid, cid, 50_000, "2026-01-03", false, "ถอนใช้จ่าย", "WDR-K2", "officer", None)
        }).unwrap();

        // Second withdrawal in same month exceeds max_withdrawals_per_month=1 MUST fail
        assert!(with_transaction(&mut conn, &dir, "wdr_cap", "officer", |tx| {
            post_withdrawal_tx_inner(tx, fid, aid, cid, 10_000, "2026-01-05", false, "", "WDR-K3", "officer", None)
        }).is_err());

        // Global double entry balanced
        let (dr, cr): (i64, i64) = conn.query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(dr, cr);
        assert_eq!(dr, 150_000);
    }
}
