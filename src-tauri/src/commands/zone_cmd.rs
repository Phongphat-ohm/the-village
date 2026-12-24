use chrono::Utc;
use rusqlite::params;
use serde::Deserialize;
use tauri::State;
use uuid::Uuid;
use village_core::models::ZoneDto;
use village_core::validation::{normalize_upper_code, require_trimmed};

use crate::db::{outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct ZoneInput {
    pub code: String,
    pub name: String,
    pub leader_name: Option<String>,
    pub description: Option<String>,
}

#[tauri::command]
pub fn list_zones(state: State<'_, AppState>, active_only: Option<bool>) -> AppResult<Vec<ZoneDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "zones.view")?;

    let sql = if active_only.unwrap_or(false) {
        "SELECT z.id, z.uuid, z.code, z.name, z.leader_name, z.description, z.is_active,
                (SELECT COUNT(*) FROM households h WHERE h.zone_id = z.id AND h.is_active = 1) AS hh_cnt,
                (SELECT COUNT(*) FROM residents r JOIN households h ON h.id = r.household_id WHERE h.zone_id = z.id AND r.status = 'active') AS res_cnt,
                z.created_at, z.updated_at
         FROM zones z
         WHERE z.is_active = 1
         ORDER BY z.code ASC"
    } else {
        "SELECT z.id, z.uuid, z.code, z.name, z.leader_name, z.description, z.is_active,
                (SELECT COUNT(*) FROM households h WHERE h.zone_id = z.id AND h.is_active = 1) AS hh_cnt,
                (SELECT COUNT(*) FROM residents r JOIN households h ON h.id = r.household_id WHERE h.zone_id = z.id AND r.status = 'active') AS res_cnt,
                z.created_at, z.updated_at
         FROM zones z
         ORDER BY z.is_active DESC, z.code ASC"
    };

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(ZoneDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            code: r.get(2)?,
            name: r.get(3)?,
            leader_name: r.get(4)?,
            description: r.get(5)?,
            is_active: r.get::<_, i64>(6)? != 0,
            household_count: r.get(7)?,
            resident_count: r.get(8)?,
            created_at: r.get(9)?,
            updated_at: r.get(10)?,
        })
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn create_zone(state: State<'_, AppState>, input: ZoneInput) -> AppResult<ZoneDto> {
    let code = normalize_upper_code(&input.code, "รหัสคุ้ม")?;
    let name = require_trimmed(&input.name, "ชื่อคุ้ม/โซน")?;
    let leader_name = input.leader_name.unwrap_or_default().trim().to_string();
    let description = input.description.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "zones.manage")?;

    let now = Utc::now().to_rfc3339();
    let uuid = Uuid::now_v7().to_string();

    let id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_zone",
        &user.username,
        |tx| {
            let dup: i64 = tx.query_row(
                "SELECT COUNT(*) FROM zones WHERE code = ?1",
                params![code],
                |r| r.get(0),
            )?;
            if dup > 0 {
                return Err(AppError::Conflict(format!("รหัสคุ้ม {code} มีอยู่ในระบบแล้ว")));
            }

            tx.execute(
                "INSERT INTO zones (uuid, code, name, leader_name, description, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
                params![uuid, code, name, leader_name, description, now],
            )?;
            let new_id = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "create",
                "zone",
                &new_id.to_string(),
                None,
                Some(&serde_json::json!({ "code": code, "name": name }).to_string()),
            )?;
            outbox::enqueue_zone(tx, new_id, "create")?;
            Ok(new_id)
        },
    )?;
    state.sync_notify.notify_one();

    Ok(ZoneDto {
        id,
        uuid,
        code,
        name,
        leader_name,
        description,
        is_active: true,
        household_count: 0,
        resident_count: 0,
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
pub fn update_zone(state: State<'_, AppState>, id: i64, input: ZoneInput) -> AppResult<ZoneDto> {
    let code = normalize_upper_code(&input.code, "รหัสคุ้ม")?;
    let name = require_trimmed(&input.name, "ชื่อคุ้ม/โซน")?;
    let leader_name = input.leader_name.unwrap_or_default().trim().to_string();
    let description = input.description.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "zones.manage")?;

    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_zone",
        &user.username,
        |tx| {
            let before: (String, String) = tx
                .query_row(
                    "SELECT code, name FROM zones WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลคุ้มที่ต้องการแก้ไข".into()))?;

            let dup: i64 = tx.query_row(
                "SELECT COUNT(*) FROM zones WHERE code = ?1 AND id <> ?2",
                params![code, id],
                |r| r.get(0),
            )?;
            if dup > 0 {
                return Err(AppError::Conflict(format!("รหัสคุ้ม {code} มีอยู่ในระบบแล้ว")));
            }

            tx.execute(
                "UPDATE zones
                 SET code = ?1, name = ?2, leader_name = ?3, description = ?4,
                     version = version + 1, updated_at = ?5
                 WHERE id = ?6",
                params![code, name, leader_name, description, now, id],
            )?;

            write_audit_log(
                tx,
                &user.username,
                "update",
                "zone",
                &id.to_string(),
                Some(&serde_json::json!({ "code": before.0, "name": before.1 }).to_string()),
                Some(&serde_json::json!({ "code": code, "name": name }).to_string()),
            )?;
            outbox::enqueue_zone(tx, id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    conn.query_row(
        "SELECT z.id, z.uuid, z.code, z.name, z.leader_name, z.description, z.is_active,
                (SELECT COUNT(*) FROM households h WHERE h.zone_id = z.id AND h.is_active = 1),
                (SELECT COUNT(*) FROM residents r JOIN households h ON h.id = r.household_id WHERE h.zone_id = z.id AND r.status = 'active'),
                z.created_at, z.updated_at
         FROM zones z WHERE z.id = ?1",
        params![id],
        |r| {
            Ok(ZoneDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                name: r.get(3)?,
                leader_name: r.get(4)?,
                description: r.get(5)?,
                is_active: r.get::<_, i64>(6)? != 0,
                household_count: r.get(7)?,
                resident_count: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        },
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn toggle_zone_active(state: State<'_, AppState>, id: i64, is_active: bool) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "zones.manage")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_zone_active",
        &user.username,
        |tx| {
            if !is_active {
                let active_hh: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM households WHERE zone_id = ?1 AND is_active = 1",
                    params![id],
                    |r| r.get(0),
                )?;
                if active_hh > 0 {
                    return Err(AppError::InvalidOperation(format!(
                        "ไม่สามารถปิดใช้งานคุ้มนี้ได้ เนื่องจากยังมีบ้านเลขที่ใช้งานอยู่ {active_hh} หลัง"
                    )));
                }
            }
            let affected = tx.execute(
                "UPDATE zones SET is_active = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![if is_active { 1 } else { 0 }, now, id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบข้อมูลคุ้มที่ระบุ".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                if is_active { "activate" } else { "deactivate" },
                "zone",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "is_active": is_active }).to_string()),
            )?;
            Ok(())
        },
    )
}
