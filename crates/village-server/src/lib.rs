pub mod config;
pub mod error;
pub mod middleware;
pub mod routes;
pub mod security;
pub mod services;
pub mod state;

use axum::http::{header, HeaderValue, Method};
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use sqlx::migrate::Migrator;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

use crate::state::ServerState;

pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

async fn security_headers_middleware(
    req: axum::extract::Request,
    next: Next,
) -> Response {
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    res
}

pub fn build_router(state: ServerState) -> Router {
    let cors = if state.config.cors_origins.is_empty() {
        tracing::warn!("CORS_ORIGINS is empty; allowing Any origin for local development");
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(Any)
    } else {
        let origins: Vec<HeaderValue> = state
            .config
            .cors_origins
            .iter()
            .filter_map(|o| o.parse::<HeaderValue>().ok())
            .collect();
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([
                header::AUTHORIZATION,
                header::CONTENT_TYPE,
                header::ACCEPT,
                header::HeaderName::from_static("x-bootstrap-token"),
            ])
    };

    Router::new()
        .route("/health", get(routes::health::health))
        .route("/api/v1/web/config", get(routes::health::web_config))
        .route("/api/v1/setup/bootstrap", post(routes::auth::bootstrap))
        .route("/api/v1/auth/login", post(routes::auth::login))
        .route("/api/v1/auth/refresh", post(routes::auth::refresh))
        .route("/api/v1/auth/me", get(routes::auth::me))
        .route("/api/v1/sync/push", post(routes::sync::push_batch))
        .route("/api/v1/sync/pull", get(routes::sync::pull_events))
        .route("/api/v1/sync/stream", get(routes::sync::sse_stream))
        .route("/api/v1/dashboard", get(routes::domain::get_dashboard))
        .route("/api/v1/zones", get(routes::domain::list_zones))
        .route("/api/v1/households", get(routes::domain::list_households))
        .route("/api/v1/residents", get(routes::domain::list_residents))
        .route(
            "/api/v1/residents/{uuid}/reveal-national-id",
            post(routes::domain::reveal_resident_national_id),
        )
        .route("/api/v1/movements", get(routes::domain::list_movements))
        .route("/api/v1/certificates", get(routes::domain::list_certificates))
        .route("/api/v1/reports/demographics", get(routes::domain::get_demographics))
        .route("/api/v1/settings", get(routes::domain::get_settings))
        .route("/api/v1/water/sizes", get(routes::water::list_sizes))
        .route("/api/v1/water/rates", get(routes::water::list_rates))
        .route("/api/v1/water/meters", get(routes::water::list_meters))
        .route("/api/v1/water/bills", get(routes::water::list_bills))
        .route("/api/v1/water/reports/monthly", get(routes::water::get_monthly_report))
        .route("/api/v1/water/scan/lookup", get(routes::water_scan::lookup_scan))
        .route("/api/v1/water/scan/record-reading", post(routes::water_scan::record_reading_scan))
        .route("/api/v1/water/scan/pay-bill", post(routes::water_scan::pay_bill_scan))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(CompressionLayer::new())
        .layer(RequestBodyLimitLayer::new(10 * 1024 * 1024))
        .layer(axum::middleware::from_fn(security_headers_middleware))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use crate::security::jwt::{generate_refresh_token, hash_refresh_token, issue_access_token, verify_access_token};
    use uuid::Uuid;

    #[test]
    fn jwt_and_refresh_token_roundtrip() {
        let secret = "super-secret-key-at-least-32-characters-long";
        let uid = Uuid::now_v7();
        let tid = Uuid::now_v7();
        let token = issue_access_token(secret, uid, tid, None, 900).unwrap();
        let claims = verify_access_token(secret, &token).unwrap();
        assert_eq!(claims.sub, uid);
        assert_eq!(claims.tid, tid);

        let rt = generate_refresh_token();
        assert!(rt.len() >= 40);
        assert_eq!(hash_refresh_token(&rt).len(), 64);
    }
}
