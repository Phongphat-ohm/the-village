use std::env;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub database_url: String,
    pub jwt_secret: String,
    pub pii_encryption_key: String,
    pub pii_hmac_key: String,
    pub bind_addr: String,
    pub cors_origins: Vec<String>,
    pub bootstrap_token: Option<String>,
    pub access_token_ttl_secs: i64,
    pub refresh_token_ttl_days: i64,
    pub db_max_connections: u32,
    pub run_migrations: bool,
    pub auth_rate_limit_max: usize,
    pub auth_rate_limit_window_secs: u64,
    pub web_write_enabled: bool,
    pub public_base_url: Option<String>,
    pub log_format: String,
}

impl ServerConfig {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "กรุณากำหนดตัวแปรแวดล้อม DATABASE_URL".to_string())?;

        let jwt_secret = env::var("JWT_SECRET")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| s.len() >= 32)
            .ok_or_else(|| "กรุณากำหนด JWT_SECRET ความยาวอย่างน้อย 32 ตัวอักษร".to_string())?;

        let pii_encryption_key = env::var("PII_ENCRYPTION_KEY")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| s.len() >= 32)
            .ok_or_else(|| {
                "กรุณากำหนด PII_ENCRYPTION_KEY ความยาวอย่างน้อย 32 ตัวอักษร (สำหรับเข้ารหัสเลขบัตรประชาชน PDPA)"
                    .to_string()
            })?;

        let pii_hmac_key = env::var("PII_HMAC_KEY")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| s.len() >= 32)
            .ok_or_else(|| {
                "กรุณากำหนด PII_HMAC_KEY ความยาวอย่างน้อย 32 ตัวอักษร (สำหรับ Blind Index PDPA)"
                    .to_string()
            })?;

        // Bind address precedence: BIND_ADDR > 0.0.0.0:$PORT > 0.0.0.0:8080
        let bind_addr = env::var("BIND_ADDR")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                env::var("PORT")
                    .ok()
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty())
                    .map(|p| format!("0.0.0.0:{p}"))
            })
            .unwrap_or_else(|| "0.0.0.0:8080".to_string());

        let cors_origins = env::var("CORS_ORIGINS")
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();

        let bootstrap_token = env::var("BOOTSTRAP_TOKEN")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let access_token_ttl_secs = env::var("ACCESS_TOKEN_TTL_SECS")
            .ok()
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(900)
            .max(60);

        let refresh_token_ttl_days = env::var("REFRESH_TOKEN_TTL_DAYS")
            .ok()
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(30)
            .max(1);

        let db_max_connections = env::var("DB_MAX_CONNECTIONS")
            .ok()
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(16)
            .max(2);

        let run_migrations = env::var("RUN_MIGRATIONS")
            .map(|v| v.to_lowercase() != "false" && v != "0")
            .unwrap_or(true);

        let auth_rate_limit_max = env::var("AUTH_RATE_LIMIT_MAX")
            .ok()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(30);

        let auth_rate_limit_window_secs = env::var("AUTH_RATE_LIMIT_WINDOW_SECS")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(60);

        let web_write_enabled = env::var("WEB_WRITE_ENABLED")
            .map(|v| v.to_lowercase() == "true" || v == "1")
            .unwrap_or(false);

        let public_base_url = match env::var("PUBLIC_BASE_URL") {
            Ok(raw) if !raw.trim().is_empty() => {
                let validated = village_core::domain_guard::validate_public_https_domain(&raw)
                    .map_err(|e| format!("PUBLIC_BASE_URL ไม่ถูกต้อง: {e}"))?;
                Some(validated)
            }
            _ => None,
        };

        let log_format = env::var("LOG_FORMAT").unwrap_or_else(|_| "pretty".to_string());

        Ok(Self {
            database_url,
            jwt_secret,
            pii_encryption_key,
            pii_hmac_key,
            bind_addr,
            cors_origins,
            bootstrap_token,
            access_token_ttl_secs,
            refresh_token_ttl_days,
            db_max_connections,
            run_migrations,
            auth_rate_limit_max,
            auth_rate_limit_window_secs,
            web_write_enabled,
            public_base_url,
            log_format,
        })
    }
}
