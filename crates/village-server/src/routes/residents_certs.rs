use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Datelike, Local, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::demographics::calculate_age_years;
use village_core::sync_rules::validate_certificate_transition;
use village_core::validation::{
    require_trimmed, validate_enum, validate_iso_date, validate_optional_thai_national_id,
};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, next_running_code, write_audit_log};
use crate::state::ServerState;

const GENDERS: &[&str] = &["male", "female", "other"];
const RELATIONS: &[&str] = &["head", "spouse", "child", "parent", "relative", "other"];
const MOVEMENT_TYPES: &[&str] = &[
    "move_in",
    "move_out",
    "transfer_house",
    "change_head",
    "deceased",
    "status_change",
];
const CERT_TYPES: &[&str] = &["residency", "household_record"];

#[derive(Deserialize)]
pub struct ResidentInput {
    pub household_uuid: Uuid,
    pub title_name: String,
    pub first_name: String,
    pub last_name: String,
    #[serde(default)]
    pub national_id: Option<String>,
    #[serde(default)]
    pub update_national_id: Option<bool>,
    pub gender: String,
    #[serde(default)]
    pub birth_date: Option<String>,
    pub relation_to_head: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub occupation: String,
    #[serde(default)]
    pub vulnerability_flags: Vec<String>,
    #[serde(default)]
    pub moved_in_date: Option<String>,
    #[serde(default)]
    pub note: String,
}

#[derive(Deserialize)]
pub struct ResidentMovementInput {
    pub movement_type: String,
    #[serde(default)]
    pub to_household_uuid: Option<Uuid>,
    pub effective_date: String,
    pub reason: String,
}

#[derive(Deserialize)]
pub struct IssueCertificateInput {
    pub cert_type: String,
    pub household_uuid: Uuid,
    #[serde(default)]
    pub resident_uuid: Option<Uuid>,
    pub purpose: String,
    #[serde(default)]
    pub issued_date: Option<String>,
}

#[derive(Deserialize)]
pub struct VoidCertificateInput {
    pub reason: String,
}

async fn ensure_no_duplicate_head(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    household_uuid: Uuid,
    exclude_resident_uuid: Option<Uuid>,
) -> ApiResult<()> {
    let existing: Option<Uuid> = if let Some(excl) = exclude_resident_uuid {
        sqlx::query_scalar(
            "SELECT uuid FROM residents WHERE tenant_id = $1 AND household_uuid = $2 AND relation_to_head = 'head' AND status = 'active' AND uuid <> $3 LIMIT 1",
        )
        .bind(tenant_id)
        .bind(household_uuid)
        .bind(excl)
        .fetch_optional(&mut **tx)
        .await?
    } else {
        sqlx::query_scalar(
            "SELECT uuid FROM residents WHERE tenant_id = $1 AND household_uuid = $2 AND relation_to_head = 'head' AND status = 'active' LIMIT 1",
        )
        .bind(tenant_id)
        .bind(household_uuid)
        .fetch_optional(&mut **tx)
        .await?
    };

    if existing.is_some() {
        return Err(ApiError::conflict(
            "บ้านเลขที่นี้มีเจ้าบ้านอยู่แล้ว (อนุญาตได้เพียง 1 คนต่อครัวเรือน)",
        ));
    }
    Ok(())
}

pub async fn create_resident(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<ResidentInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("residents.create")?;

    let title_name = require_trimmed(&input.title_name, "คำนำหน้า")?;
    let first_name = require_trimmed(&input.first_name, "ชื่อ")?;
    let last_name = require_trimmed(&input.last_name, "นามสกุล")?;
    let gender = validate_enum(&input.gender, GENDERS, "เพศ")?;
    let relation = validate_enum(&input.relation_to_head, RELATIONS, "ความสัมพันธ์")?;
    let birth_date = match input.birth_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(validate_iso_date(d, "วันเกิด")?),
        None => None,
    };
    let moved_in_date = match input.moved_in_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => validate_iso_date(d, "วันที่ย้ายเข้า")?,
        None => Local::now().format("%Y-%m-%d").to_string(),
    };
    let clean_nid = validate_optional_thai_national_id(input.national_id.as_deref())?;
    let protected_nid = match clean_nid.as_deref() {
        Some(digits) => Some(
            state
                .pii_cipher
                .protect_national_id(digits)
                .map_err(|e| ApiError::internal(format!("encrypt nid failed: {e}")))?,
        ),
        None => None,
    };

    let mut tx = state.pool.begin().await?;
    let hh = sqlx::query(
        "SELECT h.household_code, h.house_no, h.zone_uuid, z.name AS zone_name
         FROM households h JOIN zones z ON z.uuid = h.zone_uuid
         WHERE h.tenant_id = $1 AND h.uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(input.household_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบข้อมูลบ้านเลขที่ที่เลือก"))?;

    if relation == "head" {
        ensure_no_duplicate_head(&mut tx, ctx.tenant_id, input.household_uuid, None).await?;
    }

    if let Some(ref prot) = protected_nid {
        let dup: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM residents WHERE tenant_id = $1 AND national_id_hash = $2)",
        )
        .bind(ctx.tenant_id)
        .bind(&prot.blind_index)
        .fetch_one(&mut *tx)
        .await?;
        if dup {
            return Err(ApiError::conflict("เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว"));
        }
    }

    let uuid = Uuid::now_v7();
    let now = Utc::now();
    let resident_code =
        next_running_code(&mut tx, ctx.tenant_id, "residents", "resident_code", "RES-", 6).await?;
    let vf_json = json!(input.vulnerability_flags);

    sqlx::query(
        "INSERT INTO residents (
            uuid, tenant_id, origin_device_id, version, resident_code, household_uuid,
            title_name, first_name, last_name, national_id,
            national_id_encrypted, national_id_hash, national_id_masked,
            gender, birth_date, relation_to_head, status, phone, occupation,
            vulnerability_flags, moved_in_date, note, created_at, updated_at
         ) VALUES ($1,$2,'CLOUD',1,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12,$13,'active',$14,$15,$16,$17,$18,$19,$19)",
    )
    .bind(uuid)
    .bind(ctx.tenant_id)
    .bind(&resident_code)
    .bind(input.household_uuid)
    .bind(&title_name)
    .bind(&first_name)
    .bind(&last_name)
    .bind(protected_nid.as_ref().map(|p| p.encrypted.as_str()))
    .bind(protected_nid.as_ref().map(|p| p.blind_index.as_str()))
    .bind(protected_nid.as_ref().map(|p| p.masked.as_str()))
    .bind(gender)
    .bind(&birth_date)
    .bind(relation)
    .bind(input.phone.trim())
    .bind(input.occupation.trim())
    .bind(&vf_json)
    .bind(&moved_in_date)
    .bind(input.note.trim())
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let full_name = format!("{title_name}{first_name} {last_name}");
    let house_no: String = hh.get("house_no");
    let mv_uuid = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO resident_movements (
            uuid, tenant_id, origin_device_id, resident_uuid, resident_name_snapshot,
            movement_type, to_household_uuid, to_house_no_snapshot,
            effective_date, reason, recorded_by, created_at
         ) VALUES ($1,$2,'CLOUD',$3,$4,'move_in',$5,$6,$7,'ลงทะเบียนลูกบ้านใหม่',$8,$9)",
    )
    .bind(mv_uuid)
    .bind(ctx.tenant_id)
    .bind(uuid)
    .bind(&full_name)
    .bind(input.household_uuid)
    .bind(&house_no)
    .bind(&moved_in_date)
    .bind(&ctx.username)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    // Sync event NEVER includes plaintext `national_id`
    let sync_payload = json!({
        "resident_code": resident_code,
        "household_uuid": input.household_uuid.to_string(),
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "national_id_encrypted": protected_nid.as_ref().map(|p| p.encrypted.as_str()),
        "national_id_hash": protected_nid.as_ref().map(|p| p.blind_index.as_str()),
        "national_id_masked": protected_nid.as_ref().map(|p| p.masked.as_str()),
        "gender": gender,
        "birth_date": birth_date,
        "relation_to_head": relation,
        "status": "active",
        "phone": input.phone.trim(),
        "occupation": input.occupation.trim(),
        "vulnerability_flags": vf_json,
        "moved_in_date": moved_in_date,
        "moved_out_date": Value::Null,
        "note": input.note.trim(),
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq1 = emit_sync_event(&mut tx, ctx.tenant_id, "residents", uuid, "create", &sync_payload).await?;
    let mv_payload = json!({
        "resident_uuid": uuid.to_string(),
        "resident_name_snapshot": full_name,
        "movement_type": "move_in",
        "from_household_uuid": Value::Null,
        "from_house_no_snapshot": Value::Null,
        "to_household_uuid": input.household_uuid.to_string(),
        "to_house_no_snapshot": house_no,
        "effective_date": moved_in_date,
        "reason": "ลงทะเบียนลูกบ้านใหม่",
        "recorded_by": ctx.username,
        "created_at": now.to_rfc3339(),
    });
    let seq2 = emit_sync_event(&mut tx, ctx.tenant_id, "resident_movements", mv_uuid, "create", &mv_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "resident",
        &uuid.to_string(),
        None,
        Some(&json!({ "resident_code": resident_code, "full_name": full_name, "house_no": house_no })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq1.max(seq2), "CLOUD".into());

    let today = Local::now().date_naive();
    let has_nid = protected_nid.is_some();
    let nid_display = protected_nid
        .as_ref()
        .map(|p| p.masked.clone())
        .unwrap_or_else(|| "-".into());
    let zone_uuid: Uuid = hh.get("zone_uuid");

    Ok(Json(json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "resident_code": resident_code,
        "household_id": 0,
        "household_uuid": input.household_uuid.to_string(),
        "household_code": hh.get::<String, _>("household_code"),
        "house_no": house_no,
        "zone_id": 0,
        "zone_uuid": zone_uuid.to_string(),
        "zone_name": hh.get::<String, _>("zone_name"),
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "full_name": full_name,
        "national_id_display": nid_display,
        "national_id_masked": has_nid,
        "has_national_id": has_nid,
        "gender": gender,
        "birth_date": birth_date,
        "age_years": calculate_age_years(birth_date.as_deref(), today),
        "relation_to_head": relation,
        "status": "active",
        "phone": input.phone.trim(),
        "occupation": input.occupation.trim(),
        "vulnerability_flags": vf_json,
        "moved_in_date": moved_in_date,
        "moved_out_date": Value::Null,
        "note": input.note.trim(),
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn update_resident(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(res_uuid): Path<Uuid>,
    Json(input): Json<ResidentInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("residents.edit")?;

    let title_name = require_trimmed(&input.title_name, "คำนำหน้า")?;
    let first_name = require_trimmed(&input.first_name, "ชื่อ")?;
    let last_name = require_trimmed(&input.last_name, "นามสกุล")?;
    let gender = validate_enum(&input.gender, GENDERS, "เพศ")?;
    let relation = validate_enum(&input.relation_to_head, RELATIONS, "ความสัมพันธ์")?;
    let birth_date = match input.birth_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(validate_iso_date(d, "วันเกิด")?),
        None => None,
    };
    let moved_in_date = match input.moved_in_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(validate_iso_date(d, "วันที่ย้ายเข้า")?),
        None => None,
    };

    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT resident_code, status, moved_out_date, national_id_encrypted, national_id_hash, national_id_masked, created_at
         FROM residents WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(res_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลประชากรที่ระบุ"))?;

    let hh = sqlx::query(
        "SELECT h.household_code, h.house_no, h.zone_uuid, z.name AS zone_name
         FROM households h JOIN zones z ON z.uuid = h.zone_uuid
         WHERE h.tenant_id = $1 AND h.uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(input.household_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบข้อมูลบ้านเลขที่ที่เลือก"))?;

    let status: String = existing.get("status");
    if relation == "head" && status == "active" {
        ensure_no_duplicate_head(&mut tx, ctx.tenant_id, input.household_uuid, Some(res_uuid)).await?;
    }

    let (nid_enc, nid_hash, nid_masked) = if input.update_national_id.unwrap_or(false) {
        let clean = validate_optional_thai_national_id(input.national_id.as_deref())?;
        match clean.as_deref() {
            Some(digits) => {
                let prot = state
                    .pii_cipher
                    .protect_national_id(digits)
                    .map_err(|e| ApiError::internal(format!("encrypt nid failed: {e}")))?;
                let dup: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM residents WHERE tenant_id = $1 AND national_id_hash = $2 AND uuid <> $3)",
                )
                .bind(ctx.tenant_id)
                .bind(&prot.blind_index)
                .bind(res_uuid)
                .fetch_one(&mut *tx)
                .await?;
                if dup {
                    return Err(ApiError::conflict("เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว"));
                }
                (Some(prot.encrypted), Some(prot.blind_index), Some(prot.masked))
            }
            None => (None, None, None),
        }
    } else {
        (
            existing.get::<Option<String>, _>("national_id_encrypted"),
            existing.get::<Option<String>, _>("national_id_hash"),
            existing.get::<Option<String>, _>("national_id_masked"),
        )
    };

    let now = Utc::now();
    let vf_json = json!(input.vulnerability_flags);
    let moved_out_date: Option<String> = existing.get("moved_out_date");

    sqlx::query(
        "UPDATE residents
         SET household_uuid = $1, title_name = $2, first_name = $3, last_name = $4,
             national_id = NULL, national_id_encrypted = $5, national_id_hash = $6, national_id_masked = $7,
             gender = $8, birth_date = $9, relation_to_head = $10, phone = $11, occupation = $12,
             vulnerability_flags = $13, moved_in_date = $14, note = $15,
             origin_device_id = 'CLOUD', version = version + 1, updated_at = $16
         WHERE tenant_id = $17 AND uuid = $18",
    )
    .bind(input.household_uuid)
    .bind(&title_name)
    .bind(&first_name)
    .bind(&last_name)
    .bind(&nid_enc)
    .bind(&nid_hash)
    .bind(&nid_masked)
    .bind(gender)
    .bind(&birth_date)
    .bind(relation)
    .bind(input.phone.trim())
    .bind(input.occupation.trim())
    .bind(&vf_json)
    .bind(&moved_in_date)
    .bind(input.note.trim())
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(res_uuid)
    .execute(&mut *tx)
    .await?;

    let resident_code: String = existing.get("resident_code");
    let created: DateTime<Utc> = existing.get("created_at");
    let sync_payload = json!({
        "resident_code": resident_code,
        "household_uuid": input.household_uuid.to_string(),
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "national_id_encrypted": nid_enc,
        "national_id_hash": nid_hash,
        "national_id_masked": nid_masked,
        "gender": gender,
        "birth_date": birth_date,
        "relation_to_head": relation,
        "status": status,
        "phone": input.phone.trim(),
        "occupation": input.occupation.trim(),
        "vulnerability_flags": vf_json,
        "moved_in_date": moved_in_date,
        "moved_out_date": moved_out_date,
        "note": input.note.trim(),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "residents", res_uuid, "update", &sync_payload).await?;
    let full_name = format!("{title_name}{first_name} {last_name}");
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "resident",
        &res_uuid.to_string(),
        None,
        Some(&json!({ "resident_code": resident_code, "full_name": full_name })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    let has_nid = nid_enc.as_deref().is_some_and(|s| !s.is_empty());
    let nid_display = nid_masked
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "-".into());
    let today = Local::now().date_naive();
    let zone_uuid: Uuid = hh.get("zone_uuid");

    Ok(Json(json!({
        "id": 0,
        "uuid": res_uuid.to_string(),
        "resident_code": resident_code,
        "household_id": 0,
        "household_uuid": input.household_uuid.to_string(),
        "household_code": hh.get::<String, _>("household_code"),
        "house_no": hh.get::<String, _>("house_no"),
        "zone_id": 0,
        "zone_uuid": zone_uuid.to_string(),
        "zone_name": hh.get::<String, _>("zone_name"),
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "full_name": full_name,
        "national_id_display": nid_display,
        "national_id_masked": has_nid,
        "has_national_id": has_nid,
        "gender": gender,
        "birth_date": birth_date,
        "age_years": calculate_age_years(birth_date.as_deref(), today),
        "relation_to_head": relation,
        "status": status,
        "phone": input.phone.trim(),
        "occupation": input.occupation.trim(),
        "vulnerability_flags": vf_json,
        "moved_in_date": moved_in_date,
        "moved_out_date": moved_out_date,
        "note": input.note.trim(),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn record_resident_movement(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(res_uuid): Path<Uuid>,
    Json(input): Json<ResidentMovementInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("residents.move")?;

    let mtype = validate_enum(&input.movement_type, MOVEMENT_TYPES, "ประเภทรายการ")?;
    let effective_date = validate_iso_date(&input.effective_date, "วันที่มีผล")?;
    let reason = require_trimmed(&input.reason, "เหตุผล")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let res = sqlx::query(
        "SELECT r.resident_code, r.household_uuid, h.house_no, h.household_code, h.zone_uuid, z.name AS zone_name,
                r.title_name, r.first_name, r.last_name, r.national_id_encrypted, r.national_id_hash, r.national_id_masked,
                r.gender, r.birth_date, r.relation_to_head, r.status, r.phone, r.occupation,
                r.vulnerability_flags, r.moved_in_date, r.moved_out_date, r.note, r.created_at
         FROM residents r
         JOIN households h ON h.uuid = r.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE r.tenant_id = $1 AND r.uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(res_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลประชากรที่ระบุ"))?;

    let from_hh_uuid: Uuid = res.get("household_uuid");
    let from_house_no: String = res.get("house_no");
    let mut new_hh_uuid = from_hh_uuid;
    let mut new_house_no = from_house_no.clone();
    let mut new_hh_code: String = res.get("household_code");
    let mut new_zone_uuid: Uuid = res.get("zone_uuid");
    let mut new_zone_name: String = res.get("zone_name");
    let mut new_status: String = res.get("status");
    let mut new_relation: String = res.get("relation_to_head");
    let mut new_moved_in: Option<String> = res.get("moved_in_date");
    let mut new_moved_out: Option<String> = res.get("moved_out_date");
    let mut to_hh_uuid_opt: Option<Uuid> = None;
    let mut to_house_no_opt: Option<String> = None;

    match mtype {
        "transfer_house" => {
            let target_hh = input
                .to_household_uuid
                .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบ้านเลขที่ปลายทาง"))?;
            let hh = sqlx::query(
                "SELECT h.household_code, h.house_no, h.zone_uuid, z.name AS zone_name
                 FROM households h JOIN zones z ON z.uuid = h.zone_uuid
                 WHERE h.tenant_id = $1 AND h.uuid = $2",
            )
            .bind(ctx.tenant_id)
            .bind(target_hh)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| ApiError::bad_request("ไม่พบบ้านเลขที่ปลายทาง"))?;
            new_hh_uuid = target_hh;
            new_house_no = hh.get("house_no");
            new_hh_code = hh.get("household_code");
            new_zone_uuid = hh.get("zone_uuid");
            new_zone_name = hh.get("zone_name");
            if new_relation == "head" {
                new_relation = "relative".into();
            }
            to_hh_uuid_opt = Some(target_hh);
            to_house_no_opt = Some(new_house_no.clone());
        }
        "change_head" => {
            // Demote current head in the household to 'relative'
            sqlx::query(
                "UPDATE residents SET relation_to_head = 'relative', origin_device_id = 'CLOUD', version = version + 1, updated_at = $1
                 WHERE tenant_id = $2 AND household_uuid = $3 AND relation_to_head = 'head' AND status = 'active' AND uuid <> $4",
            )
            .bind(now)
            .bind(ctx.tenant_id)
            .bind(from_hh_uuid)
            .bind(res_uuid)
            .execute(&mut *tx)
            .await?;
            new_relation = "head".into();
            new_status = "active".into();
            to_hh_uuid_opt = Some(from_hh_uuid);
            to_house_no_opt = Some(from_house_no.clone());
        }
        "move_out" => {
            new_status = "moved_out".into();
            new_moved_out = Some(effective_date.clone());
            if new_relation == "head" {
                new_relation = "other".into();
            }
        }
        "deceased" => {
            new_status = "deceased".into();
            new_moved_out = Some(effective_date.clone());
            if new_relation == "head" {
                new_relation = "other".into();
            }
        }
        "move_in" | "status_change" => {
            if let Some(target_hh) = input.to_household_uuid {
                let hh = sqlx::query(
                    "SELECT h.household_code, h.house_no, h.zone_uuid, z.name AS zone_name
                     FROM households h JOIN zones z ON z.uuid = h.zone_uuid
                     WHERE h.tenant_id = $1 AND h.uuid = $2",
                )
                .bind(ctx.tenant_id)
                .bind(target_hh)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| ApiError::bad_request("ไม่พบบ้านเลขที่ที่เลือก"))?;
                new_hh_uuid = target_hh;
                new_house_no = hh.get("house_no");
                new_hh_code = hh.get("household_code");
                new_zone_uuid = hh.get("zone_uuid");
                new_zone_name = hh.get("zone_name");
                to_hh_uuid_opt = Some(target_hh);
                to_house_no_opt = Some(new_house_no.clone());
            }
            new_status = "active".into();
            new_moved_in = Some(effective_date.clone());
            new_moved_out = None;
        }
        _ => {}
    }

    sqlx::query(
        "UPDATE residents
         SET household_uuid = $1, relation_to_head = $2, status = $3,
             moved_in_date = $4, moved_out_date = $5,
             origin_device_id = 'CLOUD', version = version + 1, updated_at = $6
         WHERE tenant_id = $7 AND uuid = $8",
    )
    .bind(new_hh_uuid)
    .bind(&new_relation)
    .bind(&new_status)
    .bind(&new_moved_in)
    .bind(&new_moved_out)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(res_uuid)
    .execute(&mut *tx)
    .await?;

    let title_name: String = res.get("title_name");
    let first_name: String = res.get("first_name");
    let last_name: String = res.get("last_name");
    let full_name = format!("{title_name}{first_name} {last_name}");
    let mv_uuid = Uuid::now_v7();

    sqlx::query(
        "INSERT INTO resident_movements (
            uuid, tenant_id, origin_device_id, resident_uuid, resident_name_snapshot,
            movement_type, from_household_uuid, from_house_no_snapshot,
            to_household_uuid, to_house_no_snapshot, effective_date, reason, recorded_by, created_at
         ) VALUES ($1,$2,'CLOUD',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    )
    .bind(mv_uuid)
    .bind(ctx.tenant_id)
    .bind(res_uuid)
    .bind(&full_name)
    .bind(mtype)
    .bind(from_hh_uuid)
    .bind(&from_house_no)
    .bind(to_hh_uuid_opt)
    .bind(&to_house_no_opt)
    .bind(&effective_date)
    .bind(&reason)
    .bind(&ctx.username)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let created: DateTime<Utc> = res.get("created_at");
    let resident_code: String = res.get("resident_code");
    let nid_enc: Option<String> = res.get("national_id_encrypted");
    let nid_hash: Option<String> = res.get("national_id_hash");
    let nid_masked: Option<String> = res.get("national_id_masked");
    let birth_date: Option<String> = res.get("birth_date");
    let vf_json: Value = res.get("vulnerability_flags");

    let res_sync = json!({
        "resident_code": resident_code,
        "household_uuid": new_hh_uuid.to_string(),
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "national_id_encrypted": nid_enc,
        "national_id_hash": nid_hash,
        "national_id_masked": nid_masked,
        "gender": res.get::<String, _>("gender"),
        "birth_date": birth_date,
        "relation_to_head": new_relation,
        "status": new_status,
        "phone": res.get::<String, _>("phone"),
        "occupation": res.get::<String, _>("occupation"),
        "vulnerability_flags": vf_json,
        "moved_in_date": new_moved_in,
        "moved_out_date": new_moved_out,
        "note": res.get::<String, _>("note"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let mv_sync = json!({
        "resident_uuid": res_uuid.to_string(),
        "resident_name_snapshot": full_name,
        "movement_type": mtype,
        "from_household_uuid": from_hh_uuid.to_string(),
        "from_house_no_snapshot": from_house_no,
        "to_household_uuid": to_hh_uuid_opt.map(|u| u.to_string()),
        "to_house_no_snapshot": to_house_no_opt,
        "effective_date": effective_date,
        "reason": reason,
        "recorded_by": ctx.username,
        "created_at": now.to_rfc3339(),
    });

    let seq1 = emit_sync_event(&mut tx, ctx.tenant_id, "residents", res_uuid, "update", &res_sync).await?;
    let seq2 = emit_sync_event(&mut tx, ctx.tenant_id, "resident_movements", mv_uuid, "create", &mv_sync).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "MOVEMENT",
        "resident",
        &res_uuid.to_string(),
        None,
        Some(&json!({ "movement_type": mtype, "effective_date": effective_date, "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq1.max(seq2), "CLOUD".into());

    let has_nid = nid_enc.as_deref().is_some_and(|s| !s.is_empty());
    let nid_display = nid_masked
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "-".into());
    let today = Local::now().date_naive();

    Ok(Json(json!({
        "id": 0,
        "uuid": res_uuid.to_string(),
        "resident_code": resident_code,
        "household_id": 0,
        "household_uuid": new_hh_uuid.to_string(),
        "household_code": new_hh_code,
        "house_no": new_house_no,
        "zone_id": 0,
        "zone_uuid": new_zone_uuid.to_string(),
        "zone_name": new_zone_name,
        "title_name": title_name,
        "first_name": first_name,
        "last_name": last_name,
        "full_name": full_name,
        "national_id_display": nid_display,
        "national_id_masked": has_nid,
        "has_national_id": has_nid,
        "gender": res.get::<String, _>("gender"),
        "birth_date": birth_date,
        "age_years": calculate_age_years(birth_date.as_deref(), today),
        "relation_to_head": new_relation,
        "status": new_status,
        "phone": res.get::<String, _>("phone"),
        "occupation": res.get::<String, _>("occupation"),
        "vulnerability_flags": vf_json,
        "moved_in_date": new_moved_in,
        "moved_out_date": new_moved_out,
        "note": res.get::<String, _>("note"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn issue_certificate(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<IssueCertificateInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("certificates.issue")?;

    let cert_type = validate_enum(&input.cert_type, CERT_TYPES, "ประเภทหนังสือรับรอง")?;
    let purpose = require_trimmed(&input.purpose, "วัตถุประสงค์")?;
    let issued_date = match input.issued_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => validate_iso_date(d, "วันที่ออกเอกสาร")?,
        None => Local::now().format("%Y-%m-%d").to_string(),
    };
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let settings = sqlx::query(
        "SELECT cert_prefix, head_name, head_title FROM village_settings WHERE tenant_id = $1",
    )
    .bind(ctx.tenant_id)
    .fetch_optional(&mut *tx)
    .await?;

    let (cert_prefix, signer_name, signer_title) = match settings {
        Some(s) => (
            s.get::<String, _>("cert_prefix"),
            s.get::<String, _>("head_name"),
            s.get::<String, _>("head_title"),
        ),
        None => ("CERT".into(), String::new(), "ผู้ใหญ่บ้าน".into()),
    };

    let house_no: String = sqlx::query_scalar(
        "SELECT house_no FROM households WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(input.household_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบข้อมูลบ้านเลขที่ที่เลือก"))?;

    let resident_name: Option<String> = if let Some(res_uuid) = input.resident_uuid {
        let name: Option<String> = sqlx::query_scalar(
            "SELECT (title_name || first_name || ' ' || last_name) FROM residents WHERE tenant_id = $1 AND uuid = $2",
        )
        .bind(ctx.tenant_id)
        .bind(res_uuid)
        .fetch_optional(&mut *tx)
        .await?;
        if name.is_none() {
            return Err(ApiError::bad_request("ไม่พบข้อมูลลูกบ้านที่เลือก"));
        }
        name
    } else {
        None
    };

    let buddhist_year = Local::now().year() + 543;
    let prefix = format!("{cert_prefix}-{buddhist_year}-");
    let cert_no =
        next_running_code(&mut tx, ctx.tenant_id, "certificates", "cert_no", &prefix, 4).await?;
    let uuid = Uuid::now_v7();

    sqlx::query(
        "INSERT INTO certificates (
            uuid, tenant_id, origin_device_id, version, cert_no, cert_type,
            resident_uuid, household_uuid, resident_name_snapshot, house_no_snapshot,
            purpose, issued_date, signer_name_snapshot, signer_title_snapshot,
            status, created_by, created_at, updated_at
         ) VALUES ($1,$2,'CLOUD',1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'issued',$13,$14,$14)",
    )
    .bind(uuid)
    .bind(ctx.tenant_id)
    .bind(&cert_no)
    .bind(cert_type)
    .bind(input.resident_uuid)
    .bind(input.household_uuid)
    .bind(&resident_name)
    .bind(&house_no)
    .bind(&purpose)
    .bind(&issued_date)
    .bind(&signer_name)
    .bind(&signer_title)
    .bind(&ctx.username)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let sync_payload = json!({
        "cert_no": cert_no,
        "cert_type": cert_type,
        "resident_uuid": input.resident_uuid.map(|u| u.to_string()),
        "household_uuid": input.household_uuid.to_string(),
        "resident_name_snapshot": resident_name,
        "house_no_snapshot": house_no,
        "purpose": purpose,
        "issued_date": issued_date,
        "signer_name_snapshot": signer_name,
        "signer_title_snapshot": signer_title,
        "status": "issued",
        "created_by": ctx.username,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "certificates", uuid, "create", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "ISSUE",
        "certificate",
        &uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "cert_no": cert_no,
        "cert_type": cert_type,
        "resident_id": Value::Null,
        "resident_uuid": input.resident_uuid.map(|u| u.to_string()),
        "household_id": 0,
        "household_uuid": input.household_uuid.to_string(),
        "resident_name_snapshot": resident_name,
        "house_no_snapshot": house_no,
        "purpose": purpose,
        "issued_date": issued_date,
        "signer_name_snapshot": signer_name,
        "signer_title_snapshot": signer_title,
        "status": "issued",
        "void_reason": Value::Null,
        "voided_at": Value::Null,
        "voided_by": Value::Null,
        "created_by": ctx.username,
        "created_at": now.to_rfc3339(),
    })))
}

pub async fn void_certificate(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(cert_uuid): Path<Uuid>,
    Json(input): Json<VoidCertificateInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("certificates.void")?;

    let reason = require_trimmed(&input.reason, "เหตุผลการยกเลิก")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT cert_no, cert_type, resident_uuid, household_uuid, resident_name_snapshot,
                house_no_snapshot, purpose, issued_date, signer_name_snapshot, signer_title_snapshot,
                status, created_by, created_at
         FROM certificates WHERE tenant_id = $1 AND uuid = $2 FOR UPDATE",
    )
    .bind(ctx.tenant_id)
    .bind(cert_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบหนังสือรับรองที่ระบุ"))?;

    let current_status: String = existing.get("status");
    validate_certificate_transition(&current_status, "voided")?;

    sqlx::query(
        "UPDATE certificates
         SET status = 'voided', void_reason = $1, voided_at = $2, voided_by = $3,
             origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
         WHERE tenant_id = $4 AND uuid = $5",
    )
    .bind(&reason)
    .bind(now)
    .bind(&ctx.username)
    .bind(ctx.tenant_id)
    .bind(cert_uuid)
    .execute(&mut *tx)
    .await?;

    let created: DateTime<Utc> = existing.get("created_at");
    let resident_uuid: Option<Uuid> = existing.get("resident_uuid");
    let household_uuid: Uuid = existing.get("household_uuid");
    let sync_payload = json!({
        "cert_no": existing.get::<String, _>("cert_no"),
        "cert_type": existing.get::<String, _>("cert_type"),
        "resident_uuid": resident_uuid.map(|u| u.to_string()),
        "household_uuid": household_uuid.to_string(),
        "resident_name_snapshot": existing.get::<Option<String>, _>("resident_name_snapshot"),
        "house_no_snapshot": existing.get::<String, _>("house_no_snapshot"),
        "purpose": existing.get::<String, _>("purpose"),
        "issued_date": existing.get::<String, _>("issued_date"),
        "signer_name_snapshot": existing.get::<String, _>("signer_name_snapshot"),
        "signer_title_snapshot": existing.get::<String, _>("signer_title_snapshot"),
        "status": "voided",
        "void_reason": reason,
        "voided_at": now.to_rfc3339(),
        "voided_by": ctx.username,
        "created_by": existing.get::<String, _>("created_by"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "certificates", cert_uuid, "void", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "VOID",
        "certificate",
        &cert_uuid.to_string(),
        None,
        Some(&json!({ "cert_no": existing.get::<String, _>("cert_no"), "reason": reason })),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "ok": true })))
}
