use chrono::Utc;
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::routes::sync::PushEventInput;

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

fn opt_s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty())
        .map(ToString::to_string)
}

/// Applies a Community Fund or Per-Fund RBAC sync event from Desktop into PostgreSQL.
/// - Master/Config tables use LWW by `updated_at`.
/// - Append-only financial ledger entries (`fund_journal_entries`) deduplicate on `idempotency_key`.
/// - Foreign keys are always resolved by `uuid` (never raw SQLite integer IDs).
pub async fn apply_fund_event_to_pg(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    origin_device_id: &str,
    ev: &PushEventInput,
) -> ApiResult<bool> {
    let tenant_str = tenant_id.to_string();
    let p = &ev.payload_json;
    let now = Utc::now().to_rfc3339();
    let created_at = opt_s(p, "created_at").unwrap_or_else(|| now.clone());
    let updated_at = opt_s(p, "updated_at").unwrap_or_else(|| now.clone());

    match ev.entity_type.as_str() {
        "fund_entities" => {
            sqlx::query(
                "INSERT INTO fund_entities (
                    uuid, tenant_id, origin_device_id, version, code, name, description,
                    fiscal_start_month, fiscal_start_day, entry_fee_satang,
                    reserve_policy_type, reserve_policy_value,
                    withdrawal_approval_threshold_satang, npl_days_threshold,
                    status, created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    version = EXCLUDED.version,
                    code = EXCLUDED.code,
                    name = EXCLUDED.name,
                    description = EXCLUDED.description,
                    fiscal_start_month = EXCLUDED.fiscal_start_month,
                    fiscal_start_day = EXCLUDED.fiscal_start_day,
                    entry_fee_satang = EXCLUDED.entry_fee_satang,
                    reserve_policy_type = EXCLUDED.reserve_policy_type,
                    reserve_policy_value = EXCLUDED.reserve_policy_value,
                    withdrawal_approval_threshold_satang = EXCLUDED.withdrawal_approval_threshold_satang,
                    npl_days_threshold = EXCLUDED.npl_days_threshold,
                    status = EXCLUDED.status,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_entities.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(s(p, "code"))
            .bind(s(p, "name"))
            .bind(s(p, "description"))
            .bind(p.get("fiscal_start_month").and_then(|v| v.as_i64()).unwrap_or(1) as i32)
            .bind(p.get("fiscal_start_day").and_then(|v| v.as_i64()).unwrap_or(1) as i32)
            .bind(p.get("entry_fee_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(opt_s(p, "reserve_policy_type").unwrap_or_else(|| "percent_of_deposits".into()))
            .bind(p.get("reserve_policy_value").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("withdrawal_approval_threshold_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("npl_days_threshold").and_then(|v| v.as_i64()).unwrap_or(90) as i32)
            .bind(opt_s(p, "status").unwrap_or_else(|| "active".into()))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "fund_cash_accounts" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(fund_id) = fund_id else {
                return Ok(false);
            };
            sqlx::query(
                "INSERT INTO fund_cash_accounts (
                    uuid, tenant_id, origin_device_id, version, fund_id, code, name,
                    account_type, bank_name, account_no, balance_satang, is_active,
                    created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    version = EXCLUDED.version,
                    name = EXCLUDED.name,
                    bank_name = EXCLUDED.bank_name,
                    account_no = EXCLUDED.account_no,
                    balance_satang = EXCLUDED.balance_satang,
                    is_active = EXCLUDED.is_active,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_cash_accounts.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(fund_id)
            .bind(s(p, "code"))
            .bind(s(p, "name"))
            .bind(opt_s(p, "account_type").unwrap_or_else(|| "cash".into()))
            .bind(s(p, "bank_name"))
            .bind(s(p, "account_no"))
            .bind(p.get("balance_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "fund_accounting_periods" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(fund_id) = fund_id else {
                return Ok(false);
            };
            sqlx::query(
                "INSERT INTO fund_accounting_periods (
                    uuid, tenant_id, origin_device_id, version, fund_id, period_label,
                    start_date, end_date, status, closed_by, closed_at, created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                 ON CONFLICT (uuid) DO UPDATE SET
                    status = EXCLUDED.status,
                    closed_by = EXCLUDED.closed_by,
                    closed_at = EXCLUDED.closed_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_accounting_periods.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(fund_id)
            .bind(s(p, "period_label"))
            .bind(s(p, "start_date"))
            .bind(s(p, "end_date"))
            .bind(opt_s(p, "status").unwrap_or_else(|| "open".into()))
            .bind(opt_s(p, "closed_by"))
            .bind(opt_s(p, "closed_at"))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "fund_members" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let resident_id = match Uuid::parse_str(s(p, "resident_uuid")).ok() {
                Some(ru) => {
                    sqlx::query_scalar::<_, Uuid>(
                        "SELECT uuid FROM residents WHERE uuid = $1 AND tenant_id = $2",
                    )
                    .bind(ru)
                    .bind(tenant_id)
                    .fetch_optional(&mut **tx)
                    .await?
                }
                None => None,
            };
            let (Some(fund_id), Some(resident_id)) = (fund_id, resident_id) else {
                return Ok(false);
            };
            sqlx::query(
                "INSERT INTO fund_members (
                    uuid, tenant_id, origin_device_id, version, fund_id, resident_id,
                    member_no, joined_date, status, exit_date, exit_reason, note,
                    created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO UPDATE SET
                    status = EXCLUDED.status,
                    exit_date = EXCLUDED.exit_date,
                    exit_reason = EXCLUDED.exit_reason,
                    note = EXCLUDED.note,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_members.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(fund_id)
            .bind(resident_id)
            .bind(s(p, "member_no"))
            .bind(s(p, "joined_date"))
            .bind(opt_s(p, "status").unwrap_or_else(|| "active".into()))
            .bind(opt_s(p, "exit_date"))
            .bind(s(p, "exit_reason"))
            .bind(s(p, "note"))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "fund_deposit_products" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(fund_id) = fund_id else {
                return Ok(false);
            };
            sqlx::query(
                "INSERT INTO fund_deposit_products (
                    uuid, tenant_id, origin_device_id, version, fund_id, code, name, archetype,
                    min_opening_satang, min_balance_satang, max_withdrawals_per_month, lock_days,
                    interest_basis, posting_cycle, wht_rate_bps, dormant_after_days,
                    is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
                 ON CONFLICT (uuid) DO UPDATE SET
                    name = EXCLUDED.name,
                    is_active = EXCLUDED.is_active,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_deposit_products.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(fund_id)
            .bind(s(p, "code"))
            .bind(s(p, "name"))
            .bind(opt_s(p, "archetype").unwrap_or_else(|| "savings".into()))
            .bind(p.get("min_opening_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("min_balance_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("max_withdrawals_per_month").and_then(|v| v.as_i64()).map(|v| v as i32))
            .bind(p.get("lock_days").and_then(|v| v.as_i64()).unwrap_or(0) as i32)
            .bind(opt_s(p, "interest_basis").unwrap_or_else(|| "actual_365".into()))
            .bind(opt_s(p, "posting_cycle").unwrap_or_else(|| "annual".into()))
            .bind(p.get("wht_rate_bps").and_then(|v| v.as_i64()).unwrap_or(0) as i32)
            .bind(p.get("dormant_after_days").and_then(|v| v.as_i64()).unwrap_or(365) as i32)
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "fund_journal_entries" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(fund_id) = fund_id else {
                return Ok(false);
            };
            let inserted: Option<i64> = sqlx::query_scalar(
                "INSERT INTO fund_journal_entries (
                    uuid, tenant_id, origin_device_id, version, fund_id, entry_no, entry_date,
                    ref_type, ref_id, description, total_satang, idempotency_key,
                    created_by, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (idempotency_key) DO NOTHING
                 RETURNING id",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(fund_id)
            .bind(s(p, "entry_no"))
            .bind(s(p, "entry_date"))
            .bind(s(p, "ref_type"))
            .bind(s(p, "ref_id"))
            .bind(s(p, "description"))
            .bind(p.get("total_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(s(p, "idempotency_key"))
            .bind(s(p, "created_by"))
            .bind(&created_at)
            .bind(&updated_at)
            .fetch_optional(&mut **tx)
            .await?;

            if let Some(je_id) = inserted {
                if let Some(lines) = p.get("lines").and_then(|v| v.as_array()) {
                    for line in lines {
                        sqlx::query(
                            "INSERT INTO fund_journal_lines (
                                journal_entry_id, account_code, account_name, debit_satang, credit_satang
                             ) VALUES ($1,$2,$3,$4,$5)",
                        )
                        .bind(je_id)
                        .bind(s(line, "account_code"))
                        .bind(s(line, "account_name"))
                        .bind(line.get("debit_satang").and_then(|v| v.as_i64()).unwrap_or(0))
                        .bind(line.get("credit_satang").and_then(|v| v.as_i64()).unwrap_or(0))
                        .execute(&mut **tx)
                        .await?;
                    }
                }
            }
            Ok(true)
        }
        "fund_deposit_accounts" => {
            let fund_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_entities WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(s(p, "fund_uuid"))
            .bind(&tenant_str)
            .fetch_optional(&mut **tx)
            .await?;
            let member_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_members WHERE uuid = $1",
            )
            .bind(s(p, "member_uuid"))
            .fetch_optional(&mut **tx)
            .await?;
            let product_id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM fund_deposit_products WHERE uuid = $1",
            )
            .bind(s(p, "product_uuid"))
            .fetch_optional(&mut **tx)
            .await?;
            let (Some(fund_id), Some(member_id), Some(product_id)) =
                (fund_id, member_id, product_id)
            else {
                return Ok(false);
            };
            sqlx::query(
                "INSERT INTO fund_deposit_accounts (
                    uuid, tenant_id, origin_device_id, version, fund_id, member_id, product_id,
                    account_no, balance_satang, status, opened_date, last_activity_date, closed_date,
                    created_at, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (uuid) DO UPDATE SET
                    balance_satang = EXCLUDED.balance_satang,
                    status = EXCLUDED.status,
                    last_activity_date = EXCLUDED.last_activity_date,
                    closed_date = EXCLUDED.closed_date,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at
                 WHERE EXCLUDED.updated_at >= fund_deposit_accounts.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tenant_str)
            .bind(origin_device_id)
            .bind(p.get("version").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(fund_id)
            .bind(member_id)
            .bind(product_id)
            .bind(s(p, "account_no"))
            .bind(p.get("balance_satang").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(opt_s(p, "status").unwrap_or_else(|| "open".into()))
            .bind(s(p, "opened_date"))
            .bind(s(p, "last_activity_date"))
            .bind(opt_s(p, "closed_date"))
            .bind(&created_at)
            .bind(&updated_at)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "user_fund_access" => {
            let user_id: Option<Uuid> = sqlx::query_scalar(
                "SELECT id FROM users WHERE tenant_id = $1 AND username = $2 AND deleted_at IS NULL",
            )
            .bind(tenant_id)
            .bind(s(p, "username"))
            .fetch_optional(&mut **tx)
            .await?;
            let Some(user_id) = user_id else {
                return Ok(false);
            };
            let mode = opt_s(p, "fund_access_mode").unwrap_or_else(|| "selected".into());
            sqlx::query("UPDATE users SET fund_access_mode = $1 WHERE id = $2")
                .bind(&mode)
                .bind(user_id)
                .execute(&mut **tx)
                .await?;
            sqlx::query("DELETE FROM user_fund_access WHERE user_id = $1")
                .bind(user_id)
                .execute(&mut **tx)
                .await?;
            if mode == "selected" {
                if let Some(arr) = p.get("fund_uuids").and_then(|v| v.as_array()) {
                    for u in arr.iter().filter_map(|v| v.as_str()) {
                        sqlx::query(
                            "INSERT INTO user_fund_access (user_id, fund_id)
                             SELECT $1, id FROM fund_entities WHERE uuid = $2 AND tenant_id = $3
                             ON CONFLICT DO NOTHING",
                        )
                        .bind(user_id)
                        .bind(u)
                        .bind(&tenant_str)
                        .execute(&mut **tx)
                        .await?;
                    }
                }
            }
            Ok(true)
        }
        _ => Ok(false),
    }
}
