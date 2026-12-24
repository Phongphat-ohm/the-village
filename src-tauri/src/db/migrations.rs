use chrono::Utc;
use rusqlite::{params, Connection};
use uuid::Uuid;
use village_core::auth::{
    all_permission_keys, default_registrar_permissions, default_village_head_permissions,
};
use village_core::crypto::PiiCipher;

use crate::error::AppResult;

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS village_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            village_name TEXT NOT NULL DEFAULT 'หมู่บ้านตัวอย่าง',
            moo_no TEXT NOT NULL DEFAULT '',
            subdistrict TEXT NOT NULL DEFAULT '',
            district TEXT NOT NULL DEFAULT '',
            province TEXT NOT NULL DEFAULT '',
            postal_code TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            head_name TEXT NOT NULL DEFAULT '',
            head_title TEXT NOT NULL DEFAULT 'ผู้ใหญ่บ้าน',
            cert_prefix TEXT NOT NULL DEFAULT 'CERT',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS roles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            is_system INTEGER NOT NULL DEFAULT 0,
            is_super_admin INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS role_permissions (
            role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            permission_key TEXT NOT NULL,
            PRIMARY KEY (role_id, permission_key)
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role_id INTEGER NOT NULL REFERENCES roles(id),
            is_active INTEGER NOT NULL DEFAULT 1,
            must_change_password INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_permission_overrides (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            permission_key TEXT NOT NULL,
            effect TEXT NOT NULL CHECK (effect IN ('grant', 'deny')),
            PRIMARY KEY (user_id, permission_key)
        );

        CREATE TABLE IF NOT EXISTS zones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            leader_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS households (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            household_code TEXT NOT NULL UNIQUE,
            house_no TEXT NOT NULL UNIQUE,
            zone_id INTEGER NOT NULL REFERENCES zones(id),
            house_type TEXT NOT NULL DEFAULT 'owned' CHECK (house_type IN ('owned', 'rented', 'official', 'other')),
            address_detail TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_households_zone ON households(zone_id);

        CREATE TABLE IF NOT EXISTS residents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            resident_code TEXT NOT NULL UNIQUE,
            household_id INTEGER NOT NULL REFERENCES households(id),
            title_name TEXT NOT NULL,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            national_id TEXT UNIQUE,
            national_id_encrypted TEXT,
            national_id_hash TEXT,
            national_id_masked TEXT,
            gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
            birth_date TEXT,
            relation_to_head TEXT NOT NULL CHECK (relation_to_head IN ('head', 'spouse', 'child', 'parent', 'relative', 'other')),
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'moved_out', 'deceased')),
            phone TEXT NOT NULL DEFAULT '',
            occupation TEXT NOT NULL DEFAULT '',
            vulnerability_flags TEXT NOT NULL DEFAULT '[]',
            moved_in_date TEXT,
            moved_out_date TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_residents_household ON residents(household_id);
        CREATE INDEX IF NOT EXISTS idx_residents_status ON residents(status);

        CREATE TABLE IF NOT EXISTS resident_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            resident_id INTEGER NOT NULL REFERENCES residents(id),
            resident_name_snapshot TEXT NOT NULL,
            movement_type TEXT NOT NULL CHECK (movement_type IN ('move_in', 'move_out', 'transfer_house', 'change_head', 'deceased', 'status_change')),
            from_household_id INTEGER REFERENCES households(id),
            from_house_no_snapshot TEXT,
            to_household_id INTEGER REFERENCES households(id),
            to_house_no_snapshot TEXT,
            effective_date TEXT NOT NULL,
            reason TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_movements_resident ON resident_movements(resident_id);
        CREATE INDEX IF NOT EXISTS idx_movements_date ON resident_movements(effective_date);

        CREATE TABLE IF NOT EXISTS certificates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            cert_no TEXT NOT NULL UNIQUE,
            cert_type TEXT NOT NULL CHECK (cert_type IN ('residency', 'household_record')),
            resident_id INTEGER REFERENCES residents(id),
            household_id INTEGER NOT NULL REFERENCES households(id),
            resident_name_snapshot TEXT,
            house_no_snapshot TEXT NOT NULL,
            purpose TEXT NOT NULL,
            issued_date TEXT NOT NULL,
            signer_name_snapshot TEXT NOT NULL,
            signer_title_snapshot TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'voided')),
            void_reason TEXT,
            voided_at TEXT,
            voided_by TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_certificates_household ON certificates(household_id);

        CREATE TABLE IF NOT EXISTS station_sequences (
            seq_key TEXT PRIMARY KEY,
            last_value INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            username TEXT NOT NULL,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            before_json TEXT,
            after_json TEXT,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

        CREATE TABLE IF NOT EXISTS error_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            operation TEXT NOT NULL,
            username TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS device_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            mode TEXT NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline', 'online')),
            station_code TEXT NOT NULL DEFAULT 'S1',
            device_id TEXT NOT NULL,
            server_url TEXT NOT NULL DEFAULT '',
            tenant_id TEXT NOT NULL DEFAULT 'local',
            access_token TEXT NOT NULL DEFAULT '',
            refresh_token TEXT NOT NULL DEFAULT '',
            last_cursor INTEGER NOT NULL DEFAULT 0,
            last_sync_at TEXT,
            last_error TEXT
        );

        CREATE TABLE IF NOT EXISTS sync_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL UNIQUE,
            entity_type TEXT NOT NULL,
            entity_uuid TEXT NOT NULL,
            operation TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            synced_at TEXT
        );

        CREATE TABLE IF NOT EXISTS sync_conflicts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            entity_type TEXT NOT NULL,
            entity_uuid TEXT NOT NULL,
            local_json TEXT NOT NULL,
            remote_json TEXT NOT NULL,
            reason TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved_local', 'resolved_remote')),
            created_at TEXT NOT NULL,
            resolved_at TEXT,
            resolved_by TEXT
        );
        "#,
    )?;

    ensure_pii_columns(conn)?;
    ensure_default_rows(conn)?;
    Ok(())
}

/// Additive migration for existing databases: adds AEAD/blind-index/masked National ID columns.
fn ensure_pii_columns(conn: &Connection) -> AppResult<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(residents)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "national_id_encrypted") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_encrypted TEXT", [])?;
    }
    if !cols.iter().any(|c| c == "national_id_hash") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_hash TEXT", [])?;
    }
    if !cols.iter().any(|c| c == "national_id_masked") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_masked TEXT", [])?;
    }
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_residents_national_id_hash
         ON residents(national_id_hash) WHERE national_id_hash IS NOT NULL",
        [],
    )?;
    Ok(())
}

/// One-time automatic migration: encrypts any legacy plaintext `residents.national_id`
/// and plaintext `device_config` sync tokens at rest, then wipes plaintext columns.
pub fn migrate_legacy_plaintext_pii(conn: &Connection, cipher: &PiiCipher) -> AppResult<()> {
    let legacy_rows: Vec<(i64, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, national_id FROM residents
             WHERE national_id IS NOT NULL AND TRIM(national_id) <> ''",
        )?;
        let rows: Vec<(i64, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    for (id, raw_nid) in legacy_rows {
        let digits: String = raw_nid.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() == 13 {
            let protected = cipher.protect_national_id(&digits)?;
            conn.execute(
                "UPDATE residents
                 SET national_id_encrypted = ?1,
                     national_id_hash = ?2,
                     national_id_masked = ?3,
                     national_id = NULL
                 WHERE id = ?4",
                params![
                    protected.encrypted,
                    protected.blind_index,
                    protected.masked,
                    id
                ],
            )?;
        }
    }

    // Encrypt legacy plaintext sync tokens in device_config
    if let Ok((at, rt)) = conn.query_row(
        "SELECT access_token, refresh_token FROM device_config WHERE id = 1",
        [],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    ) {
        let new_at = if !at.is_empty() && !PiiCipher::is_encrypted(&at) {
            Some(cipher.encrypt_string(&at)?)
        } else {
            None
        };
        let new_rt = if !rt.is_empty() && !PiiCipher::is_encrypted(&rt) {
            Some(cipher.encrypt_string(&rt)?)
        } else {
            None
        };
        if new_at.is_some() || new_rt.is_some() {
            conn.execute(
                "UPDATE device_config SET access_token = ?1, refresh_token = ?2 WHERE id = 1",
                params![new_at.unwrap_or(at), new_rt.unwrap_or(rt)],
            )?;
        }
    }

    Ok(())
}

fn ensure_default_rows(conn: &Connection) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();

    conn.execute(
        "INSERT OR IGNORE INTO village_settings (id, uuid, updated_at) VALUES (1, ?1, ?2)",
        params![Uuid::now_v7().to_string(), now],
    )?;

    conn.execute(
        "INSERT OR IGNORE INTO device_config (id, mode, station_code, device_id) VALUES (1, 'offline', 'S1', ?1)",
        params![Uuid::now_v7().to_string()],
    )?;

    // Ensure 3 default system roles exist (NEVER seed any user or password!)
    let roles_seed: &[(&str, &str, &str, i64, Vec<&str>)] = &[
        (
            "super_admin",
            "ผู้ดูแลระบบสูงสุด",
            "สิทธิ์ครบทุกฟังก์ชันในระบบ รวมถึงจัดการผู้ใช้และสำรองข้อมูล",
            1,
            all_permission_keys(),
        ),
        (
            "village_head",
            "ผู้ใหญ่บ้าน / คณะกรรมการ",
            "ดูทะเบียนทั้งหมด ดูเลขบัตรเต็ม ออก/ยกเลิกหนังสือรับรอง และดูรายงาน",
            0,
            default_village_head_permissions(),
        ),
        (
            "registrar",
            "เจ้าหน้าที่ทะเบียน",
            "จัดการคุ้ม บ้านเลขที่ ประชากร ย้ายเข้า-ออก และออกใบทะเบียน/หนังสือรับรอง",
            0,
            default_registrar_permissions(),
        ),
    ];

    for (code, name, desc, is_super, perms) in roles_seed {
        let existing_id: Option<i64> = conn
            .query_row("SELECT id FROM roles WHERE code = ?1", params![code], |r| r.get(0))
            .ok();

        let role_id = if let Some(id) = existing_id {
            id
        } else {
            conn.execute(
                "INSERT INTO roles (uuid, code, name, description, is_system, is_super_admin, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)",
                params![Uuid::now_v7().to_string(), code, name, desc, is_super, now],
            )?;
            let id = conn.last_insert_rowid();
            for perm in perms {
                conn.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![id, perm],
                )?;
            }
            id
        };

        // Keep super_admin always synced with any newly added permissions
        if *is_super == 1 {
            for perm in perms {
                conn.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![role_id, perm],
                )?;
            }
        }
    }

    Ok(())
}
