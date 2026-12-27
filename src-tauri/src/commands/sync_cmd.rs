use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use village_core::validation::normalize_upper_code;

use crate::db::{outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct SyncConfigDto {
    pub mode: String,
    pub station_code: String,
    pub server_url: String,
    pub last_cursor: i64,
    pub last_sync_at: Option<String>,
    pub last_error: Option<String>,
    pub pending_count: i64,
    pub conflict_count: i64,
}

#[derive(Debug, Serialize)]
pub struct SyncConflictDto {
    pub id: i64,
    pub uuid: String,
    pub entity_type: String,
    pub entity_uuid: String,
    pub local_json: String,
    pub remote_json: String,
    pub reason: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ConnectOnlineSyncInput {
    pub server_url: String,
    pub station_code: String,
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
struct CloudLoginResponse {
    access_token: String,
    refresh_token: String,
}

fn format_reqwest_error(e: &reqwest::Error) -> String {
    let mut parts = vec![e.to_string()];
    let mut cur: Option<&dyn std::error::Error> = std::error::Error::source(e);
    while let Some(src) = cur {
        let s = src.to_string();
        if !s.is_empty() && !parts.iter().any(|p| p == &s) {
            parts.push(s);
        }
        cur = src.source();
    }
    parts.join(" → ")
}

#[tauri::command]
pub fn get_sync_config(state: State<'_, AppState>) -> AppResult<SyncConfigDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.sync")?;

    let (mode, station_code, server_url, last_cursor, last_sync_at, last_error): (
        String,
        String,
        String,
        i64,
        Option<String>,
        Option<String>,
    ) = conn.query_row(
        "SELECT mode, station_code, server_url, last_cursor, last_sync_at, last_error FROM device_config WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )?;
    let pending_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_outbox WHERE synced_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let conflict_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_conflicts WHERE status = 'open'",
        [],
        |r| r.get(0),
    )?;

    Ok(SyncConfigDto {
        mode,
        station_code,
        server_url,
        last_cursor,
        last_sync_at,
        last_error,
        pending_count,
        conflict_count,
    })
}

#[tauri::command]
pub async fn configure_online_sync(
    state: State<'_, AppState>,
    input: ConnectOnlineSyncInput,
) -> AppResult<SyncConfigDto> {
    let station_code = normalize_upper_code(&input.station_code, "รหัสสถานี")?;
    let server_url = input.server_url.trim().trim_end_matches('/').to_string();
    if server_url.is_empty() || (!server_url.starts_with("http://") && !server_url.starts_with("https://")) {
        return Err(AppError::Validation(
            "กรุณาระบุ URL ของ Cloud Server ให้ถูกต้อง (ขึ้นต้นด้วย http:// หรือ https://)".into(),
        ));
    }

    let actor_username = {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let user = require_permission(&state, &conn, "settings.sync")?;
        user.username
    };

    // Authenticate against Cloud Server before switching mode to online
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::InvalidOperation(e.to_string()))?;

    let resp = client
        .post(format!("{server_url}/api/v1/auth/login"))
        .json(&serde_json::json!({
            "username": input.username.trim(),
            "password": input.password,
            "station_code": station_code
        }))
        .send()
        .await
        .map_err(|e| {
            AppError::InvalidOperation(format!(
                "ไม่สามารถเชื่อมต่อ Cloud Server ได้: {}",
                format_reqwest_error(&e)
            ))
        })?;

    if !resp.status().is_success() {
        return Err(AppError::Validation(format!(
            "เข้าสู่ระบบ Cloud Server ไม่สำเร็จ (HTTP {}) กรุณาตรวจสอบชื่อผู้ใช้และรหัสผ่าน",
            resp.status().as_u16()
        )));
    }

    let tokens: CloudLoginResponse = resp
        .json()
        .await
        .map_err(|e| AppError::InvalidOperation(format!("ข้อมูลตอบกลับจาก Cloud ไม่ถูกต้อง: {e}")))?;

    let enc_access = state.pii_cipher.encrypt_string(&tokens.access_token)?;
    let enc_refresh = state.pii_cipher.encrypt_string(&tokens.refresh_token)?;

    {
        let mut conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        with_transaction(
            &mut conn,
            &state.paths.logs_dir,
            "configure_online_sync",
            &actor_username,
            |tx| {
                tx.execute(
                    "UPDATE device_config
                     SET mode = 'online', station_code = ?1, server_url = ?2,
                         access_token = ?3, refresh_token = ?4, last_error = NULL
                     WHERE id = 1",
                    params![station_code, server_url, enc_access, enc_refresh],
                )?;
                let queued = outbox::enqueue_all_local_snapshot(tx)?;
                write_audit_log(
                    tx,
                    &actor_username,
                    "connect_online_sync",
                    "device_config",
                    "1",
                    None,
                    Some(&serde_json::json!({ "server_url": server_url, "station_code": station_code, "initial_snapshot_events": queued }).to_string()),
                )?;
                Ok(())
            },
        )?;
    }

    state.sync_notify.notify_one();
    get_sync_config(state)
}

#[tauri::command]
pub fn disconnect_online_sync(state: State<'_, AppState>) -> AppResult<SyncConfigDto> {
    {
        let mut conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let user = require_permission(&state, &conn, "settings.sync")?;
        with_transaction(
            &mut conn,
            &state.paths.logs_dir,
            "disconnect_online_sync",
            &user.username,
            |tx| {
                tx.execute(
                    "UPDATE device_config SET mode = 'offline', access_token = '', refresh_token = '', last_error = NULL WHERE id = 1",
                    [],
                )?;
                write_audit_log(tx, &user.username, "disconnect_online_sync", "device_config", "1", None, None)?;
                Ok(())
            },
        )?;
    }
    get_sync_config(state)
}

#[tauri::command]
pub fn trigger_sync_now(state: State<'_, AppState>) -> AppResult<()> {
    {
        let mut conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let user = crate::security::rbac::require_authenticated(&state, &conn, false)?;
        let (mode, last_sync_at, last_error): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT mode, last_sync_at, last_error FROM device_config WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap_or_else(|_| ("offline".into(), None, None));

        // If online and either never synced before or recovering from a sync error (e.g. missing parent FK),
        // re-queue all local records in strict dependency order so offline data uploads cleanly.
        if mode == "online"
            && (last_sync_at.is_none() || last_error.as_deref().is_some_and(|e| !e.is_empty()))
        {
            let _ = with_transaction(
                &mut conn,
                &state.paths.logs_dir,
                "trigger_sync_snapshot",
                &user.username,
                |tx| {
                    outbox::enqueue_all_local_snapshot(tx)?;
                    tx.execute("UPDATE device_config SET last_error = NULL WHERE id = 1", [])?;
                    Ok(())
                },
            );
        } else if mode == "online" {
            // Backfill Village Shop Fund records once for stations that were already online
            // before Shop Cloud Sync was enabled.
            let shop_synced: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sync_outbox WHERE entity_type LIKE 'shop_%' AND synced_at IS NOT NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let shop_pending: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sync_outbox WHERE entity_type LIKE 'shop_%' AND synced_at IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if shop_synced == 0 && shop_pending == 0 {
                let _ = with_transaction(
                    &mut conn,
                    &state.paths.logs_dir,
                    "trigger_shop_sync_backfill",
                    &user.username,
                    |tx| {
                        crate::db::shop_outbox::enqueue_all_shop_snapshot(tx)?;
                        Ok(())
                    },
                );
            }
        }
    }
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub fn list_sync_conflicts(state: State<'_, AppState>) -> AppResult<Vec<SyncConflictDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.sync")?;

    let mut stmt = conn.prepare(
        "SELECT id, uuid, entity_type, entity_uuid, local_json, remote_json, reason, status, created_at
         FROM sync_conflicts ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, id DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(SyncConflictDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                entity_type: r.get(2)?,
                entity_uuid: r.get(3)?,
                local_json: r.get(4)?,
                remote_json: r.get(5)?,
                reason: r.get(6)?,
                status: r.get(7)?,
                created_at: r.get(8)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn resolve_sync_conflict(
    state: State<'_, AppState>,
    id: i64,
    resolution: String,
) -> AppResult<()> {
    if resolution != "resolved_local" && resolution != "resolved_remote" {
        return Err(AppError::Validation("รูปแบบการแก้ข้อขัดแย้งไม่ถูกต้อง".into()));
    }
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "settings.sync")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "resolve_sync_conflict",
        &user.username,
        |tx| {
            let affected = tx.execute(
                "UPDATE sync_conflicts SET status = ?1, resolved_at = ?2, resolved_by = ?3 WHERE id = ?4 AND status = 'open'",
                params![resolution, now, user.username, id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบรายการข้อขัดแย้งที่เปิดอยู่".into()));
            }
            // If admin chose Cloud truth, reset sync cursor so the worker immediately re-pulls and reconciles from Cloud
            if resolution == "resolved_remote" {
                tx.execute(
                    "UPDATE device_config SET last_cursor = 0, last_error = NULL WHERE id = 1",
                    [],
                )?;
            }
            write_audit_log(
                tx,
                &user.username,
                "resolve_conflict",
                "sync_conflict",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "resolution": resolution }).to_string()),
            )?;
            Ok(())
        },
    )?;

    state.sync_notify.notify_one();
    Ok(())
}
