use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::crypto::redact_pii;
use village_core::demographics::{calculate_age_years, classify_age_band, AgeBand};
use village_core::promptpay::validate_promptpay_id;
use village_core::validation::{format_thai_national_id, mask_thai_national_id, require_trimmed};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct ZoneFilterQuery {
    pub active_only: Option<bool>,
}

#[derive(Deserialize)]
pub struct HouseholdFilterQuery {
    pub zone_uuid: Option<Uuid>,
    pub active_only: Option<bool>,
}

#[derive(Deserialize)]
pub struct ResidentFilterQuery {
    pub household_uuid: Option<Uuid>,
    pub zone_uuid: Option<Uuid>,
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct MovementFilterQuery {
    pub movement_type: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
}

#[derive(Deserialize)]
pub struct CertFilterQuery {
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateSettingsInput {
    pub village_name: String,
    #[serde(default)]
    pub moo_no: String,
    #[serde(default)]
    pub subdistrict: String,
    #[serde(default)]
    pub district: String,
    #[serde(default)]
    pub province: String,
    #[serde(default)]
    pub postal_code: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub head_name: String,
    #[serde(default)]
    pub head_title: String,
    #[serde(default)]
    pub cert_prefix: String,
    #[serde(default)]
    pub promptpay_id: String,
    #[serde(default)]
    pub promptpay_account_name: String,
}

pub async fn get_dashboard(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("dashboard.view")?;
    let active_zones: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM zones WHERE tenant_id = $1 AND is_active = TRUE",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;
    let active_households: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM households WHERE tenant_id = $1 AND is_active = TRUE",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;
    let active_residents: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM residents WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;

    let today = Local::now().date_naive();
    let dobs: Vec<Option<String>> = sqlx::query_scalar(
        "SELECT birth_date FROM residents WHERE tenant_id = $1 AND status = 'active' AND birth_date IS NOT NULL",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;
    let elderly_count = dobs
        .iter()
        .filter(|d| calculate_age_years(d.as_deref(), today).is_some_and(|a| a >= 60))
        .count() as i64;

    let month_prefix = Local::now().format("%Y-%m").to_string();
    let certificates_this_month: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM certificates WHERE tenant_id = $1 AND status = 'issued' AND issued_date LIKE $2",
    )
    .bind(ctx.tenant_id)
    .bind(format!("{month_prefix}%"))
    .fetch_one(&state.pool)
    .await?;

    let mv_rows = sqlx::query(
        "SELECT uuid, resident_name_snapshot, movement_type, from_house_no_snapshot, to_house_no_snapshot, effective_date, reason, recorded_by, created_at
         FROM resident_movements
         WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 10",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let recent_movements: Vec<Value> = mv_rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let created: DateTime<Utc> = r.get("created_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "resident_id": 0,
                "resident_name_snapshot": r.get::<String, _>("resident_name_snapshot"),
                "movement_type": r.get::<String, _>("movement_type"),
                "from_household_id": Value::Null,
                "from_house_no_snapshot": r.get::<Option<String>, _>("from_house_no_snapshot"),
                "to_household_id": Value::Null,
                "to_house_no_snapshot": r.get::<Option<String>, _>("to_house_no_snapshot"),
                "effective_date": r.get::<String, _>("effective_date"),
                "reason": r.get::<String, _>("reason"),
                "recorded_by": r.get::<String, _>("recorded_by"),
                "created_at": created.to_rfc3339(),
            })
        })
        .collect();

    Ok(Json(json!({
        "active_zones": active_zones,
        "active_households": active_households,
        "active_residents": active_residents,
        "elderly_count": elderly_count,
        "certificates_this_month": certificates_this_month,
        "recent_movements": recent_movements
    })))
}

pub async fn list_zones(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ZoneFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("zones.view")?;
    let active_only = q.active_only.unwrap_or(false);
    let rows = sqlx::query(
        "SELECT z.uuid, z.code, z.name, z.leader_name, z.description, z.is_active, z.created_at, z.updated_at,
                (SELECT COUNT(*) FROM households h WHERE h.zone_uuid = z.uuid AND h.is_active = TRUE) AS hh_cnt,
                (SELECT COUNT(*) FROM residents r JOIN households h ON h.uuid = r.household_uuid WHERE h.zone_uuid = z.uuid AND r.status = 'active') AS res_cnt
         FROM zones z
         WHERE z.tenant_id = $1 AND ($2 = FALSE OR z.is_active = TRUE)
         ORDER BY z.is_active DESC, z.code ASC",
    )
    .bind(ctx.tenant_id)
    .bind(active_only)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let c: DateTime<Utc> = r.get("created_at");
            let u: DateTime<Utc> = r.get("updated_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "code": r.get::<String, _>("code"),
                "name": r.get::<String, _>("name"),
                "leader_name": r.get::<String, _>("leader_name"),
                "description": r.get::<String, _>("description"),
                "is_active": r.get::<bool, _>("is_active"),
                "household_count": r.get::<i64, _>("hh_cnt"),
                "resident_count": r.get::<i64, _>("res_cnt"),
                "created_at": c.to_rfc3339(),
                "updated_at": u.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_households(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<HouseholdFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("households.view")?;
    let active_only = q.active_only.unwrap_or(false);
    let rows = sqlx::query(
        "SELECT h.uuid, h.household_code, h.house_no, h.zone_uuid, z.code AS zcode, z.name AS zname,
                h.house_type, h.address_detail, h.phone, h.note, h.is_active, h.created_at, h.updated_at,
                (SELECT r.uuid FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_uuid,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name) FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                (SELECT COUNT(*) FROM residents r WHERE r.household_uuid = h.uuid AND r.status = 'active') AS res_cnt
         FROM households h
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE h.tenant_id = $1
           AND ($2::uuid IS NULL OR h.zone_uuid = $2)
           AND ($3 = FALSE OR h.is_active = TRUE)
         ORDER BY h.is_active DESC, z.code ASC, h.house_no ASC",
    )
    .bind(ctx.tenant_id)
    .bind(q.zone_uuid)
    .bind(active_only)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let zone_uuid: Uuid = r.get("zone_uuid");
            let head_uuid: Option<Uuid> = r.get("head_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            let u: DateTime<Utc> = r.get("updated_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "household_code": r.get::<String, _>("household_code"),
                "house_no": r.get::<String, _>("house_no"),
                "zone_id": 0,
                "zone_uuid": zone_uuid.to_string(),
                "zone_code": r.get::<String, _>("zcode"),
                "zone_name": r.get::<String, _>("zname"),
                "house_type": r.get::<String, _>("house_type"),
                "address_detail": r.get::<String, _>("address_detail"),
                "phone": r.get::<String, _>("phone"),
                "note": r.get::<String, _>("note"),
                "is_active": r.get::<bool, _>("is_active"),
                "head_resident_id": Value::Null,
                "head_resident_uuid": head_uuid.map(|u| u.to_string()),
                "head_full_name": r.get::<Option<String>, _>("head_name"),
                "active_resident_count": r.get::<i64, _>("res_cnt"),
                "created_at": c.to_rfc3339(),
                "updated_at": u.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn get_household_detail(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(hh_uuid): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("households.view")?;
    let h = sqlx::query(
        "SELECT h.uuid, h.household_code, h.house_no, h.zone_uuid, z.code AS zcode, z.name AS zname,
                h.house_type, h.address_detail, h.phone, h.note, h.is_active, h.created_at, h.updated_at,
                (SELECT r.uuid FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_uuid,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name) FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                (SELECT COUNT(*) FROM residents r WHERE r.household_uuid = h.uuid AND r.status = 'active') AS res_cnt
         FROM households h
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE h.tenant_id = $1 AND h.uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(hh_uuid)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลบ้านเลขที่ที่ระบุ"))?;

    let zone_uuid: Uuid = h.get("zone_uuid");
    let head_uuid: Option<Uuid> = h.get("head_uuid");
    let hc: DateTime<Utc> = h.get("created_at");
    let hu: DateTime<Utc> = h.get("updated_at");
    let household = json!({
        "id": 0,
        "uuid": hh_uuid.to_string(),
        "household_code": h.get::<String, _>("household_code"),
        "house_no": h.get::<String, _>("house_no"),
        "zone_id": 0,
        "zone_uuid": zone_uuid.to_string(),
        "zone_code": h.get::<String, _>("zcode"),
        "zone_name": h.get::<String, _>("zname"),
        "house_type": h.get::<String, _>("house_type"),
        "address_detail": h.get::<String, _>("address_detail"),
        "phone": h.get::<String, _>("phone"),
        "note": h.get::<String, _>("note"),
        "is_active": h.get::<bool, _>("is_active"),
        "head_resident_id": Value::Null,
        "head_resident_uuid": head_uuid.map(|u| u.to_string()),
        "head_full_name": h.get::<Option<String>, _>("head_name"),
        "active_resident_count": h.get::<i64, _>("res_cnt"),
        "created_at": hc.to_rfc3339(),
        "updated_at": hu.to_rfc3339(),
    });

    let today = Local::now().date_naive();
    let res_rows = sqlx::query(
        "SELECT r.uuid, r.resident_code, r.household_uuid, h.household_code, h.house_no, h.zone_uuid, z.name AS zname,
                r.title_name, r.first_name, r.last_name, r.national_id,
                r.national_id_encrypted, r.national_id_masked,
                r.gender, r.birth_date,
                r.relation_to_head, r.status, r.phone, r.occupation, r.vulnerability_flags,
                r.moved_in_date, r.moved_out_date, r.note, r.created_at, r.updated_at
         FROM residents r
         JOIN households h ON h.uuid = r.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE r.tenant_id = $1 AND r.household_uuid = $2
         ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END,
                  CASE r.relation_to_head WHEN 'head' THEN 0 ELSE 1 END,
                  r.first_name ASC",
    )
    .bind(ctx.tenant_id)
    .bind(hh_uuid)
    .fetch_all(&state.pool)
    .await?;

    let residents: Vec<Value> = res_rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| resident_row_to_json(idx, r, today))
        .collect();

    Ok(Json(json!({ "household": household, "residents": residents })))
}

fn resident_row_to_json(idx: usize, r: sqlx::postgres::PgRow, today: chrono::NaiveDate) -> Value {
    let uuid: Uuid = r.get("uuid");
    let hh_uuid: Uuid = r.get("household_uuid");
    let zone_uuid: Uuid = r.get("zone_uuid");
    let title: String = r.get("title_name");
    let first: String = r.get("first_name");
    let last: String = r.get("last_name");
    let nid: Option<String> = r.get("national_id");
    let nid_enc: Option<String> = r.get("national_id_encrypted");
    let nid_masked: Option<String> = r.get("national_id_masked");
    let birth_date: Option<String> = r.get("birth_date");
    let (nid_display, masked, has_nid) = if nid_enc.as_deref().is_some_and(|s| !s.is_empty()) {
        (
            nid_masked
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "x-xxxx-xxxxx-xx-x".to_string()),
            true,
            true,
        )
    } else {
        match nid.as_deref() {
            Some(d) if !d.is_empty() => (mask_thai_national_id(d), true, true),
            _ => ("-".to_string(), false, false),
        }
    };
    let c: DateTime<Utc> = r.get("created_at");
    let u: DateTime<Utc> = r.get("updated_at");
    json!({
        "id": (idx + 1) as i64,
        "uuid": uuid.to_string(),
        "resident_code": r.get::<String, _>("resident_code"),
        "household_id": 0,
        "household_uuid": hh_uuid.to_string(),
        "household_code": r.get::<String, _>("household_code"),
        "house_no": r.get::<String, _>("house_no"),
        "zone_id": 0,
        "zone_uuid": zone_uuid.to_string(),
        "zone_name": r.get::<String, _>("zname"),
        "title_name": title,
        "first_name": first,
        "last_name": last,
        "full_name": format!("{title}{first} {last}"),
        "national_id_display": nid_display,
        "national_id_masked": masked,
        "has_national_id": has_nid,
        "gender": r.get::<String, _>("gender"),
        "birth_date": birth_date,
        "age_years": calculate_age_years(birth_date.as_deref(), today),
        "relation_to_head": r.get::<String, _>("relation_to_head"),
        "status": r.get::<String, _>("status"),
        "phone": r.get::<String, _>("phone"),
        "occupation": r.get::<String, _>("occupation"),
        "vulnerability_flags": r.get::<Value, _>("vulnerability_flags"),
        "moved_in_date": r.get::<Option<String>, _>("moved_in_date"),
        "moved_out_date": r.get::<Option<String>, _>("moved_out_date"),
        "note": r.get::<String, _>("note"),
        "created_at": c.to_rfc3339(),
        "updated_at": u.to_rfc3339(),
    })
}

pub async fn list_residents(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ResidentFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("residents.view")?;
    let today = Local::now().date_naive();
    let status_filter = q.status.as_deref().map(str::trim).filter(|s| !s.is_empty());

    let rows = sqlx::query(
        "SELECT r.uuid, r.resident_code, r.household_uuid, h.household_code, h.house_no, h.zone_uuid, z.name AS zname,
                r.title_name, r.first_name, r.last_name, r.national_id,
                r.national_id_encrypted, r.national_id_masked,
                r.gender, r.birth_date,
                r.relation_to_head, r.status, r.phone, r.occupation, r.vulnerability_flags,
                r.moved_in_date, r.moved_out_date, r.note, r.created_at, r.updated_at
         FROM residents r
         JOIN households h ON h.uuid = r.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE r.tenant_id = $1
           AND ($2::uuid IS NULL OR r.household_uuid = $2)
           AND ($3::uuid IS NULL OR h.zone_uuid = $3)
           AND ($4::text IS NULL OR r.status = $4)
         ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, h.house_no ASC, r.first_name ASC",
    )
    .bind(ctx.tenant_id)
    .bind(q.household_uuid)
    .bind(q.zone_uuid)
    .bind(status_filter)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| resident_row_to_json(idx, r, today))
        .collect();
    Ok(Json(list))
}

pub async fn reveal_resident_national_id(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(resident_uuid): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("residents.view_national_id")?;

    let row = sqlx::query(
        "SELECT resident_code, national_id, national_id_encrypted
         FROM residents
         WHERE tenant_id = $1 AND uuid = $2",
    )
    .bind(ctx.tenant_id)
    .bind(resident_uuid)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลประชากรที่ระบุ"))?;

    let resident_code: String = row.get("resident_code");
    let legacy_plain: Option<String> = row.get("national_id");
    let encrypted: Option<String> = row.get("national_id_encrypted");

    let formatted = if let Some(enc) = encrypted.as_deref().filter(|s| !s.is_empty()) {
        let plain = state
            .pii_cipher
            .reveal_national_id(enc)
            .map_err(|e| ApiError::internal(format!("decrypt national_id failed: {e}")))?;
        format_thai_national_id(&plain)
    } else if let Some(plain) = legacy_plain.as_deref().filter(|s| !s.is_empty()) {
        format_thai_national_id(plain)
    } else {
        return Err(ApiError::not_found(
            "ลูกบ้านรายนี้ยังไม่มีข้อมูลเลขบัตรประชาชน",
        ));
    };

    let audit_meta = redact_pii(
        &json!({
            "resident_code": resident_code,
            "field": "national_id",
            "action": "on_demand_reveal"
        })
        .to_string(),
    );
    let _ = sqlx::query(
        "INSERT INTO audit_logs (uuid, tenant_id, username, action, entity_type, entity_id, before_json, after_json, created_at)
         VALUES ($1, $2, $3, 'PII_REVEAL', 'resident', $4, NULL, $5, $6)",
    )
    .bind(Uuid::now_v7())
    .bind(ctx.tenant_id)
    .bind(&ctx.username)
    .bind(resident_uuid.to_string())
    .bind(audit_meta)
    .bind(Utc::now())
    .execute(&state.pool)
    .await;

    Ok(Json(json!({ "national_id_display": formatted })))
}

pub async fn list_movements(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<MovementFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("movements.view")?;
    let mtype = q.movement_type.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let d_from = q.date_from.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let d_to = q.date_to.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let rows = sqlx::query(
        "SELECT uuid, resident_uuid, resident_name_snapshot, movement_type,
                from_household_uuid, from_house_no_snapshot, to_household_uuid, to_house_no_snapshot,
                effective_date, reason, recorded_by, created_at
         FROM resident_movements
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR movement_type = $2)
           AND ($3::text IS NULL OR effective_date >= $3)
           AND ($4::text IS NULL OR effective_date <= $4)
         ORDER BY effective_date DESC, created_at DESC LIMIT 500",
    )
    .bind(ctx.tenant_id)
    .bind(mtype)
    .bind(d_from)
    .bind(d_to)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let resident_uuid: Uuid = r.get("resident_uuid");
            let from_hh: Option<Uuid> = r.get("from_household_uuid");
            let to_hh: Option<Uuid> = r.get("to_household_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "resident_id": 0,
                "resident_uuid": resident_uuid.to_string(),
                "resident_name_snapshot": r.get::<String, _>("resident_name_snapshot"),
                "movement_type": r.get::<String, _>("movement_type"),
                "from_household_id": Value::Null,
                "from_household_uuid": from_hh.map(|u| u.to_string()),
                "from_house_no_snapshot": r.get::<Option<String>, _>("from_house_no_snapshot"),
                "to_household_id": Value::Null,
                "to_household_uuid": to_hh.map(|u| u.to_string()),
                "to_house_no_snapshot": r.get::<Option<String>, _>("to_house_no_snapshot"),
                "effective_date": r.get::<String, _>("effective_date"),
                "reason": r.get::<String, _>("reason"),
                "recorded_by": r.get::<String, _>("recorded_by"),
                "created_at": c.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_certificates(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<CertFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("certificates.view")?;
    let status = q.status.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let rows = sqlx::query(
        "SELECT uuid, cert_no, cert_type, resident_uuid, household_uuid, resident_name_snapshot, house_no_snapshot, purpose, issued_date,
                signer_name_snapshot, signer_title_snapshot, status, void_reason, voided_at, voided_by, created_by, created_at
         FROM certificates
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR status = $2)
         ORDER BY created_at DESC LIMIT 500",
    )
    .bind(ctx.tenant_id)
    .bind(status)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let resident_uuid: Option<Uuid> = r.get("resident_uuid");
            let household_uuid: Uuid = r.get("household_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            let va: Option<DateTime<Utc>> = r.get("voided_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "cert_no": r.get::<String, _>("cert_no"),
                "cert_type": r.get::<String, _>("cert_type"),
                "resident_id": Value::Null,
                "resident_uuid": resident_uuid.map(|u| u.to_string()),
                "household_id": 0,
                "household_uuid": household_uuid.to_string(),
                "resident_name_snapshot": r.get::<Option<String>, _>("resident_name_snapshot"),
                "house_no_snapshot": r.get::<String, _>("house_no_snapshot"),
                "purpose": r.get::<String, _>("purpose"),
                "issued_date": r.get::<String, _>("issued_date"),
                "signer_name_snapshot": r.get::<String, _>("signer_name_snapshot"),
                "signer_title_snapshot": r.get::<String, _>("signer_title_snapshot"),
                "status": r.get::<String, _>("status"),
                "void_reason": r.get::<Option<String>, _>("void_reason"),
                "voided_at": va.map(|d| d.to_rfc3339()),
                "voided_by": r.get::<Option<String>, _>("voided_by"),
                "created_by": r.get::<String, _>("created_by"),
                "created_at": c.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn get_demographics(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("reports.view")?;
    let total_households: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM households WHERE tenant_id = $1 AND is_active = TRUE",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;

    let z_rows = sqlx::query(
        "SELECT z.code, z.name,
                (SELECT COUNT(*) FROM households h WHERE h.zone_uuid = z.uuid AND h.is_active = TRUE) AS hh_cnt,
                (SELECT COUNT(*) FROM residents r JOIN households h ON h.uuid = r.household_uuid WHERE h.zone_uuid = z.uuid AND r.status = 'active') AS res_cnt
         FROM zones z WHERE z.tenant_id = $1 AND z.is_active = TRUE ORDER BY z.code ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;
    let by_zone: Vec<Value> = z_rows
        .into_iter()
        .map(|r| {
            json!({
                "zone_code": r.get::<String, _>("code"),
                "zone_name": r.get::<String, _>("name"),
                "households": r.get::<i64, _>("hh_cnt"),
                "residents": r.get::<i64, _>("res_cnt"),
            })
        })
        .collect();

    let res_rows = sqlx::query(
        "SELECT gender, birth_date, vulnerability_flags FROM residents WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let today = Local::now().date_naive();
    let total_active_residents = res_rows.len() as i64;
    let (mut male, mut female, mut other) = (0_i64, 0_i64, 0_i64);
    let mut bands: BTreeMap<&str, i64> = BTreeMap::from([
        ("child_under_6", 0),
        ("school_age_6_to_14", 0),
        ("working_age_15_to_59", 0),
        ("elderly_60_plus", 0),
        ("unknown", 0),
    ]);
    let mut vulns: BTreeMap<&str, i64> = BTreeMap::from([
        ("elderly", 0),
        ("disabled", 0),
        ("bedridden", 0),
        ("low_income", 0),
    ]);

    for r in res_rows {
        let g: String = r.get("gender");
        match g.as_str() {
            "male" => male += 1,
            "female" => female += 1,
            _ => other += 1,
        }
        let dob: Option<String> = r.get("birth_date");
        let age = calculate_age_years(dob.as_deref(), today);
        let bkey = match classify_age_band(age) {
            AgeBand::ChildUnder6 => "child_under_6",
            AgeBand::SchoolAge6To14 => "school_age_6_to_14",
            AgeBand::WorkingAge15To59 => "working_age_15_to_59",
            AgeBand::Elderly60Plus => "elderly_60_plus",
            AgeBand::Unknown => "unknown",
        };
        *bands.entry(bkey).or_insert(0) += 1;

        let vf: Value = r.get("vulnerability_flags");
        if let Some(arr) = vf.as_array() {
            for item in arr {
                if let Some(k) = item.as_str() {
                    if let Some(cnt) = vulns.get_mut(k) {
                        *cnt += 1;
                    }
                }
            }
        }
    }

    Ok(Json(json!({
        "total_households": total_households,
        "total_active_residents": total_active_residents,
        "male_count": male,
        "female_count": female,
        "other_gender_count": other,
        "by_zone": by_zone,
        "by_age_band": [
            { "key": "child_under_6", "label": AgeBand::ChildUnder6.label_th(), "count": bands["child_under_6"] },
            { "key": "school_age_6_to_14", "label": AgeBand::SchoolAge6To14.label_th(), "count": bands["school_age_6_to_14"] },
            { "key": "working_age_15_to_59", "label": AgeBand::WorkingAge15To59.label_th(), "count": bands["working_age_15_to_59"] },
            { "key": "elderly_60_plus", "label": AgeBand::Elderly60Plus.label_th(), "count": bands["elderly_60_plus"] },
            { "key": "unknown", "label": AgeBand::Unknown.label_th(), "count": bands["unknown"] }
        ],
        "by_vulnerability": [
            { "key": "elderly", "label": "ผู้สูงอายุต้องดูแลพิเศษ", "count": vulns["elderly"] },
            { "key": "disabled", "label": "ผู้พิการ", "count": vulns["disabled"] },
            { "key": "bedridden", "label": "ผู้ป่วยติดเตียง", "count": vulns["bedridden"] },
            { "key": "low_income", "label": "ผู้มีรายได้น้อย / สวัสดิการ", "count": vulns["low_income"] }
        ]
    })))
}

pub async fn get_settings(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Value>> {
    let row = sqlx::query(
        "SELECT village_name, moo_no, subdistrict, district, province, postal_code, phone, head_name, head_title, cert_prefix, promptpay_id, promptpay_account_name
         FROM village_settings WHERE tenant_id = $1",
    )
    .bind(ctx.tenant_id)
    .fetch_optional(&state.pool)
    .await?;

    if let Some(r) = row {
        Ok(Json(json!({
            "village_name": r.get::<String, _>("village_name"),
            "moo_no": r.get::<String, _>("moo_no"),
            "subdistrict": r.get::<String, _>("subdistrict"),
            "district": r.get::<String, _>("district"),
            "province": r.get::<String, _>("province"),
            "postal_code": r.get::<String, _>("postal_code"),
            "phone": r.get::<String, _>("phone"),
            "head_name": r.get::<String, _>("head_name"),
            "head_title": r.get::<String, _>("head_title"),
            "cert_prefix": r.get::<String, _>("cert_prefix"),
            "promptpay_id": r.get::<String, _>("promptpay_id"),
            "promptpay_account_name": r.get::<String, _>("promptpay_account_name"),
        })))
    } else {
        Ok(Json(json!({
            "village_name": "The Village",
            "moo_no": "", "subdistrict": "", "district": "", "province": "",
            "postal_code": "", "phone": "", "head_name": "", "head_title": "ผู้ใหญ่บ้าน", "cert_prefix": "CERT",
            "promptpay_id": "", "promptpay_account_name": ""
        })))
    }
}

pub async fn update_settings(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<UpdateSettingsInput>,
) -> ApiResult<Json<Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("settings.general")?;

    let village_name = require_trimmed(&input.village_name, "ชื่อหมู่บ้าน")?;
    let cert_prefix = if input.cert_prefix.trim().is_empty() {
        "CERT".to_string()
    } else {
        input.cert_prefix.trim().to_uppercase()
    };
    let head_title = if input.head_title.trim().is_empty() {
        "ผู้ใหญ่บ้าน".to_string()
    } else {
        input.head_title.trim().to_string()
    };
    let promptpay_id = if input.promptpay_id.trim().is_empty() {
        String::new()
    } else {
        let _ = validate_promptpay_id(&input.promptpay_id)?;
        input.promptpay_id.trim().chars().filter(|c| c.is_ascii_digit()).collect()
    };
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO village_settings (
            tenant_id, village_name, moo_no, subdistrict, district, province,
            postal_code, phone, head_name, head_title, cert_prefix,
            promptpay_id, promptpay_account_name, version, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14)
         ON CONFLICT (tenant_id) DO UPDATE SET
            village_name = EXCLUDED.village_name,
            moo_no = EXCLUDED.moo_no,
            subdistrict = EXCLUDED.subdistrict,
            district = EXCLUDED.district,
            province = EXCLUDED.province,
            postal_code = EXCLUDED.postal_code,
            phone = EXCLUDED.phone,
            head_name = EXCLUDED.head_name,
            head_title = EXCLUDED.head_title,
            cert_prefix = EXCLUDED.cert_prefix,
            promptpay_id = EXCLUDED.promptpay_id,
            promptpay_account_name = EXCLUDED.promptpay_account_name,
            version = village_settings.version + 1,
            updated_at = EXCLUDED.updated_at",
    )
    .bind(ctx.tenant_id)
    .bind(&village_name)
    .bind(input.moo_no.trim())
    .bind(input.subdistrict.trim())
    .bind(input.district.trim())
    .bind(input.province.trim())
    .bind(input.postal_code.trim())
    .bind(input.phone.trim())
    .bind(input.head_name.trim())
    .bind(&head_title)
    .bind(&cert_prefix)
    .bind(&promptpay_id)
    .bind(input.promptpay_account_name.trim())
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let payload = json!({
        "village_name": village_name,
        "moo_no": input.moo_no.trim(),
        "subdistrict": input.subdistrict.trim(),
        "district": input.district.trim(),
        "province": input.province.trim(),
        "postal_code": input.postal_code.trim(),
        "phone": input.phone.trim(),
        "head_name": input.head_name.trim(),
        "head_title": head_title,
        "cert_prefix": cert_prefix,
        "promptpay_id": promptpay_id,
        "promptpay_account_name": input.promptpay_account_name.trim(),
        "updated_at": now.to_rfc3339(),
    });
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "village_settings",
        ctx.tenant_id,
        "update",
        &payload,
    )
    .await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "village_settings",
        "default",
        None,
        Some(&payload),
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(payload))
}

pub async fn list_audit_logs(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("settings.audit")?;
    let rows = sqlx::query(
        "SELECT username, action, entity_type, entity_id, before_json, after_json, created_at
         FROM audit_logs
         WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 500",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let c: DateTime<Utc> = r.get("created_at");
            json!({
                "id": (idx + 1) as i64,
                "username": r.get::<String, _>("username"),
                "action": r.get::<String, _>("action"),
                "entity_type": r.get::<String, _>("entity_type"),
                "entity_id": r.get::<String, _>("entity_id"),
                "before_json": r.get::<Option<String>, _>("before_json"),
                "after_json": r.get::<Option<String>, _>("after_json"),
                "created_at": c.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}
