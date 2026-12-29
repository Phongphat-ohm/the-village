use axum::extract::{Path, State};
use axum::Json;
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    build_loan_disbursement_journal, check_loan_eligibility, generate_loan_schedule,
    require_non_negative_satang, require_positive_satang, EligibilityCheckInput,
    GuarantorCandidate, InterestBasis, LoanInterestMethod, LoanScheduleInput, RepaymentFrequency,
};
use village_core::validation::{normalize_upper_code, require_trimmed, validate_iso_date};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{
    evaluate_fund_liquidity_pg, next_fund_running_code, post_journal_entry_pg, require_fund_access,
};

#[derive(Debug, Deserialize)]
pub struct FundLoanProductInput {
    pub fund_id: i64,
    pub code: String,
    pub name: String,
    pub interest_method: String,
    pub annual_rate_bps: i32,
    pub interest_basis: String,
    pub min_amount_satang: i64,
    pub max_amount_satang: i64,
    pub min_term: i32,
    pub max_term: i32,
    pub min_membership_days: i32,
    pub max_deposit_multiplier_bps: Option<i64>,
    pub max_active_contracts_per_member: i32,
    pub required_guarantors: i32,
    pub max_guarantees_per_member: i32,
    pub grace_period_days: i32,
    pub penalty_type: String,
    pub penalty_value: i64,
    pub early_rebate_bps: i32,
}

#[derive(Debug, Deserialize)]
pub struct SubmitLoanApplicationInput {
    pub fund_id: i64,
    pub member_id: i64,
    pub product_id: i64,
    pub requested_amount_satang: i64,
    pub requested_term: i32,
    pub repayment_frequency: String,
    pub purpose: String,
    #[serde(default)]
    pub guarantor_member_ids: Vec<i64>,
    pub as_of_date: String,
}

#[derive(Debug, Deserialize)]
pub struct DecideLoanApplicationInput {
    pub application_id: i64,
    pub decision: String,
    pub approved_amount_satang: Option<i64>,
    pub approved_term: Option<i32>,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateLoanContractInput {
    pub application_id: i64,
    pub start_date: String,
}

#[derive(Debug, Deserialize)]
pub struct SignContractInput {
    pub signed_date: String,
}

#[derive(Debug, Deserialize)]
pub struct DisburseLoanInput {
    pub contract_id: i64,
    pub disbursed_date: String,
    pub channel: String,
    pub cash_account_id: Option<i64>,
    pub deposit_account_id: Option<i64>,
    pub idempotency_key: String,
}

pub async fn list_loan_products(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.loans.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, fund_id, code, name, interest_method, annual_rate_bps, interest_basis,
                min_amount_satang, max_amount_satang, min_term, max_term, min_membership_days,
                max_deposit_multiplier_bps, max_active_contracts_per_member,
                required_guarantors, max_guarantees_per_member, grace_period_days,
                penalty_type, penalty_value, early_rebate_bps, is_active
         FROM fund_loan_products WHERE fund_id = $1 ORDER BY code ASC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "code": r.get::<String, _>("code"),
                    "name": r.get::<String, _>("name"),
                    "interest_method": r.get::<String, _>("interest_method"),
                    "annual_rate_bps": r.get::<i32, _>("annual_rate_bps"),
                    "interest_basis": r.get::<String, _>("interest_basis"),
                    "min_amount_satang": r.get::<i64, _>("min_amount_satang"),
                    "max_amount_satang": r.get::<i64, _>("max_amount_satang"),
                    "min_term": r.get::<i32, _>("min_term"),
                    "max_term": r.get::<i32, _>("max_term"),
                    "min_membership_days": r.get::<i32, _>("min_membership_days"),
                    "max_deposit_multiplier_bps": r.get::<Option<i64>, _>("max_deposit_multiplier_bps"),
                    "max_active_contracts_per_member": r.get::<i32, _>("max_active_contracts_per_member"),
                    "required_guarantors": r.get::<i32, _>("required_guarantors"),
                    "max_guarantees_per_member": r.get::<i32, _>("max_guarantees_per_member"),
                    "grace_period_days": r.get::<i32, _>("grace_period_days"),
                    "penalty_type": r.get::<String, _>("penalty_type"),
                    "penalty_value": r.get::<i64, _>("penalty_value"),
                    "early_rebate_bps": r.get::<i32, _>("early_rebate_bps"),
                    "is_active": r.get::<bool, _>("is_active"),
                })
            })
            .collect(),
    ))
}

pub async fn create_loan_product(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<FundLoanProductInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.products.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    let code = normalize_upper_code(&input.code, "รหัสผลิตภัณฑ์สินเชื่อ")?;
    let name = require_trimmed(&input.name, "ชื่อผลิตภัณฑ์สินเชื่อ")?;
    require_non_negative_satang(input.min_amount_satang, "วงเงินขั้นต่ำ")?;
    require_positive_satang(input.max_amount_satang, "วงเงินสูงสุด")?;

    let now = Utc::now().to_rfc3339();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_loan_products (
            uuid, tenant_id, origin_device_id, version, fund_id, code, name,
            interest_method, annual_rate_bps, interest_basis,
            min_amount_satang, max_amount_satang, min_term, max_term,
            min_membership_days, max_deposit_multiplier_bps, max_active_contracts_per_member,
            required_guarantors, max_guarantees_per_member, grace_period_days,
            penalty_type, penalty_value, early_rebate_bps, is_active, created_at, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
            $16, $17, $18, $19, $20, $21, TRUE, $22, $22
         ) RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(&code)
    .bind(&name)
    .bind(&input.interest_method)
    .bind(input.annual_rate_bps)
    .bind(&input.interest_basis)
    .bind(input.min_amount_satang)
    .bind(input.max_amount_satang)
    .bind(input.min_term)
    .bind(input.max_term)
    .bind(input.min_membership_days)
    .bind(input.max_deposit_multiplier_bps)
    .bind(input.max_active_contracts_per_member)
    .bind(input.required_guarantors)
    .bind(input.max_guarantees_per_member)
    .bind(input.grace_period_days)
    .bind(&input.penalty_type)
    .bind(input.penalty_value)
    .bind(input.early_rebate_bps)
    .bind(&now)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn list_loan_applications(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.loans.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT a.id, a.fund_id, a.app_no, a.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name AS member_name,
                a.product_id, lp.name AS product_name,
                a.requested_amount_satang, a.requested_term, a.repayment_frequency,
                a.purpose, a.eligibility_snapshot_json, a.status,
                a.approved_amount_satang, a.approved_term, a.decision_reason,
                a.created_by, a.decided_by, a.created_at,
                EXISTS(SELECT 1 FROM fund_loan_contracts lc WHERE lc.application_id = a.id) AS has_contract
         FROM fund_loan_applications a
         JOIN fund_members fm ON fm.id = a.member_id
         JOIN residents r ON r.uuid = fm.resident_id
         JOIN fund_loan_products lp ON lp.id = a.product_id
         WHERE a.fund_id = $1 ORDER BY a.id DESC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "app_no": r.get::<String, _>("app_no"),
                    "member_id": r.get::<i64, _>("member_id"),
                    "member_no": r.get::<String, _>("member_no"),
                    "member_name": r.get::<String, _>("member_name"),
                    "product_id": r.get::<i64, _>("product_id"),
                    "product_name": r.get::<String, _>("product_name"),
                    "requested_amount_satang": r.get::<i64, _>("requested_amount_satang"),
                    "requested_term": r.get::<i32, _>("requested_term"),
                    "repayment_frequency": r.get::<String, _>("repayment_frequency"),
                    "purpose": r.get::<String, _>("purpose"),
                    "eligibility_snapshot_json": r.get::<String, _>("eligibility_snapshot_json"),
                    "status": r.get::<String, _>("status"),
                    "approved_amount_satang": r.get::<Option<i64>, _>("approved_amount_satang"),
                    "approved_term": r.get::<Option<i32>, _>("approved_term"),
                    "decision_reason": r.get::<String, _>("decision_reason"),
                    "created_by": r.get::<String, _>("created_by"),
                    "decided_by": r.get::<Option<String>, _>("decided_by"),
                    "has_contract": r.get::<bool, _>("has_contract"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn submit_loan_application(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SubmitLoanApplicationInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.apply")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.requested_amount_satang, "วงเงินขอกู้")?;
    validate_iso_date(&input.as_of_date, "วันที่ยื่นคำขอ")?;

    let mut tx = state.pool.begin().await?;
    let m_row = sqlx::query(
        "SELECT status, joined_date FROM fund_members WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.member_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสมาชิกกองทุน"))?;
    let p_row = sqlx::query(
        "SELECT annual_rate_bps, min_amount_satang, max_amount_satang, min_term, max_term,
                min_membership_days, max_deposit_multiplier_bps, max_active_contracts_per_member,
                required_guarantors, max_guarantees_per_member
         FROM fund_loan_products WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.product_id)
    .bind(input.fund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบผลิตภัณฑ์สินเชื่อ"))?;

    let total_dep: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_satang), 0)::BIGINT FROM fund_deposit_accounts WHERE member_id = $1 AND status != 'closed'",
    )
    .bind(input.member_id)
    .fetch_one(&mut *tx)
    .await?;
    let active_contracts: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM fund_loan_contracts WHERE member_id = $1 AND status != 'closed'",
    )
    .bind(input.member_id)
    .fetch_one(&mut *tx)
    .await?;
    let has_overdue: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM fund_loan_contracts WHERE member_id = $1 AND status IN ('overdue', 'defaulted'))",
    )
    .bind(input.member_id)
    .fetch_one(&mut *tx)
    .await?;

    let mut guarantors = Vec::new();
    for gid in &input.guarantor_member_ids {
        let g_status: String = sqlx::query_scalar("SELECT status FROM fund_members WHERE id = $1")
            .bind(*gid)
            .fetch_optional(&mut *tx)
            .await?
            .unwrap_or_else(|| "resigned".to_string());
        let g_cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM fund_loan_guarantors lg
             JOIN fund_loan_contracts lc ON lc.id = lg.contract_id
             WHERE lg.guarantor_member_id = $1 AND lg.status = 'active' AND lc.status != 'closed'",
        )
        .bind(*gid)
        .fetch_one(&mut *tx)
        .await?;
        guarantors.push(GuarantorCandidate {
            member_id: *gid,
            member_status: g_status,
            has_overdue_or_npl_loan: false,
            active_guarantee_count: g_cnt as u32,
        });
    }

    let joined_date = NaiveDate::parse_from_str(&m_row.get::<String, _>("joined_date"), "%Y-%m-%d")
        .map_err(|_| ApiError::internal("joined_date format invalid"))?;
    let as_of = NaiveDate::parse_from_str(&input.as_of_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("as_of_date format invalid"))?;
    let membership_days = (as_of - joined_date).num_days().max(0);

    let check = check_loan_eligibility(&EligibilityCheckInput {
        member_status: m_row.get("status"),
        membership_days,
        min_membership_days: p_row.get::<i32, _>("min_membership_days") as i64,
        member_total_deposit_satang: total_dep,
        requested_amount_satang: input.requested_amount_satang,
        min_amount_satang: p_row.get("min_amount_satang"),
        max_amount_satang: p_row.get("max_amount_satang"),
        max_deposit_multiplier_bps: p_row.get("max_deposit_multiplier_bps"),
        has_overdue_or_npl_loan: has_overdue,
        active_contracts_for_product: active_contracts as u32,
        max_active_contracts_for_product: p_row.get::<i32, _>("max_active_contracts_per_member") as u32,
        annual_rate_bps: p_row.get::<i32, _>("annual_rate_bps") as i64,
        borrower_member_id: input.member_id,
        required_guarantors: p_row.get::<i32, _>("required_guarantors") as u32,
        max_guarantees_per_member: p_row.get::<i32, _>("max_guarantees_per_member") as u32,
        guarantors,
    })?;
    if !check.eligible {
        return Err(ApiError::bad_request(check.blocking_reasons.join(" | ")));
    }

    let tenant_str = ctx.tenant_id.to_string();
    let app_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_loan_applications",
        "app_no",
        "LA",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let app_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_loan_applications (
            uuid, tenant_id, origin_device_id, version, fund_id, app_no, member_id, product_id,
            requested_amount_satang, requested_term, repayment_frequency, purpose,
            eligibility_snapshot_json, status, created_by_user_id, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'submitted', $12, $13, $14, $14)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(&app_no)
    .bind(input.member_id)
    .bind(input.product_id)
    .bind(input.requested_amount_satang)
    .bind(input.requested_term)
    .bind(&input.repayment_frequency)
    .bind(input.purpose.trim())
    .bind(serde_json::to_string(&check).unwrap_or_else(|_| "{}".into()))
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    for gid in &input.guarantor_member_ids {
        sqlx::query(
            "INSERT INTO fund_loan_guarantors (
                uuid, tenant_id, origin_device_id, version, application_id, guarantor_member_id,
                status, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, 'active', $5, $5)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tenant_str)
        .bind(app_id)
        .bind(*gid)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(Json(json!([app_no, check.warnings])))
}

pub async fn decide_loan_application(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<DecideLoanApplicationInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.approve")?;
    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT fund_id, status, created_by_user_id, requested_amount_satang, requested_term
         FROM fund_loan_applications WHERE id = $1",
    )
    .bind(input.application_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบคำขอกู้"))?;
    let fund_id: i64 = row.get("fund_id");
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    if row.get::<String, _>("status") != "submitted" {
        return Err(ApiError::bad_request("คำขอนี้ถูกพิจารณาไปแล้ว"));
    }
    if row.get::<Uuid, _>("created_by_user_id") == ctx.user_id {
        return Err(ApiError::bad_request("ผิดหลัก Maker-Checker: ผู้ยื่นคำขอไม่สามารถอนุมัติเองได้"));
    }

    let app_amt = if input.decision == "partially_approved" {
        input.approved_amount_satang
    } else if input.decision == "approved" {
        Some(row.get::<i64, _>("requested_amount_satang"))
    } else {
        None
    };
    let app_term = if input.decision == "partially_approved" {
        input.approved_term
    } else if input.decision == "approved" {
        Some(row.get::<i32, _>("requested_term"))
    } else {
        None
    };

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE fund_loan_applications
         SET status = $1, approved_amount_satang = $2, approved_term = $3,
             decision_reason = $4, decided_by_user_id = $5, decided_by = $6,
             decided_at = $7, version = version + 1, updated_at = $7
         WHERE id = $8",
    )
    .bind(&input.decision)
    .bind(app_amt)
    .bind(app_term)
    .bind(input.reason.trim())
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(&now)
    .bind(input.application_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn list_loan_contracts(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.loans.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT lc.id, lc.fund_id, lc.contract_no, lc.application_id, lc.member_id, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name AS member_name,
                lc.product_id, lp.name AS product_name,
                lc.principal_satang, lc.outstanding_principal_satang, lc.advance_credit_satang,
                lc.status, lc.signed_date, lc.disbursed_date, lc.maturity_date, lc.closed_date, lc.created_at
         FROM fund_loan_contracts lc
         JOIN fund_members fm ON fm.id = lc.member_id
         JOIN residents r ON r.uuid = fm.resident_id
         JOIN fund_loan_products lp ON lp.id = lc.product_id
         WHERE lc.fund_id = $1 ORDER BY lc.id DESC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "contract_no": r.get::<String, _>("contract_no"),
                    "application_id": r.get::<i64, _>("application_id"),
                    "member_id": r.get::<i64, _>("member_id"),
                    "member_no": r.get::<String, _>("member_no"),
                    "member_name": r.get::<String, _>("member_name"),
                    "product_id": r.get::<i64, _>("product_id"),
                    "product_name": r.get::<String, _>("product_name"),
                    "principal_satang": r.get::<i64, _>("principal_satang"),
                    "outstanding_principal_satang": r.get::<i64, _>("outstanding_principal_satang"),
                    "advance_credit_satang": r.get::<i64, _>("advance_credit_satang"),
                    "status": r.get::<String, _>("status"),
                    "signed_date": r.get::<Option<String>, _>("signed_date"),
                    "disbursed_date": r.get::<Option<String>, _>("disbursed_date"),
                    "maturity_date": r.get::<Option<String>, _>("maturity_date"),
                    "closed_date": r.get::<Option<String>, _>("closed_date"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn create_loan_contract(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateLoanContractInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.approve")?;
    validate_iso_date(&input.start_date, "วันที่เริ่มสัญญา")?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT a.fund_id, a.member_id, a.product_id, a.approved_amount_satang, a.approved_term,
                a.repayment_frequency, a.status,
                p.interest_method, p.annual_rate_bps, p.interest_basis
         FROM fund_loan_applications a
         JOIN fund_loan_products p ON p.id = a.product_id
         WHERE a.id = $1",
    )
    .bind(input.application_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบคำขอกู้"))?;

    let fund_id: i64 = row.get("fund_id");
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let status: String = row.get("status");
    if status != "approved" && status != "partially_approved" {
        return Err(ApiError::bad_request("ต้องเป็นคำขอกู้ที่อนุมัติแล้วเท่านั้น"));
    }
    let principal = row
        .get::<Option<i64>, _>("approved_amount_satang")
        .ok_or_else(|| ApiError::bad_request("ไม่พบวงเงินอนุมัติ"))?;
    let term = row
        .get::<Option<i32>, _>("approved_term")
        .ok_or_else(|| ApiError::bad_request("ไม่พบจำนวนงวดอนุมัติ"))?;

    let start_dt = NaiveDate::parse_from_str(&input.start_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("วันที่เริ่มสัญญาไม่ถูกต้อง"))?;
    let freq = match row.get::<String, _>("repayment_frequency").as_str() {
        "quarterly" => RepaymentFrequency::Quarterly,
        "semi_annual" => RepaymentFrequency::SemiAnnual,
        "annual" => RepaymentFrequency::Annual,
        "bullet" => RepaymentFrequency::Bullet,
        _ => RepaymentFrequency::Monthly,
    };
    let method = match row.get::<String, _>("interest_method").as_str() {
        "reducing_equal_principal" => LoanInterestMethod::ReducingEqualPrincipal,
        "flat_rate" => LoanInterestMethod::FlatRate,
        _ => LoanInterestMethod::ReducingPmt,
    };
    let basis = if row.get::<String, _>("interest_basis") == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };

    let sched = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: principal,
        annual_rate_bps: row.get::<i32, _>("annual_rate_bps") as i64,
        interest_method: method,
        frequency: freq,
        term_count: term as u32,
        disbursement_date: start_dt,
        interest_basis: basis,
        custom_due_dates: None,
    })?;
    let maturity = sched.rows.last().map(|s| s.due_date.format("%Y-%m-%d").to_string());

    let tenant_str = ctx.tenant_id.to_string();
    let contract_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_loan_contracts",
        "contract_no",
        "LN",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let terms_snap = json!({
        "interest_method": row.get::<String, _>("interest_method"),
        "annual_rate_bps": row.get::<i32, _>("annual_rate_bps"),
        "interest_basis": row.get::<String, _>("interest_basis"),
        "term": term,
        "repayment_frequency": row.get::<String, _>("repayment_frequency"),
    })
    .to_string();
    let contract_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_loan_contracts (
            uuid, tenant_id, origin_device_id, version, fund_id, contract_no, application_id,
            member_id, product_id, principal_satang, outstanding_principal_satang,
            advance_credit_satang, terms_snapshot_json, maturity_date, status, created_at, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $8, 0, $9, $10,
            'pending_signature', $11, $11
         ) RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(fund_id)
    .bind(&contract_no)
    .bind(input.application_id)
    .bind(row.get::<i64, _>("member_id"))
    .bind(row.get::<i64, _>("product_id"))
    .bind(principal)
    .bind(&terms_snap)
    .bind(maturity.as_deref())
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    for s in sched.rows {
        sqlx::query(
            "INSERT INTO fund_loan_schedules (
                contract_id, installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
             ) VALUES ($1, $2, $3, $4, $5, 0, 0, 0, $6, 'upcoming')",
        )
        .bind(contract_id)
        .bind(s.installment_no as i32)
        .bind(s.due_date.format("%Y-%m-%d").to_string())
        .bind(s.principal_due_satang)
        .bind(s.interest_due_satang)
        .bind(s.remaining_principal_after_satang)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query("UPDATE fund_loan_guarantors SET contract_id = $1 WHERE application_id = $2")
        .bind(contract_id)
        .bind(input.application_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(Json(json!({ "contract_no": contract_no })))
}

pub async fn confirm_contract_signed(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(contract_id): Path<i64>,
    Json(input): Json<SignContractInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.approve")?;
    validate_iso_date(&input.signed_date, "วันที่ลงนาม")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_loan_contracts WHERE id = $1")
        .bind(contract_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    sqlx::query(
        "UPDATE fund_loan_contracts SET status = 'signed', signed_date = $1, version = version + 1, updated_at = $2
         WHERE id = $3 AND status = 'pending_signature'",
    )
    .bind(&input.signed_date)
    .bind(Utc::now().to_rfc3339())
    .bind(contract_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn disburse_loan_contract(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<DisburseLoanInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.disburse")?;
    validate_iso_date(&input.disbursed_date, "วันที่เบิกจ่าย")?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT fund_id, contract_no, principal_satang, status FROM fund_loan_contracts WHERE id = $1 FOR UPDATE",
    )
    .bind(input.contract_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;
    let fund_id: i64 = row.get("fund_id");
    let contract_no: String = row.get("contract_no");
    let principal: i64 = row.get("principal_satang");
    let status: String = row.get("status");
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    if status != "signed" {
        return Err(ApiError::bad_request("สัญญาต้องลงนามเรียบร้อยแล้วก่อนเบิกจ่าย"));
    }

    if input.channel != "deposit_account" {
        let (_, _, avail) = evaluate_fund_liquidity_pg(&mut tx, fund_id, principal).await?;
        if avail < 0 {
            return Err(ApiError::bad_request("สภาพคล่องกองทุนไม่เพียงพอหลังหักเงินสำรองขั้นต่ำ"));
        }
    }

    let credit_acc = if input.channel == "bank" {
        village_core::fund::AccountCode::FundBank
    } else if input.channel == "deposit_account" {
        village_core::fund::AccountCode::MemberDeposits
    } else {
        village_core::fund::AccountCode::CashOnHand
    };
    let desc = format!("เบิกจ่ายเงินกู้ {contract_no}");
    let spec = build_loan_disbursement_journal(credit_acc, principal, &desc)?;
    let (je_id, entry_no) = post_journal_entry_pg(
        &mut tx,
        &ctx.tenant_id.to_string(),
        fund_id,
        &input.disbursed_date,
        "loan_disbursement",
        &input.contract_id.to_string(),
        &desc,
        &spec,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;

    let now = Utc::now().to_rfc3339();
    if input.channel == "deposit_account" {
        let dep_id = input
            .deposit_account_id
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีเงินฝากปลายทาง"))?;
        let new_bal: i64 = sqlx::query_scalar(
            "UPDATE fund_deposit_accounts SET balance_satang = balance_satang + $1, last_activity_date = $2, version = version + 1, updated_at = $3 WHERE id = $4 RETURNING balance_satang",
        )
        .bind(principal)
        .bind(&input.disbursed_date)
        .bind(&now)
        .bind(dep_id)
        .fetch_one(&mut *tx)
        .await?;
        let tx_no = next_fund_running_code(
            &mut tx,
            &ctx.tenant_id.to_string(),
            "fund_deposit_transactions",
            "tx_no",
            "DEP",
            5,
        )
        .await?;
        sqlx::query(
            "INSERT INTO fund_deposit_transactions (
                uuid, tenant_id, origin_device_id, version, fund_id, account_id, tx_no, tx_date,
                tx_type, channel, amount_satang, balance_after_satang, reference_note,
                journal_entry_id, idempotency_key, created_by, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'deposit', 'loan_disbursement', $7, $8, $9, $10, $11, $12, $13, $13)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(ctx.tenant_id.to_string())
        .bind(fund_id)
        .bind(dep_id)
        .bind(&tx_no)
        .bind(&input.disbursed_date)
        .bind(principal)
        .bind(new_bal)
        .bind(&desc)
        .bind(je_id)
        .bind(&input.idempotency_key)
        .bind(&ctx.username)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    } else {
        let cash_id = input
            .cash_account_id
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีเงินสด/ธนาคารที่จ่ายออก"))?;
        sqlx::query(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang - $1, version = version + 1, updated_at = $2 WHERE id = $3",
        )
        .bind(principal)
        .bind(&now)
        .bind(cash_id)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "UPDATE fund_loan_contracts
         SET status = 'active', disbursed_date = $1, disbursement_channel = $2,
             disbursement_cash_account_id = $3, disbursement_deposit_account_id = $4,
             disbursement_journal_id = $5, version = version + 1, updated_at = $6
         WHERE id = $7",
    )
    .bind(&input.disbursed_date)
    .bind(&input.channel)
    .bind(input.cash_account_id)
    .bind(input.deposit_account_id)
    .bind(je_id)
    .bind(&now)
    .bind(input.contract_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "entry_no": entry_no })))
}
