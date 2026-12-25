use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::domain_guard::{parse_water_scan_code, WaterScanTarget};
use village_core::promptpay::build_promptpay_emv_payload;
use village_core::water::{calculate_water_bill, WaterTierRule, WATER_PAYMENT_METHODS};

use crate::config::resolve_effective_public_base_url;
use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

#[derive(Deserialize)]
pub struct LookupQuery {
    pub code: String,
}

#[derive(Deserialize)]
pub struct RecordReadingInput {
    pub meter_code: String,
    pub billing_period: String,
    pub curr_reading: i64,
    pub reading_date: Option<String>,
    #[serde(default)]
    pub is_rollover: bool,
    pub dial_max: Option<i64>,
    #[serde(default)]
    pub note: String,
}

#[derive(Deserialize)]
pub struct PayBillInput {
    pub bill_no: String,
    pub payment_method: String,
    #[serde(default)]
    pub payment_ref: String,
    pub paid_date: Option<String>,
}

/// Enforces Public HTTPS Domain access for water scan writes while allowing field staff
/// with explicit RBAC (`water.readings.create` / `water.bills.pay`) to operate on Web View
/// without requiring full `WEB_WRITE_ENABLED=true` across general admin pages.
fn ensure_water_scan_ready(state: &ServerState, headers: &HeaderMap) -> ApiResult<String> {
    resolve_effective_public_base_url(state.config.public_base_url.as_deref(), headers).ok_or_else(
        || {
            ApiError::forbidden(
                "ระบบสแกนบันทึกและรับค่าน้ำต้องเปิดใช้งานผ่าน Public HTTPS Domain เท่านั้น (https://<domain>)",
            )
        },
    )
}

async fn load_promptpay_settings(
    pool: &sqlx::PgPool,
    tenant_id: Uuid,
) -> (String, String) {
    sqlx::query_as::<_, (String, String)>(
        "SELECT promptpay_id, promptpay_account_name FROM village_settings WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .unwrap_or_default()
}

fn build_promptpay_for_bill(
    promptpay_id: &str,
    status: &str,
    total_amount: f64,
) -> Option<String> {
    if status != "unpaid" || promptpay_id.trim().is_empty() || total_amount <= 0.0 {
        return None;
    }
    build_promptpay_emv_payload(promptpay_id, Some(total_amount)).ok()
}

fn bill_row_to_json(r: &sqlx::postgres::PgRow) -> Value {
    let uuid: Uuid = r.get("uuid");
    let c: DateTime<Utc> = r.get("created_at");
    let u: DateTime<Utc> = r.get("updated_at");
    let va: Option<DateTime<Utc>> = r.get("voided_at");
    json!({
        "id": 0,
        "uuid": uuid.to_string(),
        "bill_no": r.get::<String, _>("bill_no"),
        "meter_id": 0,
        "meter_code": r.get::<String, _>("meter_code_snapshot"),
        "household_id": 0,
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

async fn emit_sync_event(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    entity_type: &str,
    entity_uuid: Uuid,
    operation: &str,
    payload: &Value,
) -> ApiResult<i64> {
    let event_id = Uuid::now_v7().to_string();
    let seq: i64 = sqlx::query_scalar(
        "INSERT INTO sync_events (event_id, tenant_id, origin_device_id, entity_type, entity_uuid, operation, payload_json)
         VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6)
         RETURNING seq",
    )
    .bind(event_id)
    .bind(tenant_id)
    .bind(entity_type)
    .bind(entity_uuid.to_string())
    .bind(operation)
    .bind(payload)
    .fetch_one(&mut **tx)
    .await?;
    Ok(seq)
}

async fn fetch_actor_username(pool: &sqlx::PgPool, user_id: Uuid) -> String {
    sqlx::query_scalar::<_, String>("SELECT username FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "cloud-staff".into())
}

/// GET /api/v1/water/scan/lookup?code=...
pub async fn lookup_scan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<LookupQuery>,
) -> ApiResult<Json<Value>> {
    ctx.require_permission("water.view")?;
    let target = parse_water_scan_code(&q.code)?;
    let (pp_id, pp_name) = load_promptpay_settings(&state.pool, ctx.tenant_id).await;

    match target {
        WaterScanTarget::Meter(meter_code) => {
            let row = sqlx::query(
                "SELECT m.uuid, m.meter_code, m.serial_no, h.household_code, h.house_no, z.code AS zcode, z.name AS zname,
                        (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                         FROM residents r WHERE r.household_uuid = h.uuid AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1) AS head_name,
                        s.code AS scode, s.label AS slabel, s.monthly_fee,
                        p.code AS pcode, p.name AS pname, p.pricing_mode,
                        p.flat_rate_per_unit, p.fixed_monthly_amount, p.min_charge, p.tiers_json,
                        m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
                 FROM water_meters m
                 JOIN households h ON h.uuid = m.household_uuid
                 JOIN zones z ON z.uuid = h.zone_uuid
                 JOIN water_meter_sizes s ON s.uuid = m.meter_size_uuid
                 JOIN water_rate_plans p ON p.uuid = m.rate_plan_uuid
                 WHERE m.tenant_id = $1 AND UPPER(m.meter_code) = $2",
            )
            .bind(ctx.tenant_id)
            .bind(&meter_code)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| ApiError::bad_request(format!("ไม่พบมิเตอร์รหัส {meter_code} ในระบบ")))?;

            let m_uuid: Uuid = row.get("uuid");
            let c: DateTime<Utc> = row.get("created_at");
            let u: DateTime<Utc> = row.get("updated_at");

            let latest_unpaid = sqlx::query(
                "SELECT uuid, bill_no, meter_code_snapshot, house_no_snapshot, zone_name_snapshot,
                        owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                        billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                        units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                        status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                        voided_at, voided_by, note, created_by, created_at, updated_at
                 FROM water_bills
                 WHERE tenant_id = $1 AND meter_uuid = $2 AND status = 'unpaid'
                 ORDER BY billing_period DESC, created_at DESC LIMIT 1",
            )
            .bind(ctx.tenant_id)
            .bind(m_uuid)
            .fetch_optional(&state.pool)
            .await?;

            let unpaid_bill_json = latest_unpaid.as_ref().map(bill_row_to_json);
            let unpaid_promptpay = latest_unpaid.as_ref().and_then(|b| {
                build_promptpay_for_bill(&pp_id, "unpaid", b.get::<f64, _>("total_amount"))
            });

            Ok(Json(json!({
                "kind": "meter",
                "meter": {
                    "id": 0,
                    "uuid": m_uuid.to_string(),
                    "meter_code": row.get::<String, _>("meter_code"),
                    "serial_no": row.get::<String, _>("serial_no"),
                    "household_id": 0,
                    "household_code": row.get::<String, _>("household_code"),
                    "house_no": row.get::<String, _>("house_no"),
                    "zone_id": 0,
                    "zone_code": row.get::<String, _>("zcode"),
                    "zone_name": row.get::<String, _>("zname"),
                    "head_full_name": row.get::<Option<String>, _>("head_name"),
                    "meter_size_id": 0,
                    "meter_size_code": row.get::<String, _>("scode"),
                    "meter_size_label": row.get::<String, _>("slabel"),
                    "meter_monthly_fee": row.get::<f64, _>("monthly_fee"),
                    "rate_plan_id": 0,
                    "rate_plan_code": row.get::<String, _>("pcode"),
                    "rate_plan_name": row.get::<String, _>("pname"),
                    "pricing_mode": row.get::<String, _>("pricing_mode"),
                    "last_reading": row.get::<i64, _>("last_reading"),
                    "status": row.get::<String, _>("status"),
                    "installed_date": row.get::<Option<String>, _>("installed_date"),
                    "note": row.get::<String, _>("note"),
                    "created_at": c.to_rfc3339(),
                    "updated_at": u.to_rfc3339(),
                },
                "rate_plan": {
                    "pricing_mode": row.get::<String, _>("pricing_mode"),
                    "flat_rate_per_unit": row.get::<f64, _>("flat_rate_per_unit"),
                    "fixed_monthly_amount": row.get::<f64, _>("fixed_monthly_amount"),
                    "min_charge": row.get::<f64, _>("min_charge"),
                    "tiers": row.get::<Value, _>("tiers_json"),
                },
                "unpaid_bill": unpaid_bill_json,
                "promptpay_payload": unpaid_promptpay,
                "promptpay_account_name": pp_name,
            })))
        }
        WaterScanTarget::Bill(bill_no) => {
            let row = sqlx::query(
                "SELECT uuid, bill_no, meter_code_snapshot, house_no_snapshot, zone_name_snapshot,
                        owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                        billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                        units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                        status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                        voided_at, voided_by, note, created_by, created_at, updated_at
                 FROM water_bills
                 WHERE tenant_id = $1 AND UPPER(bill_no) = $2",
            )
            .bind(ctx.tenant_id)
            .bind(&bill_no)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| ApiError::bad_request(format!("ไม่พบบิลค่าน้ำเลขที่ {bill_no} ในระบบ")))?;

            let status: String = row.get("status");
            let total: f64 = row.get("total_amount");
            Ok(Json(json!({
                "kind": "bill",
                "bill": bill_row_to_json(&row),
                "promptpay_payload": build_promptpay_for_bill(&pp_id, &status, total),
                "promptpay_account_name": pp_name,
            })))
        }
    }
}

/// POST /api/v1/water/scan/record-reading
pub async fn record_reading_scan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    headers: HeaderMap,
    Json(input): Json<RecordReadingInput>,
) -> ApiResult<Json<Value>> {
    let _ = ensure_water_scan_ready(&state, &headers)?;
    ctx.require_permission("water.readings.create")?;

    let period = input.billing_period.trim();
    if period.len() != 7 || !period.contains('-') {
        return Err(ApiError::bad_request("รอบบิลต้องอยู่ในรูปแบบ YYYY-MM"));
    }
    let meter_code = input.meter_code.trim().to_ascii_uppercase();
    let reading_date = input
        .reading_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());
    let actor = fetch_actor_username(&state.pool, ctx.user_id).await;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;

    // Lock meter row atomically to prevent concurrent double-reading races
    let m_row = sqlx::query(
        "SELECT m.uuid, m.meter_code, m.household_uuid, m.last_reading, m.status,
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
         WHERE m.tenant_id = $1 AND UPPER(m.meter_code) = $2
         FOR UPDATE OF m",
    )
    .bind(ctx.tenant_id)
    .bind(&meter_code)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request(format!("ไม่พบมิเตอร์รหัส {meter_code}")))?;

    let status: String = m_row.get("status");
    if status != "active" {
        return Err(ApiError::bad_request("มิเตอร์นี้ไม่ได้อยู่ในสถานะใช้งานปกติ"));
    }

    let meter_uuid: Uuid = m_row.get("uuid");
    let duplicate_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM water_bills WHERE tenant_id = $1 AND meter_uuid = $2 AND billing_period = $3 AND status <> 'voided')",
    )
    .bind(ctx.tenant_id)
    .bind(meter_uuid)
    .bind(period)
    .fetch_one(&mut *tx)
    .await?;

    if duplicate_exists {
        return Err(ApiError::conflict(format!(
            "มิเตอร์ {meter_code} มีบิลรอบ {period} อยู่ในระบบแล้ว"
        )));
    }

    let prev_reading: i64 = m_row.get("last_reading");
    let pricing_mode: String = m_row.get("pricing_mode");
    let flat_rate: f64 = m_row.get("flat_rate_per_unit");
    let fixed_monthly: f64 = m_row.get("fixed_monthly_amount");
    let min_charge: f64 = m_row.get("min_charge");
    let tiers_val: Value = m_row.get("tiers_json");
    let tiers: Vec<WaterTierRule> = serde_json::from_value(tiers_val).unwrap_or_default();
    let maintenance_fee: f64 = m_row.get("monthly_fee");

    let calc = calculate_water_bill(
        prev_reading,
        input.curr_reading,
        input.is_rollover,
        input.dial_max,
        &pricing_mode,
        flat_rate,
        fixed_monthly,
        min_charge,
        &tiers,
        maintenance_fee,
    )?;

    // Generate next bill number WBL-YYYYMM-XXXX
    let period_compact = period.replace('-', "");
    let prefix = format!("WBL-{period_compact}-");
    let existing_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM water_bills WHERE tenant_id = $1 AND bill_no LIKE $2",
    )
    .bind(ctx.tenant_id)
    .bind(format!("{prefix}%"))
    .fetch_one(&mut *tx)
    .await?;
    let bill_no = format!("{prefix}{:04}", existing_count + 1);

    let bill_uuid = Uuid::now_v7();
    let household_uuid: Uuid = m_row.get("household_uuid");
    let house_no: String = m_row.get("house_no");
    let zone_name: String = m_row.get("zone_name");
    let owner_name: String = m_row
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
         RETURNING uuid, bill_no, meter_code_snapshot, house_no_snapshot, zone_name_snapshot,
                   owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                   billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                   units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                   status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                   voided_at, voided_by, note, created_by, created_at, updated_at",
    )
    .bind(bill_uuid)
    .bind(ctx.tenant_id)
    .bind(&bill_no)
    .bind(meter_uuid)
    .bind(household_uuid)
    .bind(&house_no)
    .bind(&zone_name)
    .bind(&owner_name)
    .bind(&meter_code)
    .bind(&size_label)
    .bind(&plan_name)
    .bind(period)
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
    .bind(&actor)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE water_meters SET last_reading = $1, version = version + 1, updated_at = $2 WHERE uuid = $3",
    )
    .bind(input.curr_reading)
    .bind(now)
    .bind(meter_uuid)
    .execute(&mut *tx)
    .await?;

    let bill_json = bill_row_to_json(&inserted);
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "water_bills",
        bill_uuid,
        "create",
        &json!({
            "bill_no": bill_no,
            "meter_uuid": meter_uuid.to_string(),
            "household_uuid": household_uuid.to_string(),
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
        }),
    )
    .await?;

    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    let (pp_id, pp_name) = load_promptpay_settings(&state.pool, ctx.tenant_id).await;
    Ok(Json(json!({
        "bill": bill_json,
        "promptpay_payload": build_promptpay_for_bill(&pp_id, "unpaid", calc.total_amount),
        "promptpay_account_name": pp_name,
    })))
}

/// POST /api/v1/water/scan/pay-bill
pub async fn pay_bill_scan(
    State(state): State<ServerState>,
    ctx: AuthContext,
    headers: HeaderMap,
    Json(input): Json<PayBillInput>,
) -> ApiResult<Json<Value>> {
    let _ = ensure_water_scan_ready(&state, &headers)?;
    ctx.require_permission("water.bills.pay")?;

    let method = input.payment_method.trim();
    if !WATER_PAYMENT_METHODS.contains(&method) {
        return Err(ApiError::bad_request(
            "วิธีชำระเงินต้องเป็น cash (เงินสด) หรือ transfer (โอนเงิน)",
        ));
    }

    let bill_no = input.bill_no.trim().to_ascii_uppercase();
    let paid_date = input
        .paid_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());
    let actor = fetch_actor_username(&state.pool, ctx.user_id).await;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;

    // Lock bill row to prevent concurrent double payment
    let existing = sqlx::query(
        "SELECT uuid, status FROM water_bills WHERE tenant_id = $1 AND UPPER(bill_no) = $2 FOR UPDATE",
    )
    .bind(ctx.tenant_id)
    .bind(&bill_no)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::bad_request(format!("ไม่พบบิลค่าน้ำเลขที่ {bill_no}")))?;

    let bill_uuid: Uuid = existing.get("uuid");
    let status: String = existing.get("status");
    if status == "paid" {
        return Err(ApiError::conflict(format!(
            "บิลเลขที่ {bill_no} ชำระเงินไปแล้ว ไม่สามารถชำระซ้ำได้"
        )));
    }
    if status == "voided" {
        return Err(ApiError::conflict(format!(
            "บิลเลขที่ {bill_no} ถูกยกเลิกไปแล้ว"
        )));
    }

    let updated = sqlx::query(
        "UPDATE water_bills
         SET status = 'paid', payment_method = $1, payment_ref = $2, paid_date = $3,
             paid_by = $4, version = version + 1, updated_at = $5
         WHERE uuid = $6
         RETURNING uuid, bill_no, meter_code_snapshot, house_no_snapshot, zone_name_snapshot,
                   owner_name_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
                   billing_period, reading_date, prev_reading, curr_reading, is_rollover,
                   units_used, water_charge, maintenance_fee, total_amount, tier_breakdown_json,
                   status, payment_method, payment_ref, paid_date, paid_by, void_reason,
                   voided_at, voided_by, note, created_by, created_at, updated_at",
    )
    .bind(method)
    .bind(input.payment_ref.trim())
    .bind(&paid_date)
    .bind(&actor)
    .bind(now)
    .bind(bill_uuid)
    .fetch_one(&mut *tx)
    .await?;

    let bill_json = bill_row_to_json(&updated);
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "water_bills",
        bill_uuid,
        "update",
        &json!({
            "bill_no": bill_no,
            "status": "paid",
            "payment_method": method,
            "payment_ref": input.payment_ref.trim(),
            "paid_date": paid_date,
            "paid_by": actor,
            "updated_at": now.to_rfc3339(),
        }),
    )
    .await?;

    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(json!({ "bill": bill_json })))
}
