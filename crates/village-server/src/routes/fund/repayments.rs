use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    allocate_repayment, build_loan_repayment_journal, calculate_early_settlement,
    calculate_late_penalty, require_positive_satang, AccountCode, EarlySettlementInput,
    InstallmentStatus, InterestBasis, LoanInterestMethod, LoanScheduleRow, PenaltyType,
    RepaymentAllocationInput,
};
use village_core::validation::{require_trimmed, validate_iso_date};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{next_fund_running_code, post_journal_entry_pg, require_fund_access};

#[derive(Debug, Deserialize)]
pub struct LoanRepaymentInput {
    pub contract_id: i64,
    pub payment_date: String,
    pub channel: String,
    pub cash_account_id: Option<i64>,
    pub source_deposit_account_id: Option<i64>,
    pub amount_satang: i64,
    #[serde(default)]
    pub note: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
pub struct QuoteQuery {
    pub settlement_date: String,
}

#[derive(Debug, Deserialize)]
pub struct AgingRefreshInput {
    pub as_of_date: String,
}

#[derive(Debug, Deserialize)]
pub struct ReversalRequestInput {
    pub reason: String,
}

async fn load_schedule_rows_pg(
    pool: &sqlx::PgPool,
    contract_id: i64,
) -> ApiResult<Vec<LoanScheduleRow>> {
    let rows = sqlx::query(
        "SELECT installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
         FROM fund_loan_schedules WHERE contract_id = $1 ORDER BY installment_no ASC",
    )
    .bind(contract_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::new();
    for r in rows {
        let d = NaiveDate::parse_from_str(&r.get::<String, _>("due_date"), "%Y-%m-%d")
            .map_err(|_| ApiError::internal("due_date invalid"))?;
        let st = match r.get::<String, _>("status").as_str() {
            "partial" => InstallmentStatus::Partial,
            "paid" => InstallmentStatus::Paid,
            "waived" => InstallmentStatus::Waived,
            _ => InstallmentStatus::Upcoming,
        };
        out.push(LoanScheduleRow {
            installment_no: r.get::<i32, _>("installment_no") as u32,
            due_date: d,
            principal_due_satang: r.get("principal_due_satang"),
            interest_due_satang: r.get("interest_due_satang"),
            paid_principal_satang: r.get("paid_principal_satang"),
            paid_interest_satang: r.get("paid_interest_satang"),
            paid_penalty_satang: r.get("paid_penalty_satang"),
            remaining_principal_after_satang: r.get("remaining_principal_after_satang"),
            status: st,
        });
    }
    Ok(out)
}

pub async fn get_loan_schedules(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(contract_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.loans.view")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_loan_contracts WHERE id = $1")
        .bind(contract_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, installment_no, due_date, principal_due_satang, interest_due_satang,
                paid_principal_satang, paid_interest_satang, paid_penalty_satang,
                remaining_principal_after_satang, status
         FROM fund_loan_schedules WHERE contract_id = $1 ORDER BY installment_no ASC",
    )
    .bind(contract_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "installment_no": r.get::<i32, _>("installment_no"),
                    "due_date": r.get::<String, _>("due_date"),
                    "principal_due_satang": r.get::<i64, _>("principal_due_satang"),
                    "interest_due_satang": r.get::<i64, _>("interest_due_satang"),
                    "paid_principal_satang": r.get::<i64, _>("paid_principal_satang"),
                    "paid_interest_satang": r.get::<i64, _>("paid_interest_satang"),
                    "paid_penalty_satang": r.get::<i64, _>("paid_penalty_satang"),
                    "remaining_principal_after_satang": r.get::<i64, _>("remaining_principal_after_satang"),
                    "status": r.get::<String, _>("status"),
                })
            })
            .collect(),
    ))
}

pub async fn record_loan_repayment(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<LoanRepaymentInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.repay")?;
    require_positive_satang(input.amount_satang, "ยอดรับชำระ")?;
    validate_iso_date(&input.payment_date, "วันที่รับชำระ")?;

    let schedules = load_schedule_rows_pg(&state.pool, input.contract_id).await?;
    let mut tx = state.pool.begin().await?;
    if let Some(existing) = sqlx::query_scalar::<_, String>(
        "SELECT receipt_no FROM fund_loan_repayments WHERE idempotency_key = $1",
    )
    .bind(&input.idempotency_key)
    .fetch_optional(&mut *tx)
    .await?
    {
        return Ok(Json(json!({ "receipt_no": existing })));
    }

    let c_row = sqlx::query(
        "SELECT lc.fund_id, lc.contract_no, lc.outstanding_principal_satang, lc.advance_credit_satang,
                lc.status, lp.penalty_type, lp.penalty_value, lp.grace_period_days, lp.interest_basis
         FROM fund_loan_contracts lc
         JOIN fund_loan_products lp ON lp.id = lc.product_id
         WHERE lc.id = $1 FOR UPDATE OF lc",
    )
    .bind(input.contract_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;

    let fund_id: i64 = c_row.get("fund_id");
    let contract_no: String = c_row.get("contract_no");
    let out_principal: i64 = c_row.get("outstanding_principal_satang");
    let advance_before: i64 = c_row.get("advance_credit_satang");
    let status: String = c_row.get("status");
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    if status != "active" && status != "overdue" && status != "defaulted" {
        return Err(ApiError::bad_request("สัญญานี้ไม่อยู่ในสถานะรับชำระได้"));
    }

    let pay_date = NaiveDate::parse_from_str(&input.payment_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("วันที่รับชำระไม่ถูกต้อง"))?;
    let pen_type = match c_row.get::<String, _>("penalty_type").as_str() {
        "percent_per_annum" => PenaltyType::PercentPerAnnum,
        "fixed_per_installment" => PenaltyType::FixedPerInstallment,
        _ => PenaltyType::None,
    };
    let pen_val: i64 = c_row.get("penalty_value");
    let grace: i64 = c_row.get::<i32, _>("grace_period_days") as i64;
    let basis = if c_row.get::<String, _>("interest_basis") == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };

    let mut penalty_due = 0i64;
    for s in &schedules {
        if s.status != InstallmentStatus::Paid && s.status != InstallmentStatus::Waived {
            let overdue_p = (s.principal_due_satang - s.paid_principal_satang).max(0);
            penalty_due += calculate_late_penalty(
                overdue_p,
                s.due_date,
                pay_date,
                grace.max(0) as u32,
                pen_type,
                pen_val,
                basis,
            )?;
        }
    }

    let alloc = allocate_repayment(&RepaymentAllocationInput {
        payment_amount_satang: input.amount_satang,
        pending_penalty_satang: penalty_due,
        schedules: schedules.clone(),
        existing_advance_credit_satang: advance_before,
        payment_date: pay_date,
    })?;

    let debit_acc = if input.channel == "bank" {
        AccountCode::FundBank
    } else if input.channel == "deposit_account" {
        AccountCode::MemberDeposits
    } else {
        AccountCode::CashOnHand
    };
    let tenant_str = ctx.tenant_id.to_string();
    let desc = format!("รับชำระเงินกู้ {contract_no}");
    let prior_adv_applied = (advance_before - alloc.new_advance_credit_satang).max(0);
    let spec = build_loan_repayment_journal(
        debit_acc,
        input.amount_satang,
        prior_adv_applied,
        alloc.alloc_penalty_satang,
        alloc.alloc_interest_satang,
        alloc.alloc_principal_satang,
        alloc.alloc_advance_satang,
        &desc,
    )?;
    let (je_id, _) = post_journal_entry_pg(
        &mut tx,
        &tenant_str,
        fund_id,
        &input.payment_date,
        "loan_repayment",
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
            .source_deposit_account_id
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีเงินฝากสำหรับหักชำระ"))?;
        let cur_dep: i64 = sqlx::query_scalar(
            "SELECT balance_satang FROM fund_deposit_accounts WHERE id = $1 AND fund_id = $2 FOR UPDATE",
        )
        .bind(dep_id)
        .bind(fund_id)
        .fetch_one(&mut *tx)
        .await?;
        if cur_dep < input.amount_satang {
            return Err(ApiError::bad_request("ยอดเงินในบัญชีเงินฝากไม่เพียงพอ"));
        }
        let new_dep = cur_dep - input.amount_satang;
        sqlx::query(
            "UPDATE fund_deposit_accounts SET balance_satang = $1, last_activity_date = $2, version = version + 1, updated_at = $3 WHERE id = $4",
        )
        .bind(new_dep)
        .bind(&input.payment_date)
        .bind(&now)
        .bind(dep_id)
        .execute(&mut *tx)
        .await?;
        let tx_no = next_fund_running_code(
            &mut tx,
            &tenant_str,
            "fund_deposit_transactions",
            "tx_no",
            "WDR",
            5,
        )
        .await?;
        sqlx::query(
            "INSERT INTO fund_deposit_transactions (
                uuid, tenant_id, origin_device_id, version, fund_id, account_id, tx_no, tx_date,
                tx_type, channel, amount_satang, balance_after_satang, reference_note,
                journal_entry_id, idempotency_key, created_by, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'withdrawal', 'loan_repayment', $7, $8, $9, $10, $11, $12, $13, $13)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tenant_str)
        .bind(fund_id)
        .bind(dep_id)
        .bind(&tx_no)
        .bind(&input.payment_date)
        .bind(input.amount_satang)
        .bind(new_dep)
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
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีรับเงินกองทุน"))?;
        sqlx::query(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
        )
        .bind(input.amount_satang)
        .bind(&now)
        .bind(cash_id)
        .execute(&mut *tx)
        .await?;
    }

    for up in &alloc.updated_schedules {
        let st_str = match up.status {
            InstallmentStatus::Paid => "paid",
            InstallmentStatus::Partial => "partial",
            InstallmentStatus::Waived => "waived",
            InstallmentStatus::Upcoming => "upcoming",
        };
        sqlx::query(
            "UPDATE fund_loan_schedules
             SET paid_principal_satang = $1, paid_interest_satang = $2, paid_penalty_satang = $3, status = $4
             WHERE contract_id = $5 AND installment_no = $6",
        )
        .bind(up.paid_principal_satang)
        .bind(up.paid_interest_satang)
        .bind(up.paid_penalty_satang)
        .bind(st_str)
        .bind(input.contract_id)
        .bind(up.installment_no as i32)
        .execute(&mut *tx)
        .await?;
    }

    let new_out = (out_principal - alloc.alloc_principal_satang).max(0);
    let new_status = if new_out == 0 { "closed" } else { "active" };
    let closed_date = if new_out == 0 {
        Some(input.payment_date.as_str())
    } else {
        None
    };
    sqlx::query(
        "UPDATE fund_loan_contracts
         SET outstanding_principal_satang = $1, advance_credit_satang = $2,
             status = $3, closed_date = $4, version = version + 1, updated_at = $5
         WHERE id = $6",
    )
    .bind(new_out)
    .bind(alloc.new_advance_credit_satang)
    .bind(new_status)
    .bind(closed_date)
    .bind(&now)
    .bind(input.contract_id)
    .execute(&mut *tx)
    .await?;

    let receipt_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_loan_repayments",
        "receipt_no",
        "LRC",
        5,
    )
    .await?;
    sqlx::query(
        "INSERT INTO fund_loan_repayments (
            uuid, tenant_id, origin_device_id, version, fund_id, contract_id, receipt_no,
            payment_date, payment_type, channel, cash_account_id, source_deposit_account_id,
            total_paid_satang, alloc_penalty_satang, alloc_interest_satang,
            alloc_principal_satang, alloc_advance_satang, journal_entry_id,
            idempotency_key, created_by, note, created_at, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'regular', $7, $8, $9,
            $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19
         )",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(fund_id)
    .bind(input.contract_id)
    .bind(&receipt_no)
    .bind(&input.payment_date)
    .bind(&input.channel)
    .bind(input.cash_account_id)
    .bind(input.source_deposit_account_id)
    .bind(input.amount_satang)
    .bind(alloc.alloc_penalty_satang)
    .bind(alloc.alloc_interest_satang)
    .bind(alloc.alloc_principal_satang)
    .bind(alloc.alloc_advance_satang)
    .bind(je_id)
    .bind(&input.idempotency_key)
    .bind(&ctx.username)
    .bind(input.note.trim())
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(json!({ "receipt_no": receipt_no })))
}

pub async fn quote_early_settlement(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(contract_id): Path<i64>,
    Query(q): Query<QuoteQuery>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("fund.loans.view")?;
    validate_iso_date(&q.settlement_date, "วันที่ปิดบัญชี")?;
    let c_row = sqlx::query(
        "SELECT lc.fund_id, lc.outstanding_principal_satang, lc.advance_credit_satang,
                lp.annual_rate_bps, lp.interest_method, lp.interest_basis, lc.disbursed_date,
                lp.early_rebate_bps
         FROM fund_loan_contracts lc
         JOIN fund_loan_products lp ON lp.id = lc.product_id
         WHERE lc.id = $1",
    )
    .bind(contract_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;
    let fund_id: i64 = c_row.get("fund_id");
    require_fund_access(&state.pool, &ctx, fund_id).await?;

    let schedules = load_schedule_rows_pg(&state.pool, contract_id).await?;
    let settle_date = NaiveDate::parse_from_str(&q.settlement_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("วันที่ปิดบัญชีไม่ถูกต้อง"))?;
    let last_date_str: String = sqlx::query_scalar(
        "SELECT COALESCE(MAX(payment_date), $1) FROM fund_loan_repayments WHERE contract_id = $2 AND reversed_repayment_id IS NULL",
    )
    .bind(c_row.get::<Option<String>, _>("disbursed_date").unwrap_or_else(|| q.settlement_date.clone()))
    .bind(contract_id)
    .fetch_one(&state.pool)
    .await?;
    let last_date = NaiveDate::parse_from_str(&last_date_str, "%Y-%m-%d").unwrap_or(settle_date);
    let method = match c_row.get::<String, _>("interest_method").as_str() {
        "reducing_equal_principal" => LoanInterestMethod::ReducingEqualPrincipal,
        "flat_rate" => LoanInterestMethod::FlatRate,
        _ => LoanInterestMethod::ReducingPmt,
    };
    let basis = if c_row.get::<String, _>("interest_basis") == "actual_actual" {
        InterestBasis::ActualActual
    } else {
        InterestBasis::Actual365
    };
    let remaining_flat_interest: i64 = schedules
        .iter()
        .filter(|s| s.status != InstallmentStatus::Paid && s.status != InstallmentStatus::Waived)
        .map(|s| (s.interest_due_satang - s.paid_interest_satang).max(0))
        .sum();

    let quote = calculate_early_settlement(&EarlySettlementInput {
        interest_method: method,
        outstanding_principal_satang: c_row.get("outstanding_principal_satang"),
        annual_rate_bps: c_row.get::<i32, _>("annual_rate_bps") as i64,
        last_interest_date: last_date,
        settlement_date: settle_date,
        interest_basis: basis,
        unpaid_billed_interest_satang: 0,
        remaining_unearned_flat_interest_satang: remaining_flat_interest,
        flat_rate_rebate_bps: c_row.get::<i32, _>("early_rebate_bps") as i64,
        unpaid_penalty_satang: 0,
        existing_advance_credit_satang: c_row.get("advance_credit_satang"),
    })?;
    Ok(Json(serde_json::to_value(quote).unwrap()))
}

pub async fn refresh_loan_aging(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
    Json(input): Json<AgingRefreshInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.repay")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    validate_iso_date(&input.as_of_date, "วันที่ประเมิน")?;
    let npl_days: i64 = sqlx::query_scalar("SELECT npl_days_threshold FROM fund_entities WHERE id = $1")
        .bind(fund_id)
        .fetch_one(&state.pool)
        .await
        .map(|v: i32| v as i64)?;
    let as_of = NaiveDate::parse_from_str(&input.as_of_date, "%Y-%m-%d")
        .map_err(|_| ApiError::bad_request("วันที่ไม่ถูกต้อง"))?;

    let contracts: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_loan_contracts WHERE fund_id = $1 AND status IN ('active', 'overdue', 'defaulted')",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    let mut active_cnt = 0i64;
    let mut overdue_cnt = 0i64;
    let mut defaulted_cnt = 0i64;
    for cid in &contracts {
        let earliest: Option<String> = sqlx::query_scalar(
            "SELECT MIN(due_date) FROM fund_loan_schedules WHERE contract_id = $1 AND status NOT IN ('paid', 'waived')",
        )
        .bind(*cid)
        .fetch_one(&state.pool)
        .await?;
        let days = earliest
            .and_then(|s| NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok())
            .map(|d| (as_of - d).num_days().max(0))
            .unwrap_or(0);
        let new_status = if days >= npl_days {
            defaulted_cnt += 1;
            "defaulted"
        } else if days > 0 {
            overdue_cnt += 1;
            "overdue"
        } else {
            active_cnt += 1;
            "active"
        };
        sqlx::query("UPDATE fund_loan_contracts SET status = $1, version = version + 1, updated_at = $2 WHERE id = $3")
            .bind(new_status)
            .bind(Utc::now().to_rfc3339())
            .bind(*cid)
            .execute(&state.pool)
            .await?;
    }

    Ok(Json(json!({
        "checked_count": contracts.len() as i64,
        "active_count": active_cnt,
        "overdue_count": overdue_cnt,
        "defaulted_count": defaulted_cnt,
    })))
}

pub async fn list_loan_repayments(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(contract_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.loans.view")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_loan_contracts WHERE id = $1")
        .bind(contract_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสัญญากู้"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT id, contract_id, receipt_no, payment_date, payment_type, channel,
                total_paid_satang, alloc_penalty_satang, alloc_interest_satang,
                alloc_principal_satang, alloc_advance_satang,
                (reversed_repayment_id IS NOT NULL) AS is_reversed,
                created_by, approved_by, note, created_at
         FROM fund_loan_repayments WHERE contract_id = $1 ORDER BY id DESC",
    )
    .bind(contract_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "contract_id": r.get::<i64, _>("contract_id"),
                    "receipt_no": r.get::<String, _>("receipt_no"),
                    "payment_date": r.get::<String, _>("payment_date"),
                    "payment_type": r.get::<String, _>("payment_type"),
                    "channel": r.get::<String, _>("channel"),
                    "total_paid_satang": r.get::<i64, _>("total_paid_satang"),
                    "alloc_penalty_satang": r.get::<i64, _>("alloc_penalty_satang"),
                    "alloc_interest_satang": r.get::<i64, _>("alloc_interest_satang"),
                    "alloc_principal_satang": r.get::<i64, _>("alloc_principal_satang"),
                    "alloc_advance_satang": r.get::<i64, _>("alloc_advance_satang"),
                    "is_reversed": r.get::<bool, _>("is_reversed"),
                    "created_by": r.get::<String, _>("created_by"),
                    "approved_by": r.get::<Option<String>, _>("approved_by"),
                    "note": r.get::<String, _>("note"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn request_repayment_reversal(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(repayment_id): Path<i64>,
    Json(input): Json<ReversalRequestInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.loans.repay")?;
    let reason = require_trimmed(&input.reason, "เหตุผลในการกลับรายการ")?;
    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT fund_id, contract_id, total_paid_satang, (reversed_repayment_id IS NOT NULL) AS is_reversed FROM fund_loan_repayments WHERE id = $1",
    )
    .bind(repayment_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบใบเสร็จรับชำระ"))?;
    let fund_id: i64 = row.get("fund_id");
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    if row.get::<bool, _>("is_reversed") {
        return Err(ApiError::bad_request("ใบเสร็จนี้ถูกกลับรายการไปแล้ว"));
    }
    let req_no = next_fund_running_code(
        &mut tx,
        &ctx.tenant_id.to_string(),
        "fund_approval_requests",
        "request_no",
        "APV",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO fund_approval_requests (
            uuid, tenant_id, origin_device_id, version, fund_id, request_no, request_type,
            entity_type, entity_id, amount_satang, payload_json, reason, status,
            maker_user_id, maker_username, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, 'tx_reversal', 'fund_loan_repayments', $5, $6, $7, $8, 'pending', $9, $10, $11, $11)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(fund_id)
    .bind(&req_no)
    .bind(repayment_id.to_string())
    .bind(row.get::<i64, _>("total_paid_satang"))
    .bind(json!({ "repayment_id": repayment_id, "reason": reason }).to_string())
    .bind(&reason)
    .bind(ctx.user_id)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "request_no": req_no })))
}
