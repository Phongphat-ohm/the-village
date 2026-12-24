use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use village_core::validation::normalize_upper_code;

use crate::db::{with_transaction, write_audit_log};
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
}

#[derive(Debug, Deserialize)]
pub struct ConfigureSyncInput {
    pub mode: String,
    pub station_code: String,
    pub server_url: String,
}

#[tauri::command]
pub fn get_sync_config(state: State<'_, AppState>) -> AppResult<SyncConfigDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.sync")?;

    conn.query_row(
        "SELECT mode, station_code, server_url, last_cursor, last_sync_at, last_error FROM device_config WHERE id = 1",
        [],
        |r| {
            Ok(SyncConfigDto {
                mode: r.get(0)?,
                station_code: r.get(1)?,
                server_url: r.get(2)?,
                last_cursor: r.get(3)?,
                last_sync_at: r.get(4)?,
                last_error: r.get(5)?,
            })
        },
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn configure_online_sync(
    state: State<'_, AppState>,
    input: ConfigureSyncInput,
) -> AppResult<SyncConfigDto> {
    if input.mode != "offline" && input.mode != "online" {
        return Err(AppError::Validation("โหมดซิงค์ไม่ถูกต้อง".into()));
    }
    let station_code = normalize_upper_code(&input.station_code, "รหัสสถานี")?;
    let server_url = input.server_url.trim().trim_end_matches('/').to_string();
    if input.mode == "online" && server_url.is_empty() {
        return Err(AppError::Validation(
            "กรุณาระบุ URL ของ Cloud Server เมื่อเปิดใช้งานโหมดออนไลน์".into(),
        ));
    }

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "settings.sync")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "configure_online_sync",
        &user.username,
        |tx| {
            tx.execute(
                "UPDATE device_config SET mode = ?1, station_code = ?2, server_url = ?3, last_error = NULL WHERE id = 1",
                params![input.mode, station_code, server_url],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "configure_sync",
                "device_config",
                "1",
                None,
                Some(&serde_json::json!({ "mode": input.mode, "station_code": station_code }).to_string()),
            )?;
            Ok(())
        },
    )?;

    Ok(SyncConfigDto {
        mode: input.mode,
        station_code,
        server_url,
        last_cursor: 0,
        last_sync_at: None,
        last_error: None,
    })
}
