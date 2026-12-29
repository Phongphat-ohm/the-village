use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::auth::{
    ensure_not_escalating, hash_password, validate_permission_keys, PermissionDef, PERMISSIONS,
};
use village_core::validation::{normalize_upper_code, require_trimmed};

use crate::db::{with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{count_active_super_admins, require_permission};
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct RoleDto {
    pub id: i64,
    pub code: String,
    pub name: String,
    pub description: String,
    pub is_system: bool,
    pub is_super_admin: bool,
    pub permissions: Vec<String>,
    pub user_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserOverrideDto {
    pub permission_key: String,
    pub effect: String,
}

#[derive(Debug, Serialize)]
pub struct UserRecordDto {
    pub id: i64,
    pub username: String,
    pub full_name: String,
    pub role_id: i64,
    pub role_code: String,
    pub role_name: String,
    pub is_super_admin: bool,
    pub is_active: bool,
    pub must_change_password: bool,
    pub overrides: Vec<UserOverrideDto>,
    pub fund_access_mode: String,
    pub allowed_fund_ids: Vec<i64>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct RoleInput {
    pub code: String,
    pub name: String,
    pub description: Option<String>,
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserInput {
    pub username: String,
    pub full_name: String,
    pub role_id: i64,
    pub temp_password: String,
    pub overrides: Option<Vec<UserOverrideDto>>,
    pub fund_access_mode: Option<String>,
    pub allowed_fund_ids: Option<Vec<i64>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserInput {
    pub full_name: String,
    pub role_id: i64,
    pub is_active: bool,
    pub overrides: Vec<UserOverrideDto>,
    pub fund_access_mode: Option<String>,
    pub allowed_fund_ids: Option<Vec<i64>>,
}

#[tauri::command]
pub fn list_permissions(state: State<'_, AppState>) -> AppResult<Vec<PermissionDef>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = crate::security::rbac::require_any_permission(
        &state,
        &conn,
        &["settings.users", "settings.roles"],
    )?;
    Ok(PERMISSIONS.to_vec())
}

#[tauri::command]
pub fn list_roles(state: State<'_, AppState>) -> AppResult<Vec<RoleDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = crate::security::rbac::require_any_permission(
        &state,
        &conn,
        &["settings.users", "settings.roles"],
    )?;

    let mut stmt = conn.prepare(
        "SELECT r.id, r.code, r.name, r.description, r.is_system, r.is_super_admin,
                (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id)
         FROM roles r
         ORDER BY r.is_super_admin DESC, r.is_system DESC, r.name ASC",
    )?;

    let role_rows: Vec<(i64, String, String, String, bool, bool, i64)> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get::<_, i64>(4)? != 0,
                r.get::<_, i64>(5)? != 0,
                r.get(6)?,
            ))
        })?
        .collect::<Result<_, _>>()?;

    let mut roles = Vec::new();
    for (id, code, name, description, is_system, is_super_admin, user_count) in role_rows {
        let mut p_stmt =
            conn.prepare("SELECT permission_key FROM role_permissions WHERE role_id = ?1 ORDER BY permission_key")?;
        let perms: Vec<String> = p_stmt
            .query_map(params![id], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        roles.push(RoleDto {
            id,
            code,
            name,
            description,
            is_system,
            is_super_admin,
            permissions: perms,
            user_count,
        });
    }
    Ok(roles)
}

#[tauri::command]
pub fn create_role(state: State<'_, AppState>, input: RoleInput) -> AppResult<i64> {
    let code = normalize_upper_code(&input.code, "รหัสบทบาท")?.to_lowercase();
    let name = require_trimmed(&input.name, "ชื่อบทบาท")?;
    validate_permission_keys(&input.permissions)?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.roles")?;
    ensure_not_escalating(actor.is_super_admin, &actor.permissions, &input.permissions)?;

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_role",
        &actor.username,
        |tx| {
            tx.execute(
                "INSERT INTO roles (uuid, code, name, description, is_system, is_super_admin, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 0, 0, ?5, ?5)",
                params![
                    Uuid::now_v7().to_string(),
                    code,
                    name,
                    input.description.as_deref().unwrap_or("").trim(),
                    now
                ],
            )?;
            let role_id = tx.last_insert_rowid();
            for perm in &input.permissions {
                tx.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![role_id, perm],
                )?;
            }
            write_audit_log(
                tx,
                &actor.username,
                "create",
                "role",
                &role_id.to_string(),
                None,
                Some(&serde_json::json!({ "code": code, "name": name }).to_string()),
            )?;
            Ok(role_id)
        },
    )
}

#[tauri::command]
pub fn update_role(state: State<'_, AppState>, id: i64, input: RoleInput) -> AppResult<()> {
    let name = require_trimmed(&input.name, "ชื่อบทบาท")?;
    validate_permission_keys(&input.permissions)?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.roles")?;
    ensure_not_escalating(actor.is_super_admin, &actor.permissions, &input.permissions)?;

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_role",
        &actor.username,
        |tx| {
            let is_super: i64 = tx
                .query_row("SELECT is_super_admin FROM roles WHERE id = ?1", params![id], |r| r.get(0))
                .map_err(|_| AppError::NotFound("ไม่พบบทบาทที่ต้องการแก้ไข".into()))?;
            if is_super != 0 {
                return Err(AppError::InvalidOperation(
                    "ไม่สามารถแก้ไขสิทธิ์ของบทบาทผู้ดูแลระบบสูงสุด (super_admin) ได้".into(),
                ));
            }

            tx.execute(
                "UPDATE roles SET name = ?1, description = ?2, version = version + 1, updated_at = ?3 WHERE id = ?4",
                params![name, input.description.as_deref().unwrap_or("").trim(), now, id],
            )?;
            tx.execute("DELETE FROM role_permissions WHERE role_id = ?1", params![id])?;
            for perm in &input.permissions {
                tx.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![id, perm],
                )?;
            }
            write_audit_log(
                tx,
                &actor.username,
                "update",
                "role",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "name": name, "permissions_count": input.permissions.len() }).to_string()),
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn delete_role(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.roles")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "delete_role",
        &actor.username,
        |tx| {
            let (is_system, name): (i64, String) = tx
                .query_row(
                    "SELECT is_system, name FROM roles WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบบทบาทที่ต้องการลบ".into()))?;
            if is_system != 0 {
                return Err(AppError::InvalidOperation(
                    "ไม่สามารถลบบทบาทมาตรฐานของระบบได้".into(),
                ));
            }
            let assigned: i64 = tx.query_row(
                "SELECT COUNT(*) FROM users WHERE role_id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            if assigned > 0 {
                return Err(AppError::InvalidOperation(format!(
                    "ไม่สามารถลบบทบาทนี้ได้ เนื่องจากมีผู้ใช้ใช้งานอยู่ {assigned} คน"
                )));
            }
            tx.execute("DELETE FROM roles WHERE id = ?1", params![id])?;
            write_audit_log(
                tx,
                &actor.username,
                "delete",
                "role",
                &id.to_string(),
                Some(&serde_json::json!({ "name": name }).to_string()),
                None,
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn list_users(state: State<'_, AppState>) -> AppResult<Vec<UserRecordDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.users")?;

    let mut stmt = conn.prepare(
        "SELECT u.id, u.username, u.full_name, u.role_id, r.code, r.name,
                r.is_super_admin, u.is_active, u.must_change_password, u.created_at,
                COALESCE(u.fund_access_mode, 'selected')
         FROM users u
         JOIN roles r ON r.id = u.role_id
         ORDER BY u.is_active DESC, r.is_super_admin DESC, u.username ASC",
    )?;
    let raw_users: Vec<(i64, String, String, i64, String, String, bool, bool, bool, String, String)> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get::<_, i64>(6)? != 0,
                r.get::<_, i64>(7)? != 0,
                r.get::<_, i64>(8)? != 0,
                r.get(9)?,
                r.get(10)?,
            ))
        })?
        .collect::<Result<_, _>>()?;

    let mut users = Vec::new();
    for u in raw_users {
        let mut ov_stmt = conn.prepare(
            "SELECT permission_key, effect FROM user_permission_overrides WHERE user_id = ?1 ORDER BY permission_key",
        )?;
        let overrides: Vec<UserOverrideDto> = ov_stmt
            .query_map(params![u.0], |r| {
                Ok(UserOverrideDto {
                    permission_key: r.get(0)?,
                    effect: r.get(1)?,
                })
            })?
            .collect::<Result<_, _>>()?;

        let mut fa_stmt = conn.prepare(
            "SELECT fund_id FROM user_fund_access WHERE user_id = ?1 ORDER BY fund_id",
        )?;
        let allowed_fund_ids: Vec<i64> = fa_stmt
            .query_map(params![u.0], |r| r.get::<_, i64>(0))?
            .collect::<Result<_, _>>()?;

        users.push(UserRecordDto {
            id: u.0,
            username: u.1,
            full_name: u.2,
            role_id: u.3,
            role_code: u.4,
            role_name: u.5,
            is_super_admin: u.6,
            is_active: u.7,
            must_change_password: u.8,
            overrides,
            fund_access_mode: u.10,
            allowed_fund_ids,
            created_at: u.9,
        });
    }
    Ok(users)
}

#[tauri::command]
pub fn create_user(state: State<'_, AppState>, input: CreateUserInput) -> AppResult<i64> {
    let username = require_trimmed(&input.username, "ชื่อผู้ใช้")?.to_lowercase();
    let full_name = require_trimmed(&input.full_name, "ชื่อ-นามสกุล")?;
    let password_hash = hash_password(&input.temp_password)?;
    let overrides = input.overrides.unwrap_or_default();

    let override_keys: Vec<String> = overrides.iter().map(|o| o.permission_key.clone()).collect();
    validate_permission_keys(&override_keys)?;
    let granted_keys: Vec<String> = overrides
        .iter()
        .filter(|o| o.effect == "grant")
        .map(|o| o.permission_key.clone())
        .collect();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.users")?;
    ensure_not_escalating(actor.is_super_admin, &actor.permissions, &granted_keys)?;

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_user",
        &actor.username,
        |tx| {
            let role_is_super: i64 = tx
                .query_row(
                    "SELECT is_super_admin FROM roles WHERE id = ?1",
                    params![input.role_id],
                    |r| r.get(0),
                )
                .map_err(|_| AppError::NotFound("ไม่พบบทบาทที่เลือก".into()))?;
            if role_is_super != 0 && !actor.is_super_admin {
                return Err(AppError::Forbidden(
                    "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่สามารถสร้างบัญชี super_admin ได้".into(),
                ));
            }

            let fund_mode = input
                .fund_access_mode
                .as_deref()
                .filter(|m| *m == "all" || *m == "selected")
                .unwrap_or("selected");
            let allowed_funds = input.allowed_fund_ids.clone().unwrap_or_default();

            tx.execute(
                "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, must_change_password, fund_access_mode, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, ?6, ?7, ?7)",
                params![
                    Uuid::now_v7().to_string(),
                    username,
                    password_hash,
                    full_name,
                    input.role_id,
                    fund_mode,
                    now
                ],
            )?;
            let uid = tx.last_insert_rowid();
            for ov in &overrides {
                if ov.effect == "grant" || ov.effect == "deny" {
                    tx.execute(
                        "INSERT OR REPLACE INTO user_permission_overrides (user_id, permission_key, effect) VALUES (?1, ?2, ?3)",
                        params![uid, ov.permission_key, ov.effect],
                    )?;
                }
            }
            if fund_mode == "selected" {
                for fid in allowed_funds {
                    tx.execute(
                        "INSERT OR IGNORE INTO user_fund_access (user_id, fund_id) VALUES (?1, ?2)",
                        params![uid, fid],
                    )?;
                }
            }
            crate::db::fund_outbox::enqueue_user_fund_access(tx, uid)?;
            write_audit_log(
                tx,
                &actor.username,
                "create",
                "user",
                &uid.to_string(),
                None,
                Some(&serde_json::json!({ "username": username, "role_id": input.role_id }).to_string()),
            )?;
            Ok(uid)
        },
    )
}

#[tauri::command]
pub fn update_user(state: State<'_, AppState>, id: i64, input: UpdateUserInput) -> AppResult<()> {
    let full_name = require_trimmed(&input.full_name, "ชื่อ-นามสกุล")?;
    let override_keys: Vec<String> = input
        .overrides
        .iter()
        .map(|o| o.permission_key.clone())
        .collect();
    validate_permission_keys(&override_keys)?;
    let granted_keys: Vec<String> = input
        .overrides
        .iter()
        .filter(|o| o.effect == "grant")
        .map(|o| o.permission_key.clone())
        .collect();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.users")?;
    ensure_not_escalating(actor.is_super_admin, &actor.permissions, &granted_keys)?;

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_user",
        &actor.username,
        |tx| {
            let (was_super, was_active): (bool, bool) = tx
                .query_row(
                    "SELECT r.is_super_admin, u.is_active FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?1",
                    params![id],
                    |r| Ok((r.get::<_, i64>(0)? != 0, r.get::<_, i64>(1)? != 0)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบบัญชีผู้ใช้ที่ต้องการแก้ไข".into()))?;

            let target_is_super: bool = tx
                .query_row(
                    "SELECT is_super_admin FROM roles WHERE id = ?1",
                    params![input.role_id],
                    |r| Ok(r.get::<_, i64>(0)? != 0),
                )
                .map_err(|_| AppError::NotFound("ไม่พบบทบาทที่เลือก".into()))?;

            if (was_super || target_is_super) && !actor.is_super_admin {
                return Err(AppError::Forbidden(
                    "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่สามารถแก้ไขบัญชี super_admin ได้".into(),
                ));
            }

            // Last super_admin guard
            if was_super && was_active && (!target_is_super || !input.is_active) {
                let super_cnt = count_active_super_admins(tx)?;
                if super_cnt <= 1 {
                    return Err(AppError::InvalidOperation(
                        "ไม่สามารถระงับหรือลดสิทธิ์ผู้ดูแลระบบสูงสุดคนสุดท้ายของระบบได้".into(),
                    ));
                }
            }

            let fund_mode = input
                .fund_access_mode
                .as_deref()
                .filter(|m| *m == "all" || *m == "selected")
                .unwrap_or("selected");

            tx.execute(
                "UPDATE users SET full_name = ?1, role_id = ?2, is_active = ?3, fund_access_mode = ?4, version = version + 1, updated_at = ?5 WHERE id = ?6",
                params![full_name, input.role_id, if input.is_active { 1 } else { 0 }, fund_mode, now, id],
            )?;
            tx.execute(
                "DELETE FROM user_permission_overrides WHERE user_id = ?1",
                params![id],
            )?;
            for ov in &input.overrides {
                if ov.effect == "grant" || ov.effect == "deny" {
                    tx.execute(
                        "INSERT INTO user_permission_overrides (user_id, permission_key, effect) VALUES (?1, ?2, ?3)",
                        params![id, ov.permission_key, ov.effect],
                    )?;
                }
            }
            if input.allowed_fund_ids.is_some() || input.fund_access_mode.is_some() {
                tx.execute("DELETE FROM user_fund_access WHERE user_id = ?1", params![id])?;
                if fund_mode == "selected" {
                    for fid in input.allowed_fund_ids.clone().unwrap_or_default() {
                        tx.execute(
                            "INSERT OR IGNORE INTO user_fund_access (user_id, fund_id) VALUES (?1, ?2)",
                            params![id, fid],
                        )?;
                    }
                }
                crate::db::fund_outbox::enqueue_user_fund_access(tx, id)?;
            }
            write_audit_log(
                tx,
                &actor.username,
                "update",
                "user",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "full_name": full_name, "role_id": input.role_id, "is_active": input.is_active }).to_string()),
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn reset_user_password(
    state: State<'_, AppState>,
    id: i64,
    new_temp_password: String,
) -> AppResult<()> {
    let hash = hash_password(&new_temp_password)?;
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let actor = require_permission(&state, &conn, "settings.users")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "reset_user_password",
        &actor.username,
        |tx| {
            let affected = tx.execute(
                "UPDATE users SET password_hash = ?1, must_change_password = 1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![hash, now, id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบบัญชีผู้ใช้ที่ระบุ".into()));
            }
            write_audit_log(
                tx,
                &actor.username,
                "reset_password",
                "user",
                &id.to_string(),
                None,
                None,
            )?;
            Ok(())
        },
    )
}
