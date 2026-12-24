use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::Serialize;

use crate::error::ApiResult;
use crate::state::ServerState;

#[derive(Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub version: &'static str,
    pub db: &'static str,
}

#[derive(Serialize)]
pub struct WebConfigResponse {
    pub is_initialized: bool,
    pub village_name: String,
    pub read_only_mode: bool,
    pub version: &'static str,
}

pub async fn health(State(state): State<ServerState>) -> (StatusCode, Json<HealthResponse>) {
    let db_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();
    if db_ok {
        (
            StatusCode::OK,
            Json(HealthResponse {
                status: "ok",
                version: env!("CARGO_PKG_VERSION"),
                db: "ok",
            }),
        )
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(HealthResponse {
                status: "degraded",
                version: env!("CARGO_PKG_VERSION"),
                db: "error",
            }),
        )
    }
}

pub async fn web_config(State(state): State<ServerState>) -> ApiResult<Json<WebConfigResponse>> {
    let admin_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_super_admin = TRUE",
    )
    .fetch_one(&state.pool)
    .await?;

    let village_name: String = sqlx::query_scalar(
        "SELECT village_name FROM village_settings ORDER BY updated_at DESC LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?
    .unwrap_or_else(|| "The Village".into());

    Ok(Json(WebConfigResponse {
        is_initialized: admin_count > 0,
        village_name,
        read_only_mode: !state.config.web_write_enabled,
        version: env!("CARGO_PKG_VERSION"),
    }))
}
