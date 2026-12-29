use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    build_deposit_interest_journal, calculate_daily_deposit_interest, DepositBalanceChange,
    DepositRateEffective, InterestBasis,
};
use village_core::validation::validate_iso_date;

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{ensure_open_accounting_period, post_journal_entry, require_fund_access};

#[derive(Debug, Deserialize)]
pub struct InterestRunRequestInput {
    pub fund_id: i64,
    pub product_id: i64,
    pub period_start: String,
    pub period_end: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InterestAccountBreakdown {
    pub account_id: i64,
    pub account_no: String,
    pub member_name: String,
    pub gross_satang: i64,
    pub wht_satang: i64,
    pub net_satang: i64,
    pub segments_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct InterestPreviewDto {
    pub product_id: i64,
    pub product_name: String,
    pub period_start: String,
    pub period_end: String,
    pub accounts_count: usize,
    pub total_gross_satang: i64,
    pub total_wht_satang: i64,
    pub total_net_satang: i64,
    pub accounts: Vec<InterestAccountBreakdown>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InterestRunDto {
    pub id: i64,
    pub fund_id: i64,
    pub product_id: i64,
    pub product_code: String,
    pub product_name: String,
    pub period_start: String,
    pub period_end: String,
    pub total_gross_satang: i64,
    pub total_wht_satang: i64,
    pub total_net_satang: i64,
    pub accounts_count: i64,
    pub status: String,
    pub created_by: String,
    pub approved_by: Option<String>,
    pub created_at: String,
}

pub fn compute_product_interest_preview(
    conn: &Connection,
    fund_id: i64,
    product_id: i64,
    period_start_str: &str,
    period_end_str: &str,
) -> AppResult<InterestPreviewDto> {
    validate_iso_date(period_start_str, "วันที่เริ่มต้นรอบคำนวณดอกเบี้ย")?;
    validate_iso_date(period_end_str, "วันที่สิ้นสุดรอบคำนวณดอกเบี้ย")?;
    let p_start = NaiveDate::parse_from_str(period_start_str, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่เริ่มต้นไม่ถูกต้อง".into()))?;
    let p_end = NaiveDate::parse_from_str(period_end_str, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่สิ้นสุดไม่ถูกต้อง".into()))?;
    if p_end < p_start {
        return Err(AppError::Validation("วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น".into()));
    }

    let (product_name, basis_str, wht_rate_bps): (String, String, i64) = conn
        .query_row(
            "SELECT name, interest_basis, wht_rate_bps FROM fund_deposit_products WHERE id = ?1 AND fund_id = ?2",
            params![product_id, fund_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| AppError::NotFound("ไม่พบประเภทบัญชีเงินฝาก".into()))?;

    let basis = if basis_str == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };

    let mut rate_stmt = conn.prepare(
        "SELECT effective_date, annual_rate_bps FROM fund_deposit_rate_history WHERE product_id = ?1 ORDER BY effective_date ASC",
    )?;
    let rate_rows = rate_stmt.query_map(params![product_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    let mut rates = Vec::new();
    for row in rate_rows {
        let (eff_str, bps) = row?;
        let eff_dt = NaiveDate::parse_from_str(&eff_str, "%Y-%m-%d")
            .map_err(|_| AppError::Database("วันที่มีผลอัตราดอกเบี้ยไม่ถูกต้อง".into()))?;
        rates.push(DepositRateEffective {
            effective_date: eff_dt,
            annual_rate_bps: bps,
        });
    }

    let mut acc_stmt = conn.prepare(
        "SELECT da.id, da.account_no, r.title_name || r.first_name || ' ' || r.last_name
         FROM fund_deposit_accounts da
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN residents r ON r.id = fm.resident_id
         WHERE da.fund_id = ?1 AND da.product_id = ?2 AND da.status != 'closed'
         ORDER BY da.account_no ASC",
    )?;
    let acc_rows = acc_stmt.query_map(params![fund_id, product_id], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
    })?;

    let mut total_gross = 0i64;
    let mut total_wht = 0i64;
    let mut total_net = 0i64;
    let mut accounts = Vec::new();

    for acc in acc_rows {
        let (acc_id, acc_no, member_name) = acc?;

        let opening_balance: i64 = conn
            .query_row(
                "SELECT balance_after_satang FROM fund_deposit_transactions
                 WHERE account_id = ?1 AND tx_date < ?2
                 ORDER BY tx_date DESC, id DESC LIMIT 1",
                params![acc_id, period_start_str],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let mut tx_stmt = conn.prepare(
            "SELECT tx_date, balance_after_satang FROM fund_deposit_transactions
             WHERE account_id = ?1 AND tx_date >= ?2 AND tx_date <= ?3
             ORDER BY tx_date ASC, id ASC",
        )?;
        let tx_rows = tx_stmt.query_map(params![acc_id, period_start_str, period_end_str], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?;
        let mut changes = Vec::new();
        for t in tx_rows {
            let (dt_str, bal_after) = t?;
            let dt = NaiveDate::parse_from_str(&dt_str, "%Y-%m-%d")
                .map_err(|_| AppError::Database("วันที่ธุรกรรมไม่ถูกต้อง".into()))?;
            changes.push(DepositBalanceChange {
                date: dt,
                balance_after_satang: bal_after,
            });
        }

        let res = calculate_daily_deposit_interest(
            p_start,
            p_end,
            opening_balance,
            &changes,
            &rates,
            basis,
            wht_rate_bps,
        )?;

        total_gross += res.gross_satang;
        total_wht += res.wht_satang;
        total_net += res.net_satang;

        accounts.push(InterestAccountBreakdown {
            account_id: acc_id,
            account_no: acc_no,
            member_name,
            gross_satang: res.gross_satang,
            wht_satang: res.wht_satang,
            net_satang: res.net_satang,
            segments_count: res.segments.len(),
        });
    }

    Ok(InterestPreviewDto {
        product_id,
        product_name,
        period_start: period_start_str.to_string(),
        period_end: period_end_str.to_string(),
        accounts_count: accounts.len(),
        total_gross_satang: total_gross,
        total_wht_satang: total_wht,
        total_net_satang: total_net,
        accounts,
    })
}

#[tauri::command]
pub fn preview_fund_deposit_interest(
    state: State<'_, AppState>,
    input: InterestRunRequestInput,
) -> AppResult<InterestPreviewDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.interest.run")?;
    require_fund_access(&conn, &user, input.fund_id)?;
    compute_product_interest_preview(
        &conn,
        input.fund_id,
        input.product_id,
        &input.period_start,
        &input.period_end,
    )
}

#[tauri::command]
pub fn list_fund_deposit_interest_runs(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<InterestRunDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, r.fund_id, r.product_id, p.code, p.name, r.period_start, r.period_end,
                r.total_gross_satang, r.total_wht_satang, r.total_net_satang,
                r.accounts_count, r.status, r.created_by, r.approved_by, r.created_at
         FROM fund_deposit_interest_runs r
         JOIN fund_deposit_products p ON p.id = r.product_id
         WHERE r.fund_id = ?1
         ORDER BY r.id DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(InterestRunDto {
            id: r.get(0)?,
            fund_id: r.get(1)?,
            product_id: r.get(2)?,
            product_code: r.get(3)?,
            product_name: r.get(4)?,
            period_start: r.get(5)?,
            period_end: r.get(6)?,
            total_gross_satang: r.get(7)?,
            total_wht_satang: r.get(8)?,
            total_net_satang: r.get(9)?,
            accounts_count: r.get(10)?,
            status: r.get(11)?,
            created_by: r.get(12)?,
            approved_by: r.get(13)?,
            created_at: r.get(14)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn create_interest_run_request_tx(
    tx: &Transaction<'_>,
    input: &InterestRunRequestInput,
    maker_user_id: i64,
    maker_username: &str,
) -> AppResult<String> {
    ensure_open_accounting_period(tx, input.fund_id, &input.period_end)?;
    let preview = compute_product_interest_preview(
        tx,
        input.fund_id,
        input.product_id,
        &input.period_start,
        &input.period_end,
    )?;
    if preview.total_net_satang <= 0 {
        return Err(AppError::Validation(
            "ยอดดอกเบี้ยสุทธิในรอบนี้เป็น 0.00 บาท ไม่มีรายการที่ต้องจ่าย".into(),
        ));
    }

    let dup: i64 = tx.query_row(
        "SELECT COUNT(*) FROM fund_deposit_interest_runs
         WHERE product_id = ?1 AND period_start = ?2 AND period_end = ?3 AND status != 'rejected'",
        params![input.product_id, input.period_start, input.period_end],
        |r| r.get(0),
    )?;
    if dup > 0 {
        return Err(AppError::Conflict(
            "มีการคำนวณหรือจ่ายดอกเบี้ยสำหรับประเภทบัญชีและช่วงวันที่นี้ไปแล้ว".into(),
        ));
    }

    let breakdown_json = serde_json::to_string(&preview.accounts)
        .map_err(|e| AppError::Database(e.to_string()))?;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_deposit_interest_runs (
            uuid, fund_id, product_id, period_start, period_end,
            total_gross_satang, total_wht_satang, total_net_satang,
            accounts_count, breakdown_json, status, created_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, ?12, ?12)",
        params![
            Uuid::now_v7().to_string(),
            input.fund_id,
            input.product_id,
            input.period_start,
            input.period_end,
            preview.total_gross_satang,
            preview.total_wht_satang,
            preview.total_net_satang,
            preview.accounts_count as i64,
            breakdown_json,
            maker_username,
            now
        ],
    )?;
    let run_id = tx.last_insert_rowid();

    let req_no = next_running_code(tx, "FAR", true, 4)?;
    let payload = serde_json::json!({ "run_id": run_id }).to_string();
    let reason = input
        .note
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            format!(
                "จ่ายดอกเบี้ยเงินฝาก {} ({} – {})",
                preview.product_name, input.period_start, input.period_end
            )
        });

    tx.execute(
        "INSERT INTO fund_approval_requests (
            uuid, fund_id, request_no, request_type, entity_type, entity_id,
            amount_satang, payload_json, reason, status, maker_user_id, maker_username, created_at, updated_at
        ) VALUES (?1, ?2, ?3, 'interest_run', 'fund_deposit_interest_runs', ?4, ?5, ?6, ?7, 'pending', ?8, ?9, ?10, ?10)",
        params![
            Uuid::now_v7().to_string(),
            input.fund_id,
            req_no,
            run_id.to_string(),
            preview.total_net_satang,
            payload,
            reason,
            maker_user_id,
            maker_username,
            now
        ],
    )?;
    write_audit_log(
        tx,
        maker_username,
        "FUND_INTEREST_RUN_REQUEST",
        "fund_deposit_interest_runs",
        &run_id.to_string(),
        None,
        Some(&format!("{{\"request_no\":\"{}\",\"net_satang\":{}}}", req_no, preview.total_net_satang)),
    )?;
    Ok(req_no)
}

#[tauri::command]
pub fn request_fund_deposit_interest_run(
    state: State<'_, AppState>,
    input: InterestRunRequestInput,
) -> AppResult<String> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.deposits.interest.run")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "request_fund_deposit_interest_run",
        &user.username,
        |tx| create_interest_run_request_tx(tx, &input, user.id, &user.username),
    )
}

/// Execute an approved Maker-Checker deposit interest run atomically (`Dr 5010 / Cr 2010`).
pub fn execute_interest_run_posting_tx(
    tx: &Transaction<'_>,
    run_id: i64,
    checker_username: &str,
    idempotency_key: &str,
) -> AppResult<String> {
    let (fund_id, period_end, total_net, breakdown_json, status): (
        i64,
        String,
        i64,
        String,
        String,
    ) = tx.query_row(
        "SELECT fund_id, period_end, total_net_satang, breakdown_json, status
         FROM fund_deposit_interest_runs WHERE id = ?1",
        params![run_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;
    if status != "pending" {
        return Err(AppError::InvalidOperation("รอบจ่ายดอกเบี้ยนี้ถูกดำเนินการไปแล้ว".into()));
    }

    let items: Vec<InterestAccountBreakdown> = serde_json::from_str(&breakdown_json)
        .map_err(|_| AppError::Database("ข้อมูลรายละเอียดดอกเบี้ยไม่ถูกต้อง".into()))?;

    let spec = build_deposit_interest_journal(
        total_net,
        format!("จ่ายดอกเบี้ยเงินฝากประจำงวดถึงวันที่ {} (Run #{})", period_end, run_id),
    )?;
    let (jv_id, jv_no) = post_journal_entry(
        tx,
        fund_id,
        &period_end,
        "deposit_interest_run",
        &run_id.to_string(),
        idempotency_key,
        checker_username,
        None,
        &spec,
    )?;

    let now = Utc::now().to_rfc3339();
    for item in items {
        if item.net_satang <= 0 {
            continue;
        }
        let cur_bal: i64 = tx.query_row(
            "SELECT balance_satang FROM fund_deposit_accounts WHERE id = ?1",
            params![item.account_id],
            |r| r.get(0),
        )?;
        let new_bal = cur_bal + item.net_satang;
        let tx_no = next_running_code(tx, "INT", true, 4)?;
        let item_key = format!("{}-ACC-{}", idempotency_key, item.account_id);
        tx.execute(
            "INSERT INTO fund_deposit_transactions (
                uuid, fund_id, account_id, tx_no, tx_date, tx_type, channel,
                amount_satang, balance_after_satang, reference_note, idempotency_key,
                journal_entry_id, created_by, approved_by, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 'interest', 'system', ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?12, ?12)",
            params![
                Uuid::now_v7().to_string(),
                fund_id,
                item.account_id,
                tx_no,
                period_end,
                item.net_satang,
                new_bal,
                format!("ดอกเบี้ยเงินฝาก Run #{}", run_id),
                item_key,
                jv_id,
                checker_username,
                now
            ],
        )?;
        tx.execute(
            "UPDATE fund_deposit_accounts
             SET balance_satang = ?1, last_interest_date = ?2, updated_at = ?3, version = version + 1
             WHERE id = ?4",
            params![new_bal, period_end, now, item.account_id],
        )?;
    }

    tx.execute(
        "UPDATE fund_deposit_interest_runs
         SET status = 'posted', approved_by = ?1, updated_at = ?2, version = version + 1
         WHERE id = ?3",
        params![checker_username, now, run_id],
    )?;
    write_audit_log(
        tx,
        checker_username,
        "FUND_INTEREST_RUN_POSTED",
        "fund_deposit_interest_runs",
        &run_id.to_string(),
        Some("{\"status\":\"pending\"}"),
        Some(&format!("{{\"status\":\"posted\",\"entry_no\":\"{}\"}}", jv_no)),
    )?;
    Ok(jv_no)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fund::fund_admin_cmd::execute_capital_withdrawal_approval;
    use crate::commands::fund::fund_deposit_cmd::post_deposit_tx_inner;
    use crate::db::open_connection;

    #[test]
    fn phase_f5_interest_preview_duplicate_block_and_maker_checker_posting() {
        let dir = std::env::temp_dir().join(format!("village_fund_int_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = open_connection(&dir.join("test.db")).unwrap();
        let now = Utc::now().to_rfc3339();

        let role_id: i64 = conn.query_row("SELECT id FROM roles WHERE code = 'super_admin'", [], |r| r.get(0)).unwrap();
        conn.execute("INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, created_at, updated_at) VALUES ('u1', 'maker', 'h', 'M', ?1, 1, ?2, ?2)", params![role_id, now]).unwrap();
        let maker_id = conn.last_insert_rowid();
        conn.execute("INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, created_at, updated_at) VALUES ('u2', 'checker', 'h', 'C', ?1, 1, ?2, ?2)", params![role_id, now]).unwrap();
        let checker_id = conn.last_insert_rowid();

        conn.execute("INSERT INTO zones (uuid, code, name, created_at, updated_at) VALUES ('z1', 'Z1', 'คุ้ม 1', ?1, ?1)", params![now]).unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute("INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, created_at, updated_at) VALUES ('h1', 'HH-1', '1/1', ?1, 'owned', ?2, ?2)", params![zid, now]).unwrap();
        let hid = conn.last_insert_rowid();
        conn.execute("INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, relation_to_head, status, created_at, updated_at) VALUES ('r1', 'RES-1', ?1, 'นาย', 'ทดสอบ', 'ดอกเบี้ย', 'male', 'head', 'active', ?2, ?2)", params![hid, now]).unwrap();
        let rid = conn.last_insert_rowid();

        conn.execute("INSERT INTO fund_entities (uuid, code, name, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน', ?1, ?1)", params![now]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 0, ?2, ?2)", params![fid, now]).unwrap();
        let cid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, status, created_at, updated_at) VALUES ('m1', ?1, ?2, 'FM-0001', '2025-01-01', 'active', ?3, ?3)", params![fid, rid, now]).unwrap();
        let mid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_deposit_products (uuid, fund_id, code, name, archetype, interest_basis, wht_rate_bps, created_at, updated_at) VALUES ('dp1', ?1, 'SAV', 'ออมทรัพย์', 'savings', 'actual_365', 0, ?2, ?2)", params![fid, now]).unwrap();
        let pid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_deposit_rate_history (uuid, product_id, annual_rate_bps, effective_date, created_by, created_at, updated_at) VALUES ('rh1', ?1, 365, '2025-01-01', 'maker', ?2, ?2)", params![pid, now]).unwrap();
        conn.execute("INSERT INTO fund_deposit_accounts (uuid, fund_id, member_id, product_id, account_no, balance_satang, status, opened_date, last_activity_date, created_at, updated_at) VALUES ('da1', ?1, ?2, ?3, 'ACC-1', 0, 'open', '2025-01-01', '2025-01-01', ?4, ?4)", params![fid, mid, pid, now]).unwrap();
        let aid = conn.last_insert_rowid();

        // Deposit 10,000 THB on 2025-01-01 -> @ 3.65% = 1.00 THB/day -> Jan 1..10 = 10.00 THB (1,000 satang)
        with_transaction(&mut conn, &dir, "dep", "maker", |tx| {
            post_deposit_tx_inner(tx, fid, aid, cid, 1_000_000, "2025-01-01", "", "D1", "maker", None)
        }).unwrap();

        let prev = compute_product_interest_preview(&conn, fid, pid, "2025-01-01", "2025-01-10").unwrap();
        assert_eq!(prev.total_net_satang, 1_000);

        let inp = InterestRunRequestInput {
            fund_id: fid,
            product_id: pid,
            period_start: "2025-01-01".into(),
            period_end: "2025-01-10".into(),
            note: None,
        };
        with_transaction(&mut conn, &dir, "req", "maker", |tx| {
            create_interest_run_request_tx(tx, &inp, maker_id, "maker")
        }).unwrap();

        // Duplicate run for same period MUST fail
        assert!(with_transaction(&mut conn, &dir, "dup", "maker", |tx| {
            create_interest_run_request_tx(tx, &inp, maker_id, "maker")
        }).is_err());

        let req_id: i64 = conn.query_row("SELECT id FROM fund_approval_requests LIMIT 1", [], |r| r.get(0)).unwrap();

        // Maker cannot self-approve
        assert!(with_transaction(&mut conn, &dir, "self", "maker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, maker_id, "maker", true, "", "INT-POST-1")
        }).is_err());

        // Distinct checker approves and posts Dr 5010 / Cr 2010
        assert!(with_transaction(&mut conn, &dir, "ok", "checker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, checker_id, "checker", true, "อนุมัติ", "INT-POST-1")
        }).is_ok());

        let bal: i64 = conn.query_row("SELECT balance_satang FROM fund_deposit_accounts WHERE id = ?1", params![aid], |r| r.get(0)).unwrap();
        assert_eq!(bal, 1_001_000); // 10,010.00 THB exact!

        let (dr, cr): (i64, i64) = conn.query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(dr, cr);
    }
}
