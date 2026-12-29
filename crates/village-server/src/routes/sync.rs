use std::convert::Infallible;
use std::time::Duration;

use axum::extract::{Query, State};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::Json;
use futures_core::Stream;
use serde::{Deserialize, Serialize};
use sqlx::{Acquire, Row};
use tokio::sync::broadcast::error::RecvError;

use crate::error::ApiResult;
use crate::middleware::auth::{AuthContext, SseAuthContext};
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct PushBatchInput {
    pub origin_device_id: String,
    pub events: Vec<PushEventInput>,
}

#[derive(Deserialize)]
pub struct PushEventInput {
    pub event_id: String,
    pub entity_type: String,
    pub entity_uuid: String,
    pub operation: String,
    pub payload_json: serde_json::Value,
}

#[derive(Serialize)]
pub struct PushBatchResponse {
    pub applied_count: usize,
    pub latest_seq: i64,
}

#[derive(Deserialize)]
pub struct PullQuery {
    pub cursor: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Serialize)]
pub struct SyncEventDto {
    pub seq: i64,
    pub event_id: String,
    pub origin_device_id: String,
    pub entity_type: String,
    pub entity_uuid: String,
    pub operation: String,
    pub payload_json: serde_json::Value,
}

pub async fn push_batch(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<PushBatchInput>,
) -> ApiResult<Json<PushBatchResponse>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;

    let mut applied_count = 0_usize;
    let mut tx = state.pool.begin().await?;

    for ev in &input.events {
        // Never persist plaintext national_id inside PostgreSQL sync_events
        let mut stored_payload = ev.payload_json.clone();
        if ev.entity_type == "residents" {
            if let Some(obj) = stored_payload.as_object_mut() {
                if let Some(plain_nid) = obj
                    .remove("national_id")
                    .and_then(|v| v.as_str().map(ToString::to_string))
                    .filter(|s| !s.is_empty())
                {
                    if let Ok(prot) = state.pii_cipher.protect_national_id(&plain_nid) {
                        obj.insert(
                            "national_id_encrypted".into(),
                            serde_json::Value::String(prot.encrypted),
                        );
                        obj.insert(
                            "national_id_hash".into(),
                            serde_json::Value::String(prot.blind_index),
                        );
                        obj.insert(
                            "national_id_masked".into(),
                            serde_json::Value::String(prot.masked),
                        );
                    }
                }
            }
        }

        let mut sp = tx.begin().await?;
        let res = sqlx::query(
            "INSERT INTO sync_events (event_id, tenant_id, origin_device_id, entity_type, entity_uuid, operation, payload_json)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (event_id) DO NOTHING",
        )
        .bind(&ev.event_id)
        .bind(ctx.tenant_id)
        .bind(&input.origin_device_id)
        .bind(&ev.entity_type)
        .bind(&ev.entity_uuid)
        .bind(&ev.operation)
        .bind(&stored_payload)
        .execute(&mut *sp)
        .await?;

        if res.rows_affected() > 0 {
            match crate::services::sync_engine::apply_event_to_pg(
                &mut sp,
                ctx.tenant_id,
                &input.origin_device_id,
                ev,
                &state.pii_cipher,
            )
            .await
            {
                Ok(_) => {
                    sp.commit().await?;
                    applied_count += 1;
                }
                Err(err) => {
                    tracing::warn!(
                        entity_type = %ev.entity_type,
                        entity_uuid = %ev.entity_uuid,
                        error = ?err,
                        "Skipping sync event that could not be materialized"
                    );
                    let _ = sp.rollback().await;
                }
            }
        } else {
            sp.commit().await?;
        }
    }

    let latest_seq: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(seq), 0) FROM sync_events WHERE tenant_id = $1",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    if applied_count > 0 {
        state
            .broadcaster
            .notify(ctx.tenant_id, latest_seq, input.origin_device_id);
    }

    Ok(Json(PushBatchResponse {
        applied_count,
        latest_seq,
    }))
}

pub async fn pull_events(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<PullQuery>,
) -> ApiResult<Json<Vec<SyncEventDto>>> {
    // Ensure any Community Fund rows created on Cloud before sync_emit existed are backfilled once
    let _ = crate::routes::fund::sync_emit::ensure_fund_sync_backfill(&state.pool, ctx.tenant_id).await;

    let cursor = q.cursor.unwrap_or(0);
    let limit = q.limit.unwrap_or(200).clamp(1, 500);

    let rows = sqlx::query(
        "SELECT seq, event_id, origin_device_id, entity_type, entity_uuid, operation, payload_json
         FROM sync_events
         WHERE tenant_id = $1 AND seq > $2
         ORDER BY seq ASC
         LIMIT $3",
    )
    .bind(ctx.tenant_id)
    .bind(cursor)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;

    let events = rows
        .into_iter()
        .map(|r| {
            let entity_type: String = r.get("entity_type");
            let mut payload_json: serde_json::Value = r.get("payload_json");
            if entity_type == "residents" {
                if let Some(obj) = payload_json.as_object_mut() {
                    // Security (Zero-Plaintext-on-Wire): NEVER decrypt or return raw `national_id` in sync pull.
                    // Clients receive only `national_id_hash` (HMAC), `national_id_masked`, and `national_id_encrypted` (AEAD).
                    obj.remove("national_id");
                }
            }
            SyncEventDto {
                seq: r.get("seq"),
                event_id: r.get("event_id"),
                origin_device_id: r.get("origin_device_id"),
                entity_type,
                entity_uuid: r.get("entity_uuid"),
                operation: r.get("operation"),
                payload_json,
            }
        })
        .collect();

    Ok(Json(events))
}

pub async fn sse_stream(
    State(state): State<ServerState>,
    SseAuthContext(ctx): SseAuthContext,
) -> ApiResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let latest_seq: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(seq), 0) FROM sync_events WHERE tenant_id = $1",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;

    let mut rx = state.broadcaster.subscribe(ctx.tenant_id);
    let tenant_id = ctx.tenant_id;

    let stream = tokio_stream::wrappers::ReceiverStream::new({
        let (tx, out_rx) = tokio::sync::mpsc::channel::<Result<Event, Infallible>>(32);
        tokio::spawn(async move {
            let init_payload = serde_json::json!({
                "tenant_id": tenant_id,
                "latest_seq": latest_seq
            })
            .to_string();
            let _ = tx
                .send(Ok(Event::default().event("connected").data(init_payload)))
                .await;

            loop {
                match rx.recv().await {
                    Ok(msg) => {
                        let data = serde_json::to_string(&msg).unwrap_or_default();
                        if tx
                            .send(Ok(Event::default().event("sync_update").data(data)))
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    Err(RecvError::Lagged(skipped)) => {
                        let data = serde_json::json!({ "skipped": skipped }).to_string();
                        if tx
                            .send(Ok(Event::default().event("resync").data(data)))
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    Err(RecvError::Closed) => break,
                }
            }
        });
        out_rx
    });

    Ok(Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(20))
            .text("heartbeat"),
    ))
}
