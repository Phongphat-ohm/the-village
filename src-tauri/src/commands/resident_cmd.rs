use chrono::{Local, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::Deserialize;
use tauri::State;
use uuid::Uuid;
use village_core::crypto::PiiCipher;
use village_core::demographics::calculate_age_years;
use village_core::models::{MovementDto, ResidentDto};
use village_core::validation::{
    format_thai_national_id, mask_thai_national_id, normalize_optional, require_trimmed,
    validate_enum, validate_iso_date, validate_optional_thai_national_id,
};

use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

const ALLOWED_GENDERS: &[&str] = &["male", "female", "other"];
const ALLOWED_RELATIONS: &[&str] = &["head", "spouse", "child", "parent", "relative", "other"];
const ALLOWED_MOVEMENTS: &[&str] = &[
    "move_in",
    "move_out",
    "transfer_house",
    "change_head",
    "deceased",
    "status_change",
];

#[derive(Debug, Deserialize)]
pub struct ResidentInput {
    pub household_id: i64,
    pub title_name: String,
    pub first_name: String,
    pub last_name: String,
    pub national_id: Option<String>,
    pub update_national_id: Option<bool>,
    pub gender: String,
    pub birth_date: Option<String>,
    pub relation_to_head: String,
    pub phone: Option<String>,
    pub occupation: Option<String>,
    pub vulnerability_flags: Option<Vec<String>>,
    pub moved_in_date: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ResidentMovementInput {
    pub resident_id: i64,
    pub movement_type: String,
    pub to_household_id: Option<i64>,
    pub effective_date: String,
    pub reason: String,
}

fn resolve_national_id_display(
    cipher: &PiiCipher,
    legacy_plain: Option<&str>,
    encrypted: Option<&str>,
    masked_col: Option<&str>,
    can_view_nid: bool,
) -> (String, bool, bool) {
    if let Some(enc) = encrypted.filter(|s| !s.is_empty()) {
        if can_view_nid {
            if let Ok(plain) = cipher.reveal_national_id(enc) {
                return (format_thai_national_id(&plain), false, true);
            }
        }
        let m = masked_col
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| "x-xxxx-xxxxx-xx-x".to_string());
        return (m, true, true);
    }
    if let Some(d) = legacy_plain.filter(|s| !s.is_empty()) {
        if can_view_nid {
            return (format_thai_national_id(d), false, true);
        } else {
            return (mask_thai_national_id(d), true, true);
        }
    }
    ("-".to_string(), false, false)
}

fn map_resident_row(
    r: &rusqlite::Row<'_>,
    cipher: &PiiCipher,
    can_view_nid: bool,
    today: chrono::NaiveDate,
) -> rusqlite::Result<ResidentDto> {
    let title: String = r.get(8)?;
    let first: String = r.get(9)?;
    let last: String = r.get(10)?;
    let nid: Option<String> = r.get(11)?;
    let nid_enc: Option<String> = r.get(24)?;
    let nid_masked: Option<String> = r.get(25)?;
    let birth_date: Option<String> = r.get(13)?;
    let flags_raw: String = r.get(18)?;
    let flags: Vec<String> = serde_json::from_str(&flags_raw).unwrap_or_default();

    let (nid_display, masked, has_nid) = resolve_national_id_display(
        cipher,
        nid.as_deref(),
        nid_enc.as_deref(),
        nid_masked.as_deref(),
        can_view_nid,
    );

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
}

fn query_resident_by_id(
    conn: &Connection,
    cipher: &PiiCipher,
    id: i64,
    can_view_nid: bool,
) -> AppResult<ResidentDto> {
    let today = Local::now().date_naive();
    conn.query_row(
        "SELECT r.id, r.uuid, r.resident_code, r.household_id, h.household_code, h.house_no,
                h.zone_id, z.name, r.title_name, r.first_name, r.last_name, r.national_id,
                r.gender, r.birth_date, r.relation_to_head, r.status, r.phone, r.occupation,
                r.vulnerability_flags, r.moved_in_date, r.moved_out_date, r.note,
                r.created_at, r.updated_at, r.national_id_encrypted, r.national_id_masked
         FROM residents r
         JOIN households h ON h.id = r.household_id
         JOIN zones z ON z.id = h.zone_id
         WHERE r.id = ?1",
        params![id],
        |r| map_resident_row(r, cipher, can_view_nid, today),
    )
    .map_err(|_| AppError::NotFound("ไม่พบข้อมูลประชากรที่ระบุ".into()))
}

fn demote_existing_head_if_needed(
    tx: &Transaction<'_>,
    household_id: i64,
    exclude_resident_id: Option<i64>,
    house_no: &str,
    effective_date: &str,
    reason: &str,
    username: &str,
    now: &str,
) -> AppResult<()> {
    let prev_head: Option<(i64, String)> = tx
        .query_row(
            "SELECT id, (title_name || first_name || ' ' || last_name)
             FROM residents
             WHERE household_id = ?1 AND relation_to_head = 'head' AND status = 'active'
               AND (?2 IS NULL OR id <> ?2)
             LIMIT 1",
            params![household_id, exclude_resident_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();

    if let Some((prev_id, prev_name)) = prev_head {
        tx.execute(
            "UPDATE residents SET relation_to_head = 'relative', version = version + 1, updated_at = ?1 WHERE id = ?2",
            params![now, prev_id],
        )?;
        tx.execute(
            "INSERT INTO resident_movements (
                uuid, resident_id, resident_name_snapshot, movement_type,
                from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                effective_date, reason, recorded_by, created_at
             ) VALUES (?1, ?2, ?3, 'change_head', ?4, ?5, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                Uuid::now_v7().to_string(),
                prev_id,
                prev_name,
                household_id,
                house_no,
                effective_date,
                reason,
                username,
                now
            ],
        )?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_residents(
    state: State<'_, AppState>,
    household_id: Option<i64>,
    zone_id: Option<i64>,
    status: Option<String>,
) -> AppResult<Vec<ResidentDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _user = require_permission(&state, &conn, "residents.view")?;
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
         WHERE (?1 IS NULL OR r.household_id = ?1)
           AND (?2 IS NULL OR h.zone_id = ?2)
           AND (?3 IS NULL OR r.status = ?3)
         ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END,
                  h.house_no ASC,
                  CASE r.relation_to_head WHEN 'head' THEN 0 ELSE 1 END,
                  r.first_name ASC",
    )?;

    let status_param = status.filter(|s| !s.is_empty() && s != "all");
    // PDPA: Bulk list endpoints ALWAYS return masked National IDs.
    // Unmasked values must be requested on-demand via `reveal_resident_national_id`.
    let rows = stmt.query_map(params![household_id, zone_id, status_param], |r| {
        map_resident_row(r, &state.pii_cipher, false, today)
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

fn reveal_national_id_in_tx(
    tx: &Transaction<'_>,
    cipher: &PiiCipher,
    resident_id: i64,
    username: &str,
) -> AppResult<String> {
    let (resident_code, legacy_plain, encrypted): (String, Option<String>, Option<String>) = tx
        .query_row(
            "SELECT resident_code, national_id, national_id_encrypted FROM residents WHERE id = ?1",
            params![resident_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| AppError::NotFound("ไม่พบข้อมูลประชากรที่ระบุ".into()))?;

    let formatted = if let Some(enc) = encrypted.as_deref().filter(|s| !s.is_empty()) {
        let plain = cipher.reveal_national_id(enc)?;
        format_thai_national_id(&plain)
    } else if let Some(plain) = legacy_plain.as_deref().filter(|s| !s.is_empty()) {
        format_thai_national_id(plain)
    } else {
        return Err(AppError::NotFound(
            "ลูกบ้านรายนี้ยังไม่มีข้อมูลเลขบัตรประชาชน".into(),
        ));
    };

    let audit_meta = serde_json::json!({
        "resident_code": resident_code,
        "field": "national_id",
        "action": "on_demand_reveal"
    })
    .to_string();
    write_audit_log(
        tx,
        username,
        "PII_REVEAL",
        "resident",
        &resident_id.to_string(),
        None,
        Some(&audit_meta),
    )?;

    Ok(formatted)
}

#[tauri::command]
pub fn reveal_resident_national_id(
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<String> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "residents.view_national_id")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "reveal_resident_national_id",
        &user.username,
        |tx| reveal_national_id_in_tx(tx, &state.pii_cipher, id, &user.username),
    )
}

#[tauri::command]
pub fn create_resident(
    state: State<'_, AppState>,
    input: ResidentInput,
) -> AppResult<ResidentDto> {
    let title_name = require_trimmed(&input.title_name, "คำนำหน้าชื่อ")?;
    let first_name = require_trimmed(&input.first_name, "ชื่อ")?;
    let last_name = require_trimmed(&input.last_name, "นามสกุล")?;
    validate_enum(&input.gender, ALLOWED_GENDERS, "เพศ")?;
    validate_enum(&input.relation_to_head, ALLOWED_RELATIONS, "ความสัมพันธ์ในครัวเรือน")?;
    let national_id = validate_optional_thai_national_id(input.national_id.as_deref())?;

    let birth_date = match normalize_optional(input.birth_date.as_deref()) {
        Some(d) => Some(validate_iso_date(&d, "วันเกิด")?),
        None => None,
    };
    let moved_in_date = match normalize_optional(input.moved_in_date.as_deref()) {
        Some(d) => validate_iso_date(&d, "วันที่ย้ายเข้า")?,
        None => Local::now().format("%Y-%m-%d").to_string(),
    };
    let phone = input.phone.unwrap_or_default().trim().to_string();
    let occupation = input.occupation.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();
    let flags_json = serde_json::to_string(&input.vulnerability_flags.unwrap_or_default())
        .unwrap_or_else(|_| "[]".into());

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "residents.create")?;
    let can_view_nid = user.has_permission("residents.view_national_id");
    let now = Utc::now().to_rfc3339();
    let full_name = format!("{title_name}{first_name} {last_name}");

    let new_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_resident",
        &user.username,
        |tx| {
            let (house_no, hh_active): (String, i64) = tx
                .query_row(
                    "SELECT house_no, is_active FROM households WHERE id = ?1",
                    params![input.household_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบ้านเลขที่ที่เลือก".into()))?;
            if hh_active == 0 {
                return Err(AppError::Validation(
                    "ไม่สามารถเพิ่มประชากรเข้าบ้านเลขที่ที่ปิดใช้งานแล้วได้".into(),
                ));
            }

            let protected_nid = match national_id.as_deref() {
                Some(nid) => Some(state.pii_cipher.protect_national_id(nid)?),
                None => None,
            };

            if let Some(ref p_nid) = protected_nid {
                let dup: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM residents WHERE national_id_hash = ?1",
                    params![p_nid.blind_index],
                    |r| r.get(0),
                )?;
                if dup > 0 {
                    return Err(AppError::Conflict(
                        "เลขประจำตัวประชาชนนี้มีอยู่ในระบบแล้ว".into(),
                    ));
                }
            }

            if input.relation_to_head == "head" {
                demote_existing_head_if_needed(
                    tx,
                    input.household_id,
                    None,
                    &house_no,
                    &moved_in_date,
                    "เปลี่ยนเจ้าบ้านจากการลงทะเบียนสมาชิกใหม่",
                    &user.username,
                    &now,
                )?;
            }

            let res_code = next_running_code(tx, "RES", false, 6)?;
            let uuid = Uuid::now_v7().to_string();

            tx.execute(
                "INSERT INTO residents (
                    uuid, resident_code, household_id, title_name, first_name, last_name,
                    national_id, national_id_encrypted, national_id_hash, national_id_masked,
                    gender, birth_date, relation_to_head, status,
                    phone, occupation, vulnerability_flags, moved_in_date, note,
                    created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9, ?10, ?11, ?12, 'active', ?13, ?14, ?15, ?16, ?17, ?18, ?18)",
                params![
                    uuid,
                    res_code,
                    input.household_id,
                    title_name,
                    first_name,
                    last_name,
                    protected_nid.as_ref().map(|p| p.encrypted.as_str()),
                    protected_nid.as_ref().map(|p| p.blind_index.as_str()),
                    protected_nid.as_ref().map(|p| p.masked.as_str()),
                    input.gender,
                    birth_date,
                    input.relation_to_head,
                    phone,
                    occupation,
                    flags_json,
                    moved_in_date,
                    note,
                    now
                ],
            )?;
            let rid = tx.last_insert_rowid();

            // Append initial move_in movement log
            tx.execute(
                "INSERT INTO resident_movements (
                    uuid, resident_id, resident_name_snapshot, movement_type,
                    from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                    effective_date, reason, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, 'move_in', NULL, NULL, ?4, ?5, ?6, 'ลงทะเบียนเข้าครัวเรือน', ?7, ?8)",
                params![
                    Uuid::now_v7().to_string(),
                    rid,
                    full_name,
                    input.household_id,
                    house_no,
                    moved_in_date,
                    user.username,
                    now
                ],
            )?;
            let mv_id = tx.last_insert_rowid();

            write_audit_log(
                tx,
                &user.username,
                "create",
                "resident",
                &rid.to_string(),
                None,
                Some(&serde_json::json!({ "resident_code": res_code, "full_name": full_name, "house_no": house_no }).to_string()),
            )?;
            outbox::enqueue_resident(tx, rid, "create")?;
            outbox::enqueue_movement(tx, mv_id)?;
            Ok(rid)
        },
    )?;
    state.sync_notify.notify_one();

    query_resident_by_id(&conn, &state.pii_cipher, new_id, can_view_nid)
}

#[tauri::command]
pub fn update_resident(
    state: State<'_, AppState>,
    id: i64,
    input: ResidentInput,
) -> AppResult<ResidentDto> {
    let title_name = require_trimmed(&input.title_name, "คำนำหน้าชื่อ")?;
    let first_name = require_trimmed(&input.first_name, "ชื่อ")?;
    let last_name = require_trimmed(&input.last_name, "นามสกุล")?;
    validate_enum(&input.gender, ALLOWED_GENDERS, "เพศ")?;
    validate_enum(&input.relation_to_head, ALLOWED_RELATIONS, "ความสัมพันธ์ในครัวเรือน")?;

    let birth_date = match normalize_optional(input.birth_date.as_deref()) {
        Some(d) => Some(validate_iso_date(&d, "วันเกิด")?),
        None => None,
    };
    let phone = input.phone.unwrap_or_default().trim().to_string();
    let occupation = input.occupation.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();
    let flags_json = serde_json::to_string(&input.vulnerability_flags.unwrap_or_default())
        .unwrap_or_else(|_| "[]".into());

    let should_update_nid = input.update_national_id.unwrap_or(false);
    let validated_nid = if should_update_nid {
        validate_optional_thai_national_id(input.national_id.as_deref())?
    } else {
        None
    };

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "residents.edit")?;
    let can_view_nid = user.has_permission("residents.view_national_id");
    let now = Utc::now().to_rfc3339();
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let full_name = format!("{title_name}{first_name} {last_name}");

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_resident",
        &user.username,
        |tx| {
            let (cur_hh_id, cur_status, cur_rel, cur_nid_enc, cur_nid_hash, cur_nid_masked): (
                i64,
                String,
                String,
                Option<String>,
                Option<String>,
                Option<String>,
            ) = tx
                .query_row(
                    "SELECT household_id, status, relation_to_head, national_id_encrypted, national_id_hash, national_id_masked
                     FROM residents WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลประชากรที่ต้องการแก้ไข".into()))?;

            let (final_enc, final_hash, final_masked) = if should_update_nid {
                match validated_nid.as_deref() {
                    Some(nid) => {
                        let p_nid = state.pii_cipher.protect_national_id(nid)?;
                        let dup: i64 = tx.query_row(
                            "SELECT COUNT(*) FROM residents WHERE national_id_hash = ?1 AND id <> ?2",
                            params![p_nid.blind_index, id],
                            |r| r.get(0),
                        )?;
                        if dup > 0 {
                            return Err(AppError::Conflict(
                                "เลขประจำตัวประชาชนนี้มีอยู่ในระบบแล้ว".into(),
                            ));
                        }
                        (
                            Some(p_nid.encrypted),
                            Some(p_nid.blind_index),
                            Some(p_nid.masked),
                        )
                    }
                    None => (None, None, None),
                }
            } else {
                (cur_nid_enc, cur_nid_hash, cur_nid_masked)
            };

            if cur_status == "active" && input.relation_to_head == "head" && cur_rel != "head" {
                let house_no: String = tx.query_row(
                    "SELECT house_no FROM households WHERE id = ?1",
                    params![cur_hh_id],
                    |r| r.get(0),
                )?;
                demote_existing_head_if_needed(
                    tx,
                    cur_hh_id,
                    Some(id),
                    &house_no,
                    &today_iso,
                    "เปลี่ยนเจ้าบ้านจากการแก้ไขข้อมูลประชากร",
                    &user.username,
                    &now,
                )?;
            }

            tx.execute(
                "UPDATE residents
                 SET title_name = ?1, first_name = ?2, last_name = ?3,
                     national_id = NULL, national_id_encrypted = ?4, national_id_hash = ?5, national_id_masked = ?6,
                     gender = ?7, birth_date = ?8, relation_to_head = ?9, phone = ?10,
                     occupation = ?11, vulnerability_flags = ?12, note = ?13,
                     version = version + 1, updated_at = ?14
                 WHERE id = ?15",
                params![
                    title_name,
                    first_name,
                    last_name,
                    final_enc,
                    final_hash,
                    final_masked,
                    input.gender,
                    birth_date,
                    input.relation_to_head,
                    phone,
                    occupation,
                    flags_json,
                    note,
                    now,
                    id
                ],
            )?;

            write_audit_log(
                tx,
                &user.username,
                "update",
                "resident",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "full_name": full_name }).to_string()),
            )?;
            outbox::enqueue_resident(tx, id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    query_resident_by_id(&conn, &state.pii_cipher, id, can_view_nid)
}

#[tauri::command]
pub fn record_resident_movement(
    state: State<'_, AppState>,
    input: ResidentMovementInput,
) -> AppResult<ResidentDto> {
    validate_enum(&input.movement_type, ALLOWED_MOVEMENTS, "ประเภทการเคลื่อนไหว")?;
    let effective_date = validate_iso_date(&input.effective_date, "วันที่มีผล")?;
    let reason = require_trimmed(&input.reason, "เหตุผล")?;

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "residents.move")?;
    let can_view_nid = user.has_permission("residents.view_national_id");
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_resident_movement",
        &user.username,
        |tx| {
            let (from_hh_id, from_house_no, full_name, cur_status): (i64, String, String, String) = tx
                .query_row(
                    "SELECT r.household_id, h.house_no, (r.title_name || r.first_name || ' ' || r.last_name), r.status
                     FROM residents r
                     JOIN households h ON h.id = r.household_id
                     WHERE r.id = ?1",
                    params![input.resident_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลประชากรที่ระบุ".into()))?;

            let mut to_hh_id: Option<i64> = Some(from_hh_id);
            let mut to_house_no: Option<String> = Some(from_house_no.clone());

            match input.movement_type.as_str() {
                "transfer_house" => {
                    let target_id = input.to_household_id.ok_or_else(|| {
                        AppError::Validation("กรุณาเลือกบ้านเลขที่ปลายทาง".into())
                    })?;
                    if target_id == from_hh_id {
                        return Err(AppError::Validation(
                            "บ้านเลขที่ปลายทางต้องไม่ซ้ำกับบ้านเลขที่ปัจจุบัน".into(),
                        ));
                    }
                    let (target_no, active): (String, i64) = tx
                        .query_row(
                            "SELECT house_no, is_active FROM households WHERE id = ?1",
                            params![target_id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .map_err(|_| AppError::NotFound("ไม่พบบ้านเลขที่ปลายทาง".into()))?;
                    if active == 0 {
                        return Err(AppError::Validation(
                            "ไม่สามารถย้ายเข้าบ้านเลขที่ที่ปิดใช้งานได้".into(),
                        ));
                    }
                    tx.execute(
                        "UPDATE residents SET household_id = ?1, relation_to_head = CASE WHEN relation_to_head = 'head' THEN 'relative' ELSE relation_to_head END, status = 'active', moved_out_date = NULL, version = version + 1, updated_at = ?2 WHERE id = ?3",
                        params![target_id, now, input.resident_id],
                    )?;
                    to_hh_id = Some(target_id);
                    to_house_no = Some(target_no);
                }
                "move_out" => {
                    tx.execute(
                        "UPDATE residents SET status = 'moved_out', moved_out_date = ?1, relation_to_head = CASE WHEN relation_to_head = 'head' THEN 'relative' ELSE relation_to_head END, version = version + 1, updated_at = ?2 WHERE id = ?3",
                        params![effective_date, now, input.resident_id],
                    )?;
                    to_hh_id = None;
                    to_house_no = None;
                }
                "deceased" => {
                    tx.execute(
                        "UPDATE residents SET status = 'deceased', moved_out_date = ?1, relation_to_head = CASE WHEN relation_to_head = 'head' THEN 'relative' ELSE relation_to_head END, version = version + 1, updated_at = ?2 WHERE id = ?3",
                        params![effective_date, now, input.resident_id],
                    )?;
                    to_hh_id = None;
                    to_house_no = None;
                }
                "change_head" => {
                    if cur_status != "active" {
                        return Err(AppError::Validation(
                            "ไม่สามารถตั้งผู้ที่ย้ายออกหรือเสียชีวิตเป็นเจ้าบ้านได้".into(),
                        ));
                    }
                    demote_existing_head_if_needed(
                        tx,
                        from_hh_id,
                        Some(input.resident_id),
                        &from_house_no,
                        &effective_date,
                        &reason,
                        &user.username,
                        &now,
                    )?;
                    tx.execute(
                        "UPDATE residents SET relation_to_head = 'head', version = version + 1, updated_at = ?1 WHERE id = ?2",
                        params![now, input.resident_id],
                    )?;
                }
                "move_in" | "status_change" => {
                    let target_id = input.to_household_id.unwrap_or(from_hh_id);
                    let target_no: String = tx.query_row(
                        "SELECT house_no FROM households WHERE id = ?1",
                        params![target_id],
                        |r| r.get(0),
                    )?;
                    tx.execute(
                        "UPDATE residents SET household_id = ?1, status = 'active', moved_in_date = ?2, moved_out_date = NULL, version = version + 1, updated_at = ?3 WHERE id = ?4",
                        params![target_id, effective_date, now, input.resident_id],
                    )?;
                    to_hh_id = Some(target_id);
                    to_house_no = Some(target_no);
                }
                _ => {}
            }

            tx.execute(
                "INSERT INTO resident_movements (
                    uuid, resident_id, resident_name_snapshot, movement_type,
                    from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                    effective_date, reason, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    Uuid::now_v7().to_string(),
                    input.resident_id,
                    full_name,
                    input.movement_type,
                    Some(from_hh_id),
                    Some(from_house_no.clone()),
                    to_hh_id,
                    to_house_no,
                    effective_date,
                    reason,
                    user.username,
                    now
                ],
            )?;
            let mv_id = tx.last_insert_rowid();

            write_audit_log(
                tx,
                &user.username,
                &input.movement_type,
                "resident",
                &input.resident_id.to_string(),
                Some(&serde_json::json!({ "status": cur_status, "house_no": from_house_no }).to_string()),
                Some(&serde_json::json!({ "movement_type": input.movement_type, "reason": reason }).to_string()),
            )?;
            outbox::enqueue_resident(tx, input.resident_id, "update")?;
            outbox::enqueue_movement(tx, mv_id)?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    query_resident_by_id(&conn, &state.pii_cipher, input.resident_id, can_view_nid)
}

#[tauri::command]
pub fn list_resident_movements(
    state: State<'_, AppState>,
    movement_type: Option<String>,
    date_from: Option<String>,
    date_to: Option<String>,
) -> AppResult<Vec<MovementDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "movements.view")?;

    let mtype = movement_type.filter(|s| !s.is_empty() && s != "all");
    let dfrom = date_from.filter(|s| !s.is_empty());
    let dto = date_to.filter(|s| !s.is_empty());

    let mut stmt = conn.prepare(
        "SELECT id, uuid, resident_id, resident_name_snapshot, movement_type,
                from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                effective_date, reason, recorded_by, created_at
         FROM resident_movements
         WHERE (?1 IS NULL OR movement_type = ?1)
           AND (?2 IS NULL OR effective_date >= ?2)
           AND (?3 IS NULL OR effective_date <= ?3)
         ORDER BY effective_date DESC, id DESC
         LIMIT 500",
    )?;

    let rows = stmt.query_map(params![mtype, dfrom, dto], |r| {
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

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    #[test]
    fn head_demotion_invariant_and_pdpa_masking_work() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        run_migrations(&conn).unwrap();

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO zones (uuid, code, name, is_active, created_at, updated_at) VALUES (?1, 'Z01', 'คุ้ม 1', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, is_active, created_at, updated_at) VALUES (?1, 'HH-0001', '10/1', ?2, 'owned', 1, ?3, ?3)",
            params![Uuid::now_v7().to_string(), zid, now],
        )
        .unwrap();
        let hhid = conn.last_insert_rowid();

        let cipher = PiiCipher::from_secrets(
            "test-pii-enc-key-at-least-32-characters-long",
            "test-pii-hmac-key-at-least-32-characters-long",
        )
        .unwrap();
        let protected = cipher.protect_national_id("1100700000001").unwrap();

        conn.execute(
            "INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, national_id, national_id_encrypted, national_id_hash, national_id_masked, gender, relation_to_head, status, created_at, updated_at)
             VALUES (?1, 'RES-000001', ?2, 'นาย', 'สมชาย', 'ใจดี', NULL, ?3, ?4, ?5, 'male', 'head', 'active', ?6, ?6)",
            params![
                Uuid::now_v7().to_string(),
                hhid,
                protected.encrypted,
                protected.blind_index,
                protected.masked,
                now
            ],
        )
        .unwrap();
        let r1 = conn.last_insert_rowid();

        // Masked vs unmasked check (encrypted at rest!)
        let masked = query_resident_by_id(&conn, &cipher, r1, false).unwrap();
        assert_eq!(masked.national_id_display, "x-xxxx-xxxxx-00-1");
        assert!(masked.national_id_masked);

        let full = query_resident_by_id(&conn, &cipher, r1, true).unwrap();
        assert_eq!(full.national_id_display, "1-1007-00000-00-1");
        assert!(!full.national_id_masked);

        // On-demand PII reveal must decrypt and record immutable PII_REVEAL audit log without plaintext NID
        let tx_reveal = conn.transaction().unwrap();
        let revealed = reveal_national_id_in_tx(&tx_reveal, &cipher, r1, "headman").unwrap();
        tx_reveal.commit().unwrap();
        assert_eq!(revealed, "1-1007-00000-00-1");
        let (audit_action, audit_after): (String, String) = conn
            .query_row(
                "SELECT action, COALESCE(after_json, '') FROM audit_logs WHERE action = 'PII_REVEAL' AND entity_id = ?1",
                params![r1.to_string()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(audit_action, "PII_REVEAL");
        assert!(!audit_after.contains("1100700000001"));

        // Demote existing head when new head arrives
        let tx = conn.transaction().unwrap();
        demote_existing_head_if_needed(&tx, hhid, None, "10/1", "2026-12-24", "ทดสอบเปลี่ยนเจ้าบ้าน", "admin", &now).unwrap();
        tx.commit().unwrap();

        let after = query_resident_by_id(&conn, &cipher, r1, false).unwrap();
        assert_eq!(after.relation_to_head, "relative");
        let mv_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM resident_movements WHERE movement_type = 'change_head'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mv_count, 1);
    }
}
