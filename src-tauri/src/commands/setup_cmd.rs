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
use crate::sync::apply::{apply_remote_event, RemoteSyncEvent};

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

#[derive(Debug, Deserialize)]
pub struct CloudInitialSetupInput {
    pub server_url: String,
    pub station_code: String,
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
struct CloudLoginUser {
    id: String,
    tenant_id: String,
    username: String,
    full_name: String,
    role_code: String,
    role_name: String,
    is_super_admin: bool,
    must_change_password: bool,
    permissions: Vec<String>,
}

#[derive(Deserialize)]
struct CloudLoginResponse {
    access_token: String,
    refresh_token: String,
    user: CloudLoginUser,
}

#[derive(Deserialize, Default)]
struct CloudSettingsResponse {
    #[serde(default)]
    village_name: String,
    #[serde(default)]
    moo_no: String,
    #[serde(default)]
    subdistrict: String,
    #[serde(default)]
    district: String,
    #[serde(default)]
    province: String,
    #[serde(default)]
    postal_code: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    head_name: String,
    #[serde(default)]
    head_title: String,
    #[serde(default)]
    cert_prefix: String,
    #[serde(default)]
    promptpay_id: String,
    #[serde(default)]
    promptpay_account_name: String,
}

fn format_setup_reqwest_error(e: &reqwest::Error) -> String {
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

/// First-run Cloud Station setup: authenticates against Cloud Server, pulls village settings
/// and full sync dataset, provisions a matching local Argon2id account for offline login,
/// and enables Online Sync immediately without re-entering village configuration.
#[tauri::command]
pub async fn complete_cloud_initial_setup(
    state: State<'_, AppState>,
    input: CloudInitialSetupInput,
) -> AppResult<SessionUser> {
    let station_code = normalize_upper_code(&input.station_code, "รหัสสถานี")?;
    let server_url = input.server_url.trim().trim_end_matches('/').to_string();
    if server_url.is_empty()
        || (!server_url.starts_with("http://") && !server_url.starts_with("https://"))
    {
        return Err(AppError::Validation(
            "กรุณาระบุ URL ของ Cloud Server ให้ถูกต้อง (ขึ้นต้นด้วย http:// หรือ https://)".into(),
        ));
    }
    let username = require_trimmed(&input.username, "ชื่อผู้ใช้")?.to_lowercase();
    if input.password.is_empty() {
        return Err(AppError::Validation("กรุณาระบุรหัสผ่าน".into()));
    }

    {
        let conn = state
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
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| AppError::InvalidOperation(e.to_string()))?;

    // 1. Authenticate against Cloud Server
    let login_resp = client
        .post(format!("{server_url}/api/v1/auth/login"))
        .json(&serde_json::json!({
            "username": username,
            "password": input.password,
            "station_code": station_code
        }))
        .send()
        .await
        .map_err(|e| {
            AppError::InvalidOperation(format!(
                "ไม่สามารถเชื่อมต่อ Cloud Server ได้: {}",
                format_setup_reqwest_error(&e)
            ))
        })?;

    if !login_resp.status().is_success() {
        return Err(AppError::Validation(format!(
            "เข้าสู่ระบบ Cloud Server ไม่สำเร็จ (HTTP {}) กรุณาตรวจสอบชื่อผู้ใช้และรหัสผ่าน",
            login_resp.status().as_u16()
        )));
    }

    let login_data: CloudLoginResponse = login_resp.json().await.map_err(|e| {
        AppError::InvalidOperation(format!("ข้อมูลตอบกลับการเข้าสู่ระบบไม่ถูกต้อง: {e}"))
    })?;

    // 2. Pull Village Settings from Cloud
    let settings_data: CloudSettingsResponse = match client
        .get(format!("{server_url}/api/v1/settings"))
        .bearer_auth(&login_data.access_token)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json().await.unwrap_or_default(),
        _ => CloudSettingsResponse::default(),
    };

    // 3. Pull full initial sync dataset from Cloud (paginated cursor loop)
    let mut all_events: Vec<RemoteSyncEvent> = Vec::new();
    let mut cursor: i64 = 0;
    loop {
        let pull_resp = client
            .get(format!(
                "{server_url}/api/v1/sync/pull?cursor={cursor}&limit=500"
            ))
            .bearer_auth(&login_data.access_token)
            .send()
            .await
            .map_err(|e| {
                AppError::InvalidOperation(format!(
                    "ดึงข้อมูลเริ่มต้นจาก Cloud Server ไม่สำเร็จ: {}",
                    format_setup_reqwest_error(&e)
                ))
            })?;

        if !pull_resp.status().is_success() {
            return Err(AppError::InvalidOperation(format!(
                "ดึงข้อมูลเริ่มต้นจาก Cloud Server ไม่สำเร็จ (HTTP {})",
                pull_resp.status().as_u16()
            )));
        }

        let batch: Vec<RemoteSyncEvent> = pull_resp.json().await.map_err(|e| {
            AppError::InvalidOperation(format!("ข้อมูล Sync จาก Cloud ไม่ถูกต้อง: {e}"))
        })?;

        if batch.is_empty() {
            break;
        }
        let batch_len = batch.len();
        if let Some(last) = batch.last() {
            if last.seq <= cursor {
                break;
            }
            cursor = last.seq;
        }
        all_events.extend(batch);
        if batch_len < 500 {
            break;
        }
    }

    // 4. Hash password locally (Argon2id) and encrypt tokens before writing to SQLite
    let password_hash = hash_password(&input.password)?;
    let enc_access = state.pii_cipher.encrypt_string(&login_data.access_token)?;
    let enc_refresh = state.pii_cipher.encrypt_string(&login_data.refresh_token)?;
    let now = Utc::now().to_rfc3339();
    let cloud_user = login_data.user;

    let user_id = {
        let mut conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        with_transaction(
            &mut conn,
            &state.paths.logs_dir,
            "complete_cloud_initial_setup",
            &cloud_user.username,
            |tx| {
                let village_name = if settings_data.village_name.trim().is_empty() {
                    "The Village".to_string()
                } else {
                    settings_data.village_name.trim().to_string()
                };
                let head_title = if settings_data.head_title.trim().is_empty() {
                    "ผู้ใหญ่บ้าน".to_string()
                } else {
                    settings_data.head_title.trim().to_string()
                };
                let cert_prefix = if settings_data.cert_prefix.trim().is_empty() {
                    "CERT".to_string()
                } else {
                    settings_data.cert_prefix.trim().to_uppercase()
                };

                tx.execute(
                    "UPDATE village_settings
                     SET tenant_id = ?1,
                         village_name = ?2,
                         moo_no = ?3,
                         subdistrict = ?4,
                         district = ?5,
                         province = ?6,
                         postal_code = ?7,
                         phone = ?8,
                         head_name = ?9,
                         head_title = ?10,
                         cert_prefix = ?11,
                         promptpay_id = ?12,
                         promptpay_account_name = ?13,
                         updated_at = ?14
                     WHERE id = 1",
                    params![
                        cloud_user.tenant_id,
                        village_name,
                        settings_data.moo_no.trim(),
                        settings_data.subdistrict.trim(),
                        settings_data.district.trim(),
                        settings_data.province.trim(),
                        settings_data.postal_code.trim(),
                        settings_data.phone.trim(),
                        settings_data.head_name.trim(),
                        head_title,
                        cert_prefix,
                        settings_data.promptpay_id.trim(),
                        settings_data.promptpay_account_name.trim(),
                        now
                    ],
                )?;

                // Resolve or create matching role
                let role_id: i64 = match tx.query_row(
                    "SELECT id FROM roles WHERE code = ?1",
                    params![cloud_user.role_code],
                    |r| r.get(0),
                ) {
                    Ok(id) => id,
                    Err(_) => {
                        tx.execute(
                            "INSERT INTO roles (uuid, tenant_id, code, name, description, is_system, is_super_admin, created_at, updated_at)
                             VALUES (?1, ?2, ?3, ?4, '', 0, ?5, ?6, ?6)",
                            params![
                                Uuid::now_v7().to_string(),
                                cloud_user.tenant_id,
                                cloud_user.role_code,
                                cloud_user.role_name,
                                if cloud_user.is_super_admin { 1 } else { 0 },
                                now
                            ],
                        )?;
                        let rid = tx.last_insert_rowid();
                        for perm in &cloud_user.permissions {
                            tx.execute(
                                "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                                params![rid, perm],
                            )?;
                        }
                        rid
                    }
                };

                tx.execute(
                    "INSERT INTO users (uuid, tenant_id, username, password_hash, full_name, role_id, is_active, must_change_password, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?8)",
                    params![
                        cloud_user.id,
                        cloud_user.tenant_id,
                        cloud_user.username.to_lowercase(),
                        password_hash,
                        cloud_user.full_name,
                        role_id,
                        if cloud_user.must_change_password { 1 } else { 0 },
                        now
                    ],
                )?;
                let uid = tx.last_insert_rowid();

                // Configure Online Sync & cursor
                tx.execute(
                    "UPDATE device_config
                     SET mode = 'online',
                         station_code = ?1,
                         server_url = ?2,
                         tenant_id = ?3,
                         access_token = ?4,
                         refresh_token = ?5,
                         last_cursor = ?6,
                         last_sync_at = ?7,
                         last_error = NULL
                     WHERE id = 1",
                    params![
                        station_code,
                        server_url,
                        cloud_user.tenant_id,
                        enc_access,
                        enc_refresh,
                        cursor,
                        now
                    ],
                )?;

                // Apply all pulled events from Cloud with per-event SAVEPOINT isolation
                for ev in &all_events {
                    tx.execute_batch("SAVEPOINT sp_cloud_init;")?;
                    match apply_remote_event(tx, ev, &state.pii_cipher) {
                        Ok(_) => {
                            let _ = tx.execute_batch("RELEASE SAVEPOINT sp_cloud_init;");
                        }
                        Err(err) => {
                            let _ = tx.execute_batch(
                                "ROLLBACK TO SAVEPOINT sp_cloud_init; RELEASE SAVEPOINT sp_cloud_init;",
                            );
                            let _ = tx.execute(
                                "INSERT INTO sync_conflicts (uuid, entity_type, entity_uuid, local_json, remote_json, reason, status, created_at)
                                 VALUES (?1, ?2, ?3, '{}', ?4, ?5, 'open', ?6)",
                                params![
                                    Uuid::now_v7().to_string(),
                                    ev.entity_type,
                                    ev.entity_uuid,
                                    ev.payload_json.to_string(),
                                    format!("ดึงข้อมูลเริ่มต้นจาก Cloud ไม่สำเร็จ: {err}"),
                                    now
                                ],
                            );
                        }
                    }
                }

                write_audit_log(
                    tx,
                    &cloud_user.username,
                    "cloud_initial_setup",
                    "system",
                    "1",
                    None,
                    Some(
                        &serde_json::json!({
                            "server_url": server_url,
                            "station_code": station_code,
                            "events_pulled": all_events.len(),
                        })
                        .to_string(),
                    ),
                )?;

                Ok(uid)
            },
        )?
    };

    let session = {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        load_session_user(&conn, user_id)?
    };
    {
        let mut current = state
            .current_user_id
            .lock()
            .map_err(|_| AppError::Database("session lock poisoned".into()))?;
        *current = Some(user_id);
    }

    state.sync_notify.notify_one();
    Ok(session)
}
