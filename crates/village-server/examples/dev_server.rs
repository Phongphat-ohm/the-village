use std::time::Duration;

use postgresql_embedded::PostgreSQL;
use sqlx::postgres::PgPoolOptions;
use village_server::config::ServerConfig;
use village_server::state::ServerState;
use village_server::{build_router, MIGRATOR};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().init();

    let mut embedded_pg: Option<PostgreSQL> = None;
    let database_url = match std::env::var("DATABASE_URL") {
        Ok(url) if !url.trim().is_empty() => url,
        _ => {
            println!("Starting embedded PostgreSQL for local dev_server...");
            let mut pg = PostgreSQL::default();
            pg.setup().await?;
            pg.start().await?;
            let db_name = "the_village_dev";
            if !pg.database_exists(db_name).await? {
                pg.create_database(db_name).await?;
            }
            let url = pg.settings().url(db_name);
            embedded_pg = Some(pg);
            url
        }
    };

    let config = ServerConfig {
        database_url: database_url.clone(),
        jwt_secret: "local-dev-jwt-secret-key-at-least-32-chars".into(),
        pii_encryption_key: "local-dev-pii-encryption-key-at-least-32-chars".into(),
        pii_hmac_key: "local-dev-pii-hmac-secret-key-at-least-32-chars".into(),
        bind_addr: "127.0.0.1:8080".into(),
        cors_origins: vec![],
        bootstrap_token: None,
        access_token_ttl_secs: 900,
        refresh_token_ttl_days: 30,
        db_max_connections: 8,
        run_migrations: true,
        auth_rate_limit_max: 60,
        auth_rate_limit_window_secs: 60,
        web_write_enabled: false,
        public_base_url: None,
        log_format: "pretty".into(),
    };

    let pool = PgPoolOptions::new()
        .max_connections(8)
        .acquire_timeout(Duration::from_secs(10))
        .connect(&database_url)
        .await?;
    MIGRATOR.run(&pool).await?;

    let app = build_router(ServerState::new(pool, config));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8080").await?;
    println!("The Village Local Dev Server running at http://127.0.0.1:8080");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;

    if let Some(pg) = embedded_pg {
        pg.stop().await?;
    }
    Ok(())
}
