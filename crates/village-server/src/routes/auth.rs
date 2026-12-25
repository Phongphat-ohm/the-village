use axum::extract::State;
use axum::http::HeaderMap;
use axum::Json;
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;
use village_core::auth::{
    all_permission_keys, default_registrar_permissions, default_village_head_permissions,
    hash_password, verify_password,
};
use village_core::validation::require_trimmed;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContextAllowPasswordChange;
use crate::security::jwt::{generate_refresh_token, hash_refresh_token, issue_access_token};
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct BootstrapInput {
    pub village_name: String,
    #[serde(default)]
    pub moo_no: String,
    #[serde(default)]
    pub subdistrict: String,
    #[serde(default)]
    pub district: String,
    #[serde(default)]
    pub province: String,
    #[serde(default)]
    pub head_name: String,
    #[serde(default)]
    pub cert_prefix: Option<String>,
    #[serde(default)]
    pub first_zone_code: Option<String>,
    #[serde(default)]
    pub first_zone_name: Option<String>,
    pub admin_username: String,
    pub admin_full_name: String,
    pub admin_password: String,
}

#[derive(Deserialize)]
pub struct ChangePasswordInput {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Deserialize)]
pub struct LogoutInput {
    pub refresh_token: Option<String>,
}

#[derive(Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub password: String,
    pub station_code: Option<String>,
}

#[derive(Deserialize)]
pub struct RefreshInput {
    pub refresh_token: String,
}

#[derive(Serialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: i64,
    pub user: UserProfileDto,
}

#[derive(Serialize)]
pub struct UserProfileDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub username: String,
    pub full_name: String,
    pub role_code: String,
    pub role_name: String,
    pub is_super_admin: bool,
    pub must_change_password: bool,
    pub permissions: Vec<String>,
}

fn extract_client_ip(headers: &HeaderMap) -> &str {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()))
        .unwrap_or("unknown")
}

pub async fn bootstrap(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(input): Json<BootstrapInput>,
) -> ApiResult<Json<serde_json::Value>> {
    if !state.auth_limiter.check_allowed(extract_client_ip(&headers)) {
        return Err(ApiError::too_many_requests());
    }
    if let Some(expected) = &state.config.bootstrap_token {
        let provided = headers
            .get("x-bootstrap-token")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if provided != expected {
            return Err(ApiError::forbidden("X-Bootstrap-Token ไม่ถูกต้อง"));
        }
    }

    let existing: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tenants")
        .fetch_one(&state.pool)
        .await?;
    if existing > 0 {
        return Err(ApiError::conflict("เซิร์ฟเวอร์ได้รับการตั้งค่าเริ่มต้นเรียบร้อยแล้ว"));
    }

    let village_name = require_trimmed(&input.village_name, "ชื่อหมู่บ้าน")?;
    let username = require_trimmed(&input.admin_username, "ชื่อผู้ใช้")?.to_lowercase();
    let full_name = require_trimmed(&input.admin_full_name, "ชื่อ-นามสกุล")?;
    let pw_hash = hash_password(&input.admin_password)?;

    let tenant_id = Uuid::now_v7();
    let super_role_id = Uuid::now_v7();
    let head_role_id = Uuid::now_v7();
    let reg_role_id = Uuid::now_v7();
    let admin_id = Uuid::now_v7();

    let mut tx = state.pool.begin().await?;
    sqlx::query("INSERT INTO tenants (id, slug, name) VALUES ($1, 'default', $2)")
        .bind(tenant_id)
        .bind(&village_name)
        .execute(&mut *tx)
        .await?;

    let cert_prefix = input
        .cert_prefix
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CERT")
        .to_uppercase();

    sqlx::query(
        "INSERT INTO village_settings (tenant_id, village_name, moo_no, subdistrict, district, province, head_name, cert_prefix)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(tenant_id)
    .bind(&village_name)
    .bind(input.moo_no.trim())
    .bind(input.subdistrict.trim())
    .bind(input.district.trim())
    .bind(input.province.trim())
    .bind(input.head_name.trim())
    .bind(&cert_prefix)
    .execute(&mut *tx)
    .await?;

    if let (Some(zc), Some(zn)) = (
        input.first_zone_code.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        input.first_zone_name.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    ) {
        let z_uuid = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO zones (uuid, tenant_id, origin_device_id, version, code, name, is_active)
             VALUES ($1, $2, 'CLOUD', 1, $3, $4, TRUE)",
        )
        .bind(z_uuid)
        .bind(tenant_id)
        .bind(zc.to_uppercase())
        .bind(zn)
        .execute(&mut *tx)
        .await?;
    }

    for (rid, code, name, is_super, perms) in [
        (super_role_id, "super_admin", "ผู้ดูแลระบบสูงสุด", true, all_permission_keys()),
        (head_role_id, "village_head", "ผู้ใหญ่บ้าน / คณะกรรมการ", false, default_village_head_permissions()),
        (reg_role_id, "registrar", "เจ้าหน้าที่ทะเบียน", false, default_registrar_permissions()),
    ] {
        sqlx::query(
            "INSERT INTO roles (id, tenant_id, code, name, is_system, is_super_admin) VALUES ($1, $2, $3, $4, TRUE, $5)",
        )
        .bind(rid)
        .bind(tenant_id)
        .bind(code)
        .bind(name)
        .bind(is_super)
        .execute(&mut *tx)
        .await?;
        for perm in perms {
            sqlx::query("INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2)")
                .bind(rid)
                .bind(perm)
                .execute(&mut *tx)
                .await?;
        }
    }

    sqlx::query(
        "INSERT INTO users (id, tenant_id, username, password_hash, full_name, role_id, is_active, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, FALSE)",
    )
    .bind(admin_id)
    .bind(tenant_id)
    .bind(&username)
    .bind(&pw_hash)
    .bind(&full_name)
    .bind(super_role_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(serde_json::json!({
        "tenant_id": tenant_id,
        "admin_username": username,
        "status": "initialized"
    })))
}

pub async fn login(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(input): Json<LoginInput>,
) -> ApiResult<Json<TokenResponse>> {
    let client_ip = extract_client_ip(&headers);
    if !state.auth_limiter.check_allowed(client_ip) {
        return Err(ApiError::too_many_requests());
    }

    let username = require_trimmed(&input.username, "ชื่อผู้ใช้")?.to_lowercase();
    let row = sqlx::query(
        "SELECT u.id, u.tenant_id, u.username, u.password_hash, u.full_name, u.is_active,
                u.must_change_password, u.role_id, r.code, r.name, r.is_super_admin
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.username) = $1 AND u.deleted_at IS NULL
         LIMIT 1",
    )
    .bind(&username)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::unauthorized("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"))?;

    let password_hash: String = row.get("password_hash");
    if !verify_password(&input.password, &password_hash) {
        return Err(ApiError::unauthorized("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"));
    }
    let is_active: bool = row.get("is_active");
    if !is_active {
        return Err(ApiError::forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน"));
    }

    let user_id: Uuid = row.get("id");
    let tenant_id: Uuid = row.get("tenant_id");
    let device_id: Option<Uuid> = if let Some(st) = input.station_code.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM devices WHERE tenant_id = $1 AND station_code = $2",
        )
        .bind(tenant_id)
        .bind(st)
        .fetch_optional(&state.pool)
        .await?;
        if let Some(did) = existing {
            Some(did)
        } else {
            let did = Uuid::now_v7();
            sqlx::query("INSERT INTO devices (id, tenant_id, station_code) VALUES ($1, $2, $3)")
                .bind(did)
                .bind(tenant_id)
                .bind(st)
                .execute(&state.pool)
                .await?;
            Some(did)
        }
    } else {
        None
    };

    let access_token = issue_access_token(
        &state.config.jwt_secret,
        user_id,
        tenant_id,
        device_id,
        state.config.access_token_ttl_secs,
    )?;
    let raw_refresh = generate_refresh_token();
    let refresh_hash = hash_refresh_token(&raw_refresh);
    let expires_at = Utc::now() + Duration::days(state.config.refresh_token_ttl_days);

    sqlx::query(
        "INSERT INTO refresh_tokens (id, tenant_id, user_id, device_id, family_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(user_id)
    .bind(device_id)
    .bind(Uuid::now_v7())
    .bind(&refresh_hash)
    .bind(expires_at)
    .execute(&state.pool)
    .await?;

    let is_super_admin: bool = row.get("is_super_admin");
    let role_id: Uuid = row.get("role_id");
    let permissions = if is_super_admin {
        all_permission_keys().into_iter().map(ToString::to_string).collect()
    } else {
        let mut perm_set: std::collections::BTreeSet<String> = sqlx::query_scalar(
            "SELECT permission_key FROM role_permissions WHERE role_id = $1",
        )
        .bind(role_id)
        .fetch_all(&state.pool)
        .await?
        .into_iter()
        .collect();

        let overrides: Vec<(String, String)> = sqlx::query_as(
            "SELECT permission_key, effect FROM user_permission_overrides WHERE user_id = $1",
        )
        .bind(user_id)
        .fetch_all(&state.pool)
        .await?;

        for (key, effect) in overrides {
            if effect == "grant" {
                perm_set.insert(key);
            } else if effect == "deny" {
                perm_set.remove(&key);
            }
        }
        perm_set.into_iter().collect()
    };

    Ok(Json(TokenResponse {
        access_token,
        refresh_token: raw_refresh,
        expires_in: state.config.access_token_ttl_secs,
        user: UserProfileDto {
            id: user_id,
            tenant_id,
            username: row.get("username"),
            full_name: row.get("full_name"),
            role_code: row.get("code"),
            role_name: row.get("name"),
            is_super_admin,
            must_change_password: row.get("must_change_password"),
            permissions,
        },
    }))
}

pub async fn refresh(
    State(state): State<ServerState>,
    Json(input): Json<RefreshInput>,
) -> ApiResult<Json<serde_json::Value>> {
    let hash = hash_refresh_token(&input.refresh_token);
    let row = sqlx::query(
        "SELECT id, tenant_id, user_id, device_id, family_id, expires_at, revoked_at
         FROM refresh_tokens WHERE token_hash = $1",
    )
    .bind(&hash)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::unauthorized("Refresh Token ไม่ถูกต้อง"))?;

    let family_id: Uuid = row.get("family_id");
    let revoked_at: Option<chrono::DateTime<Utc>> = row.get("revoked_at");
    if revoked_at.is_some() {
        // Token reuse detection: revoke entire token family
        sqlx::query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1")
            .bind(family_id)
            .execute(&state.pool)
            .await?;
        return Err(ApiError::unauthorized("ตรวจพบการใช้ Refresh Token ซ้ำ กรุณาเข้าสู่ระบบใหม่"));
    }

    let expires_at: chrono::DateTime<Utc> = row.get("expires_at");
    if expires_at < Utc::now() {
        return Err(ApiError::unauthorized("Refresh Token หมดอายุแล้ว"));
    }

    let token_id: Uuid = row.get("id");
    let tenant_id: Uuid = row.get("tenant_id");
    let user_id: Uuid = row.get("user_id");
    let device_id: Option<Uuid> = row.get("device_id");

    let new_raw = generate_refresh_token();
    let new_hash = hash_refresh_token(&new_raw);
    let new_expires = Utc::now() + Duration::days(state.config.refresh_token_ttl_days);

    let mut tx = state.pool.begin().await?;
    sqlx::query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1")
        .bind(token_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO refresh_tokens (id, tenant_id, user_id, device_id, family_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(user_id)
    .bind(device_id)
    .bind(family_id)
    .bind(&new_hash)
    .bind(new_expires)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let access_token = issue_access_token(
        &state.config.jwt_secret,
        user_id,
        tenant_id,
        device_id,
        state.config.access_token_ttl_secs,
    )?;

    Ok(Json(serde_json::json!({
        "access_token": access_token,
        "refresh_token": new_raw,
        "expires_in": state.config.access_token_ttl_secs
    })))
}

pub async fn me(AuthContextAllowPasswordChange(ctx): AuthContextAllowPasswordChange) -> Json<UserProfileDto> {
    Json(UserProfileDto {
        id: ctx.user_id,
        tenant_id: ctx.tenant_id,
        username: ctx.username,
        full_name: ctx.full_name,
        role_code: ctx.role_code,
        role_name: ctx.role_name,
        is_super_admin: ctx.is_super_admin,
        must_change_password: ctx.must_change_password,
        permissions: ctx.permissions,
    })
}

/// Allows any authenticated user to change their own password even when Web View is Read-Only,
/// ensuring accounts flagged `must_change_password = TRUE` can complete onboarding on Web.
pub async fn change_password(
    State(state): State<ServerState>,
    AuthContextAllowPasswordChange(ctx): AuthContextAllowPasswordChange,
    Json(input): Json<ChangePasswordInput>,
) -> ApiResult<Json<UserProfileDto>> {
    if input.new_password.len() < 6 {
        return Err(ApiError::bad_request(
            "รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร",
        ));
    }

    let current_hash: String = sqlx::query_scalar(
        "SELECT password_hash FROM users WHERE id = $1 AND tenant_id = $2",
    )
    .bind(ctx.user_id)
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;

    if !verify_password(&input.current_password, &current_hash) {
        return Err(ApiError::unauthorized("รหัสผ่านปัจจุบันไม่ถูกต้อง"));
    }

    let new_hash = hash_password(&input.new_password)?;
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE users SET password_hash = $1, must_change_password = FALSE, version = version + 1, updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3",
    )
    .bind(&new_hash)
    .bind(ctx.user_id)
    .bind(ctx.tenant_id)
    .execute(&mut *tx)
    .await?;

    crate::services::cloud_write::write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CHANGE_PASSWORD",
        "user",
        &ctx.user_id.to_string(),
        None,
        Some(&serde_json::json!({ "username": ctx.username, "via": "web" })),
    )
    .await?;
    tx.commit().await?;

    Ok(Json(UserProfileDto {
        id: ctx.user_id,
        tenant_id: ctx.tenant_id,
        username: ctx.username,
        full_name: ctx.full_name,
        role_code: ctx.role_code,
        role_name: ctx.role_name,
        is_super_admin: ctx.is_super_admin,
        must_change_password: false,
        permissions: ctx.permissions,
    }))
}

pub async fn logout(
    State(state): State<ServerState>,
    Json(input): Json<LogoutInput>,
) -> ApiResult<Json<serde_json::Value>> {
    if let Some(raw) = input.refresh_token.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let hash = hash_refresh_token(raw);
        let _ = sqlx::query(
            "UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
        )
        .bind(&hash)
        .execute(&state.pool)
        .await;
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}
