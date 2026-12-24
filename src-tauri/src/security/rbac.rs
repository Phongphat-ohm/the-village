use std::collections::HashSet;

use rusqlite::{params, Connection};
use village_core::auth::{all_permission_keys, SessionUser};

use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub fn load_session_user(conn: &Connection, user_id: i64) -> AppResult<SessionUser> {
    let row = conn
        .query_row(
            "SELECT u.id, u.uuid, u.username, u.full_name, u.role_id, r.code, r.name,
                    r.is_super_admin, u.is_active, u.must_change_password
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?1",
            params![user_id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, i64>(7)? != 0,
                    r.get::<_, i64>(8)? != 0,
                    r.get::<_, i64>(9)? != 0,
                ))
            },
        )
        .map_err(|_| AppError::Unauthorized)?;

    if !row.8 {
        return Err(AppError::Forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน".into()));
    }

    let is_super_admin = row.7;
    let permissions = if is_super_admin {
        all_permission_keys()
            .into_iter()
            .map(ToString::to_string)
            .collect()
    } else {
        resolve_effective_permissions(conn, row.0, row.4)?
    };

    Ok(SessionUser {
        id: row.0,
        uuid: row.1,
        username: row.2,
        full_name: row.3,
        role_id: row.4,
        role_code: row.5,
        role_name: row.6,
        is_super_admin,
        must_change_password: row.9,
        permissions,
    })
}

pub fn resolve_effective_permissions(
    conn: &Connection,
    user_id: i64,
    role_id: i64,
) -> AppResult<Vec<String>> {
    let mut set: HashSet<String> = HashSet::new();
    {
        let mut stmt = conn
            .prepare("SELECT permission_key FROM role_permissions WHERE role_id = ?1")?;
        let rows = stmt.query_map(params![role_id], |r| r.get::<_, String>(0))?;
        for perm in rows {
            set.insert(perm?);
        }
    }
    {
        let mut stmt = conn.prepare(
            "SELECT permission_key, effect FROM user_permission_overrides WHERE user_id = ?1",
        )?;
        let rows = stmt.query_map(params![user_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (key, effect) = row?;
            match effect.as_str() {
                "grant" => {
                    set.insert(key);
                }
                "deny" => {
                    set.remove(&key);
                }
                _ => {}
            }
        }
    }
    let mut perms: Vec<String> = set.into_iter().collect();
    perms.sort();
    Ok(perms)
}

pub fn require_authenticated(
    state: &AppState,
    conn: &Connection,
    allow_password_change: bool,
) -> AppResult<SessionUser> {
    let user_id = {
        let guard = state
            .current_user_id
            .lock()
            .map_err(|_| AppError::Database("session lock poisoned".into()))?;
        guard.ok_or(AppError::Unauthorized)?
    };
    let user = load_session_user(conn, user_id)?;
    if user.must_change_password && !allow_password_change {
        return Err(AppError::PasswordChangeRequired);
    }
    Ok(user)
}

pub fn require_permission(
    state: &AppState,
    conn: &Connection,
    permission: &str,
) -> AppResult<SessionUser> {
    let user = require_authenticated(state, conn, false)?;
    if !user.has_permission(permission) {
        return Err(AppError::Forbidden(permission.to_string()));
    }
    Ok(user)
}

pub fn require_any_permission(
    state: &AppState,
    conn: &Connection,
    permissions: &[&str],
) -> AppResult<SessionUser> {
    let user = require_authenticated(state, conn, false)?;
    if !user.has_any_permission(permissions) {
        return Err(AppError::Forbidden(permissions.join(", ")));
    }
    Ok(user)
}

pub fn count_active_super_admins(conn: &Connection) -> AppResult<i64> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.is_active = 1 AND r.is_super_admin = 1",
        [],
        |r| r.get(0),
    )?;
    Ok(count)
}
