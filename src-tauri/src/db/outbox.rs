use chrono::Utc;
use rusqlite::{params, Transaction};
use uuid::Uuid;

use crate::error::AppResult;

/// Fast no-op when `device_config.mode == "offline"`.
/// Enqueues an idempotent sync event inside the caller's SQLite transaction when online.
pub fn enqueue_event(
    tx: &Transaction<'_>,
    entity_type: &str,
    entity_uuid: &str,
    operation: &str,
    payload_json: &str,
) -> AppResult<()> {
    let mode: String = tx
        .query_row("SELECT mode FROM device_config WHERE id = 1", [], |r| r.get(0))
        .unwrap_or_else(|_| "offline".into());
    if mode != "online" {
        return Ok(());
    }

    tx.execute(
        "INSERT INTO sync_outbox (event_id, entity_type, entity_uuid, operation, payload_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            Uuid::now_v7().to_string(),
            entity_type,
            entity_uuid,
            operation,
            payload_json,
            Utc::now().to_rfc3339()
        ],
    )?;
    Ok(())
}
