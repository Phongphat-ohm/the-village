use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::services::cloud_write::emit_sync_event;

async fn emit_str_uuid(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    entity_type: &str,
    entity_uuid_str: &str,
    operation: &str,
    payload: &serde_json::Value,
) -> ApiResult<i64> {
    let entity_uuid = Uuid::parse_str(entity_uuid_str).unwrap_or_else(|_| Uuid::now_v7());
    emit_sync_event(tx, tenant_id, entity_type, entity_uuid, operation, payload).await
}

pub async fn emit_fund_entity(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    fund_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT uuid, code, name, description, fiscal_start_month, fiscal_start_day,
                entry_fee_satang, reserve_policy_type, reserve_policy_value,
                withdrawal_approval_threshold_satang, npl_days_threshold, status,
                version, created_at, updated_at
         FROM fund_entities WHERE id = $1",
    )
    .bind(fund_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let p = json!({
        "code": r.get::<String, _>("code"),
        "name": r.get::<String, _>("name"),
        "description": r.get::<String, _>("description"),
        "fiscal_start_month": r.get::<i32, _>("fiscal_start_month"),
        "fiscal_start_day": r.get::<i32, _>("fiscal_start_day"),
        "entry_fee_satang": r.get::<i64, _>("entry_fee_satang"),
        "reserve_policy_type": r.get::<String, _>("reserve_policy_type"),
        "reserve_policy_value": r.get::<i64, _>("reserve_policy_value"),
        "withdrawal_approval_threshold_satang": r.get::<i64, _>("withdrawal_approval_threshold_satang"),
        "npl_days_threshold": r.get::<i32, _>("npl_days_threshold"),
        "status": r.get::<String, _>("status"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_entities", &u, "upsert", &p).await
}

pub async fn emit_cash_account(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    cash_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT c.uuid, f.uuid AS fund_uuid, c.code, c.name, c.account_type, c.bank_name,
                c.account_no, c.balance_satang, c.is_active, c.version, c.created_at, c.updated_at
         FROM fund_cash_accounts c
         JOIN fund_entities f ON f.id = c.fund_id
         WHERE c.id = $1",
    )
    .bind(cash_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "code": r.get::<String, _>("code"),
        "name": r.get::<String, _>("name"),
        "account_type": r.get::<String, _>("account_type"),
        "bank_name": r.get::<String, _>("bank_name"),
        "account_no": r.get::<String, _>("account_no"),
        "balance_satang": r.get::<i64, _>("balance_satang"),
        "is_active": r.get::<bool, _>("is_active"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_cash_accounts", &u, "upsert", &p).await
}

pub async fn emit_period(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    period_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT p.uuid, f.uuid AS fund_uuid, p.period_label, p.start_date, p.end_date,
                p.status, p.closed_by, p.closed_at, p.version, p.created_at, p.updated_at
         FROM fund_accounting_periods p
         JOIN fund_entities f ON f.id = p.fund_id
         WHERE p.id = $1",
    )
    .bind(period_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "period_label": r.get::<String, _>("period_label"),
        "start_date": r.get::<String, _>("start_date"),
        "end_date": r.get::<String, _>("end_date"),
        "status": r.get::<String, _>("status"),
        "closed_by": r.get::<Option<String>, _>("closed_by"),
        "closed_at": r.get::<Option<String>, _>("closed_at"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_accounting_periods", &u, "upsert", &p).await
}

pub async fn emit_member(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    member_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT m.uuid, f.uuid AS fund_uuid, m.resident_id, m.member_no, m.joined_date,
                m.status, m.exit_date, m.exit_reason, m.note, m.version, m.created_at, m.updated_at
         FROM fund_members m
         JOIN fund_entities f ON f.id = m.fund_id
         WHERE m.id = $1",
    )
    .bind(member_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let ru: Uuid = r.get("resident_id");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "resident_uuid": ru.to_string(),
        "member_no": r.get::<String, _>("member_no"),
        "joined_date": r.get::<String, _>("joined_date"),
        "status": r.get::<String, _>("status"),
        "exit_date": r.get::<Option<String>, _>("exit_date"),
        "exit_reason": r.get::<String, _>("exit_reason"),
        "note": r.get::<String, _>("note"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_members", &u, "upsert", &p).await
}

pub async fn emit_deposit_product(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    product_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT dp.uuid, f.uuid AS fund_uuid, dp.code, dp.name, dp.archetype,
                dp.min_opening_satang, dp.min_balance_satang, dp.max_withdrawals_per_month,
                dp.lock_days, dp.interest_basis, dp.posting_cycle, dp.wht_rate_bps,
                dp.dormant_after_days, dp.is_active, dp.version, dp.created_at, dp.updated_at
         FROM fund_deposit_products dp
         JOIN fund_entities f ON f.id = dp.fund_id
         WHERE dp.id = $1",
    )
    .bind(product_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "code": r.get::<String, _>("code"),
        "name": r.get::<String, _>("name"),
        "archetype": r.get::<String, _>("archetype"),
        "min_opening_satang": r.get::<i64, _>("min_opening_satang"),
        "min_balance_satang": r.get::<i64, _>("min_balance_satang"),
        "max_withdrawals_per_month": r.get::<Option<i32>, _>("max_withdrawals_per_month"),
        "lock_days": r.get::<i32, _>("lock_days"),
        "interest_basis": r.get::<String, _>("interest_basis"),
        "posting_cycle": r.get::<String, _>("posting_cycle"),
        "wht_rate_bps": r.get::<i32, _>("wht_rate_bps"),
        "dormant_after_days": r.get::<i32, _>("dormant_after_days"),
        "is_active": r.get::<bool, _>("is_active"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_deposit_products", &u, "upsert", &p).await
}

pub async fn emit_deposit_account(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    account_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT da.uuid, f.uuid AS fund_uuid, fm.uuid AS member_uuid, dp.uuid AS product_uuid,
                da.account_no, da.balance_satang, da.status, da.opened_date,
                da.last_activity_date, da.closed_date, da.version, da.created_at, da.updated_at
         FROM fund_deposit_accounts da
         JOIN fund_entities f ON f.id = da.fund_id
         JOIN fund_members fm ON fm.id = da.member_id
         JOIN fund_deposit_products dp ON dp.id = da.product_id
         WHERE da.id = $1",
    )
    .bind(account_id)
    .fetch_one(&mut **tx)
    .await?;
    let u: String = r.get("uuid");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "member_uuid": r.get::<String, _>("member_uuid"),
        "product_uuid": r.get::<String, _>("product_uuid"),
        "account_no": r.get::<String, _>("account_no"),
        "balance_satang": r.get::<i64, _>("balance_satang"),
        "status": r.get::<String, _>("status"),
        "opened_date": r.get::<String, _>("opened_date"),
        "last_activity_date": r.get::<String, _>("last_activity_date"),
        "closed_date": r.get::<Option<String>, _>("closed_date"),
        "version": r.get::<i64, _>("version"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
    });
    emit_str_uuid(tx, tenant_id, "fund_deposit_accounts", &u, "upsert", &p).await
}

pub async fn emit_journal_entry(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    journal_id: i64,
) -> ApiResult<i64> {
    let r = sqlx::query(
        "SELECT je.uuid, f.uuid AS fund_uuid, je.entry_no, je.entry_date, je.ref_type, je.ref_id,
                je.description, je.total_satang, je.idempotency_key, je.created_by, je.created_at, je.updated_at
         FROM fund_journal_entries je
         JOIN fund_entities f ON f.id = je.fund_id
         WHERE je.id = $1",
    )
    .bind(journal_id)
    .fetch_one(&mut **tx)
    .await?;
    let line_rows = sqlx::query(
        "SELECT account_code, account_name, debit_satang, credit_satang
         FROM fund_journal_lines WHERE journal_entry_id = $1 ORDER BY id ASC",
    )
    .bind(journal_id)
    .fetch_all(&mut **tx)
    .await?;
    let lines: Vec<serde_json::Value> = line_rows
        .into_iter()
        .map(|l| {
            json!({
                "account_code": l.get::<String, _>("account_code"),
                "account_name": l.get::<String, _>("account_name"),
                "debit_satang": l.get::<i64, _>("debit_satang"),
                "credit_satang": l.get::<i64, _>("credit_satang"),
            })
        })
        .collect();
    let u: String = r.get("uuid");
    let p = json!({
        "fund_uuid": r.get::<String, _>("fund_uuid"),
        "entry_no": r.get::<String, _>("entry_no"),
        "entry_date": r.get::<String, _>("entry_date"),
        "ref_type": r.get::<String, _>("ref_type"),
        "ref_id": r.get::<String, _>("ref_id"),
        "description": r.get::<String, _>("description"),
        "total_satang": r.get::<i64, _>("total_satang"),
        "idempotency_key": r.get::<String, _>("idempotency_key"),
        "created_by": r.get::<String, _>("created_by"),
        "created_at": r.get::<String, _>("created_at"),
        "updated_at": r.get::<String, _>("updated_at"),
        "lines": lines,
    });
    emit_str_uuid(tx, tenant_id, "fund_journal_entries", &u, "create", &p).await
}

pub async fn emit_user_fund_access(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    user_id: Uuid,
) -> ApiResult<i64> {
    let r = sqlx::query("SELECT username, fund_access_mode FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await?;
    let fund_uuids: Vec<String> = sqlx::query_scalar(
        "SELECT f.uuid FROM user_fund_access ufa
         JOIN fund_entities f ON f.id = ufa.fund_id
         WHERE ufa.user_id = $1 ORDER BY f.code ASC",
    )
    .bind(user_id)
    .fetch_all(&mut **tx)
    .await?;
    let p = json!({
        "username": r.get::<String, _>("username"),
        "fund_access_mode": r.get::<String, _>("fund_access_mode"),
        "fund_uuids": fund_uuids,
    });
    emit_sync_event(tx, tenant_id, "user_fund_access", user_id, "upsert", &p).await
}

/// One-time automatic backfill: if PostgreSQL already has `fund_entities` for this tenant
/// that were created before `emit_fund_*` existed (not yet present in `sync_events`),
/// emit them into `sync_events` in strict FK order so Desktop stations immediately receive them.
pub async fn ensure_fund_sync_backfill(pool: &PgPool, tenant_id: Uuid) -> ApiResult<()> {
    let tenant_str = tenant_id.to_string();
    let missing_funds: Vec<i64> = sqlx::query_scalar(
        "SELECT f.id FROM fund_entities f
         WHERE f.tenant_id = $1
           AND NOT EXISTS (
               SELECT 1 FROM sync_events se
               WHERE se.tenant_id = $2 AND se.entity_type = 'fund_entities' AND se.entity_uuid = f.uuid
           )
         ORDER BY f.id ASC",
    )
    .bind(&tenant_str)
    .bind(tenant_id)
    .fetch_all(pool)
    .await?;

    if missing_funds.is_empty() {
        return Ok(());
    }

    let mut tx = pool.begin().await?;
    for fid in missing_funds {
        emit_fund_entity(&mut tx, tenant_id, fid).await?;
    }

    let cash_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_cash_accounts WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for cid in cash_ids {
        emit_cash_account(&mut tx, tenant_id, cid).await?;
    }

    let period_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_accounting_periods WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for pid in period_ids {
        emit_period(&mut tx, tenant_id, pid).await?;
    }

    let member_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_members WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for mid in member_ids {
        emit_member(&mut tx, tenant_id, mid).await?;
    }

    let prod_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_deposit_products WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for pid in prod_ids {
        emit_deposit_product(&mut tx, tenant_id, pid).await?;
    }

    let acc_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_deposit_accounts WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for aid in acc_ids {
        emit_deposit_account(&mut tx, tenant_id, aid).await?;
    }

    let je_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM fund_journal_entries WHERE tenant_id = $1 ORDER BY id ASC",
    )
    .bind(&tenant_str)
    .fetch_all(&mut *tx)
    .await?;
    for jid in je_ids {
        emit_journal_entry(&mut tx, tenant_id, jid).await?;
    }

    let user_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM users WHERE tenant_id = $1 AND deleted_at IS NULL",
    )
    .bind(tenant_id)
    .fetch_all(&mut *tx)
    .await?;
    for uid in user_ids {
        emit_user_fund_access(&mut tx, tenant_id, uid).await?;
    }

    tx.commit().await?;
    Ok(())
}
