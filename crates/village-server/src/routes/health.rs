use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::Serialize;

use crate::config::resolve_effective_public_base_url;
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
    pub moo_no: String,
    pub subdistrict: String,
    pub district: String,
    pub province: String,
    pub promptpay_id: String,
    pub promptpay_account_name: String,
    pub read_only_mode: bool,
    pub public_base_url: Option<String>,
    pub water_scan_enabled: bool,
    pub promptpay_configured: bool,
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

pub async fn web_config(
    State(state): State<ServerState>,
    headers: HeaderMap,
) -> ApiResult<Json<WebConfigResponse>> {
    let admin_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_super_admin = TRUE",
    )
    .fetch_one(&state.pool)
    .await?;

    let row: Option<(String, String, String, String, String, String, String)> = sqlx::query_as(
        "SELECT village_name, moo_no, subdistrict, district, province, promptpay_id, promptpay_account_name
         FROM village_settings ORDER BY updated_at DESC LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?;

    let (village_name, moo_no, subdistrict, district, province, promptpay_id, promptpay_account_name) =
        row.unwrap_or_else(|| {
            (
                "The Village".into(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
            )
        });

    let promptpay_configured = !promptpay_id.trim().is_empty();
    let effective_public_url =
        resolve_effective_public_base_url(state.config.public_base_url.as_deref(), &headers);
    let water_scan_enabled = effective_public_url.is_some();

    Ok(Json(WebConfigResponse {
        is_initialized: admin_count > 0,
        village_name,
        moo_no,
        subdistrict,
        district,
        province,
        promptpay_id,
        promptpay_account_name,
        read_only_mode: !state.config.web_write_enabled,
        public_base_url: effective_public_url,
        water_scan_enabled,
        promptpay_configured,
        version: env!("CARGO_PKG_VERSION"),
    }))
}
