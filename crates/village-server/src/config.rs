use std::env;

use axum::http::HeaderMap;
use village_core::domain_guard::validate_public_https_domain;

/// Resolves the effective Public HTTPS base URL from server config or reverse-proxy headers
/// (`Origin`, `X-Forwarded-Proto`/`CF-Visitor` + `X-Forwarded-Host`/`Host`).
pub fn resolve_effective_public_base_url(
    configured: Option<&str>,
    headers: &HeaderMap,
) -> Option<String> {
    if let Some(url) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(valid) = validate_public_https_domain(url) {
            return Some(valid);
        }
    }

    if let Some(origin) = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(valid) = validate_public_https_domain(origin) {
            return Some(valid);
        }
    }

    let proto_is_https = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|p| p.split(',').next().unwrap_or("").trim().eq_ignore_ascii_case("https"))
        || headers
            .get("cf-visitor")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.contains("\"https\""));

    if proto_is_https {
        let host = headers
            .get("x-forwarded-host")
            .and_then(|v| v.to_str().ok())
            .or_else(|| headers.get("host").and_then(|v| v.to_str().ok()))
            .map(|h| h.split(',').next().unwrap_or("").trim())
            .filter(|h| !h.is_empty());
        if let Some(h) = host {
            let candidate = format!("https://{h}");
            if let Ok(valid) = validate_public_https_domain(&candidate) {
                return Some(valid);
            }
        }
    }

    None
}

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

        let raw_public_url = env::var("PUBLIC_BASE_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                env::var("PUBLIC_URL")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| {
                env::var("DOMAIN_NAME")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .map(|d| {
                        if d.starts_with("http://") || d.starts_with("https://") {
                            d
                        } else {
                            format!("https://{d}")
                        }
                    })
            });

        let public_base_url = match raw_public_url {
            Some(raw) => match validate_public_https_domain(&raw) {
                Ok(validated) => Some(validated),
                Err(e) => {
                    tracing::warn!("ข้าม PUBLIC_BASE_URL/PUBLIC_URL ที่ไม่ใช่ Public HTTPS ({raw}): {e}");
                    None
                }
            },
            None => None,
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

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn resolves_public_base_url_from_config_or_proxy_headers() {
        let empty = HeaderMap::new();
        assert_eq!(
            resolve_effective_public_base_url(Some("https://the-village.ppkxb.space/"), &empty)
                .as_deref(),
            Some("https://the-village.ppkxb.space")
        );

        let mut proxy_headers = HeaderMap::new();
        proxy_headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        proxy_headers.insert("host", HeaderValue::from_static("the-village.ppkxb.space"));
        assert_eq!(
            resolve_effective_public_base_url(None, &proxy_headers).as_deref(),
            Some("https://the-village.ppkxb.space")
        );

        let mut lan_headers = HeaderMap::new();
        lan_headers.insert("x-forwarded-proto", HeaderValue::from_static("http"));
        lan_headers.insert("host", HeaderValue::from_static("192.168.1.10:8080"));
        assert_eq!(resolve_effective_public_base_url(None, &lan_headers), None);
    }
}
