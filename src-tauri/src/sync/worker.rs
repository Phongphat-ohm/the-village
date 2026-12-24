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

#[derive(Serialize)]
struct OutboxItem {
    #[serde(skip_serializing)]
    id: i64,
    event_id: String,
    entity_type: String,
    entity_uuid: String,
    operation: String,
    payload_json: serde_json::Value,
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

        // Decrypt Desktop-encrypted national_id only in memory for TLS transit to Cloud Server
        for item in &mut pending {
            if item.entity_type == "residents" {
                if let Some(obj) = item.payload_json.as_object_mut() {
                    if let Some(enc_val) = obj
                        .remove("national_id_encrypted")
                        .and_then(|v| v.as_str().map(ToString::to_string))
                    {
                        if let Ok(plain) = state.pii_cipher.reveal_national_id(&enc_val) {
                            obj.insert("national_id".into(), serde_json::Value::String(plain));
                        }
                    }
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
            return Err(record_sync_error(
                &state,
                app,
                &format!("Push failed: HTTP {}", resp.status()),
            ));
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
        let _ = with_transaction(&mut conn, &state.paths.logs_dir, "sync_pull", "sync", |tx| {
            for ev in &events {
                if ev.seq > max_seq {
                    max_seq = ev.seq;
                }
                if ev.origin_device_id == device_id {
                    continue;
                }
                if apply_remote_event(tx, ev, &state.pii_cipher)? {
                    applied_any = true;
                }
            }
            tx.execute(
                "UPDATE device_config SET last_cursor = ?1, last_sync_at = ?2, last_error = NULL WHERE id = 1",
                params![max_seq, now],
            )?;
            Ok(())
        });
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
