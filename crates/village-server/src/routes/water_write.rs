use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::sync_rules::validate_water_bill_transition;
use village_core::validation::{normalize_upper_code, require_trimmed, validate_enum, validate_iso_date};
use village_core::water::{
    calculate_water_bill, validate_billing_period, validate_rate_plan, WaterTierRule,
    WATER_METER_STATUSES, WATER_PAYMENT_METHODS,
};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, next_running_code, write_audit_log};
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct MeterSizeInput {
    #[serde(default)]
    pub uuid: Option<Uuid>,
    pub code: String,
    pub label: String,
    pub monthly_fee: f64,
}

#[derive(Deserialize)]
pub struct RatePlanInput {
    pub code: String,
    pub name: String,
    pub pricing_mode: String,
    pub flat_rate_per_unit: f64,
    pub fixed_monthly_amount: f64,
    pub min_charge: f64,
    #[serde(default)]
    pub tiers: Vec<WaterTierRule>,
    #[serde(default)]
    pub description: String,
}

#[derive(Deserialize)]
pub struct WaterMeterInput {
    pub household_uuid: Uuid,
    pub meter_size_uuid: Uuid,
    pub rate_plan_uuid: Uuid,
    #[serde(default)]
    pub serial_no: String,
    #[serde(default)]
    pub initial_reading: i64,
    #[serde(default)]
    pub installed_date: Option<String>,
    #[serde(default)]
    pub note: String,
}

#[derive(Deserialize)]
pub struct ToggleMeterStatusInput {
    pub status: String,
}

#[derive(Deserialize)]
pub struct ReplaceMeterInput {
    pub old_final_reading: i64,
    #[serde(default)]
    pub new_serial_no: String,
    pub new_initial_reading: i64,
    pub replaced_date: String,
    pub reason: String,
}

#[derive(Deserialize)]
pub struct CreateWaterBillInput {
    pub meter_uuid: Uuid,
    pub billing_period: String,
    pub reading_date: String,
    pub curr_reading: i64,
    #[serde(default)]
    pub is_rollover: bool,
    pub dial_max: Option<i64>,
    #[serde(default)]
    pub note: String,
}

#[derive(Deserialize)]
pub struct PayWaterBillInput {
    pub payment_method: String,
    #[serde(default)]
    pub payment_ref: String,
    pub paid_date: String,
}

#[derive(Deserialize)]
pub struct VoidWaterBillInput {
    pub reason: String,
}

fn bill_row_to_json(r: &sqlx::postgres::PgRow) -> Value {
    let uuid: Uuid = r.get("uuid");
    let meter_uuid: Uuid = r.get("meter_uuid");
    let hh_uuid: Uuid = r.get("household_uuid");
    let c: DateTime<Utc> = r.get("created_at");
    let u: DateTime<Utc> = r.get("updated_at");
    let va: Option<DateTime<Utc>> = r.get("voided_at");
    json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "bill_no": r.get::<String, _>("bill_no"),
        "meter_id": 0,
        "meter_uuid": meter_uuid.to_string(),
        "meter_code": r.get::<String, _>("meter_code_snapshot"),
        "household_id": 0,
        "household_uuid": hh_uuid.to_string(),
        "house_no_snapshot": r.get::<String, _>("house_no_snapshot"),
        "zone_name_snapshot": r.get::<String, _>("zone_name_snapshot"),
        "owner_name_snapshot": r.get::<String, _>("owner_name_snapshot"),
        "meter_size_snapshot": r.get::<String, _>("meter_size_snapshot"),
        "rate_plan_name_snapshot": r.get::<String, _>("rate_plan_name_snapshot"),
        "billing_period": r.get::<String, _>("billing_period"),
        "reading_date": r.get::<String, _>("reading_date"),
        "prev_reading": r.get::<i64, _>("prev_reading"),
        "curr_reading": r.get::<i64, _>("curr_reading"),
        "is_rollover": r.get::<bool, _>("is_rollover"),
        "units_used": r.get::<i64, _>("units_used"),
        "water_charge": r.get::<f64, _>("water_charge"),
        "maintenance_fee": r.get::<f64, _>("maintenance_fee"),
        "total_amount": r.get::<f64, _>("total_amount"),
        "breakdown": r.get::<Value, _>("tier_breakdown_json"),
        "status": r.get::<String, _>("status"),
        "payment_method": r.get::<Option<String>, _>("payment_method"),
        "payment_ref": r.get::<Option<String>, _>("payment_ref"),
        "paid_date": r.get::<Option<String>, _>("paid_date"),
        "paid_by": r.get::<Option<String>, _>("paid_by"),
        "void_reason": r.get::<Option<String>, _>("void_reason"),
        "voided_at": va.map(|d| d.to_rfc3339()),
        "voided_by": r.get::<Option<String>, _>("voided_by"),
        "note": r.get::<String, _>("note"),
        "created_by": r.get::<String, _>("created_by"),
        "created_at": c.to_rfc3339(),
        "updated_at": u.to_rfc3339(),
    })
}

pub async fn save_size(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<MeterSizeInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.rates.manage")?;

    let code = normalize_upper_code(&input.code, "รหัสขนาดมิเตอร์")?;
    let label = require_trimmed(&input.label, "ชื่อขนาดมิเตอร์")?;
    if !input.monthly_fee.is_finite() || input.monthly_fee < 0.0 {
        return Err(ApiError::bad_request("ค่ารักษามิเตอร์ต้องเป็นตัวเลขที่ไม่ติดลบ"));
    }
    let now = Utc::now();
    let uuid = input.uuid.unwrap_or_else(Uuid::now_v7);

    let mut tx = state.pool.begin().await?;
    let (op, row) = if input.uuid.is_some() {
        let r = sqlx::query(
            "UPDATE water_meter_sizes
             SET code = $1, label = $2, monthly_fee = $3, origin_device_id = 'CLOUD',
                 version = version + 1, updated_at = $4
             WHERE tenant_id = $5 AND uuid = $6
             RETURNING is_active, created_at",
        )
        .bind(&code)
        .bind(&label)
        .bind(input.monthly_fee)
        .bind(now)
        .bind(ctx.tenant_id)
        .bind(uuid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบขนาดมิเตอร์ที่ระบุ"))?;
        ("update", r)
    } else {
        let r = sqlx::query(
            "INSERT INTO water_meter_sizes (uuid, tenant_id, origin_device_id, version, code, label, monthly_fee, is_active, created_at, updated_at)
             VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, TRUE, $6, $6)
             RETURNING is_active, created_at",
        )
        .bind(uuid)
        .bind(ctx.tenant_id)
        .bind(&code)
        .bind(&label)
        .bind(input.monthly_fee)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        ("create", r)
    };

    let is_active: bool = row.get("is_active");
    let created: DateTime<Utc> = row.get("created_at");
    let payload = json!({
        "code": code,
        "label": label,
        "monthly_fee": input.monthly_fee,
        "is_active": is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_meter_sizes", uuid, op, &payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        if op == "create" { "CREATE" } else { "UPDATE" },
        "water_meter_size",
        &uuid.to_string(),
        None,
        Some(&payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "code": code,
        "label": label,
        "monthly_fee": input.monthly_fee,
        "is_active": is_active,
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn delete_size(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(size_uuid): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.rates.manage")?;

    let mut tx = state.pool.begin().await?;
    let in_use: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM water_meters WHERE tenant_id = $1 AND meter_size_uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(size_uuid)
    .fetch_one(&mut *tx)
    .await?;
    if in_use > 0 {
        return Err(ApiError::conflict(
            "ไม่สามารถลบขนาดมิเตอร์ที่ยังมีมิเตอร์ใช้งานอยู่ได้",
        ));
    }

    sqlx::query("DELETE FROM water_meter_sizes WHERE tenant_id = $1 AND uuid = $2")
        .bind(ctx.tenant_id)
        .bind(size_uuid)
        .execute(&mut *tx)
        .await?;

    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE",
        "water_meter_size",
        &size_uuid.to_string(),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn create_rate_plan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<RatePlanInput>,
) -> ApiResult<Json<Value>> {
    save_rate_plan_inner(state, ctx, None, input).await
}

pub async fn update_rate_plan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(plan_uuid): Path<Uuid>,
    Json(input): Json<RatePlanInput>,
) -> ApiResult<Json<Value>> {
    save_rate_plan_inner(state, ctx, Some(plan_uuid), input).await
}

async fn save_rate_plan_inner(
    state: ServerState,
    ctx: AuthContext,
    plan_uuid: Option<Uuid>,
    input: RatePlanInput,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.rates.manage")?;

    let code = normalize_upper_code(&input.code, "รหัสอัตราค่าน้ำ")?;
    let name = require_trimmed(&input.name, "ชื่ออัตราค่าน้ำ")?;
    validate_rate_plan(
        &input.pricing_mode,
        input.flat_rate_per_unit,
        input.fixed_monthly_amount,
        input.min_charge,
        &input.tiers,
    )?;

    let now = Utc::now();
    let uuid = plan_uuid.unwrap_or_else(Uuid::now_v7);
    let tiers_json = serde_json::to_value(&input.tiers).unwrap_or_else(|_| json!([]));

    let mut tx = state.pool.begin().await?;
    let (op, row) = if plan_uuid.is_some() {
        let r = sqlx::query(
            "UPDATE water_rate_plans
             SET code = $1, name = $2, pricing_mode = $3, flat_rate_per_unit = $4,
                 fixed_monthly_amount = $5, min_charge = $6, tiers_json = $7, description = $8,
                 origin_device_id = 'CLOUD', version = version + 1, updated_at = $9
             WHERE tenant_id = $10 AND uuid = $11
             RETURNING is_active, created_at",
        )
        .bind(&code)
        .bind(&name)
        .bind(&input.pricing_mode)
        .bind(input.flat_rate_per_unit)
        .bind(input.fixed_monthly_amount)
        .bind(input.min_charge)
        .bind(&tiers_json)
        .bind(input.description.trim())
        .bind(now)
        .bind(ctx.tenant_id)
        .bind(uuid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบอัตราค่าน้ำที่ระบุ"))?;
        ("update", r)
    } else {
        let r = sqlx::query(
            "INSERT INTO water_rate_plans (
                uuid, tenant_id, origin_device_id, version, code, name, pricing_mode,
                flat_rate_per_unit, fixed_monthly_amount, min_charge, tiers_json,
                description, is_active, created_at, updated_at
             ) VALUES ($1,$2,'CLOUD',1,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,$11)
             RETURNING is_active, created_at",
        )
        .bind(uuid)
        .bind(ctx.tenant_id)
        .bind(&code)
        .bind(&name)
        .bind(&input.pricing_mode)
        .bind(input.flat_rate_per_unit)
        .bind(input.fixed_monthly_amount)
        .bind(input.min_charge)
        .bind(&tiers_json)
        .bind(input.description.trim())
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        ("create", r)
    };

    let is_active: bool = row.get("is_active");
    let created: DateTime<Utc> = row.get("created_at");
    let payload = json!({
        "code": code,
        "name": name,
        "pricing_mode": input.pricing_mode,
        "flat_rate_per_unit": input.flat_rate_per_unit,
        "fixed_monthly_amount": input.fixed_monthly_amount,
        "min_charge": input.min_charge,
        "tiers_json": tiers_json,
        "description": input.description.trim(),
        "is_active": is_active,
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_rate_plans", uuid, op, &payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        if op == "create" { "CREATE" } else { "UPDATE" },
        "water_rate_plan",
        &uuid.to_string(),
        None,
        Some(&payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "code": code,
        "name": name,
        "pricing_mode": input.pricing_mode,
        "flat_rate_per_unit": input.flat_rate_per_unit,
        "fixed_monthly_amount": input.fixed_monthly_amount,
        "min_charge": input.min_charge,
        "tiers": tiers_json,
        "description": input.description.trim(),
        "is_active": is_active,
        "updated_at": now.to_rfc3339(),
    })))
}

pub async fn delete_rate_plan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(plan_uuid): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.rates.manage")?;

    let mut tx = state.pool.begin().await?;
    let in_use: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM water_meters WHERE tenant_id = $1 AND rate_plan_uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(plan_uuid)
    .fetch_one(&mut *tx)
    .await?;
    if in_use > 0 {
        return Err(ApiError::conflict(
            "ไม่สามารถลบอัตราค่าน้ำที่ยังมีมิเตอร์ใช้งานอยู่ได้",
        ));
    }

    sqlx::query("DELETE FROM water_rate_plans WHERE tenant_id = $1 AND uuid = $2")
        .bind(ctx.tenant_id)
        .bind(plan_uuid)
        .execute(&mut *tx)
        .await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE",
        "water_rate_plan",
        &plan_uuid.to_string(),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn load_meter_dto_json(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    meter_uuid: Uuid,
) -> ApiResult<Value> {
    let r = sqlx::query(
        "SELECT m.uuid, m.meter_code, m.serial_no, m.household_uuid, h.household_code, h.house_no,
                h.zone_uuid, z.code AS zcode, z.name AS zname,
                (SELECT (res.title_name || res.first_name || ' ' || res.last_name)
                 FROM residents res WHERE res.household_uuid = h.uuid AND res.relation_to_head = 'head' AND res.status = 'active' LIMIT 1) AS head_name,
                m.meter_size_uuid, s.code AS scode, s.label AS slabel, s.monthly_fee,
                m.rate_plan_uuid, p.code AS pcode, p.name AS pname, p.pricing_mode,
                m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
         FROM water_meters m
         JOIN households h ON h.uuid = m.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         JOIN water_meter_sizes s ON s.uuid = m.meter_size_uuid
         JOIN water_rate_plans p ON p.uuid = m.rate_plan_uuid
         WHERE m.tenant_id = $1 AND m.uuid = $2",
    )
    .bind(tenant_id)
    .bind(meter_uuid)
    .fetch_one(&mut **tx)
    .await?;

    let c: DateTime<Utc> = r.get("created_at");
    let u: DateTime<Utc> = r.get("updated_at");
    let hh_uuid: Uuid = r.get("household_uuid");
    let zone_uuid: Uuid = r.get("zone_uuid");
    let size_uuid: Uuid = r.get("meter_size_uuid");
    let plan_uuid: Uuid = r.get("rate_plan_uuid");
    Ok(json!({
        "id": 0,
        "uuid": meter_uuid.to_string(),
        "meter_code": r.get::<String, _>("meter_code"),
        "serial_no": r.get::<String, _>("serial_no"),
        "household_id": 0,
        "household_uuid": hh_uuid.to_string(),
        "household_code": r.get::<String, _>("household_code"),
        "house_no": r.get::<String, _>("house_no"),
        "zone_id": 0,
        "zone_uuid": zone_uuid.to_string(),
        "zone_code": r.get::<String, _>("zcode"),
        "zone_name": r.get::<String, _>("zname"),
        "head_full_name": r.get::<Option<String>, _>("head_name"),
        "meter_size_id": 0,
        "meter_size_uuid": size_uuid.to_string(),
        "meter_size_code": r.get::<String, _>("scode"),
        "meter_size_label": r.get::<String, _>("slabel"),
        "meter_monthly_fee": r.get::<f64, _>("monthly_fee"),
        "rate_plan_id": 0,
        "rate_plan_uuid": plan_uuid.to_string(),
        "rate_plan_code": r.get::<String, _>("pcode"),
        "rate_plan_name": r.get::<String, _>("pname"),
        "pricing_mode": r.get::<String, _>("pricing_mode"),
        "last_reading": r.get::<i64, _>("last_reading"),
        "status": r.get::<String, _>("status"),
        "installed_date": r.get::<Option<String>, _>("installed_date"),
        "note": r.get::<String, _>("note"),
        "created_at": c.to_rfc3339(),
        "updated_at": u.to_rfc3339(),
    }))
}

pub async fn create_meter(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<WaterMeterInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.meters.manage")?;

    if input.initial_reading < 0 {
        return Err(ApiError::bad_request("เลขมิเตอร์เริ่มต้นต้องไม่ติดลบ"));
    }
    let installed_date = match input.installed_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(validate_iso_date(d, "วันที่ติดตั้ง")?),
        None => Some(Local::now().format("%Y-%m-%d").to_string()),
    };
    let now = Utc::now();
    let uuid = Uuid::now_v7();

    let mut tx = state.pool.begin().await?;
    let meter_code =
        next_running_code(&mut tx, ctx.tenant_id, "water_meters", "meter_code", "WM-", 4).await?;

    sqlx::query(
        "INSERT INTO water_meters (
            uuid, tenant_id, origin_device_id, version, meter_code, serial_no,
            household_uuid, meter_size_uuid, rate_plan_uuid, last_reading, status,
            installed_date, note, created_at, updated_at
         ) VALUES ($1,$2,'CLOUD',1,$3,$4,$5,$6,$7,$8,'active',$9,$10,$11,$11)",
    )
    .bind(uuid)
    .bind(ctx.tenant_id)
    .bind(&meter_code)
    .bind(input.serial_no.trim())
    .bind(input.household_uuid)
    .bind(input.meter_size_uuid)
    .bind(input.rate_plan_uuid)
    .bind(input.initial_reading)
    .bind(&installed_date)
    .bind(input.note.trim())
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let sync_payload = json!({
        "meter_code": meter_code,
        "serial_no": input.serial_no.trim(),
        "household_uuid": input.household_uuid.to_string(),
        "meter_size_uuid": input.meter_size_uuid.to_string(),
        "rate_plan_uuid": input.rate_plan_uuid.to_string(),
        "last_reading": input.initial_reading,
        "status": "active",
        "installed_date": installed_date,
        "note": input.note.trim(),
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_meters", uuid, "create", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "water_meter",
        &uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    let dto = load_meter_dto_json(&mut tx, ctx.tenant_id, uuid).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn update_meter(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(meter_uuid): Path<Uuid>,
    Json(input): Json<WaterMeterInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.meters.manage")?;

    let installed_date = match input.installed_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(validate_iso_date(d, "วันที่ติดตั้ง")?),
        None => None,
    };
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "UPDATE water_meters
         SET household_uuid = $1, meter_size_uuid = $2, rate_plan_uuid = $3,
             serial_no = $4, installed_date = $5, note = $6,
             origin_device_id = 'CLOUD', version = version + 1, updated_at = $7
         WHERE tenant_id = $8 AND uuid = $9
         RETURNING meter_code, last_reading, status, created_at",
    )
    .bind(input.household_uuid)
    .bind(input.meter_size_uuid)
    .bind(input.rate_plan_uuid)
    .bind(input.serial_no.trim())
    .bind(&installed_date)
    .bind(input.note.trim())
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลมิเตอร์น้ำที่ระบุ"))?;

    let created: DateTime<Utc> = row.get("created_at");
    let sync_payload = json!({
        "meter_code": row.get::<String, _>("meter_code"),
        "serial_no": input.serial_no.trim(),
        "household_uuid": input.household_uuid.to_string(),
        "meter_size_uuid": input.meter_size_uuid.to_string(),
        "rate_plan_uuid": input.rate_plan_uuid.to_string(),
        "last_reading": row.get::<i64, _>("last_reading"),
        "status": row.get::<String, _>("status"),
        "installed_date": installed_date,
        "note": input.note.trim(),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_meters", meter_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "water_meter",
        &meter_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    let dto = load_meter_dto_json(&mut tx, ctx.tenant_id, meter_uuid).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn toggle_meter_status(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(meter_uuid): Path<Uuid>,
    Json(input): Json<ToggleMeterStatusInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.meters.manage")?;

    let status = validate_enum(&input.status, WATER_METER_STATUSES, "สถานะมิเตอร์")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "UPDATE water_meters
         SET status = $1, origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
         WHERE tenant_id = $3 AND uuid = $4
         RETURNING meter_code, serial_no, household_uuid, meter_size_uuid, rate_plan_uuid,
                   last_reading, installed_date, note, created_at",
    )
    .bind(status)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลมิเตอร์น้ำที่ระบุ"))?;

    let created: DateTime<Utc> = row.get("created_at");
    let hh_uuid: Uuid = row.get("household_uuid");
    let size_uuid: Uuid = row.get("meter_size_uuid");
    let plan_uuid: Uuid = row.get("rate_plan_uuid");
    let sync_payload = json!({
        "meter_code": row.get::<String, _>("meter_code"),
        "serial_no": row.get::<String, _>("serial_no"),
        "household_uuid": hh_uuid.to_string(),
        "meter_size_uuid": size_uuid.to_string(),
        "rate_plan_uuid": plan_uuid.to_string(),
        "last_reading": row.get::<i64, _>("last_reading"),
        "status": status,
        "installed_date": row.get::<Option<String>, _>("installed_date"),
        "note": row.get::<String, _>("note"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_meters", meter_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE_STATUS",
        "water_meter",
        &meter_uuid.to_string(),
        None,
        Some(&json!({ "status": status })),
    )
    .await?;
    let dto = load_meter_dto_json(&mut tx, ctx.tenant_id, meter_uuid).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn replace_meter(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(meter_uuid): Path<Uuid>,
    Json(input): Json<ReplaceMeterInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.meters.manage")?;

    let replaced_date = validate_iso_date(&input.replaced_date, "วันที่เปลี่ยนมิเตอร์")?;
    let reason = require_trimmed(&input.reason, "เหตุผลการเปลี่ยนมิเตอร์")?;
    if input.old_final_reading < 0 || input.new_initial_reading < 0 {
        return Err(ApiError::bad_request("เลขมิเตอร์ต้องไม่ติดลบ"));
    }
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query(
        "SELECT m.meter_code, m.serial_no, m.household_uuid, m.meter_size_uuid, m.rate_plan_uuid,
                m.status, m.installed_date, m.note, m.created_at, h.house_no
         FROM water_meters m JOIN households h ON h.uuid = m.household_uuid
         WHERE m.tenant_id = $1 AND m.uuid = $2 FOR UPDATE OF m",
    )
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลมิเตอร์น้ำที่ระบุ"))?;

    let meter_code: String = row.get("meter_code");
    let old_serial: String = row.get("serial_no");
    let house_no: String = row.get("house_no");
    let rep_uuid = Uuid::now_v7();

    sqlx::query(
        "INSERT INTO water_meter_replacements (
            uuid, tenant_id, origin_device_id, meter_uuid, meter_code_snapshot, house_no_snapshot,
            old_serial_no, old_final_reading, new_serial_no, new_initial_reading,
            replaced_date, reason, recorded_by, created_at
         ) VALUES ($1,$2,'CLOUD',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    )
    .bind(rep_uuid)
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .bind(&meter_code)
    .bind(&house_no)
    .bind(&old_serial)
    .bind(input.old_final_reading)
    .bind(input.new_serial_no.trim())
    .bind(input.new_initial_reading)
    .bind(&replaced_date)
    .bind(&reason)
    .bind(&ctx.username)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE water_meters
         SET serial_no = $1, last_reading = $2, origin_device_id = 'CLOUD',
             version = version + 1, updated_at = $3
         WHERE tenant_id = $4 AND uuid = $5",
    )
    .bind(input.new_serial_no.trim())
    .bind(input.new_initial_reading)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .execute(&mut *tx)
    .await?;

    let created: DateTime<Utc> = row.get("created_at");
    let hh_uuid: Uuid = row.get("household_uuid");
    let size_uuid: Uuid = row.get("meter_size_uuid");
    let plan_uuid: Uuid = row.get("rate_plan_uuid");
    let m_payload = json!({
        "meter_code": meter_code,
        "serial_no": input.new_serial_no.trim(),
        "household_uuid": hh_uuid.to_string(),
        "meter_size_uuid": size_uuid.to_string(),
        "rate_plan_uuid": plan_uuid.to_string(),
        "last_reading": input.new_initial_reading,
        "status": row.get::<String, _>("status"),
        "installed_date": row.get::<Option<String>, _>("installed_date"),
        "note": row.get::<String, _>("note"),
        "created_at": created.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let r_payload = json!({
        "meter_uuid": meter_uuid.to_string(),
        "meter_code_snapshot": meter_code,
        "house_no_snapshot": house_no,
        "old_serial_no": old_serial,
        "old_final_reading": input.old_final_reading,
        "new_serial_no": input.new_serial_no.trim(),
        "new_initial_reading": input.new_initial_reading,
        "replaced_date": replaced_date,
        "reason": reason,
        "recorded_by": ctx.username,
        "created_at": now.to_rfc3339(),
    });
    let seq1 = emit_sync_event(&mut tx, ctx.tenant_id, "water_meters", meter_uuid, "update", &m_payload).await?;
    let seq2 = emit_sync_event(&mut tx, ctx.tenant_id, "water_meter_replacements", rep_uuid, "create", &r_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "REPLACE",
        "water_meter",
        &meter_uuid.to_string(),
        None,
        Some(&r_payload),
    )
    .await?;
    let dto = load_meter_dto_json(&mut tx, ctx.tenant_id, meter_uuid).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq1.max(seq2), "CLOUD".into());

    Ok(Json(dto))
}

async fn create_bill_in_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    actor: &str,
    input: &CreateWaterBillInput,
) -> ApiResult<(Value, i64)> {
    let period = validate_billing_period(&input.billing_period)?;
    let reading_date = validate_iso_date(&input.reading_date, "วันที่จดมิเตอร์")?;
    let now = Utc::now();

    let m_row = sqlx::query(
        "SELECT m.meter_code, m.household_uuid, m.last_reading, m.status,
                h.house_no, z.name AS zone_name,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                 FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                s.label AS size_label, s.monthly_fee,
                p.name AS plan_name, p.pricing_mode, p.flat_rate_per_unit, p.fixed_monthly_amount, p.min_charge, p.tiers_json
         FROM water_meters m
         JOIN households h ON h.uuid = m.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         JOIN water_meter_sizes s ON s.uuid = m.meter_size_uuid
         JOIN water_rate_plans p ON p.uuid = m.rate_plan_uuid
         WHERE m.tenant_id = $1 AND m.uuid = $2
         FOR UPDATE OF m",
    )
    .bind(tenant_id)
    .bind(input.meter_uuid)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลมิเตอร์น้ำที่ระบุ"))?;

    let status: String = m_row.get("status");
    if status != "active" {
        return Err(ApiError::bad_request("มิเตอร์นี้ไม่ได้อยู่ในสถานะใช้งานปกติ"));
    }
    let meter_code: String = m_row.get("meter_code");
    let dup: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM water_bills WHERE tenant_id = $1 AND meter_uuid = $2 AND billing_period = $3 AND status <> 'voided')",
    )
    .bind(tenant_id)
    .bind(input.meter_uuid)
    .bind(&period)
    .fetch_one(&mut **tx)
    .await?;
    if dup {
        return Err(ApiError::conflict(format!(
            "มิเตอร์ {meter_code} มีบิลรอบ {period} อยู่ในระบบแล้ว"
        )));
    }

    let prev_reading: i64 = m_row.get("last_reading");
    let pricing_mode: String = m_row.get("pricing_mode");
    let tiers_val: Value = m_row.get("tiers_json");
    let tiers: Vec<WaterTierRule> = serde_json::from_value(tiers_val).unwrap_or_default();
    let calc = calculate_water_bill(
        prev_reading,
        input.curr_reading,
        input.is_rollover,
        input.dial_max,
        &pricing_mode,
        m_row.get("flat_rate_per_unit"),
        m_row.get("fixed_monthly_amount"),
        m_row.get("min_charge"),
        &tiers,
        m_row.get("monthly_fee"),
    )?;

    let period_compact = period.replace('-', "");
    let prefix = format!("WBL-{period_compact}-");
    let bill_no =
        next_running_code(tx, tenant_id, "water_bills", "bill_no", &prefix, 4).await?;
    let bill_uuid = Uuid::now_v7();
    let hh_uuid: Uuid = m_row.get("household_uuid");
    let house_no: String = m_row.get("house_no");
    let zone_name: String = m_row.get("zone_name");
    let owner_name = m_row
        .get::<Option<String>, _>("head_name")
        .unwrap_or_else(|| "ไม่ระบุเจ้าบ้าน".into());
    let size_label: String = m_row.get("size_label");
    let plan_name: String = m_row.get("plan_name");
    let breakdown_json = serde_json::to_value(&calc.breakdown).unwrap_or_else(|_| json!([]));

    let inserted = sqlx::query(
        "INSERT INTO water_bills (
            uuid, tenant_id, origin_device_id, version, bill_no, meter_uuid, household_uuid,
            house_no_snapshot, zone_name_snapshot, owner_name_snapshot, meter_code_snapshot,
            meter_size_snapshot, rate_plan_name_snapshot, billing_period, reading_date,
            prev_reading, curr_reading, is_rollover, units_used, water_charge, maintenance_fee,
            total_amount, tier_breakdown_json, status, note, created_by, created_at, updated_at
         ) VALUES (
            $1,$2,'CLOUD',1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'unpaid',$22,$23,$24,$24
         )
         RETURNING uuid, bill_no, meter_uuid, household_uuid, meter_code_snapshot, house_no_snapshot,
                   zone_name_snapshot, owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                   billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                   units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                   status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                   voided_at, voided_by, note, created_by, created_at, updated_at",
    )
    .bind(bill_uuid)
    .bind(tenant_id)
    .bind(&bill_no)
    .bind(input.meter_uuid)
    .bind(hh_uuid)
    .bind(&house_no)
    .bind(&zone_name)
    .bind(&owner_name)
    .bind(&meter_code)
    .bind(&size_label)
    .bind(&plan_name)
    .bind(&period)
    .bind(&reading_date)
    .bind(prev_reading)
    .bind(input.curr_reading)
    .bind(input.is_rollover)
    .bind(calc.units_used)
    .bind(calc.water_charge)
    .bind(calc.maintenance_fee)
    .bind(calc.total_amount)
    .bind(&breakdown_json)
    .bind(input.note.trim())
    .bind(actor)
    .bind(now)
    .fetch_one(&mut **tx)
    .await?;

    sqlx::query(
        "UPDATE water_meters SET last_reading = $1, origin_device_id = 'CLOUD', version = version + 1, updated_at = $2 WHERE uuid = $3",
    )
    .bind(input.curr_reading)
    .bind(now)
    .bind(input.meter_uuid)
    .execute(&mut **tx)
    .await?;

    let bill_json = bill_row_to_json(&inserted);
    let sync_payload = json!({
        "bill_no": bill_no,
        "meter_uuid": input.meter_uuid.to_string(),
        "household_uuid": hh_uuid.to_string(),
        "house_no_snapshot": house_no,
        "zone_name_snapshot": zone_name,
        "owner_name_snapshot": owner_name,
        "meter_code_snapshot": meter_code,
        "meter_size_snapshot": size_label,
        "rate_plan_name_snapshot": plan_name,
        "billing_period": period,
        "reading_date": reading_date,
        "prev_reading": prev_reading,
        "curr_reading": input.curr_reading,
        "is_rollover": input.is_rollover,
        "units_used": calc.units_used,
        "water_charge": calc.water_charge,
        "maintenance_fee": calc.maintenance_fee,
        "total_amount": calc.total_amount,
        "tier_breakdown_json": breakdown_json,
        "status": "unpaid",
        "note": input.note.trim(),
        "created_by": actor,
        "created_at": now.to_rfc3339(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(tx, tenant_id, "water_bills", bill_uuid, "create", &sync_payload).await?;
    write_audit_log(
        tx,
        tenant_id,
        actor,
        "CREATE",
        "water_bill",
        &bill_uuid.to_string(),
        None,
        Some(&json!({ "bill_no": bill_no, "meter_code": meter_code, "total_amount": calc.total_amount })),
    )
    .await?;
    Ok((bill_json, seq))
}

pub async fn create_bill(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateWaterBillInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.readings.create")?;

    let mut tx = state.pool.begin().await?;
    let (bill, seq) = create_bill_in_tx(&mut tx, ctx.tenant_id, &ctx.username, &input).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(bill))
}

pub async fn bulk_create_bills(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(inputs): Json<Vec<CreateWaterBillInput>>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.readings.create")?;
    if inputs.is_empty() {
        return Ok(Json(vec![]));
    }

    let mut tx = state.pool.begin().await?;
    let mut created = Vec::with_capacity(inputs.len());
    let mut max_seq = 0_i64;
    for inp in &inputs {
        let (bill, seq) = create_bill_in_tx(&mut tx, ctx.tenant_id, &ctx.username, inp).await?;
        max_seq = max_seq.max(seq);
        created.push(bill);
    }
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, max_seq, "CLOUD".into());

    Ok(Json(created))
}

pub async fn pay_bill(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(bill_uuid): Path<Uuid>,
    Json(input): Json<PayWaterBillInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.bills.pay")?;

    let method = validate_enum(&input.payment_method, WATER_PAYMENT_METHODS, "วิธีชำระเงิน")?;
    let paid_date = validate_iso_date(&input.paid_date, "วันที่ชำระเงิน")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT bill_no, status FROM water_bills WHERE tenant_id = $1 AND uuid = $2 FOR UPDATE",
    )
    .bind(ctx.tenant_id)
    .bind(bill_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบิลค่าน้ำที่ระบุ"))?;

    let status: String = existing.get("status");
    let bill_no: String = existing.get("bill_no");
    if status == "paid" {
        return Err(ApiError::conflict("บิลนี้ชำระเงินไปแล้ว"));
    }
    validate_water_bill_transition(&status, "paid")?;

    let updated = sqlx::query(
        "UPDATE water_bills
         SET status = 'paid', payment_method = $1, payment_ref = $2, paid_date = $3,
             paid_by = $4, origin_device_id = 'CLOUD', version = version + 1, updated_at = $5
         WHERE tenant_id = $6 AND uuid = $7
         RETURNING uuid, bill_no, meter_uuid, household_uuid, meter_code_snapshot, house_no_snapshot,
                   zone_name_snapshot, owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                   billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                   units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                   status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                   voided_at, voided_by, note, created_by, created_at, updated_at",
    )
    .bind(method)
    .bind(input.payment_ref.trim())
    .bind(&paid_date)
    .bind(&ctx.username)
    .bind(now)
    .bind(ctx.tenant_id)
    .bind(bill_uuid)
    .fetch_one(&mut *tx)
    .await?;

    let sync_payload = json!({
        "bill_no": bill_no,
        "status": "paid",
        "payment_method": method,
        "payment_ref": input.payment_ref.trim(),
        "paid_date": paid_date,
        "paid_by": ctx.username,
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_bills", bill_uuid, "update", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "PAY",
        "water_bill",
        &bill_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(bill_row_to_json(&updated)))
}

pub async fn void_bill(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(bill_uuid): Path<Uuid>,
    Json(input): Json<VoidWaterBillInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("water.bills.void")?;

    let reason = require_trimmed(&input.reason, "เหตุผลการยกเลิกบิล")?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let existing = sqlx::query(
        "SELECT bill_no, meter_uuid, prev_reading, curr_reading, status
         FROM water_bills WHERE tenant_id = $1 AND uuid = $2 FOR UPDATE",
    )
    .bind(ctx.tenant_id)
    .bind(bill_uuid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบิลค่าน้ำที่ระบุ"))?;

    let status: String = existing.get("status");
    let bill_no: String = existing.get("bill_no");
    let meter_uuid: Uuid = existing.get("meter_uuid");
    let prev_reading: i64 = existing.get("prev_reading");
    let curr_reading: i64 = existing.get("curr_reading");
    validate_water_bill_transition(&status, "voided")?;

    let updated = sqlx::query(
        "UPDATE water_bills
         SET status = 'voided', void_reason = $1, voided_at = $2, voided_by = $3,
             origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
         WHERE tenant_id = $4 AND uuid = $5
         RETURNING uuid, bill_no, meter_uuid, household_uuid, meter_code_snapshot, house_no_snapshot,
                   zone_name_snapshot, owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                   billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                   units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                   status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                   voided_at, voided_by, note, created_by, created_at, updated_at",
    )
    .bind(&reason)
    .bind(now)
    .bind(&ctx.username)
    .bind(ctx.tenant_id)
    .bind(bill_uuid)
    .fetch_one(&mut *tx)
    .await?;

    // Revert meter.last_reading if this voided bill was the latest reading
    let meter_last: Option<i64> = sqlx::query_scalar(
        "SELECT last_reading FROM water_meters WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .fetch_optional(&mut *tx)
    .await?;
    if meter_last == Some(curr_reading) {
        sqlx::query(
            "UPDATE water_meters SET last_reading = $1, origin_device_id = 'CLOUD', version = version + 1, updated_at = $2
             WHERE tenant_id = $3 AND uuid = $4",
        )
        .bind(prev_reading)
        .bind(now)
        .bind(ctx.tenant_id)
        .bind(meter_uuid)
        .execute(&mut *tx)
        .await?;
    }

    let sync_payload = json!({
        "bill_no": bill_no,
        "status": "voided",
        "void_reason": reason,
        "voided_at": now.to_rfc3339(),
        "voided_by": ctx.username,
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "water_bills", bill_uuid, "void", &sync_payload).await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "VOID",
        "water_bill",
        &bill_uuid.to_string(),
        None,
        Some(&sync_payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(bill_row_to_json(&updated)))
}
