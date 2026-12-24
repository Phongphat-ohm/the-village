use chrono::Utc;
use rusqlite::params;
use serde::Deserialize;
use tauri::State;
use uuid::Uuid;
use village_core::auth::{hash_password, SessionUser};
use village_core::models::{PublicBranding, PublicSyncStatus, SetupStatus};
use village_core::validation::{normalize_upper_code, require_trimmed};

use crate::db::{with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::load_session_user;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct InitialSetupInput {
    pub village_name: String,
    pub moo_no: String,
    pub subdistrict: String,
    pub district: String,
    pub province: String,
    pub head_name: String,
    pub admin_username: String,
    pub admin_full_name: String,
    pub admin_password: String,
    pub cert_prefix: Option<String>,
    pub first_zone_code: Option<String>,
    pub first_zone_name: Option<String>,
}

#[tauri::command]
pub fn get_setup_status(state: State<'_, AppState>) -> AppResult<SetupStatus> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let admin_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_super_admin = 1",
        [],
        |r| r.get(0),
    )?;
    let village_name: String = conn
        .query_row(
            "SELECT village_name FROM village_settings WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "The Village".into());

    Ok(SetupStatus {
        is_initialized: admin_count > 0,
        village_name,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[tauri::command]
pub fn get_public_branding(state: State<'_, AppState>) -> AppResult<PublicBranding> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let row = conn.query_row(
        "SELECT village_name, moo_no, subdistrict, district, province, promptpay_id, promptpay_account_name FROM village_settings WHERE id = 1",
        [],
        |r| {
            Ok(PublicBranding {
                village_name: r.get(0)?,
                moo_no: r.get(1)?,
                subdistrict: r.get(2)?,
                district: r.get(3)?,
                province: r.get(4)?,
                promptpay_id: r.get(5)?,
                promptpay_account_name: r.get(6)?,
            })
        },
    )?;
    Ok(row)
}

#[tauri::command]
pub fn get_public_sync_status(state: State<'_, AppState>) -> AppResult<PublicSyncStatus> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let (mode, station_code, last_sync_at, last_error): (String, String, Option<String>, Option<String>) =
        conn.query_row(
            "SELECT mode, station_code, last_sync_at, last_error FROM device_config WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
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

    let status_state = if mode == "offline" {
        "offline".to_string()
    } else if last_error.as_deref().is_some_and(|e| !e.is_empty()) {
        "error".to_string()
    } else {
        "online".to_string()
    };

    Ok(PublicSyncStatus {
        mode,
        state: status_state,
        station_code,
        pending_count,
        conflict_count,
        last_sync_at,
        last_error,
    })
}

#[tauri::command]
pub fn complete_initial_setup(
    state: State<'_, AppState>,
    input: InitialSetupInput,
) -> AppResult<SessionUser> {
    let village_name = require_trimmed(&input.village_name, "ชื่อหมู่บ้าน")?;
    let username = require_trimmed(&input.admin_username, "ชื่อผู้ใช้ผู้ดูแลระบบ")?.to_lowercase();
    let full_name = require_trimmed(&input.admin_full_name, "ชื่อ-นามสกุลผู้ดูแลระบบ")?;
    let password_hash = hash_password(&input.admin_password)?;

    let cert_prefix = match input.cert_prefix.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => normalize_upper_code(p, "คำนำหน้าเลขหนังสือรับรอง")?,
        None => "CERT".to_string(),
    };

    let first_zone = match (
        input.first_zone_code.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        input.first_zone_name.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    ) {
        (Some(code), Some(name)) => Some((normalize_upper_code(code, "รหัสคุ้ม")?, name.to_string())),
        _ => None,
    };

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let existing_admins: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_super_admin = 1",
        [],
        |r| r.get(0),
    )?;
    if existing_admins > 0 {
        return Err(AppError::InvalidOperation(
            "ระบบได้รับการตั้งค่าเริ่มต้นเรียบร้อยแล้ว".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let user_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "complete_initial_setup",
        &username,
        |tx| {
            tx.execute(
                "UPDATE village_settings
                 SET village_name = ?1, moo_no = ?2, subdistrict = ?3, district = ?4,
                     province = ?5, head_name = ?6, cert_prefix = ?7, updated_at = ?8
                 WHERE id = 1",
                params![
                    village_name,
                    input.moo_no.trim(),
                    input.subdistrict.trim(),
                    input.district.trim(),
                    input.province.trim(),
                    input.head_name.trim(),
                    cert_prefix,
                    now
                ],
            )?;

            let super_role_id: i64 = tx.query_row(
                "SELECT id FROM roles WHERE code = 'super_admin'",
                [],
                |r| r.get(0),
            )?;

            tx.execute(
                "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, must_change_password, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?6)",
                params![
                    Uuid::now_v7().to_string(),
                    username,
                    password_hash,
                    full_name,
                    super_role_id,
                    now
                ],
            )?;
            let uid = tx.last_insert_rowid();

            if let Some((zcode, zname)) = &first_zone {
                tx.execute(
                    "INSERT INTO zones (uuid, code, name, leader_name, description, is_active, created_at, updated_at)
                     VALUES (?1, ?2, ?3, '', '', 1, ?4, ?4)",
                    params![Uuid::now_v7().to_string(), zcode, zname, now],
                )?;
            }

            write_audit_log(
                tx,
                &username,
                "initial_setup",
                "system",
                "1",
                None,
                Some(&serde_json::json!({ "village_name": village_name, "admin": username }).to_string()),
            )?;

            Ok(uid)
        },
    )?;

    let session = load_session_user(&conn, user_id)?;
    let mut current = state
        .current_user_id
        .lock()
        .map_err(|_| AppError::Database("session lock poisoned".into()))?;
    *current = Some(user_id);

    Ok(session)
}
