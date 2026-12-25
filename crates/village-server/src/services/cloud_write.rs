use chrono::Utc;
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;
use village_core::crypto::redact_pii;

use crate::error::ApiResult;

/// Inserts a `CLOUD`-origin event into `sync_events` so connected Desktop stations
/// can pull/apply changes made through the Browser Web View.
pub async fn emit_sync_event(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    entity_type: &str,
    entity_uuid: Uuid,
    operation: &str,
    payload: &Value,
) -> ApiResult<i64> {
    let event_id = Uuid::now_v7().to_string();
    let seq: i64 = sqlx::query_scalar(
        "INSERT INTO sync_events (event_id, tenant_id, origin_device_id, entity_type, entity_uuid, operation, payload_json)
         VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6)
         RETURNING seq",
    )
    .bind(event_id)
    .bind(tenant_id)
    .bind(entity_type)
    .bind(entity_uuid.to_string())
    .bind(operation)
    .bind(payload)
    .fetch_one(&mut **tx)
    .await?;
    Ok(seq)
}

/// Writes a PDPA-redacted entry into `audit_logs` within the active transaction.
#[allow(clippy::too_many_arguments)]
pub async fn write_audit_log(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    username: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    before_json: Option<&Value>,
    after_json: Option<&Value>,
) -> ApiResult<()> {
    let before = before_json.map(|v| redact_pii(&v.to_string()));
    let after = after_json.map(|v| redact_pii(&v.to_string()));
    sqlx::query(
        "INSERT INTO audit_logs (uuid, tenant_id, username, action, entity_type, entity_id, before_json, after_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(username)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(before)
    .bind(after)
    .bind(Utc::now())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Generates the next sequential code like `HH-0001`, `RES-000001`, `WM-0001`, `CERT-2569-0001`,
/// or `WBL-202612-0001` by reading the highest existing numeric suffix for the given prefix.
pub async fn next_running_code(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    table: &str,
    column: &str,
    prefix: &str,
    pad_width: usize,
) -> ApiResult<String> {
    let sql = format!(
        "SELECT {column} FROM {table} WHERE tenant_id = $1 AND {column} LIKE $2 ORDER BY {column} DESC LIMIT 1"
    );
    let last: Option<String> = sqlx::query_scalar(&sql)
        .bind(tenant_id)
        .bind(format!("{prefix}%"))
        .fetch_optional(&mut **tx)
        .await?;

    let next_num = last
        .as_deref()
        .and_then(|code| code.strip_prefix(prefix))
        .and_then(|suffix| suffix.parse::<i64>().ok())
        .unwrap_or(0)
        + 1;

    Ok(format!("{prefix}{next_num:0pad_width$}"))
}
