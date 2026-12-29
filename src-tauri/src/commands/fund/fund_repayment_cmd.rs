use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    allocate_repayment, build_loan_repayment_journal, build_reversal_entry,
    calculate_early_settlement, calculate_late_penalty, classify_aging, AccountCode,
    EarlySettlementInput, EarlySettlementQuote, InstallmentStatus, InterestBasis,
    LoanContractStatus, LoanInterestMethod, LoanScheduleRow, PenaltyType, RepaymentAllocationInput,
};
use village_core::validation::{require_trimmed, validate_iso_date};

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{
    ensure_open_accounting_period, post_journal_entry, require_fund_access,
    require_fund_access_by_query,
};

#[derive(Debug, Deserialize)]
pub struct LoanRepaymentInput {
    pub contract_id: i64,
    pub payment_date: String,
    pub channel: String, // "cash" | "bank" | "deposit_account"
    pub cash_account_id: Option<i64>,
    pub source_deposit_account_id: Option<i64>,
    pub amount_satang: i64,
    pub note: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoanRepaymentDto {
    pub id: i64,
    pub contract_id: i64,
    pub receipt_no: String,
    pub payment_date: String,
    pub payment_type: String,
    pub channel: String,
    pub total_paid_satang: i64,
    pub alloc_penalty_satang: i64,
    pub alloc_interest_satang: i64,
    pub alloc_principal_satang: i64,
    pub alloc_advance_satang: i64,
    pub is_reversed: bool,
    pub created_by: String,
    pub approved_by: Option<String>,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgingRefreshSummaryDto {
    pub checked_count: i64,
    pub active_count: i64,
    pub overdue_count: i64,
    pub defaulted_count: i64,
}

fn load_schedule_rows(conn: &Connection, contract_id: i64) -> AppResult<Vec<LoanScheduleRow>> {
    let mut stmt = conn.prepare(
        "SELECT installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
         FROM fund_loan_schedules WHERE contract_id = ?1 ORDER BY installment_no ASC",
    )?;
    let rows = stmt.query_map(params![contract_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, i64>(6)?,
            r.get::<_, i64>(7)?,
            r.get::<_, String>(8)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (no, due, pd, idu, pp, pi, ppen, rem, st) = row?;
        let due_date = NaiveDate::parse_from_str(&due, "%Y-%m-%d")
            .map_err(|_| AppError::Database("วันครบกำหนดงวดไม่ถูกต้อง".into()))?;
        let status = match st.as_str() {
            "partial" => InstallmentStatus::Partial,
            "paid" => InstallmentStatus::Paid,
            "waived" => InstallmentStatus::Waived,
            _ => InstallmentStatus::Upcoming,
        };
        out.push(LoanScheduleRow {
            installment_no: no as u32,
            due_date,
            principal_due_satang: pd,
            interest_due_satang: idu,
            paid_principal_satang: pp,
            paid_interest_satang: pi,
            paid_penalty_satang: ppen,
            remaining_principal_after_satang: rem,
            status,
        });
    }
    Ok(out)
}

fn parse_terms(json_str: &str) -> (LoanInterestMethod, i64, InterestBasis, u32, PenaltyType, i64, i64) {
    let v: serde_json::Value = serde_json::from_str(json_str).unwrap_or_default();
    let method = match v["interest_method"].as_str().unwrap_or("reducing_pmt") {
        "reducing_equal_principal" => LoanInterestMethod::ReducingEqualPrincipal,
        "flat_rate" => LoanInterestMethod::FlatRate,
        _ => LoanInterestMethod::ReducingPmt,
    };
    let rate_bps = v["annual_rate_bps"].as_i64().unwrap_or(0);
    let basis = if v["interest_basis"].as_str() == Some("actual_actual") {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };
    let grace = v["grace_period_days"].as_i64().unwrap_or(5).max(0) as u32;
    let pen_type = match v["penalty_type"].as_str().unwrap_or("none") {
        "percent_per_annum" => PenaltyType::PercentPerAnnum,
        "fixed_per_installment" => PenaltyType::FixedPerInstallment,
        _ => PenaltyType::None,
    };
    let pen_val = v["penalty_value"].as_i64().unwrap_or(0);
    let rebate_bps = v["early_rebate_bps"].as_i64().unwrap_or(0);
    (method, rate_bps, basis, grace, pen_type, pen_val, rebate_bps)
}

fn compute_pending_penalty(
    schedules: &[LoanScheduleRow],
    as_of: NaiveDate,
    grace: u32,
    pen_type: PenaltyType,
    pen_val: i64,
    basis: InterestBasis,
) -> AppResult<i64> {
    let mut total = 0i64;
    for r in schedules {
        if r.status == InstallmentStatus::Paid || r.status == InstallmentStatus::Waived {
            continue;
        }
        let overdue_base = r.remaining_principal_due() + r.remaining_interest_due();
        let raw_pen = calculate_late_penalty(
            overdue_base,
            r.due_date,
            as_of,
            grace,
            pen_type,
            pen_val,
            basis,
        )?;
        total += (raw_pen - r.paid_penalty_satang).max(0);
    }
    Ok(total)
}

pub fn record_repayment_tx(
    tx: &Transaction<'_>,
    input: &LoanRepaymentInput,
    actor_username: &str,
) -> AppResult<String> {
    validate_iso_date(&input.payment_date, "วันที่รับชำระ")?;
    let pay_dt = NaiveDate::parse_from_str(&input.payment_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่รับชำระไม่ถูกต้อง".into()))?;
    let note = input.note.clone().unwrap_or_default().trim().to_string();

    let (fund_id, contract_no, adv_before, status, terms_json): (i64, String, i64, String, String) =
        tx.query_row(
            "SELECT fund_id, contract_no, advance_credit_satang, status, terms_snapshot_json
             FROM fund_loan_contracts WHERE id = ?1",
            params![input.contract_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?;
    if !["active", "overdue", "defaulted"].contains(&status.as_str()) {
        return Err(AppError::InvalidOperation(
            "รับชำระได้เฉพาะสัญญาที่เบิกจ่ายแล้วและยังไม่ปิดบัญชีเท่านั้น".into(),
        ));
    }

    let (_, _, basis, grace, pen_type, pen_val, _) = parse_terms(&terms_json);
    let schedules = load_schedule_rows(tx, input.contract_id)?;
    let pending_pen = compute_pending_penalty(&schedules, pay_dt, grace, pen_type, pen_val, basis)?;

    let alloc = allocate_repayment(&RepaymentAllocationInput {
        payment_amount_satang: input.amount_satang,
        pending_penalty_satang: pending_pen,
        schedules: schedules.clone(),
        existing_advance_credit_satang: adv_before,
        payment_date: pay_dt,
    })?;

    let now = Utc::now().to_rfc3339();
    let debit_acct = match input.channel.as_str() {
        "cash" | "bank" => {
            let cid = input.cash_account_id.ok_or_else(|| AppError::Validation("กรุณาเลือกบัญชีรับเงิน".into()))?;
            let (acct_type, active): (String, i64) = tx.query_row(
                "SELECT account_type, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
                params![cid, fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if active == 0 {
                return Err(AppError::Validation("บัญชีรับเงินถูกปิดใช้งานแล้ว".into()));
            }
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang + ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![input.amount_satang, now, cid],
            )?;
            if acct_type == "bank" { AccountCode::FundBank } else { AccountCode::CashOnHand }
        }
        "deposit_account" => {
            let did = input.source_deposit_account_id.ok_or_else(|| AppError::Validation("กรุณาเลือกบัญชีเงินฝากสมาชิกที่ตัดชำระ".into()))?;
            let (dep_status, bal): (String, i64) = tx.query_row(
                "SELECT status, balance_satang FROM fund_deposit_accounts WHERE id = ?1 AND fund_id = ?2",
                params![did, fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if dep_status != "open" || bal < input.amount_satang {
                return Err(AppError::Validation("บัญชีเงินฝากไม่พร้อมใช้งานหรือยอดเงินไม่เพียงพอ".into()));
            }
            AccountCode::MemberDeposits
        }
        _ => return Err(AppError::Validation("ช่องทางรับชำระไม่ถูกต้อง".into())),
    };

    let prior_adv_applied = (adv_before - alloc.new_advance_credit_satang).max(0);
    let new_adv_added = (alloc.new_advance_credit_satang - adv_before).max(0);
    let spec = build_loan_repayment_journal(
        debit_acct,
        input.amount_satang,
        prior_adv_applied,
        alloc.alloc_penalty_satang,
        alloc.alloc_interest_satang,
        alloc.alloc_principal_satang,
        new_adv_added,
        format!("รับชำระค่างวดสัญญา {} {}", contract_no, note).trim().to_string(),
    )?;
    let (jv_id, _jv_no) = post_journal_entry(
        tx,
        fund_id,
        &input.payment_date,
        "loan_repayment",
        &contract_no,
        &input.idempotency_key,
        actor_username,
        None,
        &spec,
    )?;

    if input.channel == "deposit_account" {
        let did = input.source_deposit_account_id.unwrap();
        let cur_bal: i64 = tx.query_row("SELECT balance_satang FROM fund_deposit_accounts WHERE id = ?1", params![did], |r| r.get(0))?;
        let new_bal = cur_bal - input.amount_satang;
        let dep_tx_no = next_running_code(tx, "WDR", true, 4)?;
        tx.execute(
            "INSERT INTO fund_deposit_transactions (
                uuid, fund_id, account_id, tx_no, tx_date, tx_type, channel,
                amount_satang, balance_after_satang, reference_note, idempotency_key,
                journal_entry_id, created_by, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 'withdrawal', 'loan_repayment', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                Uuid::now_v7().to_string(), fund_id, did, dep_tx_no, input.payment_date,
                input.amount_satang, new_bal, format!("ตัดชำระสัญญา {}", contract_no),
                format!("{}-DEP", input.idempotency_key), jv_id, actor_username, now
            ],
        )?;
        tx.execute(
            "UPDATE fund_deposit_accounts SET balance_satang = ?1, last_activity_date = ?2, updated_at = ?3, version = version + 1 WHERE id = ?4",
            params![new_bal, input.payment_date, now, did],
        )?;
    }

    for row in &alloc.updated_schedules {
        let st_str = match row.status {
            InstallmentStatus::Paid => "paid",
            InstallmentStatus::Partial => "partial",
            InstallmentStatus::Waived => "waived",
            InstallmentStatus::Upcoming => "upcoming",
        };
        tx.execute(
            "UPDATE fund_loan_schedules
             SET paid_principal_satang = ?1, paid_interest_satang = ?2, paid_penalty_satang = ?3, status = ?4
             WHERE contract_id = ?5 AND installment_no = ?6",
            params![
                row.paid_principal_satang,
                row.paid_interest_satang,
                row.paid_penalty_satang,
                st_str,
                input.contract_id,
                row.installment_no as i64
            ],
        )?;
    }

    let receipt_no = next_running_code(tx, "LRC", true, 4)?;
    tx.execute(
        "INSERT INTO fund_loan_repayments (
            uuid, fund_id, contract_id, receipt_no, payment_date, payment_type, channel,
            cash_account_id, source_deposit_account_id, total_paid_satang,
            alloc_penalty_satang, alloc_interest_satang, alloc_principal_satang, alloc_advance_satang,
            idempotency_key, journal_entry_id, note, created_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'regular', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?18)",
        params![
            Uuid::now_v7().to_string(),
            fund_id,
            input.contract_id,
            receipt_no,
            input.payment_date,
            input.channel,
            input.cash_account_id,
            input.source_deposit_account_id,
            input.amount_satang,
            alloc.alloc_penalty_satang,
            alloc.alloc_interest_satang,
            alloc.alloc_principal_satang,
            alloc.alloc_advance_satang,
            input.idempotency_key,
            jv_id,
            note,
            actor_username,
            now
        ],
    )?;

    if alloc.is_fully_closed {
        tx.execute(
            "UPDATE fund_loan_contracts
             SET outstanding_principal_satang = 0, advance_credit_satang = ?1, status = 'closed',
                 closed_date = ?2, updated_at = ?3, version = version + 1
             WHERE id = ?4",
            params![alloc.new_advance_credit_satang, input.payment_date, now, input.contract_id],
        )?;
        tx.execute(
            "UPDATE fund_loan_guarantors SET status = 'released', updated_at = ?1 WHERE contract_id = ?2",
            params![now, input.contract_id],
        )?;
    } else {
        tx.execute(
            "UPDATE fund_loan_contracts
             SET outstanding_principal_satang = ?1, advance_credit_satang = ?2, updated_at = ?3, version = version + 1
             WHERE id = ?4",
            params![alloc.remaining_principal_satang, alloc.new_advance_credit_satang, now, input.contract_id],
        )?;
    }

    write_audit_log(
        tx,
        actor_username,
        "FUND_LOAN_REPAY",
        "fund_loan_contracts",
        &contract_no,
        None,
        Some(&format!("{{\"receipt_no\":\"{}\",\"paid\":{},\"closed\":{}}}", receipt_no, input.amount_satang, alloc.is_fully_closed)),
    )?;
    Ok(receipt_no)
}

#[tauri::command]
pub fn record_fund_loan_repayment(
    state: State<'_, AppState>,
    input: LoanRepaymentInput,
) -> AppResult<String> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.repay")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", input.contract_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_fund_loan_repayment",
        &user.username,
        |tx| record_repayment_tx(tx, &input, &user.username),
    )
}

#[tauri::command]
pub fn quote_fund_early_settlement(
    state: State<'_, AppState>,
    contract_id: i64,
    settlement_date: String,
) -> AppResult<EarlySettlementQuote> {
    validate_iso_date(&settlement_date, "วันที่ปิดบัญชีก่อนกำหนด")?;
    let set_dt = NaiveDate::parse_from_str(&settlement_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่ไม่ถูกต้อง".into()))?;
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", contract_id)?;

    let (outstanding, adv, disbursed_opt, terms_json): (i64, i64, Option<String>, String) = conn.query_row(
        "SELECT outstanding_principal_satang, advance_credit_satang, disbursed_date, terms_snapshot_json
         FROM fund_loan_contracts WHERE id = ?1",
        params![contract_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let (method, rate_bps, basis, grace, pen_type, pen_val, rebate_bps) = parse_terms(&terms_json);
    let schedules = load_schedule_rows(&conn, contract_id)?;
    let unpaid_pen = compute_pending_penalty(&schedules, set_dt, grace, pen_type, pen_val, basis)?;
    let unpaid_billed_int: i64 = schedules.iter().filter(|r| r.due_date <= set_dt && r.status != InstallmentStatus::Waived).map(|r| r.remaining_interest_due()).sum();
    let remaining_flat_int: i64 = schedules.iter().filter(|r| r.due_date > set_dt && r.status != InstallmentStatus::Waived).map(|r| r.remaining_interest_due()).sum();
    let last_int_str = disbursed_opt.unwrap_or_else(|| settlement_date.clone());
    let last_int_dt = NaiveDate::parse_from_str(&last_int_str, "%Y-%m-%d").unwrap_or(set_dt);

    Ok(calculate_early_settlement(&EarlySettlementInput {
        interest_method: method,
        outstanding_principal_satang: outstanding,
        annual_rate_bps: rate_bps,
        last_interest_date: last_int_dt,
        settlement_date: set_dt,
        interest_basis: basis,
        unpaid_billed_interest_satang: unpaid_billed_int,
        remaining_unearned_flat_interest_satang: remaining_flat_int,
        flat_rate_rebate_bps: rebate_bps,
        unpaid_penalty_satang: unpaid_pen,
        existing_advance_credit_satang: adv,
    })?)
}

#[tauri::command]
pub fn refresh_fund_loan_aging(
    state: State<'_, AppState>,
    fund_id: i64,
    as_of_date: String,
) -> AppResult<AgingRefreshSummaryDto> {
    validate_iso_date(&as_of_date, "วันที่ประเมินสถานะ")?;
    let as_of = NaiveDate::parse_from_str(&as_of_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่ไม่ถูกต้อง".into()))?;
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access(&conn, &user, fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "refresh_fund_loan_aging",
        &user.username,
        |tx| {
            let npl_days: i64 = tx.query_row(
                "SELECT npl_days_threshold FROM fund_entities WHERE id = ?1",
                params![fund_id],
                |r| r.get(0),
            )?;
            let mut stmt = tx.prepare(
                "SELECT id, terms_snapshot_json FROM fund_loan_contracts
                 WHERE fund_id = ?1 AND status IN ('active', 'overdue', 'defaulted')",
            )?;
            let contracts: Vec<(i64, String)> = stmt
                .query_map(params![fund_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .filter_map(Result::ok)
                .collect();

            let mut active_count = 0i64;
            let mut overdue_count = 0i64;
            let mut defaulted_count = 0i64;
            let now = Utc::now().to_rfc3339();

            for (cid, terms) in &contracts {
                let (_, _, _, grace, _, _, _) = parse_terms(terms);
                let earliest: Option<String> = tx
                    .query_row(
                        "SELECT due_date FROM fund_loan_schedules
                         WHERE contract_id = ?1 AND status IN ('upcoming', 'partial')
                         ORDER BY due_date ASC LIMIT 1",
                        params![cid],
                        |r| r.get(0),
                    )
                    .ok();
                let earliest_dt = earliest.and_then(|s| NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok());
                let (_dpd, _bucket, new_status) = classify_aging(earliest_dt, as_of, grace, npl_days.max(1) as u32);
                let st_str = match new_status {
                    LoanContractStatus::Defaulted => { defaulted_count += 1; "defaulted" }
                    LoanContractStatus::Overdue => { overdue_count += 1; "overdue" }
                    LoanContractStatus::Closed => "closed",
                    _ => { active_count += 1; "active" }
                };
                tx.execute(
                    "UPDATE fund_loan_contracts SET status = ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                    params![st_str, now, cid],
                )?;
            }

            Ok(AgingRefreshSummaryDto {
                checked_count: contracts.len() as i64,
                active_count,
                overdue_count,
                defaulted_count,
            })
        },
    )
}

#[tauri::command]
pub fn list_fund_loan_repayments(
    state: State<'_, AppState>,
    contract_id: i64,
) -> AppResult<Vec<LoanRepaymentDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", contract_id)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, r.contract_id, r.receipt_no, r.payment_date, r.payment_type, r.channel,
                r.total_paid_satang, r.alloc_penalty_satang, r.alloc_interest_satang,
                r.alloc_principal_satang, r.alloc_advance_satang,
                (SELECT COUNT(*) FROM fund_loan_repayments x WHERE x.reversed_repayment_id = r.id),
                r.created_by, r.approved_by, r.note, r.created_at
         FROM fund_loan_repayments r
         WHERE r.contract_id = ?1 ORDER BY r.id DESC",
    )?;
    let rows = stmt.query_map(params![contract_id], |r| {
        Ok(LoanRepaymentDto {
            id: r.get(0)?,
            contract_id: r.get(1)?,
            receipt_no: r.get(2)?,
            payment_date: r.get(3)?,
            payment_type: r.get(4)?,
            channel: r.get(5)?,
            total_paid_satang: r.get(6)?,
            alloc_penalty_satang: r.get(7)?,
            alloc_interest_satang: r.get(8)?,
            alloc_principal_satang: r.get(9)?,
            alloc_advance_satang: r.get(10)?,
            is_reversed: r.get::<_, i64>(11)? > 0,
            created_by: r.get(12)?,
            approved_by: r.get(13)?,
            note: r.get(14)?,
            created_at: r.get(15)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn request_repayment_reversal_tx(
    tx: &Transaction<'_>,
    repayment_id: i64,
    reason: &str,
    maker_user_id: i64,
    maker_username: &str,
) -> AppResult<String> {
    let trimmed = require_trimmed(reason, "เหตุผลในการกลับรายการ")?;
    let (fund_id, contract_id, receipt_no, payment_date, payment_type, total_paid): (
        i64, i64, String, String, String, i64,
    ) = tx.query_row(
        "SELECT fund_id, contract_id, receipt_no, payment_date, payment_type, total_paid_satang
         FROM fund_loan_repayments WHERE id = ?1",
        params![repayment_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )?;
    if payment_type == "reversal" {
        return Err(AppError::Validation("ไม่สามารถกลับรายการของรายการกลับรายการได้".into()));
    }
    ensure_open_accounting_period(tx, fund_id, &payment_date)?;

    let already_rev: i64 = tx.query_row(
        "SELECT COUNT(*) FROM fund_loan_repayments WHERE reversed_repayment_id = ?1",
        params![repayment_id],
        |r| r.get(0),
    )?;
    if already_rev > 0 {
        return Err(AppError::Conflict("รายการรับชำระนี้ถูกกลับรายการไปแล้ว".into()));
    }

    // Strict LIFO guard (Confirmed Q27)
    let latest_id: i64 = tx.query_row(
        "SELECT id FROM fund_loan_repayments r
         WHERE r.contract_id = ?1 AND r.payment_type != 'reversal'
           AND NOT EXISTS (SELECT 1 FROM fund_loan_repayments x WHERE x.reversed_repayment_id = r.id)
         ORDER BY r.id DESC LIMIT 1",
        params![contract_id],
        |r| r.get(0),
    )?;
    if latest_id != repayment_id {
        return Err(AppError::Validation(
            "กฎ LIFO: ต้องกลับรายการรับชำระงวดล่าสุดก่อนเสมอ".into(),
        ));
    }

    let req_no = next_running_code(tx, "FAR", true, 4)?;
    let payload = serde_json::json!({
        "repayment_id": repayment_id,
        "reason": trimmed,
    })
    .to_string();
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_approval_requests (
            uuid, fund_id, request_no, request_type, entity_type, entity_id,
            amount_satang, payload_json, reason, status, maker_user_id, maker_username, created_at, updated_at
        ) VALUES (?1, ?2, ?3, 'tx_reversal', 'fund_loan_repayments', ?4, ?5, ?6, ?7, 'pending', ?8, ?9, ?10, ?10)",
        params![
            Uuid::now_v7().to_string(), fund_id, req_no, receipt_no, total_paid,
            payload, trimmed, maker_user_id, maker_username, now
        ],
    )?;
    Ok(req_no)
}

#[tauri::command]
pub fn request_fund_loan_repayment_reversal(
    state: State<'_, AppState>,
    repayment_id: i64,
    reason: String,
) -> AppResult<String> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.transactions.reverse")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_repayments WHERE id = ?1", repayment_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "request_fund_loan_repayment_reversal",
        &user.username,
        |tx| request_repayment_reversal_tx(tx, repayment_id, &reason, user.id, &user.username),
    )
}

/// Execute an approved Maker-Checker LIFO repayment reversal.
pub fn execute_repayment_reversal_tx(
    tx: &Transaction<'_>,
    repayment_id: i64,
    reason: &str,
    checker_username: &str,
    idempotency_key: &str,
) -> AppResult<String> {
    let (
        fund_id, contract_id, receipt_no, payment_date, channel, cash_id,
        dep_id, total_paid, a_pen, a_int, a_prin, a_adv, orig_jv_id,
    ): (i64, i64, String, String, String, Option<i64>, Option<i64>, i64, i64, i64, i64, i64, i64) =
        tx.query_row(
            "SELECT fund_id, contract_id, receipt_no, payment_date, channel, cash_account_id,
                    source_deposit_account_id, total_paid_satang, alloc_penalty_satang,
                    alloc_interest_satang, alloc_principal_satang, alloc_advance_satang, journal_entry_id
             FROM fund_loan_repayments WHERE id = ?1",
            params![repayment_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?, r.get(12)?)),
        )?;

    // Build mirror journal from original journal lines
    let mut line_stmt = tx.prepare(
        "SELECT account_code, debit_satang, credit_satang FROM fund_journal_lines WHERE journal_entry_id = ?1",
    )?;
    let orig_lines: Vec<village_core::fund::JournalLineSpec> = line_stmt
        .query_map(params![orig_jv_id], |r| {
            let code: String = r.get(0)?;
            let ac = match code.as_str() {
                "1010" => AccountCode::CashOnHand,
                "1020" => AccountCode::FundBank,
                "1200" => AccountCode::LoanPrincipalReceivable,
                "2010" => AccountCode::MemberDeposits,
                "2030" => AccountCode::LoanAdvanceLiability,
                "4020" => AccountCode::LoanInterestIncome,
                "4030" => AccountCode::LatePenaltyIncome,
                _ => AccountCode::CashOnHand,
            };
            Ok(village_core::fund::JournalLineSpec {
                account_code: ac,
                debit_satang: r.get(1)?,
                credit_satang: r.get(2)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    let orig_spec = village_core::fund::JournalEntrySpec {
        description: format!("รับชำระ {}", receipt_no),
        lines: orig_lines,
    };
    let rev_spec = build_reversal_entry(&orig_spec, reason)?;
    let (rev_jv_id, rev_jv_no) = post_journal_entry(
        tx,
        fund_id,
        &payment_date,
        "repayment_reversal",
        &receipt_no,
        idempotency_key,
        checker_username,
        Some(orig_jv_id),
        &rev_spec,
    )?;

    let now = Utc::now().to_rfc3339();
    if let Some(cid) = cash_id {
        tx.execute(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
            params![total_paid, now, cid],
        )?;
    }
    if let Some(did) = dep_id {
        let cur_bal: i64 = tx.query_row("SELECT balance_satang FROM fund_deposit_accounts WHERE id = ?1", params![did], |r| r.get(0))?;
        tx.execute(
            "UPDATE fund_deposit_accounts SET balance_satang = ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
            params![cur_bal + total_paid, now, did],
        )?;
    }

    // Reverse schedule paid counters from latest paid/partial row backwards (LIFO)
    let mut rem_prin = a_prin;
    let mut rem_int = a_int;
    let mut rem_pen = a_pen;
    let rows: Vec<(i64, i64, i64, i64, i64, i64)> = {
        let mut s = tx.prepare(
            "SELECT id, principal_due_satang, interest_due_satang, paid_principal_satang, paid_interest_satang, paid_penalty_satang
             FROM fund_loan_schedules WHERE contract_id = ?1 ORDER BY installment_no DESC",
        )?;
        let out = s
            .query_map(params![contract_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
            .filter_map(Result::ok)
            .collect();
        out
    };
    for (sid, _pd, _id, pp, pi, ppen) in rows {
        if rem_prin == 0 && rem_int == 0 && rem_pen == 0 {
            break;
        }
        let sub_p = pp.min(rem_prin);
        let sub_i = pi.min(rem_int);
        let sub_pen = ppen.min(rem_pen);
        rem_prin -= sub_p;
        rem_int -= sub_i;
        rem_pen -= sub_pen;
        let np = pp - sub_p;
        let ni = pi - sub_i;
        let npen = ppen - sub_pen;
        let st = if np == 0 && ni == 0 { "upcoming" } else { "partial" };
        tx.execute(
            "UPDATE fund_loan_schedules SET paid_principal_satang = ?1, paid_interest_satang = ?2, paid_penalty_satang = ?3, status = ?4 WHERE id = ?5",
            params![np, ni, npen, st, sid],
        )?;
    }

    let rev_no = next_running_code(tx, "REV", true, 4)?;
    tx.execute(
        "INSERT INTO fund_loan_repayments (
            uuid, fund_id, contract_id, receipt_no, payment_date, payment_type, channel,
            cash_account_id, source_deposit_account_id, total_paid_satang,
            alloc_penalty_satang, alloc_interest_satang, alloc_principal_satang, alloc_advance_satang,
            reversed_repayment_id, idempotency_key, journal_entry_id, note, created_by, approved_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'reversal', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?18, ?19, ?19)",
        params![
            Uuid::now_v7().to_string(), fund_id, contract_id, rev_no, payment_date, channel,
            cash_id, dep_id, total_paid, a_pen, a_int, a_prin, a_adv, repayment_id,
            idempotency_key, rev_jv_id, reason, checker_username, now
        ],
    )?;
    tx.execute(
        "UPDATE fund_loan_contracts
         SET outstanding_principal_satang = outstanding_principal_satang + ?1,
             advance_credit_satang = MAX(0, advance_credit_satang - ?2),
             status = 'active', closed_date = NULL, updated_at = ?3, version = version + 1
         WHERE id = ?4",
        params![a_prin, a_adv, now, contract_id],
    )?;
    write_audit_log(
        tx,
        checker_username,
        "FUND_LOAN_REPAY_REVERSED",
        "fund_loan_repayments",
        &receipt_no,
        None,
        Some(&format!("{{\"rev_no\":\"{}\",\"entry_no\":\"{}\"}}", rev_no, rev_jv_no)),
    )?;
    Ok(rev_jv_no)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fund::fund_admin_cmd::execute_capital_withdrawal_approval;
    use crate::commands::fund::fund_loan_cmd::{
        create_loan_contract_tx, decide_loan_application_tx, disburse_loan_contract_tx,
        submit_loan_application_tx, DecideLoanAppInput, DisburseLoanInput, SubmitLoanAppInput,
    };
    use crate::db::open_connection;

    #[test]
    fn phase_f7_waterfall_overpayment_advance_and_lifo_reversal_work() {
        let dir = std::env::temp_dir().join(format!("village_fund_rep_test_{}", Uuid::now_v7()));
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
        conn.execute("INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, relation_to_head, status, created_at, updated_at) VALUES ('r1', 'RES-1', ?1, 'นาย', 'ผู้กู้', 'หนึ่ง', 'male', 'head', 'active', ?2, ?2)", params![hid, now]).unwrap();
        let r1 = conn.last_insert_rowid();

        conn.execute("INSERT INTO fund_entities (uuid, code, name, reserve_policy_type, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน', 'none', ?1, ?1)", params![now]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 2000000, ?2, ?2)", params![fid, now]).unwrap();
        let cid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, status, created_at, updated_at) VALUES ('m1', ?1, ?2, 'FM-1', '2025-01-01', 'active', ?3, ?3)", params![fid, r1, now]).unwrap();
        let m1 = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_loan_products (uuid, fund_id, code, name, interest_method, annual_rate_bps, min_amount_satang, max_amount_satang, required_guarantors, created_at, updated_at) VALUES ('lp1', ?1, 'LN1', 'กู้สามัญ', 'flat_rate', 0, 100000, 2000000, 0, ?2, ?2)", params![fid, now]).unwrap();
        let lpid = conn.last_insert_rowid();

        // Loan 10,000 THB, 2 monthly installments (5,000 each)
        let (app_id, _, _) = with_transaction(&mut conn, &dir, "app", "maker", |tx| {
            submit_loan_application_tx(tx, &SubmitLoanAppInput {
                fund_id: fid, member_id: m1, product_id: lpid, requested_amount_satang: 1_000_000,
                requested_term: 2, repayment_frequency: "monthly".into(), purpose: "ค้าขาย".into(),
                guarantor_member_ids: vec![], as_of_date: "2026-01-01".into(),
            }, maker_id, "maker")
        }).unwrap();
        with_transaction(&mut conn, &dir, "dec", "checker", |tx| {
            decide_loan_application_tx(tx, &DecideLoanAppInput {
                application_id: app_id, decision: "approved".into(), approved_amount_satang: None, approved_term: None, reason: "ok".into(),
            }, checker_id, "checker")
        }).unwrap();
        let (con_id, _) = with_transaction(&mut conn, &dir, "con", "maker", |tx| {
            create_loan_contract_tx(tx, app_id, "2026-01-01", "maker")
        }).unwrap();
        conn.execute("UPDATE fund_loan_contracts SET status = 'signed', signed_date = '2026-01-01' WHERE id = ?1", params![con_id]).unwrap();
        with_transaction(&mut conn, &dir, "disb", "maker", |tx| {
            disburse_loan_contract_tx(tx, &DisburseLoanInput {
                contract_id: con_id, disbursed_date: "2026-01-01".into(), channel: "cash".into(),
                cash_account_id: Some(cid), deposit_account_id: None, idempotency_key: "DSB-1".into(),
            }, "maker")
        }).unwrap();

        // Overpayment: pay 6,000 THB on inst 1 (due 5,000) -> 1,000 held as Advance Installment!
        with_transaction(&mut conn, &dir, "rep1", "maker", |tx| {
            record_repayment_tx(tx, &LoanRepaymentInput {
                contract_id: con_id, payment_date: "2026-02-01".into(), channel: "cash".into(),
                cash_account_id: Some(cid), source_deposit_account_id: None, amount_satang: 600_000,
                note: None, idempotency_key: "REP-1".into(),
            }, "maker")
        }).unwrap();
        let (out_p, adv): (i64, i64) = conn.query_row("SELECT outstanding_principal_satang, advance_credit_satang FROM fund_loan_contracts WHERE id = ?1", params![con_id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(out_p, 500_000);
        assert_eq!(adv, 100_000);

        // Request Maker-Checker reversal for rep1
        let rep1_id: i64 = conn.query_row("SELECT id FROM fund_loan_repayments LIMIT 1", [], |r| r.get(0)).unwrap();
        with_transaction(&mut conn, &dir, "rev_req", "maker", |tx| {
            request_repayment_reversal_tx(tx, rep1_id, "กรอกยอดผิด", maker_id, "maker")
        }).unwrap();
        let req_id: i64 = conn.query_row("SELECT id FROM fund_approval_requests LIMIT 1", [], |r| r.get(0)).unwrap();

        // Maker cannot self-approve
        assert!(with_transaction(&mut conn, &dir, "rev_self", "maker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, maker_id, "maker", true, "", "REV-1")
        }).is_err());

        // Distinct checker approves -> contract restored to 10,000 THB & 0 advance
        assert!(with_transaction(&mut conn, &dir, "rev_ok", "checker", |tx| {
            execute_capital_withdrawal_approval(tx, req_id, checker_id, "checker", true, "อนุมัติ", "REV-1")
        }).is_ok());

        let (out_after, adv_after): (i64, i64) = conn.query_row("SELECT outstanding_principal_satang, advance_credit_satang FROM fund_loan_contracts WHERE id = ?1", params![con_id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(out_after, 1_000_000);
        assert_eq!(adv_after, 0);

        let (dr, cr): (i64, i64) = conn.query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(dr, cr);
    }
}
