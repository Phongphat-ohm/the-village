use std::collections::HashSet;

use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use sqlx::Row;
use uuid::Uuid;
use village_core::auth::all_permission_keys;

use crate::error::{ApiError, ApiResult};
use crate::security::jwt::verify_access_token;
use crate::state::ServerState;

#[derive(Debug, Clone)]
pub struct AuthContext {
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    pub device_id: Option<Uuid>,
    pub username: String,
    pub full_name: String,
    pub role_code: String,
    pub role_name: String,
    pub is_super_admin: bool,
    pub must_change_password: bool,
    pub permissions: Vec<String>,
}

impl AuthContext {
    pub fn require_permission(&self, perm: &str) -> ApiResult<()> {
        if self.is_super_admin || self.permissions.iter().any(|p| p == perm) {
            Ok(())
        } else {
            Err(ApiError::forbidden(format!(
                "ไม่มีสิทธิ์เข้าถึงฟังก์ชันนี้ ({perm})"
            )))
        }
    }

    pub fn require_any_permission(&self, perms: &[&str]) -> ApiResult<()> {
        if self.is_super_admin
            || perms
                .iter()
                .any(|req| self.permissions.iter().any(|p| p == req))
        {
            Ok(())
        } else {
            Err(ApiError::forbidden(format!(
                "ไม่มีสิทธิ์เข้าถึงฟังก์ชันนี้ ({})",
                perms.join(" หรือ ")
            )))
        }
    }

    pub fn ensure_web_write_allowed(&self, web_write_enabled: bool) -> ApiResult<()> {
        // Desktop stations carry device_id; Browser Web View has device_id == None
        if self.device_id.is_none() && !web_write_enabled {
            return Err(ApiError::forbidden(
                "Web View เปิดอยู่ในโหมดอ่านอย่างเดียว (Read-Only)",
            ));
        }
        Ok(())
    }
}

pub struct AuthContextAllowPasswordChange(pub AuthContext);
pub struct SseAuthContext(pub AuthContext);

async fn load_auth_from_token(
    state: &ServerState,
    token: &str,
    allow_pw_change: bool,
) -> ApiResult<AuthContext> {
    let claims = verify_access_token(&state.config.jwt_secret, token)?;

    let row = sqlx::query(
        "SELECT u.id, u.tenant_id, u.username, u.full_name, u.role_id, r.code, r.name,
                r.is_super_admin, u.is_active, u.must_change_password
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 AND u.tenant_id = $2 AND u.deleted_at IS NULL",
    )
    .bind(claims.sub)
    .bind(claims.tid)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::unauthorized("ไม่พบบัญชีผู้ใช้หรือเซสชันไม่ถูกต้อง"))?;

    let is_active: bool = row.get("is_active");
    if !is_active {
        return Err(ApiError::forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน"));
    }
    let must_change_password: bool = row.get("must_change_password");
    if must_change_password && !allow_pw_change {
        return Err(ApiError {
            status: axum::http::StatusCode::FORBIDDEN,
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งานระบบ".into(),
        });
    }

    let is_super_admin: bool = row.get("is_super_admin");
    let role_id: Uuid = row.get("role_id");
    let permissions = if is_super_admin {
        all_permission_keys().into_iter().map(ToString::to_string).collect()
    } else {
        let role_perms: Vec<String> =
            sqlx::query_scalar("SELECT permission_key FROM role_permissions WHERE role_id = $1")
                .bind(role_id)
                .fetch_all(&state.pool)
                .await?;
        let mut set: HashSet<String> = role_perms.into_iter().collect();

        let overrides = sqlx::query(
            "SELECT permission_key, effect FROM user_permission_overrides WHERE user_id = $1",
        )
        .bind(claims.sub)
        .fetch_all(&state.pool)
        .await?;
        for ov in overrides {
            let key: String = ov.get("permission_key");
            let effect: String = ov.get("effect");
            if effect == "grant" {
                set.insert(key);
            } else if effect == "deny" {
                set.remove(&key);
            }
        }
        let mut list: Vec<String> = set.into_iter().collect();
        list.sort();
        list
    };

    Ok(AuthContext {
        user_id: claims.sub,
        tenant_id: claims.tid,
        device_id: claims.did,
        username: row.get("username"),
        full_name: row.get("full_name"),
        role_code: row.get("code"),
        role_name: row.get("name"),
        is_super_admin,
        must_change_password,
        permissions,
    })
}

fn extract_bearer(parts: &Parts) -> Option<String> {
    parts
        .headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

impl FromRequestParts<ServerState> for AuthContext {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &ServerState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer(parts)
            .ok_or_else(|| ApiError::unauthorized("กรุณาเข้าสู่ระบบก่อนดำเนินการ"))?;
        load_auth_from_token(state, &token, false).await
    }
}

impl FromRequestParts<ServerState> for AuthContextAllowPasswordChange {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &ServerState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer(parts)
            .ok_or_else(|| ApiError::unauthorized("กรุณาเข้าสู่ระบบก่อนดำเนินการ"))?;
        Ok(Self(load_auth_from_token(state, &token, true).await?))
    }
}

impl FromRequestParts<ServerState> for SseAuthContext {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &ServerState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer(parts).or_else(|| {
            parts.uri.query().and_then(|q| {
                q.split('&').find_map(|pair| {
                    let (k, v) = pair.split_once('=')?;
                    if k == "access_token" && !v.is_empty() {
                        Some(v.to_string())
                    } else {
                        None
                    }
                })
            })
        });
        let token = token.ok_or_else(|| ApiError::unauthorized("ไม่พบ access_token สำหรับ SSE"))?;
        Ok(Self(load_auth_from_token(state, &token, false).await?))
    }
}
