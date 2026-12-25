use std::time::Duration;

use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use village_core::crypto::PiiCipher;
use village_core::models::PublicSyncStatus;

use crate::db::with_transaction;
use crate::state::AppState;
use crate::sync::apply::{apply_remote_event, RemoteSyncEvent};

#[derive(Serialize)]
struct PushBatchPayload {
    origin_device_id: String,
    events: Vec<OutboxItem>,
}

#[derive(Serialize, Clone)]
struct OutboxItem {
    #[serde(skip_serializing)]
    id: i64,
    event_id: String,
    entity_type: String,
    entity_uuid: String,
    operation: String,
    payload_json: serde_json::Value,
}

fn extract_server_error_message(status: reqwest::StatusCode, body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(msg) = v
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
        {
            return format!("HTTP {}: {}", status.as_u16(), msg);
        }
    }
    format!("Push failed: HTTP {}", status.as_u16())
}

fn route_outbox_item_to_conflict(
    state: &AppState,
    app: &AppHandle,
    item: &OutboxItem,
    reason: &str,
) {
    let now = Utc::now().to_rfc3339();
    if let Ok(mut conn) = state.conn.lock() {
        let _ = with_transaction(
            &mut conn,
            &state.paths.logs_dir,
            "sync_route_conflict",
            "sync",
            |tx| {
                tx.execute(
                    "INSERT INTO sync_conflicts (uuid, entity_type, entity_uuid, local_json, remote_json, reason, status, created_at)
                     VALUES (?1, ?2, ?3, ?4, '{}', ?5, 'open', ?6)",
                    params![
                        uuid::Uuid::now_v7().to_string(),
                        item.entity_type,
                        item.entity_uuid,
                        item.payload_json.to_string(),
                        reason,
                        now
                    ],
                )?;
                tx.execute(
                    "UPDATE sync_outbox SET synced_at = ?1 WHERE id = ?2",
                    params![now, item.id],
                )?;
                Ok(())
            },
        );
    }
    let _ = app.emit("sync:conflict", reason);
}

#[derive(Deserialize)]
struct RefreshResponse {
    access_token: String,
    refresh_token: String,
}

pub fn spawn_sync_worker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        loop {
            let notify = {
                let state = app.state::<AppState>();
                state.sync_notify.clone()
            };

            let _ = run_sync_cycle(&app, &client).await;

            tokio::select! {
                _ = notify.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(30)) => {}
            }
        }
    });
}

async fn run_sync_cycle(app: &AppHandle, client: &reqwest::Client) -> Result<(), String> {
    let state = app.state::<AppState>();

    let cfg = {
        let conn = state.conn.lock().map_err(|_| "db lock poisoned".to_string())?;
        conn.query_row(
            "SELECT mode, station_code, device_id, server_url, access_token, refresh_token, last_cursor
             FROM device_config WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, i64>(6)?,
                ))
            },
        )
        .map_err(|e| e.to_string())?
    };

    let (mode, station_code, device_id, server_url, raw_at, raw_rt, last_cursor) = cfg;
    if mode != "online" || server_url.is_empty() || raw_at.is_empty() {
        return Ok(());
    }
    let mut access_token = if PiiCipher::is_encrypted(&raw_at) {
        state.pii_cipher.decrypt_string(&raw_at).map_err(|e| e.to_string())?
    } else {
        raw_at
    };
    let mut refresh_token = if PiiCipher::is_encrypted(&raw_rt) {
        state.pii_cipher.decrypt_string(&raw_rt).map_err(|e| e.to_string())?
    } else {
        raw_rt
    };

    // 1 & 2. Push all pending outbox batches in strict FIFO dependency order
    let mut retried_snapshot = false;
    loop {
        let mut pending: Vec<OutboxItem> = {
            let conn = state.conn.lock().map_err(|_| "db lock poisoned".to_string())?;
            let mut stmt = conn
                .prepare(
                    "SELECT id, event_id, entity_type, entity_uuid, operation, payload_json
                     FROM sync_outbox WHERE synced_at IS NULL ORDER BY id ASC LIMIT 100",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    let raw: String = r.get(5)?;
                    let payload_json = serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null);
                    Ok(OutboxItem {
                        id: r.get(0)?,
                        event_id: r.get(1)?,
                        entity_type: r.get(2)?,
                        entity_uuid: r.get(3)?,
                        operation: r.get(4)?,
                        payload_json,
                    })
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(|r| r.ok()).collect()
        };

        if pending.is_empty() {
            break;
        }

        // Security (Zero-Plaintext-on-Wire): NEVER decrypt or transmit raw plaintext national_id.
        // Strip any legacy raw `national_id` field before sending over the network;
        // only `national_id_hash` (HMAC-SHA256), `national_id_masked`, and `national_id_encrypted` (AEAD) are synced.
        for item in &mut pending {
            if item.entity_type == "residents" {
                if let Some(obj) = item.payload_json.as_object_mut() {
                    obj.remove("national_id");
                }
            }
        }

        let ids: Vec<i64> = pending.iter().map(|i| i.id).collect();
        let body = PushBatchPayload {
            origin_device_id: device_id.clone(),
            events: pending,
        };
        let url = format!("{server_url}/api/v1/sync/push");
        let mut resp = client
            .post(&url)
            .bearer_auth(&access_token)
            .json(&body)
            .send()
            .await
            .map_err(|e| record_sync_error(&state, app, &e.to_string()))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            if let Ok((new_at, new_rt)) =
                refresh_tokens(client, &server_url, &refresh_token, &state).await
            {
                access_token = new_at;
                refresh_token = new_rt;
                resp = client
                    .post(&url)
                    .bearer_auth(&access_token)
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| record_sync_error(&state, app, &e.to_string()))?;
            }
        }

        if resp.status() == reqwest::StatusCode::BAD_REQUEST && !retried_snapshot {
            // Self-heal missing parent FK (e.g. household edited before parent zone was pushed)
            retried_snapshot = true;
            if let Ok(mut conn) = state.conn.lock() {
                let _ = with_transaction(
                    &mut conn,
                    &state.paths.logs_dir,
                    "sync_self_heal_snapshot",
                    "sync",
                    |tx| {
                        crate::db::outbox::enqueue_all_local_snapshot(tx)?;
                        Ok(())
                    },
                );
            }
            continue;
        }

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            let err_msg = extract_server_error_message(status, &err_body);

            // If a batch fails with a client/conflict error (409/400/422), isolate offending item(s)
            // into `sync_conflicts` so valid items can continue syncing and admins can resolve them.
            if matches!(
                status,
                reqwest::StatusCode::CONFLICT
                    | reqwest::StatusCode::BAD_REQUEST
                    | reqwest::StatusCode::UNPROCESSABLE_ENTITY
            ) {
                let items = body.events;
                if items.len() == 1 {
                    route_outbox_item_to_conflict(&state, app, &items[0], &err_msg);
                    emit_sync_status(&state, app, &mode, &station_code);
                    continue;
                }
                // Push items individually to separate valid events from conflicting ones
                for single in items {
                    let single_id = single.id;
                    let single_body = PushBatchPayload {
                        origin_device_id: device_id.clone(),
                        events: vec![single.clone()],
                    };
                    match client
                        .post(&url)
                        .bearer_auth(&access_token)
                        .json(&single_body)
                        .send()
                        .await
                    {
                        Ok(r) if r.status().is_success() => {
                            let now = Utc::now().to_rfc3339();
                            if let Ok(conn) = state.conn.lock() {
                                let _ = conn.execute(
                                    "UPDATE sync_outbox SET synced_at = ?1 WHERE id = ?2",
                                    params![now, single_id],
                                );
                            }
                        }
                        Ok(r) => {
                            let st = r.status();
                            let b = r.text().await.unwrap_or_default();
                            let msg = extract_server_error_message(st, &b);
                            if matches!(
                                st,
                                reqwest::StatusCode::CONFLICT
                                    | reqwest::StatusCode::BAD_REQUEST
                                    | reqwest::StatusCode::UNPROCESSABLE_ENTITY
                            ) {
                                route_outbox_item_to_conflict(&state, app, &single, &msg);
                            } else {
                                return Err(record_sync_error(&state, app, &msg));
                            }
                        }
                        Err(e) => {
                            return Err(record_sync_error(&state, app, &e.to_string()));
                        }
                    }
                }
                emit_sync_status(&state, app, &mode, &station_code);
                continue;
            }

            return Err(record_sync_error(&state, app, &err_msg));
        }

        let now = Utc::now().to_rfc3339();
        let conn = state.conn.lock().map_err(|_| "db lock poisoned".to_string())?;
        for id in ids {
            let _ = conn.execute(
                "UPDATE sync_outbox SET synced_at = ?1 WHERE id = ?2",
                params![now, id],
            );
        }
    }

    // 3. Pull remote deltas after cursor
    let pull_url = format!("{server_url}/api/v1/sync/pull?cursor={last_cursor}&limit=200");
    let mut pull_resp = client
        .get(&pull_url)
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| record_sync_error(&state, app, &e.to_string()))?;

    if pull_resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        if let Ok((new_at, _)) =
            refresh_tokens(client, &server_url, &refresh_token, &state).await
        {
            access_token = new_at;
            pull_resp = client
                .get(&pull_url)
                .bearer_auth(&access_token)
                .send()
                .await
                .map_err(|e| record_sync_error(&state, app, &e.to_string()))?;
        }
    }

    if !pull_resp.status().is_success() {
        return Err(record_sync_error(
            &state,
            app,
            &format!("Pull failed: HTTP {}", pull_resp.status()),
        ));
    }

    let events: Vec<RemoteSyncEvent> = pull_resp
        .json()
        .await
        .map_err(|e| record_sync_error(&state, app, &e.to_string()))?;

    let mut applied_any = false;
    let mut max_seq = last_cursor;
    let now = Utc::now().to_rfc3339();

    {
        let mut conn = state.conn.lock().map_err(|_| "db lock poisoned".to_string())?;
        let pull_res = with_transaction(&mut conn, &state.paths.logs_dir, "sync_pull", "sync", |tx| {
            for ev in &events {
                if ev.seq > max_seq {
                    max_seq = ev.seq;
                }
                if ev.origin_device_id == device_id {
                    continue;
                }
                // Use a per-event SAVEPOINT so one incompatible/duplicate event never rolls back valid Cloud data
                tx.execute_batch("SAVEPOINT sp_sync_ev;")?;
                match apply_remote_event(tx, ev, &state.pii_cipher) {
                    Ok(applied) => {
                        tx.execute_batch("RELEASE SAVEPOINT sp_sync_ev;")?;
                        if applied {
                            applied_any = true;
                        }
                    }
                    Err(err) => {
                        let _ = tx.execute_batch(
                            "ROLLBACK TO SAVEPOINT sp_sync_ev; RELEASE SAVEPOINT sp_sync_ev;",
                        );
                        let _ = tx.execute(
                            "INSERT INTO sync_conflicts (uuid, entity_type, entity_uuid, local_json, remote_json, reason, status, created_at)
                             VALUES (?1, ?2, ?3, '{}', ?4, ?5, 'open', ?6)",
                            params![
                                uuid::Uuid::now_v7().to_string(),
                                ev.entity_type,
                                ev.entity_uuid,
                                ev.payload_json.to_string(),
                                format!("ดึงข้อมูลจาก Cloud ไม่สำเร็จ: {err}"),
                                now
                            ],
                        );
                    }
                }
            }
            tx.execute(
                "UPDATE device_config SET last_cursor = ?1, last_sync_at = ?2, last_error = NULL WHERE id = 1",
                params![max_seq, now],
            )?;
            Ok(())
        });
        if let Err(err) = pull_res {
            drop(conn);
            return Err(record_sync_error(&state, app, &format!("Pull apply failed: {err}")));
        }
    }

    emit_sync_status(&state, app, &mode, &station_code);
    if applied_any {
        let _ = app.emit("sync:data_updated", max_seq);
    }

    Ok(())
}

async fn refresh_tokens(
    client: &reqwest::Client,
    server_url: &str,
    refresh_token: &str,
    state: &AppState,
) -> Result<(String, String), String> {
    let resp = client
        .post(format!("{server_url}/api/v1/auth/refresh"))
        .json(&serde_json::json!({ "refresh_token": refresh_token }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let data: RefreshResponse = resp.json().await.map_err(|e| e.to_string())?;
    let enc_at = state.pii_cipher.encrypt_string(&data.access_token).map_err(|e| e.to_string())?;
    let enc_rt = state.pii_cipher.encrypt_string(&data.refresh_token).map_err(|e| e.to_string())?;
    let conn = state.conn.lock().map_err(|_| "db lock poisoned".to_string())?;
    let _ = conn.execute(
        "UPDATE device_config SET access_token = ?1, refresh_token = ?2 WHERE id = 1",
        params![enc_at, enc_rt],
    );
    Ok((data.access_token, data.refresh_token))
}

fn record_sync_error(state: &AppState, app: &AppHandle, msg: &str) -> String {
    if let Ok(conn) = state.conn.lock() {
        let _ = conn.execute(
            "UPDATE device_config SET last_error = ?1 WHERE id = 1",
            params![msg],
        );
    }
    emit_sync_status(state, app, "online", "S1");
    msg.to_string()
}

fn emit_sync_status(state: &AppState, app: &AppHandle, _mode: &str, _station: &str) {
    if let Ok(conn) = state.conn.lock() {
        if let Ok((mode, station_code, last_sync_at, last_error)) = conn.query_row(
            "SELECT mode, station_code, last_sync_at, last_error FROM device_config WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        ) {
            let pending_count: i64 = conn
                .query_row("SELECT COUNT(*) FROM sync_outbox WHERE synced_at IS NULL", [], |r| r.get(0))
                .unwrap_or(0);
            let conflict_count: i64 = conn
                .query_row("SELECT COUNT(*) FROM sync_conflicts WHERE status = 'open'", [], |r| r.get(0))
                .unwrap_or(0);
            let state_str = if mode == "offline" {
                "offline"
            } else if last_error.as_deref().is_some_and(|e| !e.is_empty()) {
                "error"
            } else {
                "online"
            };
            let _ = app.emit(
                "sync:status",
                PublicSyncStatus {
                    mode,
                    state: state_str.into(),
                    station_code,
                    pending_count,
                    conflict_count,
                    last_sync_at,
                    last_error,
                },
            );
        }
    }
}
