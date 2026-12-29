use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::{
    build_loan_disbursement_journal, check_loan_eligibility, generate_loan_schedule,
    require_distinct_checker, require_non_negative_satang, require_positive_satang, AccountCode,
    EligibilityCheckInput, GuarantorCandidate, InterestBasis, LoanInterestMethod, LoanScheduleInput,
    RepaymentFrequency,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{
    evaluate_fund_liquidity, post_journal_entry, require_fund_access, require_fund_access_by_query,
};

#[derive(Debug, Clone, Serialize)]
pub struct FundLoanProductDto {
    pub id: i64,
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub interest_method: String,
    pub annual_rate_bps: i64,
    pub interest_basis: String,
    pub min_amount_satang: i64,
    pub max_amount_satang: i64,
    pub min_term: i64,
    pub max_term: i64,
    pub min_membership_days: i64,
    pub max_deposit_multiplier_bps: Option<i64>,
    pub max_active_contracts_per_member: i64,
    pub required_guarantors: i64,
    pub max_guarantees_per_member: i64,
    pub grace_period_days: i64,
    pub penalty_type: String,
    pub penalty_value: i64,
    pub early_rebate_bps: i64,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct FundLoanProductInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub interest_method: String,
    pub annual_rate_bps: i64,
    pub interest_basis: String,
    pub min_amount_satang: i64,
    pub max_amount_satang: i64,
    pub min_term: i64,
    pub max_term: i64,
    pub min_membership_days: i64,
    pub max_deposit_multiplier_bps: Option<i64>,
    pub max_active_contracts_per_member: i64,
    pub required_guarantors: i64,
    pub max_guarantees_per_member: i64,
    pub grace_period_days: i64,
    pub penalty_type: String,
    pub penalty_value: i64,
    pub early_rebate_bps: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundLoanApplicationDto {
    pub id: i64,
    pub fund_id: i64,
    pub app_no: String,
    pub member_id: i64,
    pub member_no: String,
    pub member_name: String,
    pub product_id: i64,
    pub product_name: String,
    pub requested_amount_satang: i64,
    pub requested_term: i64,
    pub repayment_frequency: String,
    pub purpose: String,
    pub eligibility_snapshot_json: String,
    pub status: String,
    pub approved_amount_satang: Option<i64>,
    pub approved_term: Option<i64>,
    pub decision_reason: String,
    pub created_by: String,
    pub decided_by: Option<String>,
    pub has_contract: bool,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct SubmitLoanAppInput {
    pub fund_id: i64,
    pub member_id: i64,
    pub product_id: i64,
    pub requested_amount_satang: i64,
    pub requested_term: i64,
    pub repayment_frequency: String,
    pub purpose: String,
    pub guarantor_member_ids: Vec<i64>,
    pub as_of_date: String,
}

#[derive(Debug, Deserialize)]
pub struct DecideLoanAppInput {
    pub application_id: i64,
    pub decision: String, // "approved" | "partially_approved" | "rejected"
    pub approved_amount_satang: Option<i64>,
    pub approved_term: Option<i64>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundLoanContractDto {
    pub id: i64,
    pub fund_id: i64,
    pub contract_no: String,
    pub application_id: i64,
    pub member_id: i64,
    pub member_no: String,
    pub member_name: String,
    pub product_id: i64,
    pub product_name: String,
    pub principal_satang: i64,
    pub outstanding_principal_satang: i64,
    pub advance_credit_satang: i64,
    pub status: String,
    pub signed_date: Option<String>,
    pub disbursed_date: Option<String>,
    pub maturity_date: Option<String>,
    pub closed_date: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundLoanScheduleDto {
    pub id: i64,
    pub installment_no: i64,
    pub due_date: String,
    pub principal_due_satang: i64,
    pub interest_due_satang: i64,
    pub paid_principal_satang: i64,
    pub paid_interest_satang: i64,
    pub paid_penalty_satang: i64,
    pub remaining_principal_after_satang: i64,
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub struct DisburseLoanInput {
    pub contract_id: i64,
    pub disbursed_date: String,
    pub channel: String, // "cash" | "bank" | "deposit_account"
    pub cash_account_id: Option<i64>,
    pub deposit_account_id: Option<i64>,
    pub idempotency_key: String,
}

fn parse_method(s: &str) -> AppResult<LoanInterestMethod> {
    match s {
        "reducing_pmt" => Ok(LoanInterestMethod::ReducingPmt),
        "reducing_equal_principal" => Ok(LoanInterestMethod::ReducingEqualPrincipal),
        "flat_rate" => Ok(LoanInterestMethod::FlatRate),
        _ => Err(AppError::Validation("วิธีคำนวณดอกเบี้ยไม่ถูกต้อง".into())),
    }
}

fn parse_freq(s: &str) -> AppResult<RepaymentFrequency> {
    match s {
        "monthly" => Ok(RepaymentFrequency::Monthly),
        "quarterly" => Ok(RepaymentFrequency::Quarterly),
        "semi_annual" => Ok(RepaymentFrequency::SemiAnnual),
        "annual" => Ok(RepaymentFrequency::Annual),
        "bullet" => Ok(RepaymentFrequency::Bullet),
        "custom" => Ok(RepaymentFrequency::Custom),
        _ => Err(AppError::Validation("ความถี่การผ่อนชำระไม่ถูกต้อง".into())),
    }
}

#[tauri::command]
pub fn list_fund_loan_products(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundLoanProductDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, fund_id, code, name, interest_method, annual_rate_bps, interest_basis,
                min_amount_satang, max_amount_satang, min_term, max_term, min_membership_days,
                max_deposit_multiplier_bps, max_active_contracts_per_member, required_guarantors,
                max_guarantees_per_member, grace_period_days, penalty_type, penalty_value,
                early_rebate_bps, is_active
         FROM fund_loan_products WHERE fund_id = ?1 ORDER BY is_active DESC, code ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundLoanProductDto {
            id: r.get(0)?,
            fund_id: r.get(1)?,
            code: r.get(2)?,
            name: r.get(3)?,
            interest_method: r.get(4)?,
            annual_rate_bps: r.get(5)?,
            interest_basis: r.get(6)?,
            min_amount_satang: r.get(7)?,
            max_amount_satang: r.get(8)?,
            min_term: r.get(9)?,
            max_term: r.get(10)?,
            min_membership_days: r.get(11)?,
            max_deposit_multiplier_bps: r.get(12)?,
            max_active_contracts_per_member: r.get(13)?,
            required_guarantors: r.get(14)?,
            max_guarantees_per_member: r.get(15)?,
            grace_period_days: r.get(16)?,
            penalty_type: r.get(17)?,
            penalty_value: r.get(18)?,
            early_rebate_bps: r.get(19)?,
            is_active: r.get::<_, i64>(20)? != 0,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn create_fund_loan_product(
    state: State<'_, AppState>,
    input: FundLoanProductInput,
) -> AppResult<i64> {
    let code = normalize_upper_code(&input.code, "รหัสผลิตภัณฑ์สินเชื่อ")?;
    let name = require_trimmed(&input.name, "ชื่อผลิตภัณฑ์สินเชื่อ")?;
    let _ = parse_method(&input.interest_method)?;
    require_positive_satang(input.min_amount_satang, "วงเงินกู้ขั้นต่ำ")?;
    if input.max_amount_satang < input.min_amount_satang {
        return Err(AppError::Validation("วงเงินสูงสุดต้องไม่น้อยกว่าวงเงินขั้นต่ำ".into()));
    }
    require_non_negative_satang(input.penalty_value, "ค่าปรับ")?;

    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.products.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_fund_loan_product",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT INTO fund_loan_products (
                    uuid, fund_id, code, name, interest_method, annual_rate_bps, interest_basis,
                    min_amount_satang, max_amount_satang, min_term, max_term, min_membership_days,
                    max_deposit_multiplier_bps, max_active_contracts_per_member, required_guarantors,
                    max_guarantees_per_member, grace_period_days, penalty_type, penalty_value,
                    early_rebate_bps, is_active, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, 1, ?21, ?21)",
                params![
                    Uuid::now_v7().to_string(),
                    input.fund_id,
                    code,
                    name,
                    input.interest_method,
                    input.annual_rate_bps,
                    input.interest_basis,
                    input.min_amount_satang,
                    input.max_amount_satang,
                    input.min_term,
                    input.max_term,
                    input.min_membership_days,
                    input.max_deposit_multiplier_bps,
                    input.max_active_contracts_per_member,
                    input.required_guarantors,
                    input.max_guarantees_per_member,
                    input.grace_period_days,
                    input.penalty_type,
                    input.penalty_value,
                    input.early_rebate_bps,
                    now
                ],
            )
            .map_err(|_| AppError::Conflict(format!("รหัสผลิตภัณฑ์ '{}' ซ้ำในกองทุนนี้", code)))?;
            let id = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "FUND_LOAN_PRODUCT_CREATE",
                "fund_loan_products",
                &id.to_string(),
                None,
                Some(&format!("{{\"code\":\"{}\",\"rate_bps\":{}}}", code, input.annual_rate_bps)),
            )?;
            Ok(id)
        },
    )
}

pub fn submit_loan_application_tx(
    tx: &Transaction<'_>,
    input: &SubmitLoanAppInput,
    maker_user_id: i64,
    maker_username: &str,
) -> AppResult<(i64, String, Vec<String>)> {
    let _ = parse_freq(&input.repayment_frequency)?;
    validate_iso_date(&input.as_of_date, "วันที่ยื่นคำขอ")?;
    let purpose = require_trimmed(&input.purpose, "วัตถุประสงค์การขอกู้")?;

    let (mem_status, joined_date): (String, String) = tx.query_row(
        "SELECT status, joined_date FROM fund_members WHERE id = ?1 AND fund_id = ?2",
        params![input.member_id, input.fund_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let joined_dt = NaiveDate::parse_from_str(&joined_date, "%Y-%m-%d")
        .map_err(|_| AppError::Database("วันที่สมัครไม่ถูกต้อง".into()))?;
    let as_of_dt = NaiveDate::parse_from_str(&input.as_of_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่ยื่นคำขอไม่ถูกต้อง".into()))?;
    let membership_days = (as_of_dt - joined_dt).num_days().max(0);

    let (
        annual_rate_bps,
        min_amt,
        max_amt,
        min_mem_days,
        max_dep_mult,
        max_active,
        req_guar,
        max_guar_per,
    ): (i64, i64, i64, i64, Option<i64>, i64, i64, i64) = tx.query_row(
        "SELECT annual_rate_bps, min_amount_satang, max_amount_satang, min_membership_days,
                max_deposit_multiplier_bps, max_active_contracts_per_member, required_guarantors,
                max_guarantees_per_member
         FROM fund_loan_products WHERE id = ?1 AND fund_id = ?2 AND is_active = 1",
        params![input.product_id, input.fund_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
    )?;

    let total_dep: i64 = tx.query_row(
        "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_deposit_accounts WHERE member_id = ?1 AND status != 'closed'",
        params![input.member_id],
        |r| r.get(0),
    )?;
    let has_overdue: i64 = tx.query_row(
        "SELECT COUNT(*) FROM fund_loan_contracts WHERE member_id = ?1 AND status IN ('overdue', 'defaulted')",
        params![input.member_id],
        |r| r.get(0),
    )?;
    let active_for_product: i64 = tx.query_row(
        "SELECT COUNT(*) FROM fund_loan_contracts WHERE member_id = ?1 AND product_id = ?2 AND status != 'closed'",
        params![input.member_id, input.product_id],
        |r| r.get(0),
    )?;

    let mut guarantors = Vec::new();
    for &gid in &input.guarantor_member_ids {
        let g_status: String = tx.query_row(
            "SELECT status FROM fund_members WHERE id = ?1 AND fund_id = ?2",
            params![gid, input.fund_id],
            |r| r.get(0),
        )?;
        let g_overdue: i64 = tx.query_row(
            "SELECT COUNT(*) FROM fund_loan_contracts WHERE member_id = ?1 AND status IN ('overdue', 'defaulted')",
            params![gid],
            |r| r.get(0),
        )?;
        let g_count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM fund_loan_guarantors lg
             JOIN fund_loan_contracts lc ON lc.id = lg.contract_id
             WHERE lg.guarantor_member_id = ?1 AND lg.status = 'active' AND lc.status != 'closed'",
            params![gid],
            |r| r.get(0),
        )?;
        guarantors.push(GuarantorCandidate {
            member_id: gid,
            member_status: g_status,
            has_overdue_or_npl_loan: g_overdue > 0,
            active_guarantee_count: g_count as u32,
        });
    }

    let check = check_loan_eligibility(&EligibilityCheckInput {
        member_status: mem_status,
        membership_days,
        min_membership_days: min_mem_days,
        member_total_deposit_satang: total_dep,
        requested_amount_satang: input.requested_amount_satang,
        min_amount_satang: min_amt,
        max_amount_satang: max_amt,
        max_deposit_multiplier_bps: max_dep_mult,
        has_overdue_or_npl_loan: has_overdue > 0,
        active_contracts_for_product: active_for_product as u32,
        max_active_contracts_for_product: max_active as u32,
        annual_rate_bps,
        borrower_member_id: input.member_id,
        required_guarantors: req_guar as u32,
        max_guarantees_per_member: max_guar_per as u32,
        guarantors,
    })?;

    if !check.eligible {
        return Err(AppError::Validation(check.blocking_reasons.join(" | ")));
    }

    let app_no = next_running_code(tx, "LAP", true, 4)?;
    let snap = serde_json::to_string(&check).unwrap_or_else(|_| "{}".into());
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_loan_applications (
            uuid, fund_id, app_no, member_id, product_id, requested_amount_satang,
            requested_term, repayment_frequency, purpose, eligibility_snapshot_json,
            status, created_by_user_id, created_by, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'submitted', ?11, ?12, ?13, ?13)",
        params![
            Uuid::now_v7().to_string(),
            input.fund_id,
            app_no,
            input.member_id,
            input.product_id,
            input.requested_amount_satang,
            input.requested_term,
            input.repayment_frequency,
            purpose,
            snap,
            maker_user_id,
            maker_username,
            now
        ],
    )?;
    let app_id = tx.last_insert_rowid();

    for &gid in &input.guarantor_member_ids {
        tx.execute(
            "INSERT INTO fund_loan_guarantors (
                uuid, application_id, guarantor_member_id, guaranteed_amount_satang, status, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5)",
            params![Uuid::now_v7().to_string(), app_id, gid, input.requested_amount_satang, now],
        )?;
    }

    write_audit_log(
        tx,
        maker_username,
        "FUND_LOAN_APP_SUBMIT",
        "fund_loan_applications",
        &app_no,
        None,
        Some(&format!("{{\"amount_satang\":{}}}", input.requested_amount_satang)),
    )?;
    Ok((app_id, app_no, check.warnings))
}

#[tauri::command]
pub fn submit_fund_loan_application(
    state: State<'_, AppState>,
    input: SubmitLoanAppInput,
) -> AppResult<(String, Vec<String>)> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.apply")?;
    require_fund_access(&conn, &user, input.fund_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "submit_fund_loan_application",
        &user.username,
        |tx| {
            let (_id, app_no, warnings) = submit_loan_application_tx(tx, &input, user.id, &user.username)?;
            Ok((app_no, warnings))
        },
    )
}

pub fn decide_loan_application_tx(
    tx: &Transaction<'_>,
    input: &DecideLoanAppInput,
    checker_user_id: i64,
    checker_username: &str,
) -> AppResult<()> {
    if !["approved", "partially_approved", "rejected"].contains(&input.decision.as_str()) {
        return Err(AppError::Validation("ผลการพิจารณาไม่ถูกต้อง".into()));
    }
    let reason = input.reason.trim().to_string();
    if (input.decision == "rejected" || input.decision == "partially_approved") && reason.is_empty()
    {
        return Err(AppError::Validation("กรุณาระบุเหตุผลในการอนุมัติบางส่วนหรือปฏิเสธ".into()));
    }

    let (status, maker_id, req_amt, req_term, app_no): (String, i64, i64, i64, String) = tx.query_row(
        "SELECT status, created_by_user_id, requested_amount_satang, requested_term, app_no
         FROM fund_loan_applications WHERE id = ?1",
        params![input.application_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;
    if status != "submitted" {
        return Err(AppError::InvalidOperation("คำขอกู้นี้ถูกพิจารณาไปแล้ว".into()));
    }
    require_distinct_checker(maker_id, checker_user_id)?;

    let (app_amt, app_term) = match input.decision.as_str() {
        "approved" => (Some(req_amt), Some(req_term)),
        "partially_approved" => {
            let a = input.approved_amount_satang.ok_or_else(|| AppError::Validation("กรุณาระบุวงเงินที่อนุมัติ".into()))?;
            let t = input.approved_term.unwrap_or(req_term);
            require_positive_satang(a, "วงเงินที่อนุมัติ")?;
            (Some(a), Some(t))
        }
        _ => (None, None),
    };

    let now = Utc::now().to_rfc3339();
    tx.execute(
        "UPDATE fund_loan_applications
         SET status = ?1, approved_amount_satang = ?2, approved_term = ?3,
             decision_reason = ?4, decided_by_user_id = ?5, decided_by = ?6,
             decided_at = ?7, updated_at = ?7, version = version + 1
         WHERE id = ?8",
        params![input.decision, app_amt, app_term, reason, checker_user_id, checker_username, now, input.application_id],
    )?;
    write_audit_log(
        tx,
        checker_username,
        "FUND_LOAN_APP_DECIDE",
        "fund_loan_applications",
        &app_no,
        Some("{\"status\":\"submitted\"}"),
        Some(&format!("{{\"status\":\"{}\",\"reason\":\"{}\"}}", input.decision, reason)),
    )?;
    Ok(())
}

#[tauri::command]
pub fn decide_fund_loan_application(
    state: State<'_, AppState>,
    input: DecideLoanAppInput,
) -> AppResult<()> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.approve")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_applications WHERE id = ?1", input.application_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "decide_fund_loan_application",
        &user.username,
        |tx| decide_loan_application_tx(tx, &input, user.id, &user.username),
    )
}

pub fn create_loan_contract_tx(
    tx: &Transaction<'_>,
    application_id: i64,
    start_date_str: &str,
    actor_username: &str,
) -> AppResult<(i64, String)> {
    validate_iso_date(start_date_str, "วันที่เริ่มสัญญา")?;
    let (fund_id, member_id, product_id, status, app_amt, app_term, freq_str): (
        i64,
        i64,
        i64,
        String,
        Option<i64>,
        Option<i64>,
        String,
    ) = tx.query_row(
        "SELECT fund_id, member_id, product_id, status, approved_amount_satang, approved_term, repayment_frequency
         FROM fund_loan_applications WHERE id = ?1",
        params![application_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
    )?;
    if status != "approved" && status != "partially_approved" {
        return Err(AppError::InvalidOperation("สร้างสัญญาได้เฉพาะคำขอที่อนุมัติแล้วเท่านั้น".into()));
    }
    let principal = app_amt.ok_or_else(|| AppError::Database("ไม่พบวงเงินที่อนุมัติ".into()))?;
    let term = app_term.ok_or_else(|| AppError::Database("ไม่พบจำนวนงวดที่อนุมัติ".into()))?;

    let (method_str, rate_bps, basis_str, grace, pen_type, pen_val, rebate_bps): (
        String,
        i64,
        String,
        i64,
        String,
        i64,
        i64,
    ) = tx.query_row(
        "SELECT interest_method, annual_rate_bps, interest_basis, grace_period_days, penalty_type, penalty_value, early_rebate_bps
         FROM fund_loan_products WHERE id = ?1",
        params![product_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
    )?;

    let start_dt = NaiveDate::parse_from_str(start_date_str, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("วันที่เริ่มสัญญาไม่ถูกต้อง".into()))?;
    let basis = if basis_str == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };
    let sched = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: principal,
        annual_rate_bps: rate_bps,
        interest_method: parse_method(&method_str)?,
        frequency: parse_freq(&freq_str)?,
        term_count: term as u32,
        disbursement_date: start_dt,
        interest_basis: basis,
        custom_due_dates: None,
    })?;
    let maturity_date = sched.rows.last().map(|r| r.due_date.to_string());

    let contract_no = next_running_code(tx, "LON", true, 4)?;
    let terms_snap = serde_json::json!({
        "interest_method": method_str,
        "annual_rate_bps": rate_bps,
        "interest_basis": basis_str,
        "repayment_frequency": freq_str,
        "grace_period_days": grace,
        "penalty_type": pen_type,
        "penalty_value": pen_val,
        "early_rebate_bps": rebate_bps,
    })
    .to_string();
    let now = Utc::now().to_rfc3339();

    tx.execute(
        "INSERT INTO fund_loan_contracts (
            uuid, fund_id, contract_no, application_id, member_id, product_id,
            principal_satang, outstanding_principal_satang, advance_credit_satang,
            terms_snapshot_json, status, maturity_date, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 0, ?8, 'pending_signature', ?9, ?10, ?10)",
        params![
            Uuid::now_v7().to_string(),
            fund_id,
            contract_no,
            application_id,
            member_id,
            product_id,
            principal,
            terms_snap,
            maturity_date,
            now
        ],
    )?;
    let contract_id = tx.last_insert_rowid();

    for row in sched.rows {
        tx.execute(
            "INSERT INTO fund_loan_schedules (
                contract_id, installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
            ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, 0, ?6, 'upcoming')",
            params![
                contract_id,
                row.installment_no as i64,
                row.due_date.to_string(),
                row.principal_due_satang,
                row.interest_due_satang,
                row.remaining_principal_after_satang
            ],
        )?;
    }

    tx.execute(
        "UPDATE fund_loan_guarantors SET contract_id = ?1, updated_at = ?2 WHERE application_id = ?3",
        params![contract_id, now, application_id],
    )?;
    write_audit_log(
        tx,
        actor_username,
        "FUND_LOAN_CONTRACT_CREATE",
        "fund_loan_contracts",
        &contract_no,
        None,
        Some(&terms_snap),
    )?;
    Ok((contract_id, contract_no))
}

#[tauri::command]
pub fn create_fund_loan_contract(
    state: State<'_, AppState>,
    application_id: i64,
    start_date: String,
) -> AppResult<String> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.apply")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_applications WHERE id = ?1", application_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_fund_loan_contract",
        &user.username,
        |tx| {
            let (_id, no) = create_loan_contract_tx(tx, application_id, &start_date, &user.username)?;
            Ok(no)
        },
    )
}

#[tauri::command]
pub fn confirm_fund_loan_contract_signed(
    state: State<'_, AppState>,
    contract_id: i64,
    signed_date: String,
) -> AppResult<()> {
    validate_iso_date(&signed_date, "วันที่ลงนามสัญญา")?;
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.apply")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", contract_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "confirm_fund_loan_contract_signed",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            let affected = tx.execute(
                "UPDATE fund_loan_contracts SET status = 'signed', signed_date = ?1, updated_at = ?2, version = version + 1
                 WHERE id = ?3 AND status = 'pending_signature'",
                params![signed_date, now, contract_id],
            )?;
            if affected == 0 {
                return Err(AppError::InvalidOperation("ไม่พบสัญญาหรือสถานะไม่พร้อมยืนยันการลงนาม".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                "FUND_LOAN_CONTRACT_SIGNED",
                "fund_loan_contracts",
                &contract_id.to_string(),
                Some("{\"status\":\"pending_signature\"}"),
                Some(&format!("{{\"status\":\"signed\",\"signed_date\":\"{}\"}}", signed_date)),
            )?;
            Ok(())
        },
    )
}

pub fn disburse_loan_contract_tx(
    tx: &Transaction<'_>,
    input: &DisburseLoanInput,
    actor_username: &str,
) -> AppResult<String> {
    validate_iso_date(&input.disbursed_date, "วันที่เบิกจ่ายเงินกู้")?;
    let (fund_id, contract_no, principal, status): (i64, String, i64, String) = tx.query_row(
        "SELECT fund_id, contract_no, principal_satang, status FROM fund_loan_contracts WHERE id = ?1",
        params![input.contract_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    if status != "signed" {
        return Err(AppError::InvalidOperation("เบิกจ่ายได้เฉพาะสัญญาที่ยืนยันการลงนามแล้วเท่านั้น".into()));
    }

    let now = Utc::now().to_rfc3339();
    let credit_acct = match input.channel.as_str() {
        "cash" | "bank" => {
            let reserve = evaluate_fund_liquidity(tx, fund_id, principal)?;
            if !reserve.is_sufficient {
                return Err(AppError::Validation(
                    "ไม่สามารถเบิกจ่ายเงินกู้ได้ เนื่องจากจะทำให้เงินสำรองสภาพคล่องต่ำกว่าเกณฑ์ขั้นต่ำ".into(),
                ));
            }
            let cid = input.cash_account_id.ok_or_else(|| AppError::Validation("กรุณาเลือกบัญชีเงินสด/ธนาคารที่จ่ายเงิน".into()))?;
            let (acct_type, cur_bal): (String, i64) = tx.query_row(
                "SELECT account_type, balance_satang FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2 AND is_active = 1",
                params![cid, fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if cur_bal < principal {
                return Err(AppError::Validation("ยอดเงินในบัญชีที่เลือกไม่เพียงพอสำหรับการเบิกจ่าย".into()));
            }
            tx.execute(
                "UPDATE fund_cash_accounts SET balance_satang = balance_satang - ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![principal, now, cid],
            )?;
            if acct_type == "bank" { AccountCode::FundBank } else { AccountCode::CashOnHand }
        }
        "deposit_account" => {
            let did = input.deposit_account_id.ok_or_else(|| AppError::Validation("กรุณาเลือกบัญชีเงินฝากสมาชิกปลายทาง".into()))?;
            let (dep_status, _bal): (String, i64) = tx.query_row(
                "SELECT status, balance_satang FROM fund_deposit_accounts WHERE id = ?1 AND fund_id = ?2",
                params![did, fund_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if dep_status != "open" {
                return Err(AppError::Validation("บัญชีเงินฝากปลายทางไม่อยู่ในสถานะเปิดใช้งาน".into()));
            }
            AccountCode::MemberDeposits
        }
        _ => return Err(AppError::Validation("ช่องทางการเบิกจ่ายไม่ถูกต้อง".into())),
    };

    let spec = build_loan_disbursement_journal(
        credit_acct,
        principal,
        format!("เบิกจ่ายเงินกู้ตามสัญญา {}", contract_no),
    )?;
    let (jv_id, jv_no) = post_journal_entry(
        tx,
        fund_id,
        &input.disbursed_date,
        "loan_disbursement",
        &contract_no,
        &input.idempotency_key,
        actor_username,
        None,
        &spec,
    )?;

    if input.channel == "deposit_account" {
        let did = input.deposit_account_id.unwrap();
        let cur_bal: i64 = tx.query_row(
            "SELECT balance_satang FROM fund_deposit_accounts WHERE id = ?1",
            params![did],
            |r| r.get(0),
        )?;
        let new_bal = cur_bal + principal;
        let tx_no = next_running_code(tx, "DEP", true, 4)?;
        tx.execute(
            "INSERT INTO fund_deposit_transactions (
                uuid, fund_id, account_id, tx_no, tx_date, tx_type, channel,
                amount_satang, balance_after_satang, reference_note, idempotency_key,
                journal_entry_id, created_by, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 'deposit', 'loan_disbursement', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                Uuid::now_v7().to_string(),
                fund_id,
                did,
                tx_no,
                input.disbursed_date,
                principal,
                new_bal,
                format!("โอนเบิกจ่ายสัญญา {}", contract_no),
                format!("{}-DEP", input.idempotency_key),
                jv_id,
                actor_username,
                now
            ],
        )?;
        tx.execute(
            "UPDATE fund_deposit_accounts SET balance_satang = ?1, last_activity_date = ?2, updated_at = ?3, version = version + 1 WHERE id = ?4",
            params![new_bal, input.disbursed_date, now, did],
        )?;
    }

    tx.execute(
        "UPDATE fund_loan_contracts
         SET status = 'active', disbursed_date = ?1, disbursement_channel = ?2,
             disbursement_cash_account_id = ?3, disbursement_deposit_account_id = ?4,
             disbursement_journal_id = ?5, updated_at = ?6, version = version + 1
         WHERE id = ?7",
        params![
            input.disbursed_date,
            input.channel,
            input.cash_account_id,
            input.deposit_account_id,
            jv_id,
            now,
            input.contract_id
        ],
    )?;
    write_audit_log(
        tx,
        actor_username,
        "FUND_LOAN_DISBURSE",
        "fund_loan_contracts",
        &contract_no,
        Some("{\"status\":\"signed\"}"),
        Some(&format!("{{\"status\":\"active\",\"entry_no\":\"{}\"}}", jv_no)),
    )?;
    Ok(jv_no)
}

#[tauri::command]
pub fn disburse_fund_loan_contract(
    state: State<'_, AppState>,
    input: DisburseLoanInput,
) -> AppResult<String> {
    let mut conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.disburse")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", input.contract_id)?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "disburse_fund_loan_contract",
        &user.username,
        |tx| disburse_loan_contract_tx(tx, &input, &user.username),
    )
}

#[tauri::command]
pub fn list_fund_loan_applications(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundLoanApplicationDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT a.id, a.fund_id, a.app_no, a.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name,
                a.product_id, p.name, a.requested_amount_satang, a.requested_term,
                a.repayment_frequency, a.purpose, a.eligibility_snapshot_json,
                a.status, a.approved_amount_satang, a.approved_term, a.decision_reason,
                a.created_by, a.decided_by,
                (SELECT COUNT(*) FROM fund_loan_contracts c WHERE c.application_id = a.id),
                a.created_at
         FROM fund_loan_applications a
         JOIN fund_members fm ON fm.id = a.member_id
         JOIN residents r ON r.id = fm.resident_id
         JOIN fund_loan_products p ON p.id = a.product_id
         WHERE a.fund_id = ?1 ORDER BY a.id DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundLoanApplicationDto {
            id: r.get(0)?,
            fund_id: r.get(1)?,
            app_no: r.get(2)?,
            member_id: r.get(3)?,
            member_no: r.get(4)?,
            member_name: r.get(5)?,
            product_id: r.get(6)?,
            product_name: r.get(7)?,
            requested_amount_satang: r.get(8)?,
            requested_term: r.get(9)?,
            repayment_frequency: r.get(10)?,
            purpose: r.get(11)?,
            eligibility_snapshot_json: r.get(12)?,
            status: r.get(13)?,
            approved_amount_satang: r.get(14)?,
            approved_term: r.get(15)?,
            decision_reason: r.get(16)?,
            created_by: r.get(17)?,
            decided_by: r.get(18)?,
            has_contract: r.get::<_, i64>(19)? > 0,
            created_at: r.get(20)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn list_fund_loan_contracts(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundLoanContractDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT c.id, c.fund_id, c.contract_no, c.application_id, c.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name,
                c.product_id, p.name, c.principal_satang, c.outstanding_principal_satang,
                c.advance_credit_satang, c.status, c.signed_date, c.disbursed_date,
                c.maturity_date, c.closed_date, c.created_at
         FROM fund_loan_contracts c
         JOIN fund_members fm ON fm.id = c.member_id
         JOIN residents r ON r.id = fm.resident_id
         JOIN fund_loan_products p ON p.id = c.product_id
         WHERE c.fund_id = ?1 ORDER BY c.id DESC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundLoanContractDto {
            id: r.get(0)?,
            fund_id: r.get(1)?,
            contract_no: r.get(2)?,
            application_id: r.get(3)?,
            member_id: r.get(4)?,
            member_no: r.get(5)?,
            member_name: r.get(6)?,
            product_id: r.get(7)?,
            product_name: r.get(8)?,
            principal_satang: r.get(9)?,
            outstanding_principal_satang: r.get(10)?,
            advance_credit_satang: r.get(11)?,
            status: r.get(12)?,
            signed_date: r.get(13)?,
            disbursed_date: r.get(14)?,
            maturity_date: r.get(15)?,
            closed_date: r.get(16)?,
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
pub fn get_fund_loan_schedules(
    state: State<'_, AppState>,
    contract_id: i64,
) -> AppResult<Vec<FundLoanScheduleDto>> {
    let conn = state.conn.lock().map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.loans.view")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_loan_contracts WHERE id = ?1", contract_id)?;
    query_loan_schedules(&conn, contract_id)
}

pub fn query_loan_schedules(conn: &Connection, contract_id: i64) -> AppResult<Vec<FundLoanScheduleDto>> {
    let mut stmt = conn.prepare(
        "SELECT id, installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
         FROM fund_loan_schedules WHERE contract_id = ?1 ORDER BY installment_no ASC",
    )?;
    let rows = stmt.query_map(params![contract_id], |r| {
        Ok(FundLoanScheduleDto {
            id: r.get(0)?,
            installment_no: r.get(1)?,
            due_date: r.get(2)?,
            principal_due_satang: r.get(3)?,
            interest_due_satang: r.get(4)?,
            paid_principal_satang: r.get(5)?,
            paid_interest_satang: r.get(6)?,
            paid_penalty_satang: r.get(7)?,
            remaining_principal_after_satang: r.get(8)?,
            status: r.get(9)?,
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

    #[test]
    fn phase_f6_four_event_loan_origination_and_guards() {
        let dir = std::env::temp_dir().join(format!("village_fund_loan_test_{}", Uuid::now_v7()));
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
        conn.execute("INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, relation_to_head, status, created_at, updated_at) VALUES ('r2', 'RES-2', ?1, 'นาง', 'ผู้ค้ำ', 'สอง', 'female', 'spouse', 'active', ?2, ?2)", params![hid, now]).unwrap();
        let r2 = conn.last_insert_rowid();

        conn.execute("INSERT INTO fund_entities (uuid, code, name, reserve_policy_type, reserve_policy_value, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน', 'fixed_amount', 200000, ?1, ?1)", params![now]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 1500000, ?2, ?2)", params![fid, now]).unwrap();
        let cid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, status, created_at, updated_at) VALUES ('m1', ?1, ?2, 'FM-1', '2025-01-01', 'active', ?3, ?3)", params![fid, r1, now]).unwrap();
        let m1 = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, status, created_at, updated_at) VALUES ('m2', ?1, ?2, 'FM-2', '2025-01-01', 'active', ?3, ?3)", params![fid, r2, now]).unwrap();
        let m2 = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_loan_products (uuid, fund_id, code, name, interest_method, annual_rate_bps, min_amount_satang, max_amount_satang, required_guarantors, created_at, updated_at) VALUES ('lp1', ?1, 'LN1', 'กู้สามัญ', 'reducing_pmt', 1200, 100000, 2000000, 1, ?2, ?2)", params![fid, now]).unwrap();
        let lpid = conn.last_insert_rowid();

        // Self-guarantee MUST fail
        assert!(with_transaction(&mut conn, &dir, "self_g", "maker", |tx| {
            submit_loan_application_tx(tx, &SubmitLoanAppInput {
                fund_id: fid, member_id: m1, product_id: lpid, requested_amount_satang: 1_000_000,
                requested_term: 12, repayment_frequency: "monthly".into(), purpose: "ค้าขาย".into(),
                guarantor_member_ids: vec![m1], as_of_date: "2026-01-01".into(),
            }, maker_id, "maker")
        }).is_err());

        // Event 1: Valid application
        let (app_id, _, _) = with_transaction(&mut conn, &dir, "app", "maker", |tx| {
            submit_loan_application_tx(tx, &SubmitLoanAppInput {
                fund_id: fid, member_id: m1, product_id: lpid, requested_amount_satang: 1_200_000,
                requested_term: 12, repayment_frequency: "monthly".into(), purpose: "ทุนหมุนเวียน".into(),
                guarantor_member_ids: vec![m2], as_of_date: "2026-01-01".into(),
            }, maker_id, "maker")
        }).unwrap();

        // Event 2: Maker cannot self-approve
        assert!(with_transaction(&mut conn, &dir, "dec_self", "maker", |tx| {
            decide_loan_application_tx(tx, &DecideLoanAppInput {
                application_id: app_id, decision: "approved".into(), approved_amount_satang: None, approved_term: None, reason: "ok".into(),
            }, maker_id, "maker")
        }).is_err());

        // Checker approves partially (1,000,000 satang = 10,000 THB)
        with_transaction(&mut conn, &dir, "dec_ok", "checker", |tx| {
            decide_loan_application_tx(tx, &DecideLoanAppInput {
                application_id: app_id, decision: "partially_approved".into(),
                approved_amount_satang: Some(1_000_000), approved_term: Some(10), reason: "ปรับตามกำลังผ่อน".into(),
            }, checker_id, "checker")
        }).unwrap();

        // Event 3: Create contract + sign
        let (con_id, _) = with_transaction(&mut conn, &dir, "con", "maker", |tx| {
            create_loan_contract_tx(tx, app_id, "2026-01-02", "maker")
        }).unwrap();
        let sched_count: i64 = conn.query_row("SELECT COUNT(*) FROM fund_loan_schedules WHERE contract_id = ?1", params![con_id], |r| r.get(0)).unwrap();
        assert_eq!(sched_count, 10);

        // Disburse before signing MUST fail
        assert!(with_transaction(&mut conn, &dir, "disb_early", "maker", |tx| {
            disburse_loan_contract_tx(tx, &DisburseLoanInput {
                contract_id: con_id, disbursed_date: "2026-01-02".into(), channel: "cash".into(),
                cash_account_id: Some(cid), deposit_account_id: None, idempotency_key: "DSB-1".into(),
            }, "maker")
        }).is_err());

        conn.execute("UPDATE fund_loan_contracts SET status = 'signed', signed_date = '2026-01-02' WHERE id = ?1", params![con_id]).unwrap();

        // Event 4: Disburse succeeds (15,000 - 10,000 = 5,000 >= 2,000 reserve)
        with_transaction(&mut conn, &dir, "disb_ok", "maker", |tx| {
            disburse_loan_contract_tx(tx, &DisburseLoanInput {
                contract_id: con_id, disbursed_date: "2026-01-02".into(), channel: "cash".into(),
                cash_account_id: Some(cid), deposit_account_id: None, idempotency_key: "DSB-1".into(),
            }, "maker")
        }).unwrap();

        let (dr, cr): (i64, i64) = conn.query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(dr, cr);
        assert_eq!(dr, 1_000_000);
    }
}
