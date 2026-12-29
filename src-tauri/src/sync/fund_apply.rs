use chrono::Utc;
use rusqlite::{params, Transaction};
use serde_json::Value;
use village_core::sync_rules::{resolve_lww, SyncDecision};

use crate::error::AppResult;
use super::apply::RemoteSyncEvent;

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

fn opt_s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty())
        .map(ToString::to_string)
}

fn should_apply_lww(
    tx: &Transaction<'_>,
    table: &str,
    uuid: &str,
    incoming_ts: &str,
    incoming_dev: &str,
) -> bool {
    let sql = format!("SELECT updated_at, origin_device_id FROM {table} WHERE uuid = ?1");
    let existing: Option<(String, String)> = tx
        .query_row(&sql, params![uuid], |r| Ok((r.get(0)?, r.get(1)?)))
        .ok();
    match existing {
        Some((lt, ld)) => resolve_lww(&lt, &ld, incoming_ts, incoming_dev) == SyncDecision::ApplyIncoming,
        None => true,
    }
}

/// Applies a remote `fund_*` or `user_fund_access` event pulled from Cloud Server into local SQLite.
pub fn apply_remote_fund_event(tx: &Transaction<'_>, ev: &RemoteSyncEvent) -> AppResult<bool> {
    let p = &ev.payload_json;
    let now = Utc::now().to_rfc3339();
    let created_ts = opt_s(p, "created_at").unwrap_or_else(|| now.clone());
    let updated_ts = opt_s(p, "updated_at").unwrap_or_else(|| now.clone());

    match ev.entity_type.as_str() {
        "fund_entities" => {
            if !should_apply_lww(tx, "fund_entities", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_entities (
                    uuid, origin_device_id, version, code, name, description,
                    fiscal_start_month, fiscal_start_day, entry_fee_satang,
                    reserve_policy_type, reserve_policy_value,
                    withdrawal_approval_threshold_satang, npl_days_threshold,
                    status, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    version = excluded.version,
                    code = excluded.code,
                    name = excluded.name,
                    description = excluded.description,
                    fiscal_start_month = excluded.fiscal_start_month,
                    fiscal_start_day = excluded.fiscal_start_day,
                    entry_fee_satang = excluded.entry_fee_satang,
                    reserve_policy_type = excluded.reserve_policy_type,
                    reserve_policy_value = excluded.reserve_policy_value,
                    withdrawal_approval_threshold_satang = excluded.withdrawal_approval_threshold_satang,
                    npl_days_threshold = excluded.npl_days_threshold,
                    status = excluded.status,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    s(p, "code"),
                    s(p, "name"),
                    s(p, "description"),
                    p.get("fiscal_start_month").and_then(|v| v.as_i64()).unwrap_or(1),
                    p.get("fiscal_start_day").and_then(|v| v.as_i64()).unwrap_or(1),
                    p.get("entry_fee_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    opt_s(p, "reserve_policy_type").unwrap_or_else(|| "percent_of_deposits".into()),
                    p.get("reserve_policy_value").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("withdrawal_approval_threshold_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("npl_days_threshold").and_then(|v| v.as_i64()).unwrap_or(90),
                    opt_s(p, "status").unwrap_or_else(|| "active".into()),
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_cash_accounts" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let Some(fund_id) = fund_id else { return Ok(false); };
            if !should_apply_lww(tx, "fund_cash_accounts", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_cash_accounts (
                    uuid, origin_device_id, version, fund_id, code, name,
                    account_type, bank_name, account_no, balance_satang, is_active,
                    created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    version = excluded.version,
                    name = excluded.name,
                    bank_name = excluded.bank_name,
                    account_no = excluded.account_no,
                    balance_satang = excluded.balance_satang,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    fund_id,
                    s(p, "code"),
                    s(p, "name"),
                    opt_s(p, "account_type").unwrap_or_else(|| "cash".into()),
                    s(p, "bank_name"),
                    s(p, "account_no"),
                    p.get("balance_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    if p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true) { 1 } else { 0 },
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_accounting_periods" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let Some(fund_id) = fund_id else { return Ok(false); };
            if !should_apply_lww(tx, "fund_accounting_periods", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_accounting_periods (
                    uuid, origin_device_id, version, fund_id, period_label, start_date,
                    end_date, status, closed_by, closed_at, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
                 ON CONFLICT(uuid) DO UPDATE SET
                    status = excluded.status,
                    closed_by = excluded.closed_by,
                    closed_at = excluded.closed_at,
                    version = excluded.version,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    fund_id,
                    s(p, "period_label"),
                    s(p, "start_date"),
                    s(p, "end_date"),
                    opt_s(p, "status").unwrap_or_else(|| "open".into()),
                    opt_s(p, "closed_by"),
                    opt_s(p, "closed_at"),
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_members" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let resident_id: Option<i64> = tx
                .query_row("SELECT id FROM residents WHERE uuid = ?1", params![s(p, "resident_uuid")], |r| r.get(0))
                .ok();
            let (Some(fund_id), Some(resident_id)) = (fund_id, resident_id) else {
                return Ok(false);
            };
            if !should_apply_lww(tx, "fund_members", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_members (
                    uuid, origin_device_id, version, fund_id, resident_id, member_no,
                    joined_date, status, exit_date, exit_reason, note, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(uuid) DO UPDATE SET
                    status = excluded.status,
                    exit_date = excluded.exit_date,
                    exit_reason = excluded.exit_reason,
                    note = excluded.note,
                    version = excluded.version,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    fund_id,
                    resident_id,
                    s(p, "member_no"),
                    s(p, "joined_date"),
                    opt_s(p, "status").unwrap_or_else(|| "active".into()),
                    opt_s(p, "exit_date"),
                    s(p, "exit_reason"),
                    s(p, "note"),
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_deposit_products" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let Some(fund_id) = fund_id else { return Ok(false); };
            if !should_apply_lww(tx, "fund_deposit_products", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_deposit_products (
                    uuid, origin_device_id, version, fund_id, code, name, archetype,
                    min_opening_satang, min_balance_satang, max_withdrawals_per_month, lock_days,
                    interest_basis, posting_cycle, wht_rate_bps, dormant_after_days,
                    is_active, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)
                 ON CONFLICT(uuid) DO UPDATE SET
                    name = excluded.name,
                    is_active = excluded.is_active,
                    version = excluded.version,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    fund_id,
                    s(p, "code"),
                    s(p, "name"),
                    opt_s(p, "archetype").unwrap_or_else(|| "savings".into()),
                    p.get("min_opening_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("min_balance_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("max_withdrawals_per_month").and_then(|v| v.as_i64()),
                    p.get("lock_days").and_then(|v| v.as_i64()).unwrap_or(0),
                    opt_s(p, "interest_basis").unwrap_or_else(|| "actual_365".into()),
                    opt_s(p, "posting_cycle").unwrap_or_else(|| "annual".into()),
                    p.get("wht_rate_bps").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("dormant_after_days").and_then(|v| v.as_i64()).unwrap_or(365),
                    if p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true) { 1 } else { 0 },
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_deposit_accounts" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let member_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_members WHERE uuid = ?1", params![s(p, "member_uuid")], |r| r.get(0))
                .ok();
            let product_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_deposit_products WHERE uuid = ?1", params![s(p, "product_uuid")], |r| r.get(0))
                .ok();
            let (Some(fund_id), Some(member_id), Some(product_id)) = (fund_id, member_id, product_id) else {
                return Ok(false);
            };
            if !should_apply_lww(tx, "fund_deposit_accounts", &ev.entity_uuid, &updated_ts, &ev.origin_device_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO fund_deposit_accounts (
                    uuid, origin_device_id, version, fund_id, member_id, product_id,
                    account_no, balance_satang, status, opened_date, last_activity_date, closed_date,
                    created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
                 ON CONFLICT(uuid) DO UPDATE SET
                    balance_satang = excluded.balance_satang,
                    status = excluded.status,
                    last_activity_date = excluded.last_activity_date,
                    closed_date = excluded.closed_date,
                    version = excluded.version,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    p.get("version").and_then(|v| v.as_i64()).unwrap_or(1),
                    fund_id,
                    member_id,
                    product_id,
                    s(p, "account_no"),
                    p.get("balance_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    opt_s(p, "status").unwrap_or_else(|| "open".into()),
                    s(p, "opened_date"),
                    s(p, "last_activity_date"),
                    opt_s(p, "closed_date"),
                    created_ts,
                    updated_ts,
                ],
            )?;
            Ok(true)
        }
        "fund_journal_entries" => {
            let fund_id: Option<i64> = tx
                .query_row("SELECT id FROM fund_entities WHERE uuid = ?1", params![s(p, "fund_uuid")], |r| r.get(0))
                .ok();
            let Some(fund_id) = fund_id else { return Ok(false); };
            let rows_affected = tx.execute(
                "INSERT OR IGNORE INTO fund_journal_entries (
                    uuid, origin_device_id, version, fund_id, entry_no, entry_date,
                    ref_type, ref_id, description, total_satang, idempotency_key,
                    created_by, created_at, updated_at
                 ) VALUES (?1,?2,1,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    fund_id,
                    s(p, "entry_no"),
                    s(p, "entry_date"),
                    s(p, "ref_type"),
                    s(p, "ref_id"),
                    s(p, "description"),
                    p.get("total_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                    s(p, "idempotency_key"),
                    s(p, "created_by"),
                    created_ts,
                    updated_ts,
                ],
            )?;
            if rows_affected > 0 {
                let je_id = tx.last_insert_rowid();
                if let Some(lines) = p.get("lines").and_then(|v| v.as_array()) {
                    for line in lines {
                        tx.execute(
                            "INSERT INTO fund_journal_lines (
                                journal_entry_id, account_code, account_name, debit_satang, credit_satang
                             ) VALUES (?1,?2,?3,?4,?5)",
                            params![
                                je_id,
                                s(line, "account_code"),
                                s(line, "account_name"),
                                line.get("debit_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                                line.get("credit_satang").and_then(|v| v.as_i64()).unwrap_or(0),
                            ],
                        )?;
                    }
                }
            }
            Ok(rows_affected > 0)
        }
        "user_fund_access" => {
            let user_id: Option<i64> = tx
                .query_row("SELECT id FROM users WHERE username = ?1", params![s(p, "username")], |r| r.get(0))
                .ok();
            let Some(user_id) = user_id else { return Ok(false); };
            let mode = opt_s(p, "fund_access_mode").unwrap_or_else(|| "selected".into());
            tx.execute(
                "UPDATE users SET fund_access_mode = ?1 WHERE id = ?2",
                params![mode, user_id],
            )?;
            tx.execute("DELETE FROM user_fund_access WHERE user_id = ?1", params![user_id])?;
            if mode == "selected" {
                if let Some(arr) = p.get("fund_uuids").and_then(|v| v.as_array()) {
                    for u in arr.iter().filter_map(|v| v.as_str()) {
                        tx.execute(
                            "INSERT OR IGNORE INTO user_fund_access (user_id, fund_id)
                             SELECT ?1, id FROM fund_entities WHERE uuid = ?2",
                            params![user_id, u],
                        )?;
                    }
                }
            }
            Ok(true)
        }
        _ => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use rusqlite::Connection;
    use serde_json::json;
    use uuid::Uuid;

    #[test]
    fn fund_apply_handles_entities_journals_idempotently_and_user_fund_access() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        run_migrations(&conn).unwrap();

        let now = Utc::now().to_rfc3339();
        let super_role_id: i64 = conn
            .query_row("SELECT id FROM roles WHERE code = 'super_admin'", [], |r| r.get(0))
            .unwrap();
        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, must_change_password, created_at, updated_at)
             VALUES (?1, 'treasurer1', 'hash', 'เหรัญญิก', ?2, 1, 0, ?3, ?3)",
            params![Uuid::now_v7().to_string(), super_role_id, now],
        )
        .unwrap();

        let fund_uuid = Uuid::now_v7().to_string();
        let je_uuid = Uuid::now_v7().to_string();
        let tx = conn.transaction().unwrap();

        // 1. Apply fund_entities
        let ev_fund = RemoteSyncEvent {
            seq: 1,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "CLOUD".into(),
            entity_type: "fund_entities".into(),
            entity_uuid: fund_uuid.clone(),
            operation: "upsert".into(),
            payload_json: json!({
                "code": "F99",
                "name": "กองทุนซิงก์ทดสอบ",
                "description": "",
                "fiscal_start_month": 1,
                "fiscal_start_day": 1,
                "entry_fee_satang": 0,
                "reserve_policy_type": "percent_of_deposits",
                "reserve_policy_value": 2000,
                "withdrawal_approval_threshold_satang": 1000000,
                "npl_days_threshold": 90,
                "status": "active",
                "version": 1,
                "created_at": now,
                "updated_at": now,
            }),
        };
        assert!(apply_remote_fund_event(&tx, &ev_fund).unwrap());

        // 2. Apply append-only journal twice — second time must be ignored by idempotency_key
        let ev_je = RemoteSyncEvent {
            seq: 2,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "CLOUD".into(),
            entity_type: "fund_journal_entries".into(),
            entity_uuid: je_uuid.clone(),
            operation: "create".into(),
            payload_json: json!({
                "fund_uuid": fund_uuid,
                "entry_no": "JE-2569-00001",
                "entry_date": "2026-12-29",
                "ref_type": "capital_injection",
                "ref_id": "1",
                "description": "ทุนตั้งต้นทดสอบ",
                "total_satang": 100000,
                "idempotency_key": "SYNC-TEST-JE-1",
                "created_by": "admin",
                "created_at": now,
                "updated_at": now,
                "lines": [
                    { "account_code": "1110", "account_name": "เงินสด", "debit_satang": 100000, "credit_satang": 0 },
                    { "account_code": "3100", "account_name": "ทุนกองทุน", "debit_satang": 0, "credit_satang": 100000 }
                ]
            }),
        };
        assert!(apply_remote_fund_event(&tx, &ev_je).unwrap());
        assert!(!apply_remote_fund_event(&tx, &ev_je).unwrap());

        // 3. Apply user_fund_access scope
        let ev_ufa = RemoteSyncEvent {
            seq: 3,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "CLOUD".into(),
            entity_type: "user_fund_access".into(),
            entity_uuid: Uuid::now_v7().to_string(),
            operation: "upsert".into(),
            payload_json: json!({
                "username": "treasurer1",
                "fund_access_mode": "selected",
                "fund_uuids": [fund_uuid]
            }),
        };
        assert!(apply_remote_fund_event(&tx, &ev_ufa).unwrap());
        tx.commit().unwrap();

        let je_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM fund_journal_entries", [], |r| r.get(0))
            .unwrap();
        let line_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM fund_journal_lines", [], |r| r.get(0))
            .unwrap();
        let ufa_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM user_fund_access", [], |r| r.get(0))
            .unwrap();
        assert_eq!(je_cnt, 1);
        assert_eq!(line_cnt, 2);
        assert_eq!(ufa_cnt, 1);
    }
}
