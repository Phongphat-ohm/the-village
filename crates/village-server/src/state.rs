use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use sqlx::PgPool;
use village_core::crypto::PiiCipher;

use crate::config::ServerConfig;
use crate::services::broadcaster::TenantBroadcaster;

pub struct SlidingWindowRateLimiter {
    max_requests: usize,
    window: Duration,
    buckets: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl SlidingWindowRateLimiter {
    pub fn new(max_requests: usize, window_secs: u64) -> Self {
        Self {
            max_requests,
            window: Duration::from_secs(window_secs),
            buckets: Mutex::new(HashMap::new()),
        }
    }

    pub fn check_allowed(&self, key: &str) -> bool {
        let now = Instant::now();
        let mut buckets = self.buckets.lock().expect("rate limiter lock poisoned");
        if buckets.len() > 4096 {
            buckets.retain(|_, q| q.back().is_some_and(|t| now.duration_since(*t) < self.window));
        }
        let q = buckets.entry(key.to_string()).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) >= self.window) {
            q.pop_front();
        }
        if q.len() >= self.max_requests {
            false
        } else {
            q.push_back(now);
            true
        }
    }
}

#[derive(Clone)]
pub struct ServerState {
    pub pool: PgPool,
    pub config: Arc<ServerConfig>,
    pub broadcaster: Arc<TenantBroadcaster>,
    pub auth_limiter: Arc<SlidingWindowRateLimiter>,
    pub pii_cipher: Arc<PiiCipher>,
}

impl ServerState {
    pub fn new(pool: PgPool, config: ServerConfig) -> Self {
        let auth_limiter = Arc::new(SlidingWindowRateLimiter::new(
            config.auth_rate_limit_max,
            config.auth_rate_limit_window_secs,
        ));
        let pii_cipher = Arc::new(
            PiiCipher::from_secrets(&config.pii_encryption_key, &config.pii_hmac_key)
                .expect("validated PII keys in ServerConfig"),
        );
        Self {
            pool,
            config: Arc::new(config),
            broadcaster: Arc::new(TenantBroadcaster::default()),
            auth_limiter,
            pii_cipher,
        }
    }
}
