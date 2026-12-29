use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::auth::{
    ensure_not_escalating, hash_password, validate_permission_keys, PERMISSIONS,
};
use village_core::validation::{normalize_upper_code, require_trimmed};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::write_audit_log;
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct RoleInput {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub permissions: Vec<String>,
}

#[derive(Deserialize)]
pub struct UserOverrideInput {
    pub permission_key: String,
    pub effect: String,
}

fn default_fund_access_mode() -> String {
    "selected".to_string()
}

fn validate_fund_access_mode(mode: &str) -> ApiResult<&str> {
    match mode {
        "all" | "selected" => Ok(mode),
        _ => Err(ApiError::bad_request(
            "รูปแบบสิทธิ์เข้าถึงกองทุนไม่ถูกต้อง (ต้องเป็น all หรือ selected)",
        )),
    }
}

#[derive(Deserialize)]
pub struct CreateUserInput {
    pub username: String,
    pub full_name: String,
    pub role_uuid: Uuid,
    pub temp_password: String,
    #[serde(default)]
    pub overrides: Vec<UserOverrideInput>,
    #[serde(default = "default_fund_access_mode")]
    pub fund_access_mode: String,
    #[serde(default)]
    pub allowed_fund_ids: Vec<i64>,
}

#[derive(Deserialize)]
pub struct UpdateUserInput {
    pub full_name: String,
    pub role_uuid: Uuid,
    pub is_active: bool,
    #[serde(default)]
    pub overrides: Vec<UserOverrideInput>,
    #[serde(default = "default_fund_access_mode")]
    pub fund_access_mode: String,
    #[serde(default)]
    pub allowed_fund_ids: Vec<i64>,
}

#[derive(Deserialize)]
pub struct ResetPasswordInput {
    pub new_temp_password: String,
}

fn require_any_perm(ctx: &AuthContext, perms: &[&str]) -> ApiResult<()> {
    if ctx.is_super_admin || perms.iter().any(|p| ctx.permissions.iter().any(|h| h == p)) {
        Ok(())
    } else {
        Err(ApiError::forbidden("ไม่มีสิทธิ์เข้าถึงฟังก์ชันนี้"))
    }
}

pub async fn list_permissions(ctx: AuthContext) -> ApiResult<Json<&'static [village_core::auth::PermissionDef]>> {
    require_any_perm(&ctx, &["settings.users", "settings.roles"])?;
    Ok(Json(PERMISSIONS))
}

pub async fn list_roles(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    require_any_perm(&ctx, &["settings.users", "settings.roles"])?;
    let rows = sqlx::query(
        "SELECT r.id, r.code, r.name, r.description, r.is_system, r.is_super_admin,
                (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id AND u.deleted_at IS NULL) AS user_cnt
         FROM roles r
         WHERE r.tenant_id = $1
         ORDER BY r.is_super_admin DESC, r.is_system DESC, r.code ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let perm_rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT rp.role_id, rp.permission_key
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         WHERE r.tenant_id = $1
         ORDER BY rp.permission_key ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let mut perms_map: BTreeMap<Uuid, Vec<String>> = BTreeMap::new();
    for (rid, pkey) in perm_rows {
        perms_map.entry(rid).or_default().push(pkey);
    }

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let rid: Uuid = r.get("id");
            let perms = perms_map.remove(&rid).unwrap_or_default();
            json!({
                "id": (idx + 1) as i64,
                "uuid": rid.to_string(),
                "code": r.get::<String, _>("code"),
                "name": r.get::<String, _>("name"),
                "description": r.get::<String, _>("description"),
                "is_system": r.get::<bool, _>("is_system"),
                "is_super_admin": r.get::<bool, _>("is_super_admin"),
                "permissions": perms,
                "user_count": r.get::<i64, _>("user_cnt"),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn create_role(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<RoleInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.roles")?;

    let code = normalize_upper_code(&input.code, "รหัสบทบาท")?.to_lowercase();
    let name = require_trimmed(&input.name, "ชื่อบทบาท")?;
    validate_permission_keys(&input.permissions)?;
    ensure_not_escalating(ctx.is_super_admin, &ctx.permissions, &input.permissions)?;

    let role_id = Uuid::now_v7();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO roles (id, tenant_id, code, name, description, is_system, is_super_admin)
         VALUES ($1, $2, $3, $4, $5, FALSE, FALSE)",
    )
    .bind(role_id)
    .bind(ctx.tenant_id)
    .bind(&code)
    .bind(&name)
    .bind(input.description.trim())
    .execute(&mut *tx)
    .await?;

    for perm in &input.permissions {
        sqlx::query(
            "INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_id)
        .bind(perm)
        .execute(&mut *tx)
        .await?;
    }

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "role",
        &role_id.to_string(),
        None,
        Some(&json!({ "code": code, "name": name, "permissions": input.permissions })),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({ "uuid": role_id.to_string() })))
}

pub async fn update_role(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(role_uuid): Path<Uuid>,
    Json(input): Json<RoleInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.roles")?;

    let name = require_trimmed(&input.name, "ชื่อบทบาท")?;
    validate_permission_keys(&input.permissions)?;
    ensure_not_escalating(ctx.is_super_admin, &ctx.permissions, &input.permissions)?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT code, is_super_admin FROM roles WHERE id = $1 AND tenant_id = $2",
    )
    .bind(role_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบทบาทที่ระบุ"))?;

    let is_super: bool = row.get("is_super_admin");
    if is_super {
        return Err(ApiError::bad_request("ไม่สามารถแก้ไขสิทธิ์ของบทบาทผู้ดูแลระบบสูงสุดได้"));
    }

    sqlx::query(
        "UPDATE roles SET name = $1, description = $2, version = version + 1, updated_at = NOW()
         WHERE id = $3 AND tenant_id = $4",
    )
    .bind(&name)
    .bind(input.description.trim())
    .bind(role_uuid)
    .bind(ctx.tenant_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM role_permissions WHERE role_id = $1")
        .bind(role_uuid)
        .execute(&mut *tx)
        .await?;

    for perm in &input.permissions {
        sqlx::query(
            "INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_uuid)
        .bind(perm)
        .execute(&mut *tx)
        .await?;
    }

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "role",
        &role_uuid.to_string(),
        None,
        Some(&json!({ "name": name, "permissions": input.permissions })),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_role(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(role_uuid): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.roles")?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT code, is_system, is_super_admin,
                (SELECT COUNT(*) FROM users u WHERE u.role_id = roles.id AND u.deleted_at IS NULL) AS user_cnt
         FROM roles WHERE id = $1 AND tenant_id = $2",
    )
    .bind(role_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบทบาทที่ระบุ"))?;

    let is_system: bool = row.get("is_system");
    let is_super: bool = row.get("is_super_admin");
    let user_cnt: i64 = row.get("user_cnt");
    if is_system || is_super {
        return Err(ApiError::bad_request("ไม่สามารถลบบทบาทมาตรฐานของระบบได้"));
    }
    if user_cnt > 0 {
        return Err(ApiError::conflict(
            "ไม่สามารถลบบทบาทที่ยังมีผู้ใช้งานสังกัดอยู่ได้",
        ));
    }

    sqlx::query("DELETE FROM roles WHERE id = $1 AND tenant_id = $2")
        .bind(role_uuid)
        .bind(ctx.tenant_id)
        .execute(&mut *tx)
        .await?;

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE",
        "role",
        &role_uuid.to_string(),
        None,
        Some(&json!({ "code": row.get::<String, _>("code") })),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({ "ok": true })))
}

pub async fn list_users(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("settings.users")?;
    let rows = sqlx::query(
        "SELECT u.id, u.username, u.full_name, u.role_id, r.code AS role_code, r.name AS role_name,
                r.is_super_admin, u.is_active, u.must_change_password, u.fund_access_mode, u.created_at
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.tenant_id = $1 AND u.deleted_at IS NULL
         ORDER BY r.is_super_admin DESC, u.is_active DESC, u.username ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let ov_rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        "SELECT o.user_id, o.permission_key, o.effect
         FROM user_permission_overrides o
         JOIN users u ON u.id = o.user_id
         WHERE u.tenant_id = $1",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let mut ov_map: BTreeMap<Uuid, Vec<Value>> = BTreeMap::new();
    for (uid, pkey, eff) in ov_rows {
        ov_map.entry(uid).or_default().push(json!({
            "permission_key": pkey,
            "effect": eff,
        }));
    }

    let fund_rows: Vec<(Uuid, i64)> = sqlx::query_as(
        "SELECT ufa.user_id, ufa.fund_id
         FROM user_fund_access ufa
         JOIN users u ON u.id = ufa.user_id
         WHERE u.tenant_id = $1
         ORDER BY ufa.fund_id ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let mut fund_map: BTreeMap<Uuid, Vec<i64>> = BTreeMap::new();
    for (uid, fid) in fund_rows {
        fund_map.entry(uid).or_default().push(fid);
    }

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uid: Uuid = r.get("id");
            let rid: Uuid = r.get("role_id");
            let created: DateTime<Utc> = r.get("created_at");
            let overrides = ov_map.remove(&uid).unwrap_or_default();
            let allowed_fund_ids = fund_map.remove(&uid).unwrap_or_default();
            json!({
                "id": (idx + 1) as i64,
                "uuid": uid.to_string(),
                "username": r.get::<String, _>("username"),
                "full_name": r.get::<String, _>("full_name"),
                "role_id": 0,
                "role_uuid": rid.to_string(),
                "role_code": r.get::<String, _>("role_code"),
                "role_name": r.get::<String, _>("role_name"),
                "is_super_admin": r.get::<bool, _>("is_super_admin"),
                "is_active": r.get::<bool, _>("is_active"),
                "must_change_password": r.get::<bool, _>("must_change_password"),
                "fund_access_mode": r.get::<String, _>("fund_access_mode"),
                "allowed_fund_ids": allowed_fund_ids,
                "overrides": overrides,
                "created_at": created.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

fn validate_overrides(overrides: &[UserOverrideInput]) -> ApiResult<Vec<String>> {
    let keys: Vec<String> = overrides.iter().map(|o| o.permission_key.clone()).collect();
    validate_permission_keys(&keys)?;
    let mut granted = Vec::new();
    for ov in overrides {
        match ov.effect.as_str() {
            "grant" => granted.push(ov.permission_key.clone()),
            "deny" => {}
            other => {
                return Err(ApiError::bad_request(format!(
                    "ค่า override effect ไม่ถูกต้อง ({other})"
                )))
            }
        }
    }
    Ok(granted)
}

pub async fn create_user(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateUserInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.users")?;

    let username = require_trimmed(&input.username, "ชื่อผู้ใช้")?.to_lowercase();
    let full_name = require_trimmed(&input.full_name, "ชื่อ-นามสกุล")?;
    let granted_overrides = validate_overrides(&input.overrides)?;
    ensure_not_escalating(ctx.is_super_admin, &ctx.permissions, &granted_overrides)?;

    let mut tx = state.pool.begin().await?;
    let role_row = sqlx::query(
        "SELECT is_super_admin FROM roles WHERE id = $1 AND tenant_id = $2",
    )
    .bind(input.role_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบบทบาทที่เลือก"))?;

    let target_is_super: bool = role_row.get("is_super_admin");
    if target_is_super && !ctx.is_super_admin {
        return Err(ApiError::forbidden(
            "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่สร้างบัญชีผู้ดูแลระบบสูงสุดได้",
        ));
    }

    let role_perms: Vec<String> =
        sqlx::query_scalar("SELECT permission_key FROM role_permissions WHERE role_id = $1")
            .bind(input.role_uuid)
            .fetch_all(&mut *tx)
            .await?;
    ensure_not_escalating(ctx.is_super_admin, &ctx.permissions, &role_perms)?;

    let fund_mode = validate_fund_access_mode(&input.fund_access_mode)?.to_string();
    let pw_hash = hash_password(&input.temp_password)?;
    let user_id = Uuid::now_v7();

    sqlx::query(
        "INSERT INTO users (id, tenant_id, username, password_hash, full_name, role_id, is_active, must_change_password, fund_access_mode)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE, $7)",
    )
    .bind(user_id)
    .bind(ctx.tenant_id)
    .bind(&username)
    .bind(&pw_hash)
    .bind(&full_name)
    .bind(input.role_uuid)
    .bind(&fund_mode)
    .execute(&mut *tx)
    .await?;

    if fund_mode == "selected" {
        for fid in &input.allowed_fund_ids {
            sqlx::query(
                "INSERT INTO user_fund_access (user_id, fund_id)
                 SELECT $1, id FROM fund_entities WHERE id = $2 AND tenant_id = $3
                 ON CONFLICT DO NOTHING",
            )
            .bind(user_id)
            .bind(fid)
            .bind(ctx.tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        }
    }

    for ov in &input.overrides {
        sqlx::query(
            "INSERT INTO user_permission_overrides (user_id, permission_key, effect)
             VALUES ($1, $2, $3)",
        )
        .bind(user_id)
        .bind(&ov.permission_key)
        .bind(&ov.effect)
        .execute(&mut *tx)
        .await?;
    }

    let seq = crate::routes::fund::sync_emit::emit_user_fund_access(&mut tx, ctx.tenant_id, user_id).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "user",
        &user_id.to_string(),
        None,
        Some(&json!({ "username": username, "full_name": full_name, "role_uuid": input.role_uuid })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "uuid": user_id.to_string() })))
}

pub async fn update_user(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(user_uuid): Path<Uuid>,
    Json(input): Json<UpdateUserInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.users")?;

    let full_name = require_trimmed(&input.full_name, "ชื่อ-นามสกุล")?;
    let granted_overrides = validate_overrides(&input.overrides)?;
    ensure_not_escalating(ctx.is_super_admin, &ctx.permissions, &granted_overrides)?;

    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT u.username, u.is_active, r.is_super_admin
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 AND u.tenant_id = $2 AND u.deleted_at IS NULL",
    )
    .bind(user_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีผู้ใช้ที่ระบุ"))?;

    let was_super: bool = existing.get("is_super_admin");
    let was_active: bool = existing.get("is_active");

    let new_role = sqlx::query(
        "SELECT is_super_admin FROM roles WHERE id = $1 AND tenant_id = $2",
    )
    .bind(input.role_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบบทบาทที่เลือก"))?;
    let target_is_super: bool = new_role.get("is_super_admin");

    if (was_super || target_is_super) && !ctx.is_super_admin {
        return Err(ApiError::forbidden(
            "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่แก้ไขบัญชีผู้ดูแลระบบสูงสุดได้",
        ));
    }

    if was_super && was_active && (!target_is_super || !input.is_active) {
        let super_cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id
             WHERE u.tenant_id = $1 AND u.deleted_at IS NULL AND u.is_active = TRUE AND r.is_super_admin = TRUE",
        )
        .bind(ctx.tenant_id)
        .fetch_one(&mut *tx)
        .await?;
        if super_cnt <= 1 {
            return Err(ApiError::bad_request(
                "ไม่สามารถปิดใช้งานหรือลดสิทธิ์ผู้ดูแลระบบสูงสุดคนสุดท้ายได้",
            ));
        }
    }

    let fund_mode = validate_fund_access_mode(&input.fund_access_mode)?.to_string();
    sqlx::query(
        "UPDATE users SET full_name = $1, role_id = $2, is_active = $3, fund_access_mode = $4, version = version + 1, updated_at = NOW()
         WHERE id = $5 AND tenant_id = $6",
    )
    .bind(&full_name)
    .bind(input.role_uuid)
    .bind(input.is_active)
    .bind(&fund_mode)
    .bind(user_uuid)
    .bind(ctx.tenant_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM user_fund_access WHERE user_id = $1")
        .bind(user_uuid)
        .execute(&mut *tx)
        .await?;

    if fund_mode == "selected" {
        for fid in &input.allowed_fund_ids {
            sqlx::query(
                "INSERT INTO user_fund_access (user_id, fund_id)
                 SELECT $1, id FROM fund_entities WHERE id = $2 AND tenant_id = $3
                 ON CONFLICT DO NOTHING",
            )
            .bind(user_uuid)
            .bind(fid)
            .bind(ctx.tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        }
    }

    sqlx::query("DELETE FROM user_permission_overrides WHERE user_id = $1")
        .bind(user_uuid)
        .execute(&mut *tx)
        .await?;

    for ov in &input.overrides {
        sqlx::query(
            "INSERT INTO user_permission_overrides (user_id, permission_key, effect)
             VALUES ($1, $2, $3)",
        )
        .bind(user_uuid)
        .bind(&ov.permission_key)
        .bind(&ov.effect)
        .execute(&mut *tx)
        .await?;
    }

    let seq = crate::routes::fund::sync_emit::emit_user_fund_access(&mut tx, ctx.tenant_id, user_uuid).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "user",
        &user_uuid.to_string(),
        None,
        Some(&json!({
            "username": existing.get::<String, _>("username"),
            "full_name": full_name,
            "is_active": input.is_active,
            "role_uuid": input.role_uuid,
        })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "ok": true })))
}

pub async fn reset_user_password(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(user_uuid): Path<Uuid>,
    Json(input): Json<ResetPasswordInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.users")?;

    let pw_hash = hash_password(&input.new_temp_password)?;
    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT u.username, r.is_super_admin
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 AND u.tenant_id = $2 AND u.deleted_at IS NULL",
    )
    .bind(user_uuid)
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีผู้ใช้ที่ระบุ"))?;

    let is_super: bool = existing.get("is_super_admin");
    if is_super && !ctx.is_super_admin {
        return Err(ApiError::forbidden(
            "เฉพาะผู้ดูแลระบบสูงสุดเท่านั้นที่รีเซ็ตรหัสผ่านผู้ดูแลระบบสูงสุดได้",
        ));
    }

    sqlx::query(
        "UPDATE users SET password_hash = $1, must_change_password = TRUE, version = version + 1, updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3",
    )
    .bind(&pw_hash)
    .bind(user_uuid)
    .bind(ctx.tenant_id)
    .execute(&mut *tx)
    .await?;

    // Revoke existing refresh tokens on password reset
    sqlx::query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(user_uuid)
        .execute(&mut *tx)
        .await?;

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "RESET_PASSWORD",
        "user",
        &user_uuid.to_string(),
        None,
        Some(&json!({ "username": existing.get::<String, _>("username") })),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(json!({ "ok": true })))
}
