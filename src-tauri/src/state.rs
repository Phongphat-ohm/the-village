use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use tokio::sync::Notify;
use village_core::crypto::PiiCipher;

use crate::db::AppPaths;

pub struct AppState {
    pub conn: Mutex<Connection>,
    pub current_user_id: Mutex<Option<i64>>,
    pub paths: AppPaths,
    pub sync_notify: Arc<Notify>,
    pub pii_cipher: PiiCipher,
}

impl AppState {
    pub fn new(conn: Connection, paths: AppPaths, pii_cipher: PiiCipher) -> Self {
        Self {
            conn: Mutex::new(conn),
            current_user_id: Mutex::new(None),
            paths,
            sync_notify: Arc::new(Notify::new()),
            pii_cipher,
        }
    }
}
