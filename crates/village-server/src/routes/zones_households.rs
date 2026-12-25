use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::validation::{normalize_upper_code, require_trimmed, validate_enum};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, next_running_code, write_audit_log};
use crate::state::ServerState;

const HOUSE_TYPES: &[&str] = &["owned", "rented", "official", "other"];

#[derive(Deserialize)]
pub struct ZoneInput {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub leader_name: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Deserialize)]
pub struct ToggleActiveInput {
    pub is_active: bool,
}

#[derive(Deserialize)]
pub struct HouseholdInput {
    pub house_no: String,
    pub zone_uuid: Uuid,
    pub house_type: String,
    #[serde(default)]
    pub address_detail: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub note: String,
}

pub async fn create_zone(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<ZoneInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("zones.manage")?;

    let code = normalize_upper_code(&input.code, "รหัสคุ้ม")?;
    let name = require_trimmed(&input.name, "ชื่อคุ้ม")?;
    let leader_name = input.leader_name.trim().to_string();
    let description = input.description.trim().to_string();
    let uuid = Uuid::now_v7();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO zones (uuid, tenant_id, origin_device_id, version, code, name, leader_name, description, is_active, created_at, updated_at)
         VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, TRUE, $7, $7)",
    )
    .bind(uuid)
    .bind(ctx.tenant_id)
    .bind(&code)
    .bind(&name)
    .bind(&leader_name)
    .bind(&description)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let sync_payload = json!({
        "code": code,
        "name": name,
        "leader_name": leader_name,
        "description": description,
        "is_active": true,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "zones", uuid, "create", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "zone",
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
        "code": code,
        "name": name,
        "leader_name": leader_name,
        "description": description,
        "is_active": true,
        "household_count": 0,
        "resident_count": 0,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn update_zone(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(zone_uuid): Path<Uuid>,
    Json(input): Json<ZoneInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("zones.manage")?;

    let code = normalize_upper_code(&input.code, "รหัสคุ้ม")?;
    let name = require_trimmed(&input.name, "ชื่อคุ้ม")?;
    let leader_name = input.leader_name.trim().to_string();
    let description = input.description.trim().to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "UPDATE zones
         SET code = $1, name = $2, leader_name = $3, description = $4, origin_device_id = 'CLOUD',
             version = version + 1, updated_at = $5
         WHERE tenant_id = $6 AND uuid = $7
         RETURNING is_active, created_at,
                   (SELECT COUNT(*) FROM households h WHERE h.zone_uuid = zones.uuid AND h.is_active = TRUE) AS hh_cnt,
                   (SELECT COUNT(*) FROM residents r JOIN households h ON h.uuid = r.household_uuid WHERE h.zone_uuid = zones.uuid AND r.status = 'active') AS res_cnt",
    )
    .bind(&code)
    .bind(&name)
    .bind(&leader_name)
    .bind(&description)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(zone_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลคุ้มที่ระบุ"))?;

    let is_active: bool = row.get("is_active");
    let created: DateTime<Utc> = row.get("created_at");
    let sync_payload = json!({
        "code": code,
        "name": name,
        "leader_name": leader_name,
        "description": description,
        "is_active": is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "zones", zone_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "zone",
        &zone_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({
        "id": 0,
        "uuid": zone_uuid.to_string(),
        "code": code,
        "name": name,
        "leader_name": leader_name,
        "description": description,
        "is_active": is_active,
        "household_count": row.get::<i64, _>("hh_cnt"),
        "resident_count": row.get::<i64, _>("res_cnt"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn toggle_zone_active(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(zone_uuid): Path<Uuid>,
    Json(input): Json<ToggleActiveInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("zones.manage")?;

    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "UPDATE zones
         SET is_active = $1, origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
         WHERE tenant_id = $3 AND uuid = $4
         RETURNING code, name, leader_name, description, created_at",
    )
    .bind(input.is_active)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(zone_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลคุ้มที่ระบุ"))?;

    let created: DateTime<Utc> = row.get("created_at");
    let sync_payload = json!({
        "code": row.get::<String, _>("code"),
        "name": row.get::<String, _>("name"),
        "leader_name": row.get::<String, _>("leader_name"),
        "description": row.get::<String, _>("description"),
        "is_active": input.is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "zones", zone_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        if input.is_active { "ACTIVATE" } else { "DEACTIVATE" },
        "zone",
        &zone_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "ok": true })))
}

pub async fn create_household(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<HouseholdInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("households.create")?;

    let house_no = require_trimmed(&input.house_no, "บ้านเลขที่")?;
    let house_type = validate_enum(&input.house_type, HOUSE_TYPES, "ประเภทบ้าน")?;
    let now = Utc::now();
    let uuid = Uuid::now_v7();

    let mut tx = state.pool.begin().await?;
    let zone_row = sqlx::query(
        "SELECT code, name FROM zones WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(input.zone_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบข้อมูลคุ้มที่เลือก"))?;

    let household_code = next_running_code(&mut tx, ctx.tenant_id, "households", "household_code", "HH-", 4).await?;

    sqlx::query(
        "INSERT INTO households (uuid, tenant_id, origin_device_id, version, household_code, house_no, zone_uuid, house_type, address_detail, phone, note, is_active, created_at, updated_at)
         VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $9, TRUE, $10, $10)",
    )
    .bind(uuid)
    .bind(ctx.tenant_id)
    .bind(&household_code)
    .bind(&house_no)
    .bind(input.zone_uuid)
    .bind(house_type)
    .bind(input.address_detail.trim())
    .bind(input.phone.trim())
    .bind(input.note.trim())
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let sync_payload = json!({
        "household_code": household_code,
        "house_no": house_no,
        "zone_uuid": input.zone_uuid.to_string(),
        "house_type": house_type,
        "address_detail": input.address_detail.trim(),
        "phone": input.phone.trim(),
        "note": input.note.trim(),
        "is_active": true,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "households", uuid, "create", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "household",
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
        "household_code": household_code,
        "house_no": house_no,
        "zone_id": 0,
        "zone_uuid": input.zone_uuid.to_string(),
        "zone_code": zone_row.get::<String, _>("code"),
        "zone_name": zone_row.get::<String, _>("name"),
        "house_type": house_type,
        "address_detail": input.address_detail.trim(),
        "phone": input.phone.trim(),
        "note": input.note.trim(),
        "is_active": true,
        "head_resident_id": Value::Null,
        "head_resident_uuid": Value::Null,
        "head_full_name": Value::Null,
        "active_resident_count": 0,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn update_household(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(hh_uuid): Path<Uuid>,
    Json(input): Json<HouseholdInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("households.edit")?;

    let house_no = require_trimmed(&input.house_no, "บ้านเลขที่")?;
    let house_type = validate_enum(&input.house_type, HOUSE_TYPES, "ประเภทบ้าน")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let zone_row = sqlx::query(
        "SELECT code, name FROM zones WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(input.zone_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request("ไม่พบข้อมูลคุ้มที่เลือก"))?;

    let row = sqlx::query(
        "UPDATE households
         SET house_no = $1, zone_uuid = $2, house_type = $3, address_detail = $4, phone = $5,
             note = $6, origin_device_id = 'CLOUD', version = version + 1, updated_at = $7
         WHERE tenant_id = $8 AND uuid = $9
         RETURNING household_code, is_active, created_at,
                   (SELECT r.uuid FROM residents r WHERE r.household_uuid = households.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_uuid,
                   (SELECT (r.title_name || r.first_name || ' ' || r.last_name) FROM residents r WHERE r.household_uuid = households.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                   (SELECT COUNT(*) FROM residents r WHERE r.household_uuid = households.uuid AND r.status = 'active') AS res_cnt",
    )
    .bind(&house_no)
    .bind(input.zone_uuid)
    .bind(house_type)
    .bind(input.address_detail.trim())
    .bind(input.phone.trim())
    .bind(input.note.trim())
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(hh_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลบ้านเลขที่ที่ระบุ"))?;

    let household_code: String = row.get("household_code");
    let is_active: bool = row.get("is_active");
    let created: DateTime<Utc> = row.get("created_at");
    let head_uuid: Option<Uuid> = row.get("head_uuid");

    let sync_payload = json!({
        "household_code": household_code,
        "house_no": house_no,
        "zone_uuid": input.zone_uuid.to_string(),
        "house_type": house_type,
        "address_detail": input.address_detail.trim(),
        "phone": input.phone.trim(),
        "note": input.note.trim(),
        "is_active": is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "households", hh_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "household",
        &hh_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({
        "id": 0,
        "uuid": hh_uuid.to_string(),
        "household_code": household_code,
        "house_no": house_no,
        "zone_id": 0,
        "zone_uuid": input.zone_uuid.to_string(),
        "zone_code": zone_row.get::<String, _>("code"),
        "zone_name": zone_row.get::<String, _>("name"),
        "house_type": house_type,
        "address_detail": input.address_detail.trim(),
        "phone": input.phone.trim(),
        "note": input.note.trim(),
        "is_active": is_active,
        "head_resident_id": Value::Null,
        "head_resident_uuid": head_uuid.map(|u| u.to_string()),
        "head_full_name": row.get::<Option<String>, _>("head_name"),
        "active_resident_count": row.get::<i64, _>("res_cnt"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn toggle_household_active(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(hh_uuid): Path<Uuid>,
    Json(input): Json<ToggleActiveInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("households.deactivate")?;

    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    if !input.is_active {
        let active_res: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM residents WHERE tenant_id = $1 AND household_uuid = $2 AND status = 'active'",
        )
        .bind(ctx.tenant_id)
        .bind(hh_uuid)
        .fetch_one(&mut *tx)
        .await?;
        if active_res > 0 {
            return Err(ApiError::conflict(
                "ไม่สามารถปิดใช้งานบ้านเลขที่ที่ยังมีผู้อาศัยอยู่ได้ กรุณาย้ายออกก่อน",
            ));
        }
    }

    let row = sqlx::query(
        "UPDATE households
         SET is_active = $1, origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
         WHERE tenant_id = $3 AND uuid = $4
         RETURNING household_code, house_no, zone_uuid, house_type, address_detail, phone, note, created_at",
    )
    .bind(input.is_active)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(hh_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลบ้านเลขที่ที่ระบุ"))?;

    let created: DateTime<Utc> = row.get("created_at");
    let zone_uuid: Uuid = row.get("zone_uuid");
    let sync_payload = json!({
        "household_code": row.get::<String, _>("household_code"),
        "house_no": row.get::<String, _>("house_no"),
        "zone_uuid": zone_uuid.to_string(),
        "house_type": row.get::<String, _>("house_type"),
        "address_detail": row.get::<String, _>("address_detail"),
        "phone": row.get::<String, _>("phone"),
        "note": row.get::<String, _>("note"),
        "is_active": input.is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "households", hh_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        if input.is_active { "ACTIVATE" } else { "DEACTIVATE" },
        "household",
        &hh_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "ok": true })))
}
