use std::collections::BTreeMap;

use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;
use village_core::water::round2;

use crate::error::ApiResult;
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct WaterReportQuery {
    pub period: String,
}

#[derive(Deserialize)]
pub struct WaterMeterFilterQuery {
    pub zone_uuid: Option<Uuid>,
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct WaterBillFilterQuery {
    pub billing_period: Option<String>,
    pub status: Option<String>,
}

pub async fn list_sizes(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("water.view")?;
    let rows = sqlx::query(
        "SELECT uuid, code, label, monthly_fee, is_active, updated_at
         FROM water_meter_sizes WHERE tenant_id = $1 ORDER BY is_active DESC, monthly_fee ASC, code ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let u: DateTime<Utc> = r.get("updated_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "code": r.get::<String, _>("code"),
                "label": r.get::<String, _>("label"),
                "monthly_fee": r.get::<f64, _>("monthly_fee"),
                "is_active": r.get::<bool, _>("is_active"),
                "updated_at": u.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_rates(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("water.view")?;
    let rows = sqlx::query(
        "SELECT uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                min_charge, tiers_json, description, is_active, updated_at
         FROM water_rate_plans WHERE tenant_id = $1 ORDER BY is_active DESC, code ASC",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let u: DateTime<Utc> = r.get("updated_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "code": r.get::<String, _>("code"),
                "name": r.get::<String, _>("name"),
                "pricing_mode": r.get::<String, _>("pricing_mode"),
                "flat_rate_per_unit": r.get::<f64, _>("flat_rate_per_unit"),
                "fixed_monthly_amount": r.get::<f64, _>("fixed_monthly_amount"),
                "min_charge": r.get::<f64, _>("min_charge"),
                "tiers": r.get::<Value, _>("tiers_json"),
                "description": r.get::<String, _>("description"),
                "is_active": r.get::<bool, _>("is_active"),
                "updated_at": u.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_meters(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<WaterMeterFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("water.view")?;
    let status = q.status.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let rows = sqlx::query(
        "SELECT m.uuid, m.meter_code, m.serial_no, m.household_uuid, h.household_code, h.house_no,
                h.zone_uuid, z.code AS zcode, z.name AS zname,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                 FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                m.meter_size_uuid, s.code AS scode, s.label AS slabel, s.monthly_fee,
                m.rate_plan_uuid, p.code AS pcode, p.name AS pname, p.pricing_mode,
                m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
         FROM water_meters m
         JOIN households h ON h.uuid = m.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         JOIN water_meter_sizes s ON s.uuid = m.meter_size_uuid
         JOIN water_rate_plans p ON p.uuid = m.rate_plan_uuid
         WHERE m.tenant_id = $1
           AND ($2::uuid IS NULL OR h.zone_uuid = $2)
           AND ($3::text IS NULL OR m.status = $3)
         ORDER BY z.code ASC, h.house_no ASC, m.meter_code ASC",
    )
    .bind(ctx.tenant_id)
    .bind(q.zone_uuid)
    .bind(status)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let hh_uuid: Uuid = r.get("household_uuid");
            let zone_uuid: Uuid = r.get("zone_uuid");
            let size_uuid: Uuid = r.get("meter_size_uuid");
            let plan_uuid: Uuid = r.get("rate_plan_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            let u: DateTime<Utc> = r.get("updated_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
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
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_replacements(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("water.view")?;
    let rows = sqlx::query(
        "SELECT uuid, meter_uuid, meter_code_snapshot, house_no_snapshot, old_serial_no,
                old_final_reading, new_serial_no, new_initial_reading, replaced_date,
                reason, recorded_by, created_at
         FROM water_meter_replacements
         WHERE tenant_id = $1
         ORDER BY replaced_date DESC, created_at DESC LIMIT 500",
    )
    .bind(ctx.tenant_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let meter_uuid: Uuid = r.get("meter_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            json!({
                "id": (idx + 1) as i64,
                "uuid": uuid.to_string(),
                "meter_id": 0,
                "meter_uuid": meter_uuid.to_string(),
                "meter_code": r.get::<String, _>("meter_code_snapshot"),
                "house_no": r.get::<String, _>("house_no_snapshot"),
                "old_serial_no": r.get::<String, _>("old_serial_no"),
                "old_final_reading": r.get::<i64, _>("old_final_reading"),
                "new_serial_no": r.get::<String, _>("new_serial_no"),
                "new_initial_reading": r.get::<i64, _>("new_initial_reading"),
                "replaced_date": r.get::<String, _>("replaced_date"),
                "reason": r.get::<String, _>("reason"),
                "recorded_by": r.get::<String, _>("recorded_by"),
                "created_at": c.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_bills(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<WaterBillFilterQuery>,
) -> ApiResult<Json<Vec<Value>>> {
    ctx.require_permission("water.view")?;
    let period = q.billing_period.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let status = q.status.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let rows = sqlx::query(
        "SELECT uuid, bill_no, meter_uuid, household_uuid, meter_code_snapshot, house_no_snapshot, zone_name_snapshot,
                owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                voided_at, voided_by, note, created_by, created_at, updated_at
         FROM water_bills
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR billing_period = $2)
           AND ($3::text IS NULL OR status = $3)
         ORDER BY billing_period DESC, created_at DESC LIMIT 500",
    )
    .bind(ctx.tenant_id)
    .bind(period)
    .bind(status)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let meter_uuid: Uuid = r.get("meter_uuid");
            let hh_uuid: Uuid = r.get("household_uuid");
            let c: DateTime<Utc> = r.get("created_at");
            let u: DateTime<Utc> = r.get("updated_at");
            let va: Option<DateTime<Utc>> = r.get("voided_at");
            json!({
                "id": (idx + 1) as i64,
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
        })
        .collect();
    Ok(Json(list))
}

pub async fn get_monthly_report(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<WaterReportQuery>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("water.view")?;
    let active_meters: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM water_meters WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(ctx.tenant_id)
    .fetch_one(&state.pool)
    .await?;

    let rows = sqlx::query(
        "SELECT z.code, z.name, b.status, b.units_used, b.total_amount
         FROM water_bills b
         JOIN households h ON h.uuid = b.household_uuid
         JOIN zones z ON z.uuid = h.zone_uuid
         WHERE b.tenant_id = $1 AND b.billing_period = $2",
    )
    .bind(ctx.tenant_id)
    .bind(&q.period)
    .fetch_all(&state.pool)
    .await?;

    let (mut paid_bills, mut unpaid_bills, mut voided_bills, mut total_units) = (0_i64, 0_i64, 0_i64, 0_i64);
    let (mut total_billed, mut total_paid, mut total_unpaid) = (0.0_f64, 0.0_f64, 0.0_f64);
    let mut by_zone: BTreeMap<String, Value> = BTreeMap::new();

    for r in rows {
        let zcode: String = r.get("code");
        let zname: String = r.get("name");
        let status: String = r.get("status");
        let units: i64 = r.get("units_used");
        let amt: f64 = r.get("total_amount");

        if status == "voided" {
            voided_bills += 1;
            continue;
        }
        let entry = by_zone.entry(zcode.clone()).or_insert_with(|| {
            json!({
                "zone_code": zcode,
                "zone_name": zname,
                "bill_count": 0_i64,
                "total_units": 0_i64,
                "billed_amount": 0.0,
                "paid_amount": 0.0,
                "unpaid_amount": 0.0
            })
        });
        entry["bill_count"] = json!(entry["bill_count"].as_i64().unwrap_or(0) + 1);
        entry["total_units"] = json!(entry["total_units"].as_i64().unwrap_or(0) + units);
        entry["billed_amount"] = json!(round2(entry["billed_amount"].as_f64().unwrap_or(0.0) + amt));

        total_units += units;
        total_billed = round2(total_billed + amt);
        if status == "paid" {
            paid_bills += 1;
            total_paid = round2(total_paid + amt);
            entry["paid_amount"] = json!(round2(entry["paid_amount"].as_f64().unwrap_or(0.0) + amt));
        } else {
            unpaid_bills += 1;
            total_unpaid = round2(total_unpaid + amt);
            entry["unpaid_amount"] = json!(round2(entry["unpaid_amount"].as_f64().unwrap_or(0.0) + amt));
        }
    }

    Ok(Json(json!({
        "billing_period": q.period,
        "active_meters": active_meters,
        "billed_meters": paid_bills + unpaid_bills,
        "paid_bills": paid_bills,
        "unpaid_bills": unpaid_bills,
        "voided_bills": voided_bills,
        "total_units": total_units,
        "total_billed": total_billed,
        "total_paid": total_paid,
        "total_unpaid": total_unpaid,
        "by_zone": by_zone.into_values().collect::<Vec<_>>()
    })))
}
