use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tracing_subscriber::EnvFilter;
use village_server::config::ServerConfig;
use village_server::state::ServerState;
use village_server::{build_router, MIGRATOR};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = dotenvy::dotenv();
    let config = ServerConfig::from_env()?;

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("village_server=info,tower_http=info"));
    if config.log_format.eq_ignore_ascii_case("json") {
        tracing_subscriber::fmt()
            .with_env_filter(env_filter)
            .json()
            .init();
    } else {
        tracing_subscriber::fmt().with_env_filter(env_filter).init();
    }

    let mut pool_opt = None;
    let max_attempts = 15u32;
    for attempt in 1..=max_attempts {
        match PgPoolOptions::new()
            .max_connections(config.db_max_connections)
            .acquire_timeout(Duration::from_secs(5))
            .connect(&config.database_url)
            .await
        {
            Ok(p) => {
                pool_opt = Some(p);
                break;
            }
            Err(err) if attempt < max_attempts => {
                tracing::warn!(
                    attempt,
                    max_attempts,
                    error = %err,
                    "PostgreSQL not ready yet; retrying in 2s..."
                );
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            Err(err) => {
                tracing::error!(error = %err, "Failed to connect to PostgreSQL after {max_attempts} attempts");
                return Err(err.into());
            }
        }
    }
    let pool = pool_opt.expect("PostgreSQL pool must be initialized");

    if config.run_migrations {
        tracing::info!("Running PostgreSQL migrations...");
        if let Err(err) = MIGRATOR.run(&pool).await {
            tracing::error!(error = %err, "PostgreSQL migration failed");
            return Err(err.into());
        }
        tracing::info!("PostgreSQL migrations completed.");
    }

    let bind_addr = config.bind_addr.clone();
    let app = build_router(ServerState::new(pool, config));
    let listener = tokio::net::TcpListener::bind(&bind_addr).await?;
    tracing::info!("The Village Cloud Server listening on http://{bind_addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutting down The Village Cloud Server cleanly...");
}
