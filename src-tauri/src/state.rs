use std::sync::Mutex;

use rusqlite::Connection;

use crate::db::AppPaths;

pub struct AppState {
    pub conn: Mutex<Connection>,
    pub current_user_id: Mutex<Option<i64>>,
    pub paths: AppPaths,
}

impl AppState {
    pub fn new(conn: Connection, paths: AppPaths) -> Self {
        Self {
            conn: Mutex::new(conn),
            current_user_id: Mutex::new(None),
            paths,
        }
    }
}
