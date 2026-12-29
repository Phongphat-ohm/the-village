use rusqlite::{params, Transaction};
use serde_json::json;

use crate::error::AppResult;
use super::outbox::{enqueue_event, is_online};

/// Queues a single `fund_entities` row by ID.
pub fn enqueue_fund_entity(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, code, name, description, fiscal_start_month, fiscal_start_day,
                entry_fee_satang, reserve_policy_type, reserve_policy_value,
                withdrawal_approval_threshold_satang, npl_days_threshold, status,
                version, created_at, updated_at
         FROM fund_entities WHERE id = ?1",
        params![id],
        |r| {
            let u: String = r.get(0)?;
            let p = json!({
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "description": r.get::<_, String>(3)?,
                "fiscal_start_month": r.get::<_, i64>(4)?,
                "fiscal_start_day": r.get::<_, i64>(5)?,
                "entry_fee_satang": r.get::<_, i64>(6)?,
                "reserve_policy_type": r.get::<_, String>(7)?,
                "reserve_policy_value": r.get::<_, i64>(8)?,
                "withdrawal_approval_threshold_satang": r.get::<_, i64>(9)?,
                "npl_days_threshold": r.get::<_, i64>(10)?,
                "status": r.get::<_, String>(11)?,
                "version": r.get::<_, i64>(12)?,
                "created_at": r.get::<_, String>(13)?,
                "updated_at": r.get::<_, String>(14)?,
            });
            Ok((u, p.to_string()))
        },
    )?;
    enqueue_event(tx, "fund_entities", &uuid, op, &payload)
}

/// Queues a user's Per-Fund RBAC scoping (`fund_access_mode` + allowed fund UUIDs).
pub fn enqueue_user_fund_access(tx: &Transaction<'_>, user_id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (user_uuid, username, mode): (String, String, String) = tx.query_row(
        "SELECT uuid, username, fund_access_mode FROM users WHERE id = ?1",
        params![user_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let fund_uuids: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT f.uuid FROM user_fund_access ufa
             JOIN fund_entities f ON f.id = ufa.fund_id
             WHERE ufa.user_id = ?1 ORDER BY f.code ASC",
        )?;
        let rows = stmt
            .query_map(params![user_id], |r| r.get(0))?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    let payload = json!({
        "username": username,
        "fund_access_mode": mode,
        "fund_uuids": fund_uuids,
    })
    .to_string();
    enqueue_event(tx, "user_fund_access", &user_uuid, "upsert", &payload)
}

/// Enqueues ALL Community Fund records and Per-Fund RBAC scopes in strict FK order.
/// Used during initial snapshot sync when connecting a Desktop device to Cloud Server.
pub fn enqueue_all_fund_snapshot(tx: &Transaction<'_>) -> AppResult<usize> {
    if !is_online(tx) {
        return Ok(0);
    }
    let mut count = 0_usize;

    // 1. Fund Entities
    let fund_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM fund_entities ORDER BY id ASC")?;
        let rows = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in fund_ids {
        enqueue_fund_entity(tx, id, "upsert")?;
        count += 1;
    }

    // 2. Cash Accounts
    let cash_rows: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT c.uuid, f.uuid, c.code, c.name, c.account_type, c.bank_name,
                    c.account_no, c.balance_satang, c.is_active, c.version, c.created_at, c.updated_at
             FROM fund_cash_accounts c
             JOIN fund_entities f ON f.id = c.fund_id
             ORDER BY c.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let p = json!({
                    "fund_uuid": r.get::<_, String>(1)?,
                    "code": r.get::<_, String>(2)?,
                    "name": r.get::<_, String>(3)?,
                    "account_type": r.get::<_, String>(4)?,
                    "bank_name": r.get::<_, String>(5)?,
                    "account_no": r.get::<_, String>(6)?,
                    "balance_satang": r.get::<_, i64>(7)?,
                    "is_active": r.get::<_, i64>(8)? != 0,
                    "version": r.get::<_, i64>(9)?,
                    "created_at": r.get::<_, String>(10)?,
                    "updated_at": r.get::<_, String>(11)?,
                });
                Ok((u, p.to_string()))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (uuid, payload) in cash_rows {
        enqueue_event(tx, "fund_cash_accounts", &uuid, "upsert", &payload)?;
        count += 1;
    }

    // 3. Accounting Periods
    let period_rows: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT p.uuid, f.uuid, p.period_label, p.start_date, p.end_date,
                    p.status, p.closed_by, p.closed_at, p.version, p.created_at, p.updated_at
             FROM fund_accounting_periods p
             JOIN fund_entities f ON f.id = p.fund_id
             ORDER BY p.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let p = json!({
                    "fund_uuid": r.get::<_, String>(1)?,
                    "period_label": r.get::<_, String>(2)?,
                    "start_date": r.get::<_, String>(3)?,
                    "end_date": r.get::<_, String>(4)?,
                    "status": r.get::<_, String>(5)?,
                    "closed_by": r.get::<_, Option<String>>(6)?,
                    "closed_at": r.get::<_, Option<String>>(7)?,
                    "version": r.get::<_, i64>(8)?,
                    "created_at": r.get::<_, String>(9)?,
                    "updated_at": r.get::<_, String>(10)?,
                });
                Ok((u, p.to_string()))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (uuid, payload) in period_rows {
        enqueue_event(tx, "fund_accounting_periods", &uuid, "upsert", &payload)?;
        count += 1;
    }

    // 4. Fund Members (referenced by resident UUID)
    let member_rows: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT m.uuid, f.uuid, r.uuid, m.member_no, m.joined_date, m.status,
                    m.exit_date, m.exit_reason, m.note, m.version, m.created_at, m.updated_at
             FROM fund_members m
             JOIN fund_entities f ON f.id = m.fund_id
             JOIN residents r ON r.id = m.resident_id
             ORDER BY m.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let p = json!({
                    "fund_uuid": r.get::<_, String>(1)?,
                    "resident_uuid": r.get::<_, String>(2)?,
                    "member_no": r.get::<_, String>(3)?,
                    "joined_date": r.get::<_, String>(4)?,
                    "status": r.get::<_, String>(5)?,
                    "exit_date": r.get::<_, Option<String>>(6)?,
                    "exit_reason": r.get::<_, String>(7)?,
                    "note": r.get::<_, String>(8)?,
                    "version": r.get::<_, i64>(9)?,
                    "created_at": r.get::<_, String>(10)?,
                    "updated_at": r.get::<_, String>(11)?,
                });
                Ok((u, p.to_string()))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (uuid, payload) in member_rows {
        enqueue_event(tx, "fund_members", &uuid, "upsert", &payload)?;
        count += 1;
    }

    // 5. Deposit Products
    let dep_prod_rows: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT dp.uuid, f.uuid, dp.code, dp.name, dp.archetype,
                    dp.min_opening_satang, dp.min_balance_satang, dp.max_withdrawals_per_month,
                    dp.lock_days, dp.interest_basis, dp.posting_cycle, dp.wht_rate_bps,
                    dp.dormant_after_days, dp.is_active, dp.version, dp.created_at, dp.updated_at
             FROM fund_deposit_products dp
             JOIN fund_entities f ON f.id = dp.fund_id
             ORDER BY dp.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let p = json!({
                    "fund_uuid": r.get::<_, String>(1)?,
                    "code": r.get::<_, String>(2)?,
                    "name": r.get::<_, String>(3)?,
                    "archetype": r.get::<_, String>(4)?,
                    "min_opening_satang": r.get::<_, i64>(5)?,
                    "min_balance_satang": r.get::<_, i64>(6)?,
                    "max_withdrawals_per_month": r.get::<_, Option<i64>>(7)?,
                    "lock_days": r.get::<_, i64>(8)?,
                    "interest_basis": r.get::<_, String>(9)?,
                    "posting_cycle": r.get::<_, String>(10)?,
                    "wht_rate_bps": r.get::<_, i64>(11)?,
                    "dormant_after_days": r.get::<_, i64>(12)?,
                    "is_active": r.get::<_, i64>(13)? != 0,
                    "version": r.get::<_, i64>(14)?,
                    "created_at": r.get::<_, String>(15)?,
                    "updated_at": r.get::<_, String>(16)?,
                });
                Ok((u, p.to_string()))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (uuid, payload) in dep_prod_rows {
        enqueue_event(tx, "fund_deposit_products", &uuid, "upsert", &payload)?;
        count += 1;
    }

    // 6. Journal Entries (with nested lines — append-only by idempotency_key)
    let je_ids: Vec<(i64, String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT je.id, je.uuid, f.uuid FROM fund_journal_entries je
             JOIN fund_entities f ON f.id = je.fund_id
             ORDER BY je.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (je_id, je_uuid, fund_uuid) in je_ids {
        let lines: Vec<serde_json::Value> = {
            let mut stmt = tx.prepare(
                "SELECT account_code, account_name, debit_satang, credit_satang
                 FROM fund_journal_lines WHERE journal_entry_id = ?1 ORDER BY id ASC",
            )?;
            let rows = stmt
                .query_map(params![je_id], |r| {
                    Ok(json!({
                        "account_code": r.get::<_, String>(0)?,
                        "account_name": r.get::<_, String>(1)?,
                        "debit_satang": r.get::<_, i64>(2)?,
                        "credit_satang": r.get::<_, i64>(3)?,
                    }))
                })?
                .filter_map(Result::ok)
                .collect();
            rows
        };
        let payload: String = tx.query_row(
            "SELECT entry_no, entry_date, ref_type, ref_id, description, total_satang,
                    idempotency_key, created_by, created_at, updated_at
             FROM fund_journal_entries WHERE id = ?1",
            params![je_id],
            |r| {
                Ok(json!({
                    "fund_uuid": fund_uuid,
                    "entry_no": r.get::<_, String>(0)?,
                    "entry_date": r.get::<_, String>(1)?,
                    "ref_type": r.get::<_, String>(2)?,
                    "ref_id": r.get::<_, String>(3)?,
                    "description": r.get::<_, String>(4)?,
                    "total_satang": r.get::<_, i64>(5)?,
                    "idempotency_key": r.get::<_, String>(6)?,
                    "created_by": r.get::<_, String>(7)?,
                    "created_at": r.get::<_, String>(8)?,
                    "updated_at": r.get::<_, String>(9)?,
                    "lines": lines,
                })
                .to_string())
            },
        )?;
        enqueue_event(tx, "fund_journal_entries", &je_uuid, "create", &payload)?;
        count += 1;
    }

    // 7. Deposit Accounts
    let da_rows: Vec<(String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT da.uuid, f.uuid, fm.uuid, dp.uuid, da.account_no, da.balance_satang,
                    da.status, da.opened_date, da.last_activity_date, da.closed_date,
                    da.version, da.created_at, da.updated_at
             FROM fund_deposit_accounts da
             JOIN fund_entities f ON f.id = da.fund_id
             JOIN fund_members fm ON fm.id = da.member_id
             JOIN fund_deposit_products dp ON dp.id = da.product_id
             ORDER BY da.id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let p = json!({
                    "fund_uuid": r.get::<_, String>(1)?,
                    "member_uuid": r.get::<_, String>(2)?,
                    "product_uuid": r.get::<_, String>(3)?,
                    "account_no": r.get::<_, String>(4)?,
                    "balance_satang": r.get::<_, i64>(5)?,
                    "status": r.get::<_, String>(6)?,
                    "opened_date": r.get::<_, String>(7)?,
                    "last_activity_date": r.get::<_, String>(8)?,
                    "closed_date": r.get::<_, Option<String>>(9)?,
                    "version": r.get::<_, i64>(10)?,
                    "created_at": r.get::<_, String>(11)?,
                    "updated_at": r.get::<_, String>(12)?,
                });
                Ok((u, p.to_string()))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };
    for (uuid, payload) in da_rows {
        enqueue_event(tx, "fund_deposit_accounts", &uuid, "upsert", &payload)?;
        count += 1;
    }

    // 8. Per-Fund RBAC scopes
    let user_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM users ORDER BY id ASC")?;
        let rows = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for uid in user_ids {
        enqueue_user_fund_access(tx, uid)?;
        count += 1;
    }

    Ok(count)
}
