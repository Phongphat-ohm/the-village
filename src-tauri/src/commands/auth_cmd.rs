use chrono::Utc;
use rusqlite::params;
use serde::Deserialize;
use tauri::State;
use village_core::auth::{hash_password, verify_password, SessionUser};
use village_core::validation::require_trimmed;

use crate::db::{with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{load_session_user, require_authenticated};
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordInput {
    pub current_password: String,
    pub new_password: String,
}

#[tauri::command]
pub fn login(state: State<'_, AppState>, input: LoginInput) -> AppResult<SessionUser> {
    let username = require_trimmed(&input.username, "ชื่อผู้ใช้")?.to_lowercase();
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let row: Option<(i64, String, bool)> = conn
        .query_row(
            "SELECT id, password_hash, is_active FROM users WHERE LOWER(username) = ?1",
            params![username],
            |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)),
        )
        .ok();

    let Some((user_id, password_hash, is_active)) = row else {
        return Err(AppError::Validation("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง".into()));
    };

    if !verify_password(&input.password, &password_hash) {
        return Err(AppError::Validation("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง".into()));
    }
    if !is_active {
        return Err(AppError::Forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน".into()));
    }

    let session = load_session_user(&conn, user_id)?;
    let mut current = state
        .current_user_id
        .lock()
        .map_err(|_| AppError::Database("session lock poisoned".into()))?;
    *current = Some(user_id);

    Ok(session)
}

#[tauri::command]
pub fn logout(state: State<'_, AppState>) -> AppResult<()> {
    let mut current = state
        .current_user_id
        .lock()
        .map_err(|_| AppError::Database("session lock poisoned".into()))?;
    *current = None;
    Ok(())
}

#[tauri::command]
pub fn get_current_user(state: State<'_, AppState>) -> AppResult<Option<SessionUser>> {
    let user_id = {
        let guard = state
            .current_user_id
            .lock()
            .map_err(|_| AppError::Database("session lock poisoned".into()))?;
        *guard
    };
    let Some(uid) = user_id else {
        return Ok(None);
    };
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    match load_session_user(&conn, uid) {
        Ok(u) => Ok(Some(u)),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub fn change_password(
    state: State<'_, AppState>,
    input: ChangePasswordInput,
) -> AppResult<SessionUser> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let user = require_authenticated(&state, &conn, true)?;
    let stored_hash: String = conn.query_row(
        "SELECT password_hash FROM users WHERE id = ?1",
        params![user.id],
        |r| r.get(0),
    )?;

    if !verify_password(&input.current_password, &stored_hash) {
        return Err(AppError::Validation("รหัสผ่านเดิมไม่ถูกต้อง".into()));
    }
    if input.current_password == input.new_password {
        return Err(AppError::Validation(
            "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม".into(),
        ));
    }

    let new_hash = hash_password(&input.new_password)?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "change_password",
        &user.username,
        |tx| {
            tx.execute(
                "UPDATE users SET password_hash = ?1, must_change_password = 0, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![new_hash, now, user.id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "change_password",
                "user",
                &user.id.to_string(),
                None,
                None,
            )?;
            Ok(())
        },
    )?;

    load_session_user(&conn, user.id)
}
