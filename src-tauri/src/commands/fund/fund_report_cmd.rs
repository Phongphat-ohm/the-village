use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    build_operating_expense_journal, classify_aging, require_non_negative_satang,
    require_positive_satang, AgingBucket,
};
use village_core::validation::{require_trimmed, validate_iso_date};

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{post_journal_entry, require_fund_access};

#[derive(Debug, Clone, Serialize)]
pub struct TrialBalanceRowDto {
    pub account_code: String,
    pub account_name: String,
    pub debit_satang: i64,
    pub credit_satang: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgingSummaryDto {
    pub current_satang: i64,
    pub days_1_30_satang: i64,
    pub days_31_60_satang: i64,
    pub days_61_90_satang: i64,
    pub over_90_satang: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundFinancialSummaryDto {
    pub fund_id: i64,
    pub active_members: i64,
    pub total_cash_bank_satang: i64,
    pub total_deposits_satang: i64,
    pub total_loans_outstanding_satang: i64,
    pub total_income_satang: i64,
    pub total_expense_satang: i64,
    pub net_surplus_satang: i64,
    pub trial_balance_debit_satang: i64,
    pub trial_balance_credit_satang: i64,
    pub trial_balance: Vec<TrialBalanceRowDto>,
    pub aging: AgingSummaryDto,
}

#[derive(Debug, Deserialize)]
pub struct OperatingExpenseInput {
    pub fund_id: i64,
    pub cash_account_id: i64,
    pub expense_date: String,
    pub category: String,
    pub description: String,
    pub amount_satang: i64,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OperatingExpenseDto {
    pub id: i64,
    pub expense_no: String,
    pub expense_date: String,
    pub category: String,
    pub description: String,
    pub cash_account_name: String,
    pub amount_satang: i64,
    pub created_by: String,
}

#[derive(Debug, Deserialize)]
pub struct ReconciliationInput {
    pub fund_id: i64,
    pub cash_account_id: i64,
    pub reconcile_date: String,
    pub counted_balance_satang: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReconciliationDto {
    pub id: i64,
    pub cash_account_name: String,
    pub reconcile_date: String,
    pub ledger_balance_satang: i64,
    pub counted_balance_satang: i64,
    pub variance_satang: i64,
    pub note: String,
    pub created_by: String,
}

pub fn query_financial_summary(conn: &Connection, fund_id: i64) -> AppResult<FundFinancialSummaryDto> {
    let active_members: i64 = conn.query_row(
        "SELECT COUNT(*) FROM fund_members WHERE fund_id = ?1 AND status = 'active'",
        params![fund_id],
        |r| r.get(0),
    )?;
    let total_cash_bank_satang: i64 = conn.query_row(
        "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_cash_accounts WHERE fund_id = ?1 AND is_active = 1",
        params![fund_id],
        |r| r.get(0),
    )?;
    let total_deposits_satang: i64 = conn.query_row(
        "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_deposit_accounts WHERE fund_id = ?1 AND status != 'closed'",
        params![fund_id],
        |r| r.get(0),
    )?;
    let total_loans_outstanding_satang: i64 = conn.query_row(
        "SELECT COALESCE(SUM(outstanding_principal_satang), 0) FROM fund_loan_contracts WHERE fund_id = ?1 AND status IN ('active', 'overdue', 'defaulted')",
        params![fund_id],
        |r| r.get(0),
    )?;

    let mut stmt = conn.prepare(
        "SELECT l.account_code, l.account_name,
                COALESCE(SUM(l.debit_satang), 0), COALESCE(SUM(l.credit_satang), 0)
         FROM fund_journal_lines l
         JOIN fund_journal_entries e ON e.id = l.journal_entry_id
         WHERE e.fund_id = ?1
         GROUP BY l.account_code, l.account_name
         ORDER BY l.account_code ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(TrialBalanceRowDto {
            account_code: r.get(0)?,
            account_name: r.get(1)?,
            debit_satang: r.get(2)?,
            credit_satang: r.get(3)?,
        })
    })?;

    let mut trial_balance = Vec::new();
    let mut tb_dr = 0i64;
    let mut tb_cr = 0i64;
    let mut income = 0i64;
    let mut expense = 0i64;
    for row in rows {
        let r = row?;
        tb_dr += r.debit_satang;
        tb_cr += r.credit_satang;
        if r.account_code.starts_with('4') {
            income += r.credit_satang - r.debit_satang;
        } else if r.account_code.starts_with('5') {
            expense += r.debit_satang - r.credit_satang;
        }
        trial_balance.push(r);
    }

    // Aging breakdown as of today
    let today = Utc::now().date_naive();
    let mut aging = AgingSummaryDto {
        current_satang: 0,
        days_1_30_satang: 0,
        days_31_60_satang: 0,
        days_61_90_satang: 0,
        over_90_satang: 0,
    };
    let mut c_stmt = conn.prepare(
        "SELECT c.id, c.outstanding_principal_satang FROM fund_loan_contracts c
         WHERE c.fund_id = ?1 AND c.status IN ('active', 'overdue', 'defaulted')",
    )?;
    let open_contracts: Vec<(i64, i64)> = c_stmt
        .query_map(params![fund_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .filter_map(Result::ok)
        .collect();
    for (cid, out_prin) in open_contracts {
        let earliest: Option<String> = conn
            .query_row(
                "SELECT due_date FROM fund_loan_schedules
                 WHERE contract_id = ?1 AND status IN ('upcoming', 'partial')
                 ORDER BY due_date ASC LIMIT 1",
                params![cid],
                |r| r.get(0),
            )
            .ok();
        let earliest_dt = earliest.and_then(|s| NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok());
        let (_dpd, bucket, _st) = classify_aging(earliest_dt, today, 5, 90);
        match bucket {
            AgingBucket::Current => aging.current_satang += out_prin,
            AgingBucket::Days1To30 => aging.days_1_30_satang += out_prin,
            AgingBucket::Days31To60 => aging.days_31_60_satang += out_prin,
            AgingBucket::Days61To90 => aging.days_61_90_satang += out_prin,
            AgingBucket::Over90 => aging.over_90_satang += out_prin,
        }
    }

    Ok(FundFinancialSummaryDto {
        fund_id,
        active_members,
        total_cash_bank_satang,
        total_deposits_satang,
        total_loans_outstanding_satang,
        total_income_satang: income,
        total_expense_satang: expense,
        net_surplus_satang: income - expense,
        trial_balance_debit_satang: tb_dr,
        trial_balance_credit_satang: tb_cr,
        trial_balance,
        aging,
    })
}

#[tauri::command]
pub fn get_fund_financial_summary(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<FundFinancialSummaryDto> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.reports.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    query_financial_summary(&conn, fund_id)
}

#[tauri::command]
pub fn record_fund_operating_expense(
    state: State<'_, AppState>,
    input: OperatingExpenseInput,
) -> AppResult<String> {
    require_positive_satang(input.amount_satang, "ยอดค่าใช้จ่าย")?;
    validate_iso_date(&input.expense_date, "วันที่จ่าย")?;
    let category = require_trimmed(&input.category, "หมวดค่าใช้จ่าย")?;
    let desc = require_trimmed(&input.description, "รายละเอียดค่าใช้จ่าย")?;

    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.accounting.reconcile")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_fund_operating_expense",
        &user.username,
        |tx| {
            let (acct_type, cur_bal, is_active): (String, i64, i64) = tx.query_row(
                "SELECT account_type, balance_satang, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![input.cash_account_id, input.fund_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if is_active == 0 {
                return Err(AppError::Validation("บัญชีเงินสด/ธนาคารถูกปิดใช้งาน".into()));
            }
            if cur_bal < input.amount_satang {
                return Err(AppError::Validation("ยอดเงินในบัญชีไม่เพียงพอสำหรับจ่ายค่าใช้จ่าย".into()));
            }

            let exp_no = next_running_code(tx, "EXP", true, 4)?;
            let spec = build_operating_expense_journal(
                acct_type == "bank",
                input.amount_satang,
                format!("ค่าใช้จ่าย {}: {}", category, desc),
            )?;
            let (jv_id, _) = post_journal_entry(
                tx,
                input.fund_id,
                &input.expense_date,
                "operating_expense",
                &exp_no,
                &input.idempotency_key,
                &user.username,
                None,
                &spec,
            )?;

            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_operating_expenses (
                    uuid, fund_id, expense_no, expense_date, category, description,
                    cash_account_id, amount_satang, journal_entry_id, idempotency_key, created_by, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
                params![
                    Uuid::now_v7().to_string(), input.fund_id, exp_no, input.expense_date,
                    category, desc, input.cash_account_id, input.amount_satang, jv_id,
                    input.idempotency_key, user.username, now
                ],
            )?;
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![input.amount_satang, now, input.cash_account_id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "FUND_EXPENSE_RECORD",
                "fund_operating_expenses",
                &exp_no,
                None,
                Some(&format!("{{\"amount_satang\":{}}}", input.amount_satang)),
            )?;
            Ok(exp_no)
        },
    )
}

#[tauri::command]
pub fn list_fund_operating_expenses(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<OperatingExpenseDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.reports.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT e.id, e.expense_no, e.expense_date, e.category, e.description, c.name, e.amount_satang, e.created_by
         FROM fund_operating_expenses e
         JOIN fund_cash_accounts c ON c.id = e.cash_account_id
         WHERE e.fund_id = ?1 ORDER BY e.id DESC LIMIT 200",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(OperatingExpenseDto {
            id: r.get(0)?,
            expense_no: r.get(1)?,
            expense_date: r.get(2)?,
            category: r.get(3)?,
            description: r.get(4)?,
            cash_account_name: r.get(5)?,
            amount_satang: r.get(6)?,
            created_by: r.get(7)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn record_fund_reconciliation(
    state: State<'_, AppState>,
    input: ReconciliationInput,
) -> AppResult<i64> {
    validate_iso_date(&input.reconcile_date, "วันที่ตรวจนับ")?;
    require_non_negative_satang(input.counted_balance_satang, "ยอดตรวจนับจริง")?;
    let note = input.note.unwrap_or_default().trim().to_string();

    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.accounting.reconcile")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_fund_reconciliation",
        &user.username,
        |tx| {
            let ledger_bal: i64 = tx.query_row(
                "SELECT balance_satang FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![input.cash_account_id, input.fund_id],
                |r| r.get(0),
            )?;
            let variance = input.counted_balance_satang - ledger_bal;
            if variance != 0 && note.is_empty() {
                return Err(AppError::Validation(
                    "พบผลต่างระหว่างยอดตรวจนับจริงกับยอดในระบบ กรุณาระบุหมายเหตุอธิบายสาเหตุ".into(),
                ));
            }
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_reconciliations (
                    uuid, fund_id, cash_account_id, reconcile_date, ledger_balance_satang,
                    counted_balance_satang, variance_satang, note, created_by, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
                params![
                    Uuid::now_v7().to_string(), input.fund_id, input.cash_account_id,
                    input.reconcile_date, ledger_bal, input.counted_balance_satang,
                    variance, note, user.username, now
                ],
            )?;
            let rid = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "FUND_RECONCILE",
                "fund_reconciliations",
                &rid.to_string(),
                None,
                Some(&format!("{{\"variance_satang\":{}}}", variance)),
            )?;
            Ok(rid)
        },
    )
}

#[tauri::command]
pub fn list_fund_reconciliations(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<ReconciliationDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.reports.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, c.name, r.reconcile_date, r.ledger_balance_satang, r.counted_balance_satang,
                r.variance_satang, r.note, r.created_by
         FROM fund_reconciliations r
         JOIN fund_cash_accounts c ON c.id = r.cash_account_id
         WHERE r.fund_id = ?1 ORDER BY r.id DESC LIMIT 200",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(ReconciliationDto {
            id: r.get(0)?,
            cash_account_name: r.get(1)?,
            reconcile_date: r.get(2)?,
            ledger_balance_satang: r.get(3)?,
            counted_balance_satang: r.get(4)?,
            variance_satang: r.get(5)?,
            note: r.get(6)?,
            created_by: r.get(7)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_connection;
    use village_core::fund::build_capital_injection_journal;

    #[test]
    fn phase_f8_trial_balance_and_expense_work() {
        let dir = std::env::temp_dir().join(format!("village_fund_rpt_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = open_connection(&dir.join("test.db")).unwrap();
        let now = Utc::now().to_rfc3339();

        conn.execute("INSERT INTO fund_entities (uuid, code, name, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน', ?1, ?1)", params![now]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 1000000, ?2, ?2)", params![fid, now]).unwrap();

        with_transaction(&mut conn, &dir, "inj", "admin", |tx| {
            let s = build_capital_injection_journal(false, false, 1_000_000, "ทุนตั้งต้น").unwrap();
            post_journal_entry(tx, fid, "2026-01-01", "capital_injection", "1", "RPT-1", "admin", None, &s)
        }).unwrap();
        with_transaction(&mut conn, &dir, "exp", "admin", |tx| {
            let s = build_operating_expense_journal(false, 25_000, "ค่าเอกสาร").unwrap();
            post_journal_entry(tx, fid, "2026-01-02", "operating_expense", "1", "RPT-2", "admin", None, &s)
        }).unwrap();

        let sum = query_financial_summary(&conn, fid).unwrap();
        assert_eq!(sum.trial_balance_debit_satang, sum.trial_balance_credit_satang);
        assert_eq!(sum.total_expense_satang, 25_000);
        assert_eq!(sum.net_surplus_satang, -25_000);
    }
}
