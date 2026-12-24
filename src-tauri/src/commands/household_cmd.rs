use chrono::{Local, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::demographics::calculate_age_years;
use village_core::models::{HouseholdDto, MovementDto, ResidentDto};
use village_core::validation::{
    format_thai_national_id, mask_thai_national_id, require_trimmed, validate_enum,
};

use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

const ALLOWED_HOUSE_TYPES: &[&str] = &["owned", "rented", "official", "other"];

#[derive(Debug, Deserialize)]
pub struct HouseholdInput {
    pub house_no: String,
    pub zone_id: i64,
    pub house_type: String,
    pub address_detail: Option<String>,
    pub phone: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct HouseholdDetailDto {
    pub household: HouseholdDto,
    pub residents: Vec<ResidentDto>,
}

#[derive(Debug, Serialize)]
pub struct DashboardSummaryDto {
    pub active_zones: i64,
    pub active_households: i64,
    pub active_residents: i64,
    pub elderly_count: i64,
    pub certificates_this_month: i64,
    pub recent_movements: Vec<MovementDto>,
}

fn query_household_by_id(conn: &rusqlite::Connection, id: i64) -> AppResult<HouseholdDto> {
    conn.query_row(
        "SELECT h.id, h.uuid, h.household_code, h.house_no, h.zone_id, z.code, z.name,
                h.house_type, h.address_detail, h.phone, h.note, h.is_active,
                (SELECT r.id FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name) FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                (SELECT COUNT(*) FROM residents r WHERE r.household_id = h.id AND r.status = 'active'),
                h.created_at, h.updated_at
         FROM households h
         JOIN zones z ON z.id = h.zone_id
         WHERE h.id = ?1",
        params![id],
        |r| {
            Ok(HouseholdDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                household_code: r.get(2)?,
                house_no: r.get(3)?,
                zone_id: r.get(4)?,
                zone_code: r.get(5)?,
                zone_name: r.get(6)?,
                house_type: r.get(7)?,
                address_detail: r.get(8)?,
                phone: r.get(9)?,
                note: r.get(10)?,
                is_active: r.get::<_, i64>(11)? != 0,
                head_resident_id: r.get(12)?,
                head_full_name: r.get(13)?,
                active_resident_count: r.get(14)?,
                created_at: r.get(15)?,
                updated_at: r.get(16)?,
            })
        },
    )
    .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบ้านเลขที่ที่ระบุ".into()))
}

#[tauri::command]
pub fn list_households(
    state: State<'_, AppState>,
    zone_id: Option<i64>,
    active_only: Option<bool>,
) -> AppResult<Vec<HouseholdDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "households.view")?;

    let mut stmt = conn.prepare(
        "SELECT h.id, h.uuid, h.household_code, h.house_no, h.zone_id, z.code, z.name,
                h.house_type, h.address_detail, h.phone, h.note, h.is_active,
                (SELECT r.id FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name) FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                (SELECT COUNT(*) FROM residents r WHERE r.household_id = h.id AND r.status = 'active'),
                h.created_at, h.updated_at
         FROM households h
         JOIN zones z ON z.id = h.zone_id
         WHERE (?1 IS NULL OR h.zone_id = ?1)
           AND (?2 = 0 OR h.is_active = 1)
         ORDER BY h.is_active DESC, z.code ASC, h.house_no ASC",
    )?;

    let rows = stmt.query_map(
        params![zone_id, if active_only.unwrap_or(false) { 1 } else { 0 }],
        |r| {
            Ok(HouseholdDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                household_code: r.get(2)?,
                house_no: r.get(3)?,
                zone_id: r.get(4)?,
                zone_code: r.get(5)?,
                zone_name: r.get(6)?,
                house_type: r.get(7)?,
                address_detail: r.get(8)?,
                phone: r.get(9)?,
                note: r.get(10)?,
                is_active: r.get::<_, i64>(11)? != 0,
                head_resident_id: r.get(12)?,
                head_full_name: r.get(13)?,
                active_resident_count: r.get(14)?,
                created_at: r.get(15)?,
                updated_at: r.get(16)?,
            })
        },
    )?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn get_household_detail(state: State<'_, AppState>, id: i64) -> AppResult<HouseholdDetailDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "households.view")?;
    let can_view_nid = user.has_permission("residents.view_national_id");

    let household = query_household_by_id(&conn, id)?;
    let today = Local::now().date_naive();

    let mut stmt = conn.prepare(
        "SELECT r.id, r.uuid, r.resident_code, r.household_id, h.household_code, h.house_no,
                h.zone_id, z.name, r.title_name, r.first_name, r.last_name, r.national_id,
                r.gender, r.birth_date, r.relation_to_head, r.status, r.phone, r.occupation,
                r.vulnerability_flags, r.moved_in_date, r.moved_out_date, r.note,
                r.created_at, r.updated_at, r.national_id_encrypted, r.national_id_masked
         FROM residents r
         JOIN households h ON h.id = r.household_id
         JOIN zones z ON z.id = h.zone_id
         WHERE r.household_id = ?1
         ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END,
                  CASE r.relation_to_head WHEN 'head' THEN 0 WHEN 'spouse' THEN 1 ELSE 2 END,
                  r.first_name ASC",
    )?;

    let rows = stmt.query_map(params![id], |r| {
        let title: String = r.get(8)?;
        let first: String = r.get(9)?;
        let last: String = r.get(10)?;
        let nid: Option<String> = r.get(11)?;
        let nid_enc: Option<String> = r.get(24)?;
        let nid_masked: Option<String> = r.get(25)?;
        let birth_date: Option<String> = r.get(13)?;
        let flags_raw: String = r.get(18)?;
        let flags: Vec<String> = serde_json::from_str(&flags_raw).unwrap_or_default();
        let (nid_display, masked, has_nid) = if let Some(enc) = nid_enc.as_deref().filter(|s| !s.is_empty()) {
            if can_view_nid {
                match state.pii_cipher.reveal_national_id(enc) {
                    Ok(plain) => (format_thai_national_id(&plain), false, true),
                    Err(_) => (
                        nid_masked.unwrap_or_else(|| "x-xxxx-xxxxx-xx-x".to_string()),
                        true,
                        true,
                    ),
                }
            } else {
                (
                    nid_masked.unwrap_or_else(|| "x-xxxx-xxxxx-xx-x".to_string()),
                    true,
                    true,
                )
            }
        } else {
            match nid.as_deref() {
                Some(d) if !d.is_empty() => {
                    if can_view_nid {
                        (format_thai_national_id(d), false, true)
                    } else {
                        (mask_thai_national_id(d), true, true)
                    }
                }
                _ => ("-".to_string(), false, false),
            }
        };
        Ok(ResidentDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            resident_code: r.get(2)?,
            household_id: r.get(3)?,
            household_code: r.get(4)?,
            house_no: r.get(5)?,
            zone_id: r.get(6)?,
            zone_name: r.get(7)?,
            full_name: format!("{title}{first} {last}"),
            title_name: title,
            first_name: first,
            last_name: last,
            national_id_display: nid_display,
            national_id_masked: masked,
            has_national_id: has_nid,
            gender: r.get(12)?,
            age_years: calculate_age_years(birth_date.as_deref(), today),
            birth_date,
            relation_to_head: r.get(14)?,
            status: r.get(15)?,
            phone: r.get(16)?,
            occupation: r.get(17)?,
            vulnerability_flags: flags,
            moved_in_date: r.get(19)?,
            moved_out_date: r.get(20)?,
            note: r.get(21)?,
            created_at: r.get(22)?,
            updated_at: r.get(23)?,
        })
    })?;

    let mut residents = Vec::new();
    for row in rows {
        residents.push(row?);
    }

    Ok(HouseholdDetailDto {
        household,
        residents,
    })
}

#[tauri::command]
pub fn create_household(
    state: State<'_, AppState>,
    input: HouseholdInput,
) -> AppResult<HouseholdDto> {
    let house_no = require_trimmed(&input.house_no, "บ้านเลขที่")?;
    validate_enum(&input.house_type, ALLOWED_HOUSE_TYPES, "ประเภทที่อยู่อาศัย")?;
    let address_detail = input.address_detail.unwrap_or_default().trim().to_string();
    let phone = input.phone.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "households.create")?;
    let now = Utc::now().to_rfc3339();

    let id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_household",
        &user.username,
        |tx| {
            let zone_active: Option<i64> = tx
                .query_row(
                    "SELECT is_active FROM zones WHERE id = ?1",
                    params![input.zone_id],
                    |r| r.get(0),
                )
                .ok();
            if zone_active != Some(1) {
                return Err(AppError::Validation("กรุณาเลือกคุ้ม/โซนที่เปิดใช้งานอยู่".into()));
            }

            let dup: i64 = tx.query_row(
                "SELECT COUNT(*) FROM households WHERE house_no = ?1",
                params![house_no],
                |r| r.get(0),
            )?;
            if dup > 0 {
                return Err(AppError::Conflict(format!(
                    "บ้านเลขที่ {house_no} มีอยู่ในระบบแล้ว"
                )));
            }

            let hh_code = next_running_code(tx, "HH", false, 4)?;
            let uuid = Uuid::now_v7().to_string();

            tx.execute(
                "INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, address_detail, phone, note, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)",
                params![
                    uuid,
                    hh_code,
                    house_no,
                    input.zone_id,
                    input.house_type,
                    address_detail,
                    phone,
                    note,
                    now
                ],
            )?;
            let new_id = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "create",
                "household",
                &new_id.to_string(),
                None,
                Some(
                    &serde_json::json!({ "household_code": hh_code, "house_no": house_no })
                        .to_string(),
                ),
            )?;
            outbox::enqueue_household(tx, new_id, "create")?;
            Ok(new_id)
        },
    )?;
    state.sync_notify.notify_one();

    query_household_by_id(&conn, id)
}

#[tauri::command]
pub fn update_household(
    state: State<'_, AppState>,
    id: i64,
    input: HouseholdInput,
) -> AppResult<HouseholdDto> {
    let house_no = require_trimmed(&input.house_no, "บ้านเลขที่")?;
    validate_enum(&input.house_type, ALLOWED_HOUSE_TYPES, "ประเภทที่อยู่อาศัย")?;
    let address_detail = input.address_detail.unwrap_or_default().trim().to_string();
    let phone = input.phone.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "households.edit")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_household",
        &user.username,
        |tx| {
            let before_no: String = tx
                .query_row(
                    "SELECT house_no FROM households WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบ้านเลขที่ที่ต้องการแก้ไข".into()))?;

            let dup: i64 = tx.query_row(
                "SELECT COUNT(*) FROM households WHERE house_no = ?1 AND id <> ?2",
                params![house_no, id],
                |r| r.get(0),
            )?;
            if dup > 0 {
                return Err(AppError::Conflict(format!(
                    "บ้านเลขที่ {house_no} มีอยู่ในระบบแล้ว"
                )));
            }

            tx.execute(
                "UPDATE households
                 SET house_no = ?1, zone_id = ?2, house_type = ?3, address_detail = ?4,
                     phone = ?5, note = ?6, version = version + 1, updated_at = ?7
                 WHERE id = ?8",
                params![
                    house_no,
                    input.zone_id,
                    input.house_type,
                    address_detail,
                    phone,
                    note,
                    now,
                    id
                ],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "update",
                "household",
                &id.to_string(),
                Some(&serde_json::json!({ "house_no": before_no }).to_string()),
                Some(&serde_json::json!({ "house_no": house_no }).to_string()),
            )?;
            outbox::enqueue_household(tx, id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    query_household_by_id(&conn, id)
}

#[tauri::command]
pub fn toggle_household_active(
    state: State<'_, AppState>,
    id: i64,
    is_active: bool,
) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "households.deactivate")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_household_active",
        &user.username,
        |tx| {
            if !is_active {
                let active_res: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM residents WHERE household_id = ?1 AND status = 'active'",
                    params![id],
                    |r| r.get(0),
                )?;
                if active_res > 0 {
                    return Err(AppError::InvalidOperation(format!(
                        "ไม่สามารถปิดใช้งานบ้านเลขที่นี้ได้ เนื่องจากยังมีประชากรอาศัยอยู่ {active_res} คน"
                    )));
                }
            }
            let affected = tx.execute(
                "UPDATE households SET is_active = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![if is_active { 1 } else { 0 }, now, id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบข้อมูลบ้านเลขที่ที่ระบุ".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                if is_active { "activate" } else { "deactivate" },
                "household",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "is_active": is_active }).to_string()),
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn get_dashboard_summary(state: State<'_, AppState>) -> AppResult<DashboardSummaryDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "dashboard.view")?;

    let active_zones: i64 =
        conn.query_row("SELECT COUNT(*) FROM zones WHERE is_active = 1", [], |r| r.get(0))?;
    let active_households: i64 = conn.query_row(
        "SELECT COUNT(*) FROM households WHERE is_active = 1",
        [],
        |r| r.get(0),
    )?;
    let active_residents: i64 = conn.query_row(
        "SELECT COUNT(*) FROM residents WHERE status = 'active'",
        [],
        |r| r.get(0),
    )?;

    let today = Local::now().date_naive();
    let mut elderly_count = 0_i64;
    {
        let mut stmt = conn
            .prepare("SELECT birth_date FROM residents WHERE status = 'active' AND birth_date IS NOT NULL")?;
        let rows = stmt.query_map([], |r| r.get::<_, Option<String>>(0))?;
        for row in rows {
            if let Some(age) = calculate_age_years(row?.as_deref(), today) {
                if age >= 60 {
                    elderly_count += 1;
                }
            }
        }
    }

    let month_prefix = Local::now().format("%Y-%m").to_string();
    let certificates_this_month: i64 = conn.query_row(
        "SELECT COUNT(*) FROM certificates WHERE status = 'issued' AND issued_date LIKE ?1",
        params![format!("{month_prefix}%")],
        |r| r.get(0),
    )?;

    let mut recent_movements = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, uuid, resident_id, resident_name_snapshot, movement_type,
                    from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                    effective_date, reason, recorded_by, created_at
             FROM resident_movements
             ORDER BY created_at DESC
             LIMIT 10",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(MovementDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                resident_id: r.get(2)?,
                resident_name_snapshot: r.get(3)?,
                movement_type: r.get(4)?,
                from_household_id: r.get(5)?,
                from_house_no_snapshot: r.get(6)?,
                to_household_id: r.get(7)?,
                to_house_no_snapshot: r.get(8)?,
                effective_date: r.get(9)?,
                reason: r.get(10)?,
                recorded_by: r.get(11)?,
                created_at: r.get(12)?,
            })
        })?;
        for row in rows {
            recent_movements.push(row?);
        }
    }

    Ok(DashboardSummaryDto {
        active_zones,
        active_households,
        active_residents,
        elderly_count,
        certificates_this_month,
        recent_movements,
    })
}
