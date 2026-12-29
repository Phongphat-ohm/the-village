pub mod fund_migrations;
pub mod fund_outbox;
pub mod migrations;
pub mod outbox;
pub mod shop_outbox;

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{Datelike, Local, Utc};
use rusqlite::backup::Backup;
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use uuid::Uuid;
use village_core::crypto::redact_pii;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root_dir: PathBuf,
    pub db_dir: PathBuf,
    pub db_file: PathBuf,
    pub backups_dir: PathBuf,
    pub exports_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub vault_dir: PathBuf,
}

impl AppPaths {
    pub fn from_base_dir(base_dir: PathBuf) -> AppResult<Self> {
        let root_dir = resolve_data_dir(base_dir);
        let db_dir = root_dir.join("db");
        let db_file = db_dir.join("the_village.db");
        let backups_dir = root_dir.join("backups");
        let exports_dir = root_dir.join("exports");
        let logs_dir = root_dir.join("logs");
        let vault_dir = root_dir.join("vault");

        for dir in [&root_dir, &db_dir, &backups_dir, &exports_dir, &logs_dir, &vault_dir] {
            fs::create_dir_all(dir)?;
        }

        Ok(Self {
            root_dir,
            db_dir,
            db_file,
            backups_dir,
            exports_dir,
            logs_dir,
            vault_dir,
        })
    }
}

pub fn resolve_data_dir(base_dir: PathBuf) -> PathBuf {
    if cfg!(debug_assertions) {
        let mut os = base_dir.into_os_string();
        os.push(".dev");
        PathBuf::from(os)
    } else {
        base_dir
    }
}

pub fn open_connection(db_file: &Path) -> AppResult<Connection> {
    let conn = Connection::open(db_file)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA synchronous = NORMAL;",
    )?;
    migrations::run_migrations(&conn)?;
    Ok(conn)
}

pub fn with_transaction<T, F>(
    conn: &mut Connection,
    logs_dir: &Path,
    operation: &str,
    username: &str,
    f: F,
) -> AppResult<T>
where
    F: FnOnce(&Transaction<'_>) -> AppResult<T>,
{
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match f(&tx) {
        Ok(val) => {
            tx.commit()?;
            Ok(val)
        }
        Err(err) => {
            let _ = tx.rollback();
            record_error_log(conn, logs_dir, operation, username, &err.to_string());
            Err(err)
        }
    }
}

pub fn record_error_log(
    conn: &Connection,
    logs_dir: &Path,
    operation: &str,
    username: &str,
    message: &str,
) {
    let now = Utc::now().to_rfc3339();
    let safe_message = redact_pii(message);
    // 1. Append to file first (survives SQLite locks)
    let log_file = logs_dir.join("error.log");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_file) {
        let _ = writeln!(file, "[{now}] [{username}] [{operation}] {safe_message}");
    }
    // 2. Best-effort insert into error_logs table
    let _ = conn.execute(
        "INSERT INTO error_logs (operation, username, message, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![operation, username, safe_message, now],
    );
}

pub fn write_audit_log(
    tx: &Transaction<'_>,
    username: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    before_json: Option<&str>,
    after_json: Option<&str>,
) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    let safe_before = before_json.map(redact_pii);
    let safe_after = after_json.map(redact_pii);
    tx.execute(
        "INSERT INTO audit_logs (uuid, username, action, entity_type, entity_id, before_json, after_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            Uuid::now_v7().to_string(),
            username,
            action,
            entity_type,
            entity_id,
            safe_before,
            safe_after,
            now
        ],
    )?;
    Ok(())
}

/// Station-scoped running number generator.
/// Offline: `HH-0001`, `RES-000001`, `CERT-256912-0001`
/// Online:  `HH-S1-0001`, `RES-S1-000001`, `CERT-S1-256912-0001`
pub fn next_running_code(
    tx: &Transaction<'_>,
    prefix: &str,
    include_thai_yyyymm: bool,
    pad_width: usize,
) -> AppResult<String> {
    let (mode, station): (String, String) = tx
        .query_row(
            "SELECT mode, station_code FROM device_config WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or_else(|_| ("offline".into(), "S1".into()));

    let mut key_parts = vec![prefix.to_uppercase()];
    if mode == "online" && !station.trim().is_empty() {
        key_parts.push(station.trim().to_uppercase());
    }
    if include_thai_yyyymm {
        let now = Local::now();
        let thai_year = now.year() + 543;
        key_parts.push(format!("{thai_year:04}{:02}", now.month()));
    }
    let seq_key = key_parts.join("-");

    tx.execute(
        "INSERT INTO station_sequences (seq_key, last_value) VALUES (?1, 1)
         ON CONFLICT(seq_key) DO UPDATE SET last_value = last_value + 1",
        params![seq_key],
    )?;
    let next_val: i64 = tx.query_row(
        "SELECT last_value FROM station_sequences WHERE seq_key = ?1",
        params![seq_key],
        |r| r.get(0),
    )?;

    Ok(format!("{seq_key}-{next_val:0width$}", width = pad_width))
}

pub fn create_online_backup(src_conn: &Connection, dest_path: &Path) -> AppResult<()> {
    let mut dst_conn = Connection::open(dest_path)?;
    let backup = Backup::new(src_conn, &mut dst_conn)?;
    backup.run_to_completion(100, Duration::from_millis(25), None)?;
    Ok(())
}

pub fn ensure_daily_backup(db_file: &Path, backups_dir: &Path) -> AppResult<Option<PathBuf>> {
    let today_prefix = format!("village_auto_{}", Local::now().format("%Y%m%d"));
    let already_exists = fs::read_dir(backups_dir)?
        .filter_map(|e| e.ok())
        .any(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with(&today_prefix)
        });
    if already_exists {
        return Ok(None);
    }

    let filename = format!("village_auto_{}.db", Local::now().format("%Y%m%d_%H%M%S"));
    let dest = backups_dir.join(filename);
    let src = Connection::open(db_file)?;
    create_online_backup(&src, &dest)?;
    Ok(Some(dest))
}

pub fn validate_backup_file(path: &Path) -> AppResult<()> {
    if !path.exists() {
        return Err(AppError::NotFound("ไม่พบไฟล์สำรองข้อมูลที่เลือก".into()));
    }
    let conn = Connection::open(path)?;
    let integrity: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(AppError::Validation(
            "ไฟล์สำรองข้อมูลเสียหายหรือไม่ใช่ฐานข้อมูล SQLite ที่ถูกต้อง".into(),
        ));
    }
    let has_users: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='users'",
        [],
        |r| r.get(0),
    )?;
    if has_users == 0 {
        return Err(AppError::Validation(
            "ไฟล์สำรองข้อมูลไม่ใช่ฐานข้อมูลของโปรแกรม The Village".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_migrations_and_running_numbers_work() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrations::run_migrations(&conn).unwrap();

        let role_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM roles", [], |r| r.get(0))
            .unwrap();
        assert_eq!(role_count, 11);

        // Zero seeded users
        let user_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
            .unwrap();
        assert_eq!(user_count, 0);

        let tmp_logs = std::env::temp_dir().join("the_village_test_logs");
        let _ = fs::create_dir_all(&tmp_logs);
        let code1 = with_transaction(&mut conn, &tmp_logs, "test", "sys", |tx| {
            next_running_code(tx, "HH", false, 4)
        })
        .unwrap();
        let code2 = with_transaction(&mut conn, &tmp_logs, "test", "sys", |tx| {
            next_running_code(tx, "HH", false, 4)
        })
        .unwrap();
        assert_eq!(code1, "HH-0001");
        assert_eq!(code2, "HH-0002");
    }
}
