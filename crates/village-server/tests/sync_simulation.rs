use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use postgresql_embedded::PostgreSQL;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use village_server::config::ServerConfig;
use village_server::state::ServerState;
use village_server::{build_router, MIGRATOR};

#[tokio::test]
#[ignore = "requires embedded PostgreSQL download on first run; run with --include-ignored"]
async fn multi_station_push_pull_and_web_view_sync_simulation() {
    let mut pg = PostgreSQL::default();
    pg.setup().await.unwrap();
    pg.start().await.unwrap();
    pg.create_database("village_sync_test").await.unwrap();
    let url = pg.settings().url("village_sync_test");

    let pool = PgPoolOptions::new().max_connections(4).connect(&url).await.unwrap();
    MIGRATOR.run(&pool).await.unwrap();

    let cfg = ServerConfig {
        database_url: url,
        jwt_secret: "test-jwt-secret-key-at-least-32-characters".into(),
        pii_encryption_key: "test-pii-encryption-key-at-least-32-characters".into(),
        pii_hmac_key: "test-pii-hmac-secret-key-at-least-32-characters".into(),
        bind_addr: "127.0.0.1:0".into(),
        cors_origins: vec![],
        bootstrap_token: None,
        access_token_ttl_secs: 900,
        refresh_token_ttl_days: 30,
        db_max_connections: 4,
        run_migrations: false,
        auth_rate_limit_max: 100,
        auth_rate_limit_window_secs: 60,
        web_write_enabled: false,
        public_base_url: None,
        log_format: "pretty".into(),
    };
    let app = build_router(ServerState::new(pool, cfg));

    // 1. Bootstrap tenant + super_admin
    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/setup/bootstrap")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "village_name": "บ้านหนองนาคำ",
                        "admin_username": "admin",
                        "admin_full_name": "ผู้ดูแลระบบ",
                        "admin_password": "Password123!"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // 2. Login as Station S1
    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "admin",
                        "password": "Password123!",
                        "station_code": "S1"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body: Value = serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let token = body["access_token"].as_str().unwrap().to_string();

    // 3. Station S1 pushes Zone + Household
    let zone_uuid = Uuid::now_v7().to_string();
    let hh_uuid = Uuid::now_v7().to_string();
    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/sync/push")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::from(
                    json!({
                        "origin_device_id": "DEV-S1",
                        "events": [
                            {
                                "event_id": Uuid::now_v7().to_string(),
                                "entity_type": "zones",
                                "entity_uuid": zone_uuid,
                                "operation": "create",
                                "payload_json": { "code": "Z01", "name": "คุ้มที่ 1", "is_active": true }
                            },
                            {
                                "event_id": Uuid::now_v7().to_string(),
                                "entity_type": "households",
                                "entity_uuid": hh_uuid,
                                "operation": "create",
                                "payload_json": {
                                    "household_code": "HH-S1-0001",
                                    "house_no": "99/1",
                                    "zone_uuid": zone_uuid,
                                    "house_type": "owned",
                                    "is_active": true
                                }
                            }
                        ]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // 4. Station S2 pulls events & Web View reads /api/v1/households
    let pull_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/sync/pull?cursor=0")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pull_res.status(), StatusCode::OK);
    let pulled: Value = serde_json::from_slice(&pull_res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(pulled.as_array().unwrap().len(), 2);

    let hh_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/households")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(hh_res.status(), StatusCode::OK);
    let hh_list: Value = serde_json::from_slice(&hh_res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(hh_list.as_array().unwrap().len(), 1);
    assert_eq!(hh_list[0]["house_no"], "99/1");

    pg.stop().await.unwrap();
}
