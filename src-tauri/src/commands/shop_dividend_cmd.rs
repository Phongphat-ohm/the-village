use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{calculate_dividend_payouts, round2, DividendMemberInput};
use village_core::sync_rules::validate_dividend_period_transition;

use crate::db::{shop_outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopDividendPayoutDto {
    pub id: i64,
    pub period_id: i64,
    pub member_id: i64,
    pub member_code_snapshot: String,
    pub member_name_snapshot: String,
    pub share_units_snapshot: i64,
    pub share_capital_snapshot: f64,
    pub eligible_purchase_amount: f64,
    pub share_dividend_amount: f64,
    pub patronage_refund_amount: f64,
    pub total_payout: f64,
    pub status: String,
    pub paid_at: Option<String>,
    pub paid_by: Option<String>,
    pub payout_method: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopDividendPeriodDto {
    pub id: i64,
    pub uuid: String,
    pub period_code: String,
    pub fiscal_year_be: i64,
    pub start_date: String,
    pub end_date: String,
    pub share_dividend_rate_pct: f64,
    pub patronage_refund_rate_pct: f64,
    pub total_share_capital: f64,
    pub total_eligible_purchases: f64,
    pub total_share_dividend: f64,
    pub total_patronage_refund: f64,
    pub grand_total_payout: f64,
    pub status: String,
    pub approved_by: Option<String>,
    pub approved_at: Option<String>,
    pub note: String,
    pub created_by: String,
    pub created_at: String,
    pub payouts: Vec<ShopDividendPayoutDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateDividendInput {
    pub fiscal_year_be: i64,
    pub start_date: String,
    pub end_date: String,
    pub share_dividend_rate_pct: f64,
    pub patronage_refund_rate_pct: f64,
    pub note: Option<String>,
}

fn load_payouts(conn: &rusqlite::Connection, period_id: i64) -> AppResult<Vec<ShopDividendPayoutDto>> {
    let mut stmt = conn.prepare(
        "SELECT id, period_id, member_id, member_code_snapshot, member_name_snapshot,
                share_units_snapshot, share_capital_snapshot, eligible_purchase_amount,
                share_dividend_amount, patronage_refund_amount, total_payout,
                status, paid_at, paid_by, payout_method
         FROM shop_dividend_payouts WHERE period_id = ?1 ORDER BY member_code_snapshot ASC",
    )?;
    let rows = stmt
        .query_map(params![period_id], |r| {
            Ok(ShopDividendPayoutDto {
                id: r.get(0)?,
                period_id: r.get(1)?,
                member_id: r.get(2)?,
                member_code_snapshot: r.get(3)?,
                member_name_snapshot: r.get(4)?,
                share_units_snapshot: r.get(5)?,
                share_capital_snapshot: r.get(6)?,
                eligible_purchase_amount: r.get(7)?,
                share_dividend_amount: r.get(8)?,
                patronage_refund_amount: r.get(9)?,
                total_payout: r.get(10)?,
                status: r.get(11)?,
                paid_at: r.get(12)?,
                paid_by: r.get(13)?,
                payout_method: r.get(14)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn load_period_by_id(conn: &rusqlite::Connection, id: i64) -> AppResult<ShopDividendPeriodDto> {
    let mut p = conn.query_row(
        "SELECT id, uuid, period_code, fiscal_year_be, start_date, end_date,
                share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, approved_by, approved_at, note, created_by, created_at
         FROM shop_dividend_periods WHERE id = ?1",
        params![id],
        |r| {
            Ok(ShopDividendPeriodDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                period_code: r.get(2)?,
                fiscal_year_be: r.get(3)?,
                start_date: r.get(4)?,
                end_date: r.get(5)?,
                share_dividend_rate_pct: r.get(6)?,
                patronage_refund_rate_pct: r.get(7)?,
                total_share_capital: r.get(8)?,
                total_eligible_purchases: r.get(9)?,
                total_share_dividend: r.get(10)?,
                total_patronage_refund: r.get(11)?,
                grand_total_payout: r.get(12)?,
                status: r.get(13)?,
                approved_by: r.get(14)?,
                approved_at: r.get(15)?,
                note: r.get(16)?,
                created_by: r.get(17)?,
                created_at: r.get(18)?,
                payouts: vec![],
            })
        },
    )?;
    p.payouts = load_payouts(conn, id)?;
    Ok(p)
}

#[tauri::command]
pub fn list_shop_dividend_periods(
    state: State<'_, AppState>,
) -> AppResult<Vec<ShopDividendPeriodDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.dividends.manage")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, period_code, fiscal_year_be, start_date, end_date,
                share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, approved_by, approved_at, note, created_by, created_at
         FROM shop_dividend_periods
         ORDER BY fiscal_year_be DESC, id DESC",
    )?;
    let mut periods = stmt
        .query_map([], |r| {
            Ok(ShopDividendPeriodDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                period_code: r.get(2)?,
                fiscal_year_be: r.get(3)?,
                start_date: r.get(4)?,
                end_date: r.get(5)?,
                share_dividend_rate_pct: r.get(6)?,
                patronage_refund_rate_pct: r.get(7)?,
                total_share_capital: r.get(8)?,
                total_eligible_purchases: r.get(9)?,
                total_share_dividend: r.get(10)?,
                total_patronage_refund: r.get(11)?,
                grand_total_payout: r.get(12)?,
                status: r.get(13)?,
                approved_by: r.get(14)?,
                approved_at: r.get(15)?,
                note: r.get(16)?,
                created_by: r.get(17)?,
                created_at: r.get(18)?,
                payouts: vec![],
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    if !periods.is_empty() {
        let mut pstmt = conn.prepare(
            "SELECT id, period_id, member_id, member_code_snapshot, member_name_snapshot,
                    share_units_snapshot, share_capital_snapshot, eligible_purchase_amount,
                    share_dividend_amount, patronage_refund_amount, total_payout,
                    status, paid_at, paid_by, payout_method
             FROM shop_dividend_payouts
             ORDER BY period_id ASC, member_code_snapshot ASC",
        )?;
        let mut map: std::collections::HashMap<i64, Vec<ShopDividendPayoutDto>> =
            std::collections::HashMap::with_capacity(periods.len());
        let rows = pstmt.query_map([], |r| {
            Ok(ShopDividendPayoutDto {
                id: r.get(0)?,
                period_id: r.get(1)?,
                member_id: r.get(2)?,
                member_code_snapshot: r.get(3)?,
                member_name_snapshot: r.get(4)?,
                share_units_snapshot: r.get(5)?,
                share_capital_snapshot: r.get(6)?,
                eligible_purchase_amount: r.get(7)?,
                share_dividend_amount: r.get(8)?,
                patronage_refund_amount: r.get(9)?,
                total_payout: r.get(10)?,
                status: r.get(11)?,
                paid_at: r.get(12)?,
                paid_by: r.get(13)?,
                payout_method: r.get(14)?,
            })
        })?;
        for row in rows {
            let payout = row?;
            map.entry(payout.period_id).or_default().push(payout);
        }
        for p in &mut periods {
            if let Some(list) = map.remove(&p.id) {
                p.payouts = list;
            }
        }
    }
    Ok(periods)
}

#[tauri::command]
pub fn create_or_recalculate_shop_dividend(
    state: State<'_, AppState>,
    input: CreateDividendInput,
) -> AppResult<ShopDividendPeriodDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.dividends.manage")?;
    if input.start_date.trim().is_empty() || input.end_date.trim().is_empty() {
        return Err(AppError::Validation("กรุณาระบุช่วงวันที่รอบปีบัญชี".into()));
    }
    let period_code = format!("DIV-{}", input.fiscal_year_be);
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_or_recalculate_shop_dividend",
        &user.username,
        |tx| {
            let existing: Option<(i64, String)> = tx
                .query_row(
                    "SELECT id, status FROM shop_dividend_periods WHERE period_code = ?1",
                    params![period_code],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            if let Some((_, ref status)) = existing {
                if status != "draft" {
                    return Err(AppError::InvalidOperation(
                        "รอบปันผลนี้ถูกอนุมัติแล้ว ไม่สามารถคำนวณใหม่ได้".into(),
                    ));
                }
            }

            // Aggregate active members + eligible paid purchases in period (net of returns)
            let mut mstmt = tx.prepare(
                "SELECT m.id, m.member_code, m.full_name, m.share_units, m.share_capital,
                        COALESCE((
                            SELECT SUM(s.total_amount - s.returned_amount)
                            FROM shop_sales s
                            WHERE s.member_id = m.id
                              AND s.status = 'completed'
                              AND s.payment_status = 'paid'
                              AND s.sale_date BETWEEN ?1 AND ?2
                        ), 0) AS eligible_purchase
                 FROM shop_members m
                 WHERE m.status = 'active'
                 ORDER BY m.member_code ASC",
            )?;
            let members: Vec<(i64, String, String, i64, f64, f64)> = mstmt
                .query_map(params![input.start_date, input.end_date], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(mstmt);

            let calc_inputs: Vec<DividendMemberInput> = members
                .iter()
                .map(|m| DividendMemberInput {
                    member_id: m.0,
                    share_capital: m.4,
                    eligible_purchase_amount: m.5,
                })
                .collect();
            let computed = calculate_dividend_payouts(
                &calc_inputs,
                input.share_dividend_rate_pct,
                input.patronage_refund_rate_pct,
            )?;

            let total_share_cap = round2(members.iter().map(|m| m.4).sum());
            let total_eligible = round2(members.iter().map(|m| m.5).sum());
            let total_share_div = round2(computed.iter().map(|c| c.share_dividend_amount).sum());
            let total_patronage = round2(computed.iter().map(|c| c.patronage_refund_amount).sum());
            let grand_total = round2(total_share_div + total_patronage);
            let note = input.note.unwrap_or_default().trim().to_string();

            let period_id = if let Some((pid, _)) = existing {
                tx.execute(
                    "UPDATE shop_dividend_periods SET
                        start_date = ?1, end_date = ?2, share_dividend_rate_pct = ?3,
                        patronage_refund_rate_pct = ?4, total_share_capital = ?5,
                        total_eligible_purchases = ?6, total_share_dividend = ?7,
                        total_patronage_refund = ?8, grand_total_payout = ?9,
                        note = ?10, version = version + 1, updated_at = ?11
                     WHERE id = ?12",
                    params![
                        input.start_date,
                        input.end_date,
                        input.share_dividend_rate_pct,
                        input.patronage_refund_rate_pct,
                        total_share_cap,
                        total_eligible,
                        total_share_div,
                        total_patronage,
                        grand_total,
                        note,
                        now,
                        pid,
                    ],
                )?;
                tx.execute("DELETE FROM shop_dividend_payouts WHERE period_id = ?1", params![pid])?;
                pid
            } else {
                tx.execute(
                    "INSERT INTO shop_dividend_periods (
                        uuid, period_code, fiscal_year_be, start_date, end_date,
                        share_dividend_rate_pct, patronage_refund_rate_pct,
                        total_share_capital, total_eligible_purchases,
                        total_share_dividend, total_patronage_refund, grand_total_payout,
                        status, note, created_by, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'draft', ?13, ?14, ?15, ?15)",
                    params![
                        Uuid::now_v7().to_string(),
                        period_code,
                        input.fiscal_year_be,
                        input.start_date,
                        input.end_date,
                        input.share_dividend_rate_pct,
                        input.patronage_refund_rate_pct,
                        total_share_cap,
                        total_eligible,
                        total_share_div,
                        total_patronage,
                        grand_total,
                        note,
                        user.username,
                        now,
                    ],
                )?;
                tx.last_insert_rowid()
            };

            for (m, c) in members.iter().zip(computed.iter()) {
                tx.execute(
                    "INSERT INTO shop_dividend_payouts (
                        uuid, period_id, member_id, member_code_snapshot, member_name_snapshot,
                        share_units_snapshot, share_capital_snapshot, eligible_purchase_amount,
                        share_dividend_amount, patronage_refund_amount, total_payout,
                        status, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'unpaid', ?12)",
                    params![
                        Uuid::now_v7().to_string(),
                        period_id,
                        m.0,
                        m.1,
                        m.2,
                        m.3,
                        m.4,
                        round2(m.5),
                        c.share_dividend_amount,
                        c.patronage_refund_amount,
                        c.total_payout,
                        now,
                    ],
                )?;
            }

            let dto = load_period_by_id(tx, period_id)?;
            write_audit_log(
                tx,
                &user.username,
                "CALC_DIVIDEND",
                "shop_dividend_periods",
                &period_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_dividend_period(tx, period_id, "upsert");
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn approve_shop_dividend_period(
    state: State<'_, AppState>,
    period_id: i64,
) -> AppResult<ShopDividendPeriodDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.dividends.manage")?;
    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "approve_shop_dividend_period",
        &user.username,
        |tx| {
            let cur: String = tx.query_row(
                "SELECT status FROM shop_dividend_periods WHERE id = ?1",
                params![period_id],
                |r| r.get(0),
            )?;
            validate_dividend_period_transition(&cur, "approved")?;
            tx.execute(
                "UPDATE shop_dividend_periods
                 SET status = 'approved', approved_by = ?1, approved_at = ?2, version = version + 1, updated_at = ?2
                 WHERE id = ?3",
                params![user.username, now, period_id],
            )?;
            let dto = load_period_by_id(tx, period_id)?;
            write_audit_log(
                tx,
                &user.username,
                "APPROVE_DIVIDEND",
                "shop_dividend_periods",
                &period_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_dividend_period(tx, period_id, "upsert");
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn pay_shop_dividend_payout(
    state: State<'_, AppState>,
    payout_id: i64,
    payout_method: String,
) -> AppResult<ShopDividendPeriodDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.dividends.manage")?;
    if payout_method != "cash" && payout_method != "transfer" {
        return Err(AppError::Validation("ช่องทางจ่ายเงินปันผลไม่ถูกต้อง".into()));
    }
    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "pay_shop_dividend_payout",
        &user.username,
        |tx| {
            let (period_id, period_status): (i64, String) = tx.query_row(
                "SELECT p.period_id, d.status
                 FROM shop_dividend_payouts p
                 JOIN shop_dividend_periods d ON d.id = p.period_id
                 WHERE p.id = ?1",
                params![payout_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if period_status == "draft" {
                return Err(AppError::InvalidOperation(
                    "กรุณาอนุมัติรอบปันผลก่อนบันทึกการจ่ายเงิน".into(),
                ));
            }
            tx.execute(
                "UPDATE shop_dividend_payouts
                 SET status = 'paid', paid_at = ?1, paid_by = ?2, payout_method = ?3,
                     version = version + 1, updated_at = ?1
                 WHERE id = ?4",
                params![now, user.username, payout_method, payout_id],
            )?;

            let remaining: i64 = tx.query_row(
                "SELECT COUNT(*) FROM shop_dividend_payouts WHERE period_id = ?1 AND status = 'unpaid'",
                params![period_id],
                |r| r.get(0),
            )?;
            if remaining == 0 {
                tx.execute(
                    "UPDATE shop_dividend_periods SET status = 'completed', version = version + 1, updated_at = ?1 WHERE id = ?2",
                    params![now, period_id],
                )?;
            }
            let _ = shop_outbox::enqueue_shop_dividend_period(tx, period_id, "upsert");
            load_period_by_id(tx, period_id)
        },
    )
}
