use axum::extract::{Path, State};
use axum::Json;
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::{
    build_operating_expense_journal, classify_aging, require_non_negative_satang,
    require_positive_satang, AgingBucket,
};
use village_core::validation::{require_trimmed, validate_iso_date};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{next_fund_running_code, post_journal_entry_pg, require_fund_access};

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

#[derive(Debug, Deserialize)]
pub struct ReconciliationInput {
    pub fund_id: i64,
    pub cash_account_id: i64,
    pub reconcile_date: String,
    pub counted_balance_satang: i64,
    #[serde(default)]
    pub note: String,
}

pub async fn get_financial_summary(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("fund.reports.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;

    let active_members: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::BIGINT FROM fund_members WHERE fund_id = $1 AND status = 'active'",
    )
    .bind(fund_id)
    .fetch_one(&state.pool)
    .await?;
    let total_cash: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_satang), 0)::BIGINT FROM fund_cash_accounts WHERE fund_id = $1 AND is_active = TRUE",
    )
    .bind(fund_id)
    .fetch_one(&state.pool)
    .await?;
    let total_deposits: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(balance_satang), 0)::BIGINT FROM fund_deposit_accounts WHERE fund_id = $1 AND status != 'closed'",
    )
    .bind(fund_id)
    .fetch_one(&state.pool)
    .await?;
    let total_loans: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(outstanding_principal_satang), 0)::BIGINT FROM fund_loan_contracts WHERE fund_id = $1 AND status IN ('active', 'overdue', 'defaulted')",
    )
    .bind(fund_id)
    .fetch_one(&state.pool)
    .await?;

    let tb_rows = sqlx::query(
        "SELECT l.account_code, l.account_name,
                COALESCE(SUM(l.debit_satang), 0)::BIGINT AS dr,
                COALESCE(SUM(l.credit_satang), 0)::BIGINT AS cr
         FROM fund_journal_lines l
         JOIN fund_journal_entries e ON e.id = l.journal_entry_id
         WHERE e.fund_id = $1
         GROUP BY l.account_code, l.account_name
         ORDER BY l.account_code ASC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    let mut tb_dr = 0i64;
    let mut tb_cr = 0i64;
    let mut income = 0i64;
    let mut expense = 0i64;
    let mut trial_balance = Vec::new();
    for r in tb_rows {
        let code: String = r.get("account_code");
        let dr: i64 = r.get("dr");
        let cr: i64 = r.get("cr");
        tb_dr += dr;
        tb_cr += cr;
        if code.starts_with('4') {
            income += cr - dr;
        } else if code.starts_with('5') {
            expense += dr - cr;
        }
        trial_balance.push(json!({
            "account_code": code,
            "account_name": r.get::<String, _>("account_name"),
            "debit_satang": dr,
            "credit_satang": cr,
        }));
    }

    let today = Utc::now().date_naive();
    let active_contracts = sqlx::query(
        "SELECT lc.outstanding_principal_satang,
                (SELECT MIN(due_date) FROM fund_loan_schedules s WHERE s.contract_id = lc.id AND s.status NOT IN ('paid', 'waived')) AS earliest_due
         FROM fund_loan_contracts lc
         WHERE lc.fund_id = $1 AND lc.status IN ('active', 'overdue', 'defaulted')",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    let (mut b0, mut b1, mut b2, mut b3, mut b4) = (0i64, 0i64, 0i64, 0i64, 0i64);
    for r in active_contracts {
        let out: i64 = r.get("outstanding_principal_satang");
        let earliest: Option<String> = r.get("earliest_due");
        let earliest_dt = earliest.and_then(|s| NaiveDate::parse_from_str(&s, "%Y-%m-%d").ok());
        let (_dpd, bucket, _st) = classify_aging(earliest_dt, today, 5, 90);
        match bucket {
            AgingBucket::Current => b0 += out,
            AgingBucket::Days1To30 => b1 += out,
            AgingBucket::Days31To60 => b2 += out,
            AgingBucket::Days61To90 => b3 += out,
            AgingBucket::Over90 => b4 += out,
        }
    }

    Ok(Json(json!({
        "fund_id": fund_id,
        "active_members": active_members,
        "total_cash_bank_satang": total_cash,
        "total_deposits_satang": total_deposits,
        "total_loans_outstanding_satang": total_loans,
        "total_income_satang": income,
        "total_expense_satang": expense,
        "net_surplus_satang": income - expense,
        "trial_balance_debit_satang": tb_dr,
        "trial_balance_credit_satang": tb_cr,
        "trial_balance": trial_balance,
        "aging": {
            "current_satang": b0,
            "days_1_30_satang": b1,
            "days_31_60_satang": b2,
            "days_61_90_satang": b3,
            "over_90_satang": b4,
        },
    })))
}

pub async fn record_operating_expense(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<OperatingExpenseInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.accounting.reconcile")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_positive_satang(input.amount_satang, "จำนวนเงินค่าใช้จ่าย")?;
    validate_iso_date(&input.expense_date, "วันที่จ่าย")?;
    let cat = require_trimmed(&input.category, "หมวดหมู่")?;
    let desc = require_trimmed(&input.description, "รายละเอียด")?;

    let mut tx = state.pool.begin().await?;
    let (acc_type, bal): (String, i64) = sqlx::query_as(
        "SELECT account_type, balance_satang FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2 FOR UPDATE",
    )
    .bind(input.cash_account_id)
    .bind(input.fund_id)
    .fetch_one(&mut *tx)
    .await?;
    if bal < input.amount_satang {
        return Err(ApiError::bad_request("ยอดเงินสด/ธนาคารไม่เพียงพอ"));
    }

    let tenant_str = ctx.tenant_id.to_string();
    let exp_no = next_fund_running_code(
        &mut tx,
        &tenant_str,
        "fund_operating_expenses",
        "expense_no",
        "EXP",
        5,
    )
    .await?;
    let spec = build_operating_expense_journal(acc_type == "bank", input.amount_satang, &desc)?;
    let (je_id, _) = post_journal_entry_pg(
        &mut tx,
        &tenant_str,
        input.fund_id,
        &input.expense_date,
        "operating_expense",
        &exp_no,
        &desc,
        &spec,
        &input.idempotency_key,
        &ctx.username,
    )
    .await?;

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO fund_operating_expenses (
            uuid, tenant_id, origin_device_id, version, fund_id, expense_no, expense_date,
            category, description, cash_account_id, amount_satang, journal_entry_id,
            created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&tenant_str)
    .bind(input.fund_id)
    .bind(&exp_no)
    .bind(&input.expense_date)
    .bind(&cat)
    .bind(&desc)
    .bind(input.cash_account_id)
    .bind(input.amount_satang)
    .bind(je_id)
    .bind(&ctx.username)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE fund_cash_accounts SET balance_satang = balance_satang - $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.amount_satang)
    .bind(&now)
    .bind(input.cash_account_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "expense_no": exp_no })))
}

pub async fn list_operating_expenses(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.reports.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT e.id, e.expense_no, e.expense_date, e.category, e.description,
                c.name AS cash_account_name, e.amount_satang, e.created_by
         FROM fund_operating_expenses e
         JOIN fund_cash_accounts c ON c.id = e.cash_account_id
         WHERE e.fund_id = $1 ORDER BY e.id DESC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "expense_no": r.get::<String, _>("expense_no"),
                    "expense_date": r.get::<String, _>("expense_date"),
                    "category": r.get::<String, _>("category"),
                    "description": r.get::<String, _>("description"),
                    "cash_account_name": r.get::<String, _>("cash_account_name"),
                    "amount_satang": r.get::<i64, _>("amount_satang"),
                    "created_by": r.get::<String, _>("created_by"),
                })
            })
            .collect(),
    ))
}

pub async fn record_reconciliation(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<ReconciliationInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.accounting.reconcile")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    require_non_negative_satang(input.counted_balance_satang, "ยอดตรวจนับจริง")?;
    validate_iso_date(&input.reconcile_date, "วันที่ตรวจนับ")?;

    let ledger: i64 = sqlx::query_scalar(
        "SELECT balance_satang FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
    )
    .bind(input.cash_account_id)
    .bind(input.fund_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินสด/ธนาคาร"))?;

    let variance = input.counted_balance_satang - ledger;
    if variance != 0 && input.note.trim().is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุหมายเหตุอธิบายผลต่างในการกระทบยอด"));
    }

    let now = Utc::now().to_rfc3339();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_reconciliations (
            uuid, tenant_id, origin_device_id, version, fund_id, cash_account_id,
            reconcile_date, ledger_balance_satang, counted_balance_satang, variance_satang,
            note, created_by, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(input.cash_account_id)
    .bind(&input.reconcile_date)
    .bind(ledger)
    .bind(input.counted_balance_satang)
    .bind(variance)
    .bind(input.note.trim())
    .bind(&ctx.username)
    .bind(&now)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn list_reconciliations(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("fund.reports.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT rc.id, c.name AS cash_account_name, rc.reconcile_date,
                rc.ledger_balance_satang, rc.counted_balance_satang, rc.variance_satang,
                rc.note, rc.created_by
         FROM fund_reconciliations rc
         JOIN fund_cash_accounts c ON c.id = rc.cash_account_id
         WHERE rc.fund_id = $1 ORDER BY rc.id DESC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                json!({
                    "id": r.get::<i64, _>("id"),
                    "cash_account_name": r.get::<String, _>("cash_account_name"),
                    "reconcile_date": r.get::<String, _>("reconcile_date"),
                    "ledger_balance_satang": r.get::<i64, _>("ledger_balance_satang"),
                    "counted_balance_satang": r.get::<i64, _>("counted_balance_satang"),
                    "variance_satang": r.get::<i64, _>("variance_satang"),
                    "note": r.get::<String, _>("note"),
                    "created_by": r.get::<String, _>("created_by"),
                })
            })
            .collect(),
    ))
}
