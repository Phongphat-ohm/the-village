use std::fs;
use std::path::Path;

use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use village_core::auth::verify_password;
use village_core::models::VillageSettings;
use village_core::validation::{normalize_upper_code, require_trimmed};

use crate::db::{
    create_online_backup, migrations, open_connection, outbox, validate_backup_file,
    with_transaction, write_audit_log,
};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{require_authenticated, require_permission};
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct AuditLogDto {
    pub id: i64,
    pub username: String,
    pub action: String,
    pub entity_type: String,
    pub entity_id: String,
    pub before_json: Option<String>,
    pub after_json: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct ErrorLogDto {
    pub id: i64,
    pub operation: String,
    pub username: String,
    pub message: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct BackupFileDto {
    pub filename: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ResetSystemInput {
    pub tier: String,
    pub confirmation_phrase: String,
    pub admin_password: String,
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<VillageSettings> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_authenticated(&state, &conn, false)?;

    conn.query_row(
        "SELECT village_name, moo_no, subdistrict, district, province, postal_code, phone, head_name, head_title, cert_prefix, promptpay_id, promptpay_account_name
         FROM village_settings WHERE id = 1",
        [],
        |r| {
            Ok(VillageSettings {
                village_name: r.get(0)?,
                moo_no: r.get(1)?,
                subdistrict: r.get(2)?,
                district: r.get(3)?,
                province: r.get(4)?,
                postal_code: r.get(5)?,
                phone: r.get(6)?,
                head_name: r.get(7)?,
                head_title: r.get(8)?,
                cert_prefix: r.get(9)?,
                promptpay_id: r.get(10)?,
                promptpay_account_name: r.get(11)?,
            })
        },
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    input: VillageSettings,
) -> AppResult<VillageSettings> {
    let village_name = require_trimmed(&input.village_name, "ชื่อหมู่บ้าน")?;
    let cert_prefix = if input.cert_prefix.trim().is_empty() {
        "CERT".to_string()
    } else {
        normalize_upper_code(&input.cert_prefix, "คำนำหน้าเลขหนังสือรับรอง")?
    };
    let promptpay_id = input.promptpay_id.trim().to_string();
    if !promptpay_id.is_empty() {
        village_core::promptpay::validate_promptpay_id(&promptpay_id)?;
    }
    let promptpay_account_name = input.promptpay_account_name.trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "settings.general")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_settings",
        &user.username,
        |tx| {
            tx.execute(
                "UPDATE village_settings
                 SET village_name = ?1, moo_no = ?2, subdistrict = ?3, district = ?4,
                     province = ?5, postal_code = ?6, phone = ?7, head_name = ?8,
                     head_title = ?9, cert_prefix = ?10, promptpay_id = ?11,
                     promptpay_account_name = ?12, version = version + 1, updated_at = ?13
                 WHERE id = 1",
                params![
                    village_name,
                    input.moo_no.trim(),
                    input.subdistrict.trim(),
                    input.district.trim(),
                    input.province.trim(),
                    input.postal_code.trim(),
                    input.phone.trim(),
                    input.head_name.trim(),
                    input.head_title.trim(),
                    cert_prefix,
                    promptpay_id,
                    promptpay_account_name,
                    now
                ],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "update",
                "village_settings",
                "1",
                None,
                Some(&serde_json::json!({ "village_name": village_name, "head_name": input.head_name }).to_string()),
            )?;
            outbox::enqueue_settings(tx)?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    Ok(VillageSettings {
        village_name,
        moo_no: input.moo_no.trim().to_string(),
        subdistrict: input.subdistrict.trim().to_string(),
        district: input.district.trim().to_string(),
        province: input.province.trim().to_string(),
        postal_code: input.postal_code.trim().to_string(),
        phone: input.phone.trim().to_string(),
        head_name: input.head_name.trim().to_string(),
        head_title: input.head_title.trim().to_string(),
        cert_prefix,
        promptpay_id,
        promptpay_account_name,
    })
}

#[tauri::command]
pub fn list_audit_logs(state: State<'_, AppState>) -> AppResult<Vec<AuditLogDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.audit")?;

    let mut stmt = conn.prepare(
        "SELECT id, username, action, entity_type, entity_id, before_json, after_json, created_at
         FROM audit_logs ORDER BY id DESC LIMIT 300",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(AuditLogDto {
                id: r.get(0)?,
                username: r.get(1)?,
                action: r.get(2)?,
                entity_type: r.get(3)?,
                entity_id: r.get(4)?,
                before_json: r.get(5)?,
                after_json: r.get(6)?,
                created_at: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn list_error_logs(state: State<'_, AppState>) -> AppResult<Vec<ErrorLogDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.audit")?;

    let mut stmt = conn.prepare(
        "SELECT id, operation, username, message, created_at
         FROM error_logs ORDER BY id DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ErrorLogDto {
                id: r.get(0)?,
                operation: r.get(1)?,
                username: r.get(2)?,
                message: r.get(3)?,
                created_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<BackupFileDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.backup")?;

    let mut files = Vec::new();
    for entry in fs::read_dir(&state.paths.backups_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("db") {
            continue;
        }
        let meta = entry.metadata()?;
        let modified_at = meta
            .modified()
            .ok()
            .map(|t| chrono::DateTime::<Utc>::from(t).to_rfc3339())
            .unwrap_or_default();
        files.push(BackupFileDto {
            filename: entry.file_name().to_string_lossy().to_string(),
            path: path.to_string_lossy().to_string(),
            size_bytes: meta.len(),
            modified_at,
        });
    }
    files.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(files)
}

#[tauri::command]
pub fn create_backup(state: State<'_, AppState>) -> AppResult<BackupFileDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.backup")?;

    let filename = format!("village_manual_{}.db", Local::now().format("%Y%m%d_%H%M%S"));
    let dest = state.paths.backups_dir.join(&filename);
    create_online_backup(&conn, &dest)?;
    let meta = fs::metadata(&dest)?;

    Ok(BackupFileDto {
        filename,
        path: dest.to_string_lossy().to_string(),
        size_bytes: meta.len(),
        modified_at: Utc::now().to_rfc3339(),
    })
}

fn ensure_offline_mode(conn: &Connection) -> AppResult<()> {
    let mode: String = conn
        .query_row("SELECT mode FROM device_config WHERE id = 1", [], |r| r.get(0))
        .unwrap_or_else(|_| "offline".into());
    if mode == "online" {
        return Err(AppError::InvalidOperation(
            "ไม่อนุญาตให้กู้คืนหรือล้างฐานข้อมูลบนเครื่องขณะเปิดโหมด Online Sync กรุณาใช้ฟังก์ชันซิงค์ใหม่จาก Cloud แทน".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
pub fn restore_backup(state: State<'_, AppState>, source_path: String) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "settings.backup")?;
    ensure_offline_mode(&conn)?;

    let src_path = Path::new(&source_path);
    validate_backup_file(src_path)?;

    // Safety snapshot before mutating live DB
    let safety_name = format!(
        "village_prerestore_{}.db",
        Local::now().format("%Y%m%d_%H%M%S")
    );
    let safety_path = state.paths.backups_dir.join(safety_name);
    create_online_backup(&conn, &safety_path)?;

    let src_conn = Connection::open(src_path)?;
    {
        let backup = rusqlite::backup::Backup::new(&src_conn, &mut *conn)?;
        backup.run_to_completion(100, std::time::Duration::from_millis(25), None)?;
    }
    drop(src_conn);

    // Re-open, run additive migrations, and encrypt any legacy plaintext PII in restored DB
    *conn = open_connection(&state.paths.db_file)?;
    migrations::migrate_legacy_plaintext_pii(&conn, &state.pii_cipher)?;
    Ok(())
}

fn reset_local_tables_in_tx(
    tx: &rusqlite::Transaction<'_>,
    tier: &str,
    username: &str,
) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    // Always detach local device from Online Sync first so local reset NEVER pushes deletes to Cloud.
    tx.execute(
        "UPDATE device_config
         SET mode = 'offline',
             station_code = CASE WHEN ?1 = 'factory' THEN 'S1' ELSE station_code END,
             server_url = '',
             tenant_id = 'local',
             access_token = '',
             refresh_token = '',
             last_cursor = 0,
             last_sync_at = NULL,
             last_error = NULL
         WHERE id = 1",
        params![tier],
    )?;

    // Delete in strict child-to-parent order across ALL modules (Community Fund, Village Shop, Waterworks, Registry)
    // so PRAGMA foreign_keys = ON never fails.
    tx.execute_batch(
        "UPDATE fund_loan_repayments SET reversed_repayment_id = NULL;
         UPDATE fund_deposit_transactions SET reversed_tx_id = NULL;
         UPDATE fund_journal_entries SET reversed_entry_id = NULL;

         DELETE FROM fund_reconciliations;
         DELETE FROM fund_operating_expenses;
         DELETE FROM fund_approval_requests;
         DELETE FROM fund_loan_repayments;
         DELETE FROM fund_loan_schedules;
         DELETE FROM fund_loan_collaterals;
         DELETE FROM fund_loan_guarantors;
         DELETE FROM fund_loan_contracts;
         DELETE FROM fund_loan_applications;
         DELETE FROM fund_deposit_interest_runs;
         DELETE FROM fund_deposit_transactions;
         DELETE FROM fund_deposit_accounts;
         DELETE FROM fund_journal_lines;
         DELETE FROM fund_journal_entries;
         DELETE FROM fund_member_documents;
         DELETE FROM fund_members;
         UPDATE fund_cash_accounts SET balance_satang = 0;

         DELETE FROM shop_dividend_payouts;
         DELETE FROM shop_dividend_periods;
         DELETE FROM shop_credit_payments;
         DELETE FROM shop_sale_return_items;
         DELETE FROM shop_sale_returns;
         DELETE FROM shop_coupon_redemptions;
         DELETE FROM shop_sale_items;
         DELETE FROM shop_sales;
         DELETE FROM shop_stock_movements;
         DELETE FROM shop_share_transactions;
         DELETE FROM shop_members;
         DELETE FROM shop_coupons;
         DELETE FROM shop_coupon_batches;
         UPDATE shop_products SET stock_qty = 0, last_sold_at = NULL;

         DELETE FROM water_bills;
         DELETE FROM water_meter_replacements;
         DELETE FROM water_meters;
         DELETE FROM certificates;
         DELETE FROM resident_movements;
         DELETE FROM residents;
         DELETE FROM households;
         DELETE FROM station_sequences;
         DELETE FROM sync_outbox;
         DELETE FROM sync_conflicts;",
    )?;

    if tier == "factory" {
        tx.execute_batch(
            "DELETE FROM user_fund_access;
             DELETE FROM fund_loan_products;
             DELETE FROM fund_deposit_rate_history;
             DELETE FROM fund_deposit_products;
             DELETE FROM fund_cash_accounts;
             DELETE FROM fund_accounting_periods;
             DELETE FROM fund_entities;

             DELETE FROM shop_products;
             DELETE FROM shop_categories;
             DELETE FROM shop_card_templates;
             DELETE FROM shop_price_tag_templates;
             DELETE FROM shop_member_card_templates;
             DELETE FROM shop_settings;

             DELETE FROM water_rate_plans;
             DELETE FROM water_meter_sizes;
             DELETE FROM zones;
             DELETE FROM audit_logs;
             DELETE FROM error_logs;
             DELETE FROM user_permission_overrides;
             DELETE FROM users;
             DELETE FROM roles WHERE is_system = 0;",
        )?;
        tx.execute(
            "UPDATE village_settings
             SET village_name = 'หมู่บ้านของฉัน',
                 moo_no = '',
                 subdistrict = '',
                 district = '',
                 province = '',
                 postal_code = '',
                 phone = '',
                 head_name = '',
                 head_title = 'ผู้ใหญ่บ้าน',
                 cert_prefix = 'CERT',
                 promptpay_id = '',
                 promptpay_account_name = '',
                 tenant_id = 'local',
                 origin_device_id = 'LOCAL',
                 version = 1,
                 updated_at = ?1
             WHERE id = 1",
            params![now],
        )?;
    }

    // Best-effort reset of AUTOINCREMENT counters for cleared tables
    let _ = tx.execute_batch(
        "DELETE FROM sqlite_sequence WHERE name IN (
            'fund_reconciliations', 'fund_operating_expenses', 'fund_approval_requests',
            'fund_loan_repayments', 'fund_loan_schedules', 'fund_loan_collaterals',
            'fund_loan_guarantors', 'fund_loan_contracts', 'fund_loan_applications',
            'fund_deposit_interest_runs', 'fund_deposit_transactions', 'fund_deposit_accounts',
            'fund_journal_lines', 'fund_journal_entries', 'fund_member_documents', 'fund_members',
            'shop_dividend_payouts', 'shop_dividend_periods', 'shop_credit_payments',
            'shop_sale_return_items', 'shop_sale_returns', 'shop_coupon_redemptions',
            'shop_sale_items', 'shop_sales', 'shop_stock_movements', 'shop_share_transactions',
            'shop_members', 'shop_coupons', 'shop_coupon_batches',
            'water_bills', 'water_meter_replacements', 'water_meters',
            'certificates', 'resident_movements', 'residents', 'households',
            'sync_outbox', 'sync_conflicts'
         );",
    );
    if tier == "factory" {
        let _ = tx.execute_batch(
            "DELETE FROM sqlite_sequence WHERE name IN (
                'fund_loan_products', 'fund_deposit_rate_history', 'fund_deposit_products',
                'fund_cash_accounts', 'fund_accounting_periods', 'fund_entities',
                'shop_products', 'shop_categories', 'shop_card_templates',
                'shop_price_tag_templates', 'shop_member_card_templates',
                'water_rate_plans', 'water_meter_sizes', 'zones',
                'audit_logs', 'error_logs', 'users'
             );",
        );
    } else {
        write_audit_log(
            tx,
            username,
            "reset_system",
            "system",
            tier,
            None,
            Some(&serde_json::json!({ "tier": tier, "scope": "local_only_force" }).to_string()),
        )?;
    }
    Ok(())
}

#[tauri::command]
pub fn reset_system(state: State<'_, AppState>, input: ResetSystemInput) -> AppResult<()> {
    if input.confirmation_phrase.trim() != "RESET" {
        return Err(AppError::Validation(
            "กรุณาพิมพ์คำว่า RESET ตัวพิมพ์ใหญ่ให้ถูกต้องเพื่อยืนยัน".into(),
        ));
    }
    if input.tier != "operational" && input.tier != "factory" {
        return Err(AppError::Validation("ระดับการล้างระบบไม่ถูกต้อง".into()));
    }

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "settings.reset")?;

    let stored_hash: String = conn.query_row(
        "SELECT password_hash FROM users WHERE id = ?1",
        params![user.id],
        |r| r.get(0),
    )?;
    if !verify_password(&input.admin_password, &stored_hash) {
        return Err(AppError::Validation("รหัสผ่านผู้ดูแลระบบไม่ถูกต้อง".into()));
    }

    // Safety snapshot before reset
    let safety_name = format!(
        "village_prereset_{}.db",
        Local::now().format("%Y%m%d_%H%M%S")
    );
    let safety_path = state.paths.backups_dir.join(safety_name);
    create_online_backup(&conn, &safety_path)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "reset_system",
        &user.username,
        |tx| reset_local_tables_in_tx(tx, &input.tier, &user.username),
    )?;

    migrations::run_migrations(&conn)?;
    if input.tier == "factory" {
        let mut current = state
            .current_user_id
            .lock()
            .map_err(|_| AppError::Database("session lock poisoned".into()))?;
        *current = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use uuid::Uuid;

    #[test]
    fn force_local_reset_wipes_all_domain_and_water_tables_and_detaches_online_sync() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        run_migrations(&conn).unwrap();

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE device_config SET mode = 'online', station_code = 'S9', server_url = 'https://example.com' WHERE id = 1",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE village_settings SET village_name = 'บ้านทดสอบเดิม', moo_no = '5' WHERE id = 1",
            [],
        )
        .unwrap();
        let super_role_id: i64 = conn
            .query_row("SELECT id FROM roles WHERE code = 'super_admin'", [], |r| r.get(0))
            .unwrap();
        conn.execute(
            "INSERT INTO roles (uuid, code, name, description, is_system, is_super_admin, created_at, updated_at)
             VALUES (?1, 'custom_clerk', 'เสมียนพิเศษ', '', 0, 0, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, must_change_password, created_at, updated_at)
             VALUES (?1, 'admin', 'hash', 'ผู้ดูแลระบบ', ?2, 1, 0, ?3, ?3)",
            params![Uuid::now_v7().to_string(), super_role_id, now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO zones (uuid, code, name, is_active, created_at, updated_at) VALUES (?1, 'Z01', 'คุ้ม 1', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, is_active, created_at, updated_at) VALUES (?1, 'HH-0001', '1/1', ?2, 'owned', 1, ?3, ?3)",
            params![Uuid::now_v7().to_string(), zid, now],
        )
        .unwrap();
        let hhid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO water_meter_sizes (uuid, code, label, monthly_fee, is_active, created_at, updated_at)
             VALUES (?1, 'HALF', '1/2 นิ้ว', 10.0, 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let size_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO water_rate_plans (uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount, min_charge, tiers_json, is_active, created_at, updated_at)
             VALUES (?1, 'STD', 'อัตราทดสอบ', 'flat_per_unit', 5.0, 0.0, 0.0, '[]', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let rate_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO water_meters (uuid, meter_code, household_id, meter_size_id, rate_plan_id, last_reading, status, created_at, updated_at)
             VALUES (?1, 'MTR-0001', ?2, ?3, ?4, 10, 'active', ?5, ?5)",
            params![Uuid::now_v7().to_string(), hhid, size_id, rate_id, now],
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        reset_local_tables_in_tx(&tx, "factory", "admin").unwrap();
        tx.commit().unwrap();

        let (mode, station_code): (String, String) = conn
            .query_row("SELECT mode, station_code FROM device_config WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(mode, "offline");
        assert_eq!(station_code, "S1");
        let v_name: String = conn
            .query_row("SELECT village_name FROM village_settings WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v_name, "หมู่บ้านของฉัน");
        let user_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
            .unwrap();
        let custom_role_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM roles WHERE is_system = 0", [], |r| r.get(0))
            .unwrap();
        let audit_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM audit_logs", [], |r| r.get(0))
            .unwrap();
        let hh_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM households", [], |r| r.get(0))
            .unwrap();
        let mtr_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM water_meters", [], |r| r.get(0))
            .unwrap();
        let zone_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM zones", [], |r| r.get(0))
            .unwrap();
        assert_eq!(user_cnt, 0);
        assert_eq!(custom_role_cnt, 0);
        assert_eq!(audit_cnt, 0);
        assert_eq!(hh_cnt, 0);
        assert_eq!(mtr_cnt, 0);
        assert_eq!(zone_cnt, 0);
    }

    #[test]
    fn reset_handles_community_fund_and_shop_foreign_keys_for_both_tiers() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        run_migrations(&conn).unwrap();

        let now = Utc::now().to_rfc3339();
        let super_role_id: i64 = conn
            .query_row("SELECT id FROM roles WHERE code = 'super_admin'", [], |r| r.get(0))
            .unwrap();
        conn.execute(
            "INSERT INTO users (uuid, username, password_hash, full_name, role_id, is_active, must_change_password, created_at, updated_at)
             VALUES (?1, 'admin', 'hash', 'ผู้ดูแลระบบ', ?2, 1, 0, ?3, ?3)",
            params![Uuid::now_v7().to_string(), super_role_id, now],
        )
        .unwrap();
        let uid = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO zones (uuid, code, name, is_active, created_at, updated_at) VALUES (?1, 'Z01', 'คุ้ม 1', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, is_active, created_at, updated_at) VALUES (?1, 'HH-0001', '1/1', ?2, 'owned', 1, ?3, ?3)",
            params![Uuid::now_v7().to_string(), zid, now],
        )
        .unwrap();
        let hhid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, birth_date, relation_to_head, status, created_at, updated_at)
             VALUES (?1, 'RES-0001', ?2, 'นาย', 'ทดสอบ', 'ระบบ', 'male', '1990-01-01', 'head', 'active', ?3, ?3)",
            params![Uuid::now_v7().to_string(), hhid, now],
        )
        .unwrap();
        let rid = conn.last_insert_rowid();

        // Populate Shop records referencing resident
        conn.execute(
            "INSERT INTO shop_categories (uuid, code, name, is_active, created_at, updated_at) VALUES (?1, 'CAT1', 'ของใช้', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let cat_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO shop_products (uuid, sku, name, category_id, stock_qty, created_at, updated_at) VALUES (?1, 'SKU1', 'สบู่', ?2, 25.0, ?3, ?3)",
            params![Uuid::now_v7().to_string(), cat_id, now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO shop_members (uuid, member_code, resident_id, full_name, joined_date, created_at, updated_at) VALUES (?1, 'SM01', ?2, 'นายทดสอบ ระบบ', '2026-01-01', ?3, ?3)",
            params![Uuid::now_v7().to_string(), rid, now],
        )
        .unwrap();

        // Populate Community Fund records referencing resident, user, and self-FK journal
        conn.execute(
            "INSERT INTO fund_entities (uuid, code, name, created_at, updated_at) VALUES (?1, 'F01', 'กองทุนทดสอบ', ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO user_fund_access (user_id, fund_id) VALUES (?1, ?2)",
            params![uid, fid],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at)
             VALUES (?1, ?2, 'CASH1', 'เงินสด', 'cash', 50000, ?3, ?3)",
            params![Uuid::now_v7().to_string(), fid, now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO fund_members (uuid, fund_id, resident_id, member_no, joined_date, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'FM001', '2026-01-01', ?4, ?4)",
            params![Uuid::now_v7().to_string(), fid, rid, now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO fund_journal_entries (uuid, fund_id, entry_no, entry_date, ref_type, ref_id, description, total_satang, idempotency_key, created_by, created_at, updated_at)
             VALUES (?1, ?2, 'JE-001', '2026-01-01', 'capital', '1', 'ทุนเริ่มต้น', 50000, 'IDEMP-1', 'admin', ?3, ?3)",
            params![Uuid::now_v7().to_string(), fid, now],
        )
        .unwrap();
        let je1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO fund_journal_entries (uuid, fund_id, entry_no, entry_date, ref_type, ref_id, description, total_satang, reversed_entry_id, idempotency_key, created_by, created_at, updated_at)
             VALUES (?1, ?2, 'JE-002', '2026-01-02', 'reversal', '1', 'กลับรายการ', 50000, ?3, 'IDEMP-2', 'admin', ?4, ?4)",
            params![Uuid::now_v7().to_string(), fid, je1, now],
        )
        .unwrap();

        // 1. Tier 1 (operational): clears members/transactions/residents, keeps funds/products/users, zeroes balances/stock
        {
            let tx = conn.transaction().unwrap();
            reset_local_tables_in_tx(&tx, "operational", "admin").unwrap();
            tx.commit().unwrap();
        }
        let fund_member_cnt: i64 = conn.query_row("SELECT COUNT(*) FROM fund_members", [], |r| r.get(0)).unwrap();
        let shop_member_cnt: i64 = conn.query_row("SELECT COUNT(*) FROM shop_members", [], |r| r.get(0)).unwrap();
        let fund_cnt: i64 = conn.query_row("SELECT COUNT(*) FROM fund_entities", [], |r| r.get(0)).unwrap();
        let cash_bal: i64 = conn.query_row("SELECT balance_satang FROM fund_cash_accounts LIMIT 1", [], |r| r.get(0)).unwrap();
        let prod_stock: f64 = conn.query_row("SELECT stock_qty FROM shop_products LIMIT 1", [], |r| r.get(0)).unwrap();
        let user_cnt: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).unwrap();
        assert_eq!(fund_member_cnt, 0);
        assert_eq!(shop_member_cnt, 0);
        assert_eq!(fund_cnt, 1);
        assert_eq!(cash_bal, 0);
        assert_eq!(prod_stock, 0.0);
        assert_eq!(user_cnt, 1);

        // 2. Tier 2 (factory): clears everything including funds, user_fund_access, shop_products, users, and re-runs migrations cleanly
        {
            let tx = conn.transaction().unwrap();
            reset_local_tables_in_tx(&tx, "factory", "admin").unwrap();
            tx.commit().unwrap();
        }
        run_migrations(&conn).unwrap();
        let fund_cnt_after: i64 = conn.query_row("SELECT COUNT(*) FROM fund_entities", [], |r| r.get(0)).unwrap();
        let ufa_cnt_after: i64 = conn.query_row("SELECT COUNT(*) FROM user_fund_access", [], |r| r.get(0)).unwrap();
        let shop_settings_cnt: i64 = conn.query_row("SELECT COUNT(*) FROM shop_settings", [], |r| r.get(0)).unwrap();
        let user_cnt_after: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).unwrap();
        assert_eq!(fund_cnt_after, 0);
        assert_eq!(ufa_cnt_after, 0);
        assert_eq!(shop_settings_cnt, 1);
        assert_eq!(user_cnt_after, 0);
    }
}
