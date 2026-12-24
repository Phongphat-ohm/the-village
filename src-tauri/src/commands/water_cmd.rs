use std::collections::BTreeMap;

use chrono::{Local, Utc};
use rusqlite::{params, Connection, Transaction};
use serde::Deserialize;
use tauri::State;
use uuid::Uuid;
use village_core::sync_rules::validate_water_bill_transition;
use village_core::validation::{
    normalize_optional, normalize_upper_code, require_trimmed, validate_enum, validate_iso_date,
};
use village_core::water::{
    calculate_water_bill, round2, validate_billing_period, validate_rate_plan, WaterBillDto,
    WaterMeterDto, WaterMeterReplacementDto, WaterMeterSizeDto, WaterMonthlyReportDto,
    WaterRatePlanDto, WaterTierBreakdown, WaterTierRule, WaterZoneSummaryDto,
    WATER_METER_STATUSES, WATER_PAYMENT_METHODS,
};

use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct WaterMeterSizeInput {
    pub id: Option<i64>,
    pub code: String,
    pub label: String,
    pub monthly_fee: f64,
}

#[derive(Debug, Deserialize)]
pub struct WaterRatePlanInput {
    pub code: String,
    pub name: String,
    pub pricing_mode: String,
    pub flat_rate_per_unit: f64,
    pub fixed_monthly_amount: f64,
    pub min_charge: f64,
    pub tiers: Vec<WaterTierRule>,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WaterMeterInput {
    pub household_id: i64,
    pub meter_size_id: i64,
    pub rate_plan_id: i64,
    pub serial_no: Option<String>,
    pub initial_reading: Option<i64>,
    pub installed_date: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ReplaceWaterMeterInput {
    pub meter_id: i64,
    pub old_final_reading: i64,
    pub new_serial_no: Option<String>,
    pub new_initial_reading: i64,
    pub replaced_date: String,
    pub reason: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateWaterBillInput {
    pub meter_id: i64,
    pub billing_period: String,
    pub reading_date: String,
    pub curr_reading: i64,
    pub is_rollover: Option<bool>,
    pub dial_max: Option<i64>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PayWaterBillInput {
    pub bill_id: i64,
    pub payment_method: String,
    pub payment_ref: Option<String>,
    pub paid_date: String,
}

fn query_meter_by_id(conn: &Connection, id: i64) -> AppResult<WaterMeterDto> {
    conn.query_row(
        "SELECT m.id, m.uuid, m.meter_code, m.serial_no, m.household_id, h.household_code, h.house_no,
                h.zone_id, z.code, z.name,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                 FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                m.meter_size_id, s.code, s.label, s.monthly_fee,
                m.rate_plan_id, p.code, p.name, p.pricing_mode,
                m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
         FROM water_meters m
         JOIN households h ON h.id = m.household_id
         JOIN zones z ON z.id = h.zone_id
         JOIN water_meter_sizes s ON s.id = m.meter_size_id
         JOIN water_rate_plans p ON p.id = m.rate_plan_id
         WHERE m.id = ?1",
        params![id],
        map_meter_row,
    )
    .map_err(|_| AppError::NotFound("ไม่พบข้อมูลมิเตอร์ประปาที่ระบุ".into()))
}

fn map_meter_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WaterMeterDto> {
    Ok(WaterMeterDto {
        id: r.get(0)?,
        uuid: r.get(1)?,
        meter_code: r.get(2)?,
        serial_no: r.get(3)?,
        household_id: r.get(4)?,
        household_code: r.get(5)?,
        house_no: r.get(6)?,
        zone_id: r.get(7)?,
        zone_code: r.get(8)?,
        zone_name: r.get(9)?,
        head_full_name: r.get(10)?,
        meter_size_id: r.get(11)?,
        meter_size_code: r.get(12)?,
        meter_size_label: r.get(13)?,
        meter_monthly_fee: r.get(14)?,
        rate_plan_id: r.get(15)?,
        rate_plan_code: r.get(16)?,
        rate_plan_name: r.get(17)?,
        pricing_mode: r.get(18)?,
        last_reading: r.get(19)?,
        status: r.get(20)?,
        installed_date: r.get(21)?,
        note: r.get(22)?,
        created_at: r.get(23)?,
        updated_at: r.get(24)?,
    })
}

fn query_bill_by_id(conn: &Connection, id: i64) -> AppResult<WaterBillDto> {
    conn.query_row(
        "SELECT b.id, b.uuid, b.bill_no, b.meter_id, b.meter_code_snapshot, b.household_id,
                b.house_no_snapshot, b.zone_name_snapshot, b.owner_name_snapshot,
                b.meter_size_snapshot, b.rate_plan_name_snapshot, b.billing_period,
                b.reading_date, b.prev_reading, b.curr_reading, b.is_rollover, b.units_used,
                b.water_charge, b.maintenance_fee, b.total_amount, b.tier_breakdown_json,
                b.status, b.payment_method, b.payment_ref, b.paid_date, b.paid_by,
                b.void_reason, b.voided_at, b.voided_by, b.note, b.created_by,
                b.created_at, b.updated_at
         FROM water_bills b
         WHERE b.id = ?1",
        params![id],
        map_bill_row,
    )
    .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบิลค่าน้ำประปาที่ระบุ".into()))
}

fn map_bill_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WaterBillDto> {
    let raw_bd: String = r.get(20)?;
    let breakdown: Vec<WaterTierBreakdown> = serde_json::from_str(&raw_bd).unwrap_or_default();
    Ok(WaterBillDto {
        id: r.get(0)?,
        uuid: r.get(1)?,
        bill_no: r.get(2)?,
        meter_id: r.get(3)?,
        meter_code: r.get(4)?,
        household_id: r.get(5)?,
        house_no_snapshot: r.get(6)?,
        zone_name_snapshot: r.get(7)?,
        owner_name_snapshot: r.get(8)?,
        meter_size_snapshot: r.get(9)?,
        rate_plan_name_snapshot: r.get(10)?,
        billing_period: r.get(11)?,
        reading_date: r.get(12)?,
        prev_reading: r.get(13)?,
        curr_reading: r.get(14)?,
        is_rollover: r.get::<_, i64>(15)? != 0,
        units_used: r.get(16)?,
        water_charge: r.get(17)?,
        maintenance_fee: r.get(18)?,
        total_amount: r.get(19)?,
        breakdown,
        status: r.get(21)?,
        payment_method: r.get(22)?,
        payment_ref: r.get(23)?,
        paid_date: r.get(24)?,
        paid_by: r.get(25)?,
        void_reason: r.get(26)?,
        voided_at: r.get(27)?,
        voided_by: r.get(28)?,
        note: r.get(29)?,
        created_by: r.get(30)?,
        created_at: r.get(31)?,
        updated_at: r.get(32)?,
    })
}

fn create_bill_in_tx(
    tx: &Transaction<'_>,
    input: &CreateWaterBillInput,
    username: &str,
    now: &str,
) -> AppResult<i64> {
    let billing_period = validate_billing_period(&input.billing_period)?;
    let reading_date = validate_iso_date(&input.reading_date, "วันที่จดมิเตอร์")?;

    // Check duplicate active bill in same billing period
    let dup: i64 = tx.query_row(
        "SELECT COUNT(*) FROM water_bills WHERE meter_id = ?1 AND billing_period = ?2 AND status <> 'voided'",
        params![input.meter_id, billing_period],
        |r| r.get(0),
    )?;
    if dup > 0 {
        return Err(AppError::Conflict(format!(
            "มิเตอร์นี้มีบิลสำหรับรอบ {billing_period} อยู่แล้ว (ยกเลิกบิลเดิมก่อนหากต้องการออกใหม่)"
        )));
    }

    let (
        meter_code,
        hh_id,
        house_no,
        zone_name,
        owner_name,
        size_label,
        monthly_fee,
        rate_name,
        pricing_mode,
        flat_rate,
        fixed_amt,
        min_charge,
        tiers_raw,
        prev_reading,
        meter_status,
    ): (
        String,
        i64,
        String,
        String,
        String,
        String,
        f64,
        String,
        String,
        f64,
        f64,
        f64,
        String,
        i64,
        String,
    ) = tx
        .query_row(
            "SELECT m.meter_code, m.household_id, h.house_no, z.name,
                    COALESCE(
                        (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                         FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                        'ไม่ระบุเจ้าบ้าน'
                    ),
                    s.label, s.monthly_fee, p.name, p.pricing_mode, p.flat_rate_per_unit,
                    p.fixed_monthly_amount, p.min_charge, p.tiers_json, m.last_reading, m.status
             FROM water_meters m
             JOIN households h ON h.id = m.household_id
             JOIN zones z ON z.id = h.zone_id
             JOIN water_meter_sizes s ON s.id = m.meter_size_id
             JOIN water_rate_plans p ON p.id = m.rate_plan_id
             WHERE m.id = ?1",
            params![input.meter_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                ))
            },
        )
        .map_err(|_| AppError::NotFound("ไม่พบข้อมูลมิเตอร์ที่ระบุ".into()))?;

    if meter_status != "active" {
        return Err(AppError::Validation(format!(
            "มิเตอร์ {meter_code} ไม่ได้อยู่ในสถานะใช้งานปกติ"
        )));
    }

    let tiers: Vec<WaterTierRule> = serde_json::from_str(&tiers_raw).unwrap_or_default();
    let is_rollover = input.is_rollover.unwrap_or(false);
    let calc = calculate_water_bill(
        prev_reading,
        input.curr_reading,
        is_rollover,
        input.dial_max,
        &pricing_mode,
        flat_rate,
        fixed_amt,
        min_charge,
        &tiers,
        monthly_fee,
    )?;

    let bill_no = next_running_code(tx, "WB", true, 4)?;
    let uuid = Uuid::now_v7().to_string();
    let bd_json = serde_json::to_string(&calc.breakdown).unwrap_or_else(|_| "[]".into());
    let note = input.note.as_deref().unwrap_or("").trim().to_string();

    tx.execute(
        "INSERT INTO water_bills (
            uuid, bill_no, meter_id, household_id, house_no_snapshot, zone_name_snapshot,
            owner_name_snapshot, meter_code_snapshot, meter_size_snapshot, rate_plan_name_snapshot,
            billing_period, reading_date, prev_reading, curr_reading, is_rollover, units_used,
            water_charge, maintenance_fee, total_amount, tier_breakdown_json, status,
            note, created_by, created_at, updated_at
         ) VALUES (
            ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,'unpaid',?21,?22,?23,?23
         )",
        params![
            uuid,
            bill_no,
            input.meter_id,
            hh_id,
            house_no,
            zone_name,
            owner_name,
            meter_code,
            size_label,
            rate_name,
            billing_period,
            reading_date,
            prev_reading,
            input.curr_reading,
            if is_rollover { 1 } else { 0 },
            calc.units_used,
            calc.water_charge,
            calc.maintenance_fee,
            calc.total_amount,
            bd_json,
            note,
            username,
            now
        ],
    )?;
    let bill_id = tx.last_insert_rowid();

    tx.execute(
        "UPDATE water_meters SET last_reading = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
        params![input.curr_reading, now, input.meter_id],
    )?;

    write_audit_log(
        tx,
        username,
        "create_water_bill",
        "water_bill",
        &bill_id.to_string(),
        None,
        Some(
            &serde_json::json!({
                "bill_no": bill_no,
                "meter_code": meter_code,
                "billing_period": billing_period,
                "units_used": calc.units_used,
                "total_amount": calc.total_amount
            })
            .to_string(),
        ),
    )?;
    outbox::enqueue_water_meter(tx, input.meter_id, "update")?;
    outbox::enqueue_water_bill(tx, bill_id, "create")?;
    Ok(bill_id)
}

#[tauri::command]
pub fn list_water_meter_sizes(state: State<'_, AppState>) -> AppResult<Vec<WaterMeterSizeDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, code, label, monthly_fee, is_active, updated_at
         FROM water_meter_sizes ORDER BY is_active DESC, monthly_fee ASC, code ASC",
    )?;
    let list = stmt
        .query_map([], |r| {
            Ok(WaterMeterSizeDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                label: r.get(3)?,
                monthly_fee: r.get(4)?,
                is_active: r.get::<_, i64>(5)? != 0,
                updated_at: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

#[tauri::command]
pub fn save_water_meter_size(
    state: State<'_, AppState>,
    input: WaterMeterSizeInput,
) -> AppResult<WaterMeterSizeDto> {
    let code = normalize_upper_code(&input.code, "รหัสขนาดมิเตอร์")?;
    let label = require_trimmed(&input.label, "ชื่อขนาดมิเตอร์")?;
    if !input.monthly_fee.is_finite() || input.monthly_fee < 0.0 {
        return Err(AppError::Validation("ค่ารักษามิเตอร์ต้องเป็นตัวเลขที่ไม่ติดลบ".into()));
    }
    let fee = round2(input.monthly_fee);
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.rates.manage")?;

    let saved_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_water_meter_size",
        &user.username,
        |tx| {
            let (sid, action, before_json) = if let Some(id) = input.id {
                let before: Option<String> = tx
                    .query_row(
                        "SELECT code, label, monthly_fee FROM water_meter_sizes WHERE id = ?1",
                        params![id],
                        |r| {
                            Ok(serde_json::json!({
                                "code": r.get::<_, String>(0)?,
                                "label": r.get::<_, String>(1)?,
                                "monthly_fee": r.get::<_, f64>(2)?,
                            })
                            .to_string())
                        },
                    )
                    .ok();
                tx.execute(
                    "UPDATE water_meter_sizes SET code = ?1, label = ?2, monthly_fee = ?3, version = version + 1, updated_at = ?4 WHERE id = ?5",
                    params![code, label, fee, now, id],
                )?;
                outbox::enqueue_water_meter_size(tx, id, "update")?;
                (id, "update_water_meter_size", before)
            } else {
                tx.execute(
                    "INSERT INTO water_meter_sizes (uuid, code, label, monthly_fee, is_active, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
                    params![Uuid::now_v7().to_string(), code, label, fee, now],
                )?;
                let id = tx.last_insert_rowid();
                outbox::enqueue_water_meter_size(tx, id, "create")?;
                (id, "create_water_meter_size", None)
            };
            write_audit_log(
                tx,
                &user.username,
                action,
                "water_meter_size",
                &sid.to_string(),
                before_json.as_deref(),
                Some(&serde_json::json!({ "code": code, "label": label, "monthly_fee": fee }).to_string()),
            )?;
            Ok(sid)
        },
    )?;
    state.sync_notify.notify_one();

    conn.query_row(
        "SELECT id, uuid, code, label, monthly_fee, is_active, updated_at FROM water_meter_sizes WHERE id = ?1",
        params![saved_id],
        |r| {
            Ok(WaterMeterSizeDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                label: r.get(3)?,
                monthly_fee: r.get(4)?,
                is_active: r.get::<_, i64>(5)? != 0,
                updated_at: r.get(6)?,
            })
        },
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn delete_water_meter_size(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.rates.manage")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "delete_water_meter_size",
        &user.username,
        |tx| {
            let (uuid, code, label, monthly_fee): (String, String, String, f64) = tx
                .query_row(
                    "SELECT uuid, code, label, monthly_fee FROM water_meter_sizes WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบขนาดมิเตอร์ที่ต้องการลบ".into()))?;

            let used_count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM water_meters WHERE meter_size_id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            if used_count > 0 {
                return Err(AppError::Validation(format!(
                    "ไม่สามารถลบขนาดมิเตอร์ {label} ได้ เนื่องจากมีมิเตอร์ใช้งานอยู่ {used_count} ตัว (กรุณาเปลี่ยนขนาดมิเตอร์ก่อน)"
                )));
            }

            let before_json = serde_json::json!({
                "code": code,
                "label": label,
                "monthly_fee": monthly_fee,
            })
            .to_string();

            tx.execute("DELETE FROM water_meter_sizes WHERE id = ?1", params![id])?;
            write_audit_log(
                tx,
                &user.username,
                "delete_water_meter_size",
                "water_meter_size",
                &id.to_string(),
                Some(&before_json),
                None,
            )?;
            outbox::enqueue_event(
                tx,
                "water_meter_sizes",
                &uuid,
                "delete",
                &serde_json::json!({ "code": code, "deleted_at": Utc::now().to_rfc3339() }).to_string(),
            )?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub fn list_water_rate_plans(state: State<'_, AppState>) -> AppResult<Vec<WaterRatePlanDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                min_charge, tiers_json, description, is_active, updated_at
         FROM water_rate_plans ORDER BY is_active DESC, code ASC",
    )?;
    let list = stmt
        .query_map([], |r| {
            let raw_tiers: String = r.get(8)?;
            let tiers: Vec<WaterTierRule> = serde_json::from_str(&raw_tiers).unwrap_or_default();
            Ok(WaterRatePlanDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                name: r.get(3)?,
                pricing_mode: r.get(4)?,
                flat_rate_per_unit: r.get(5)?,
                fixed_monthly_amount: r.get(6)?,
                min_charge: r.get(7)?,
                tiers,
                description: r.get(9)?,
                is_active: r.get::<_, i64>(10)? != 0,
                updated_at: r.get(11)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

#[tauri::command]
pub fn save_water_rate_plan(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: WaterRatePlanInput,
) -> AppResult<WaterRatePlanDto> {
    let code = normalize_upper_code(&input.code, "รหัสอัตราค่าน้ำ")?;
    let name = require_trimmed(&input.name, "ชื่อชุดอัตราค่าน้ำ")?;
    validate_rate_plan(
        &input.pricing_mode,
        input.flat_rate_per_unit,
        input.fixed_monthly_amount,
        input.min_charge,
        &input.tiers,
    )?;
    let tiers_json = serde_json::to_string(&input.tiers).unwrap_or_else(|_| "[]".into());
    let description = input.description.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.rates.manage")?;

    let saved_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_water_rate_plan",
        &user.username,
        |tx| {
            let (pid, action, before_json) = if let Some(pid) = id {
                let before: Option<String> = tx
                    .query_row(
                        "SELECT code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount, min_charge, tiers_json, description
                         FROM water_rate_plans WHERE id = ?1",
                        params![pid],
                        |r| {
                            Ok(serde_json::json!({
                                "code": r.get::<_, String>(0)?,
                                "name": r.get::<_, String>(1)?,
                                "pricing_mode": r.get::<_, String>(2)?,
                                "flat_rate_per_unit": r.get::<_, f64>(3)?,
                                "fixed_monthly_amount": r.get::<_, f64>(4)?,
                                "min_charge": r.get::<_, f64>(5)?,
                                "tiers_json": r.get::<_, String>(6)?,
                                "description": r.get::<_, String>(7)?,
                            })
                            .to_string())
                        },
                    )
                    .ok();
                tx.execute(
                    "UPDATE water_rate_plans
                     SET code = ?1, name = ?2, pricing_mode = ?3, flat_rate_per_unit = ?4,
                         fixed_monthly_amount = ?5, min_charge = ?6, tiers_json = ?7,
                         description = ?8, version = version + 1, updated_at = ?9
                     WHERE id = ?10",
                    params![
                        code,
                        name,
                        input.pricing_mode,
                        round2(input.flat_rate_per_unit),
                        round2(input.fixed_monthly_amount),
                        round2(input.min_charge),
                        tiers_json,
                        description,
                        now,
                        pid
                    ],
                )?;
                outbox::enqueue_water_rate_plan(tx, pid, "update")?;
                (pid, "update_water_rate_plan", before)
            } else {
                tx.execute(
                    "INSERT INTO water_rate_plans (
                        uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                        min_charge, tiers_json, description, is_active, created_at, updated_at
                     ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,1,?10,?10)",
                    params![
                        Uuid::now_v7().to_string(),
                        code,
                        name,
                        input.pricing_mode,
                        round2(input.flat_rate_per_unit),
                        round2(input.fixed_monthly_amount),
                        round2(input.min_charge),
                        tiers_json,
                        description,
                        now
                    ],
                )?;
                let pid = tx.last_insert_rowid();
                outbox::enqueue_water_rate_plan(tx, pid, "create")?;
                (pid, "create_water_rate_plan", None)
            };
            let after_json = serde_json::json!({
                "code": code,
                "name": name,
                "pricing_mode": input.pricing_mode,
                "flat_rate_per_unit": round2(input.flat_rate_per_unit),
                "fixed_monthly_amount": round2(input.fixed_monthly_amount),
                "min_charge": round2(input.min_charge),
                "tiers": input.tiers,
                "description": description,
            })
            .to_string();
            write_audit_log(
                tx,
                &user.username,
                action,
                "water_rate_plan",
                &pid.to_string(),
                before_json.as_deref(),
                Some(&after_json),
            )?;
            Ok(pid)
        },
    )?;
    state.sync_notify.notify_one();

    conn.query_row(
        "SELECT id, uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                min_charge, tiers_json, description, is_active, updated_at
         FROM water_rate_plans WHERE id = ?1",
        params![saved_id],
        |r| {
            let raw_tiers: String = r.get(8)?;
            let tiers: Vec<WaterTierRule> = serde_json::from_str(&raw_tiers).unwrap_or_default();
            Ok(WaterRatePlanDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                name: r.get(3)?,
                pricing_mode: r.get(4)?,
                flat_rate_per_unit: r.get(5)?,
                fixed_monthly_amount: r.get(6)?,
                min_charge: r.get(7)?,
                tiers,
                description: r.get(9)?,
                is_active: r.get::<_, i64>(10)? != 0,
                updated_at: r.get(11)?,
            })
        },
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn delete_water_rate_plan(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.rates.manage")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "delete_water_rate_plan",
        &user.username,
        |tx| {
            let (uuid, code, name, pricing_mode, flat_rate, fixed_amt, min_charge, tiers_json, description): (
                String, String, String, String, f64, f64, f64, String, String
            ) = tx
                .query_row(
                    "SELECT uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                            min_charge, tiers_json, description
                     FROM water_rate_plans WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบชุดอัตราค่าน้ำที่ต้องการลบ".into()))?;

            let used_count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM water_meters WHERE rate_plan_id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            if used_count > 0 {
                return Err(AppError::Validation(format!(
                    "ไม่สามารถลบชุดอัตรา \"{name}\" ได้ เนื่องจากมีมิเตอร์ใช้งานอยู่ {used_count} ตัว (กรุณาเปลี่ยนอัตราของมิเตอร์เหล่านั้นก่อน)"
                )));
            }

            let before_json = serde_json::json!({
                "code": code,
                "name": name,
                "pricing_mode": pricing_mode,
                "flat_rate_per_unit": flat_rate,
                "fixed_monthly_amount": fixed_amt,
                "min_charge": min_charge,
                "tiers_json": tiers_json,
                "description": description,
            })
            .to_string();

            tx.execute("DELETE FROM water_rate_plans WHERE id = ?1", params![id])?;
            write_audit_log(
                tx,
                &user.username,
                "delete_water_rate_plan",
                "water_rate_plan",
                &id.to_string(),
                Some(&before_json),
                None,
            )?;
            outbox::enqueue_event(
                tx,
                "water_rate_plans",
                &uuid,
                "delete",
                &serde_json::json!({ "code": code, "deleted_at": Utc::now().to_rfc3339() }).to_string(),
            )?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub fn list_water_meters(
    state: State<'_, AppState>,
    zone_id: Option<i64>,
    status: Option<String>,
) -> AppResult<Vec<WaterMeterDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;
    let status_param = status.filter(|s| !s.is_empty() && s != "all");

    let mut stmt = conn.prepare(
        "SELECT m.id, m.uuid, m.meter_code, m.serial_no, m.household_id, h.household_code, h.house_no,
                h.zone_id, z.code, z.name,
                (SELECT (r.title_name || r.first_name || ' ' || r.last_name)
                 FROM residents r WHERE r.household_id = h.id AND r.relation_to_head = 'head' AND r.status = 'active' LIMIT 1),
                m.meter_size_id, s.code, s.label, s.monthly_fee,
                m.rate_plan_id, p.code, p.name, p.pricing_mode,
                m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
         FROM water_meters m
         JOIN households h ON h.id = m.household_id
         JOIN zones z ON z.id = h.zone_id
         JOIN water_meter_sizes s ON s.id = m.meter_size_id
         JOIN water_rate_plans p ON p.id = m.rate_plan_id
         WHERE (?1 IS NULL OR h.zone_id = ?1)
           AND (?2 IS NULL OR m.status = ?2)
         ORDER BY z.code ASC, h.house_no ASC, m.meter_code ASC",
    )?;
    let list = stmt
        .query_map(params![zone_id, status_param], map_meter_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

#[tauri::command]
pub fn create_water_meter(
    state: State<'_, AppState>,
    input: WaterMeterInput,
) -> AppResult<WaterMeterDto> {
    let initial = input.initial_reading.unwrap_or(0);
    if initial < 0 {
        return Err(AppError::Validation("เลขเริ่มต้นมิเตอร์ต้องไม่ติดลบ".into()));
    }
    let installed_date = match normalize_optional(input.installed_date.as_deref()) {
        Some(d) => Some(validate_iso_date(&d, "วันที่ติดตั้ง")?),
        None => Some(Local::now().format("%Y-%m-%d").to_string()),
    };
    let serial_no = input.serial_no.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.meters.manage")?;

    let new_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_water_meter",
        &user.username,
        |tx| {
            let meter_code = next_running_code(tx, "MTR", false, 4)?;
            let uuid = Uuid::now_v7().to_string();
            tx.execute(
                "INSERT INTO water_meters (
                    uuid, meter_code, serial_no, household_id, meter_size_id, rate_plan_id,
                    last_reading, status, installed_date, note, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,'active',?8,?9,?10,?10)",
                params![
                    uuid,
                    meter_code,
                    serial_no,
                    input.household_id,
                    input.meter_size_id,
                    input.rate_plan_id,
                    initial,
                    installed_date,
                    note,
                    now
                ],
            )?;
            let mid = tx.last_insert_rowid();
            write_audit_log(
                tx,
                &user.username,
                "create_water_meter",
                "water_meter",
                &mid.to_string(),
                None,
                Some(&serde_json::json!({ "meter_code": meter_code, "household_id": input.household_id }).to_string()),
            )?;
            outbox::enqueue_water_meter(tx, mid, "create")?;
            Ok(mid)
        },
    )?;
    state.sync_notify.notify_one();

    query_meter_by_id(&conn, new_id)
}

#[tauri::command]
pub fn update_water_meter(
    state: State<'_, AppState>,
    id: i64,
    input: WaterMeterInput,
) -> AppResult<WaterMeterDto> {
    let serial_no = input.serial_no.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.meters.manage")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_water_meter",
        &user.username,
        |tx| {
            let affected = tx.execute(
                "UPDATE water_meters
                 SET household_id = ?1, meter_size_id = ?2, rate_plan_id = ?3,
                     serial_no = ?4, note = ?5, version = version + 1, updated_at = ?6
                 WHERE id = ?7",
                params![
                    input.household_id,
                    input.meter_size_id,
                    input.rate_plan_id,
                    serial_no,
                    note,
                    now,
                    id
                ],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบมิเตอร์ที่ต้องการแก้ไข".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                "update_water_meter",
                "water_meter",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "meter_size_id": input.meter_size_id, "rate_plan_id": input.rate_plan_id }).to_string()),
            )?;
            outbox::enqueue_water_meter(tx, id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();

    query_meter_by_id(&conn, id)
}

#[tauri::command]
pub fn toggle_water_meter_status(
    state: State<'_, AppState>,
    id: i64,
    status: String,
) -> AppResult<WaterMeterDto> {
    validate_enum(&status, WATER_METER_STATUSES, "สถานะมิเตอร์")?;
    let now = Utc::now().to_rfc3339();
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.meters.manage")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_water_meter_status",
        &user.username,
        |tx| {
            tx.execute(
                "UPDATE water_meters SET status = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![status, now, id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "status_change",
                "water_meter",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "status": status }).to_string()),
            )?;
            outbox::enqueue_water_meter(tx, id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    query_meter_by_id(&conn, id)
}

#[tauri::command]
pub fn replace_water_meter(
    state: State<'_, AppState>,
    input: ReplaceWaterMeterInput,
) -> AppResult<WaterMeterDto> {
    let reason = require_trimmed(&input.reason, "เหตุผลการเปลี่ยนมิเตอร์")?;
    let replaced_date = validate_iso_date(&input.replaced_date, "วันที่เปลี่ยนมิเตอร์")?;
    if input.old_final_reading < 0 || input.new_initial_reading < 0 {
        return Err(AppError::Validation("เลขมิเตอร์ต้องไม่ติดลบ".into()));
    }
    let new_serial = input.new_serial_no.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.meters.manage")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "replace_water_meter",
        &user.username,
        |tx| {
            let (meter_code, old_serial, house_no): (String, String, String) = tx
                .query_row(
                    "SELECT m.meter_code, m.serial_no, h.house_no
                     FROM water_meters m JOIN households h ON h.id = m.household_id
                     WHERE m.id = ?1",
                    params![input.meter_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบมิเตอร์ที่ต้องการเปลี่ยน".into()))?;

            tx.execute(
                "INSERT INTO water_meter_replacements (
                    uuid, meter_id, meter_code_snapshot, house_no_snapshot, old_serial_no,
                    old_final_reading, new_serial_no, new_initial_reading, replaced_date,
                    reason, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    Uuid::now_v7().to_string(),
                    input.meter_id,
                    meter_code,
                    house_no,
                    old_serial,
                    input.old_final_reading,
                    new_serial,
                    input.new_initial_reading,
                    replaced_date,
                    reason,
                    user.username,
                    now
                ],
            )?;
            let rep_id = tx.last_insert_rowid();

            tx.execute(
                "UPDATE water_meters
                 SET serial_no = ?1, last_reading = ?2, version = version + 1, updated_at = ?3
                 WHERE id = ?4",
                params![new_serial, input.new_initial_reading, now, input.meter_id],
            )?;

            write_audit_log(
                tx,
                &user.username,
                "replace_water_meter",
                "water_meter",
                &input.meter_id.to_string(),
                None,
                Some(&serde_json::json!({ "old_final_reading": input.old_final_reading, "new_initial_reading": input.new_initial_reading, "reason": reason }).to_string()),
            )?;
            outbox::enqueue_water_meter(tx, input.meter_id, "update")?;
            outbox::enqueue_water_meter_replacement(tx, rep_id)?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    query_meter_by_id(&conn, input.meter_id)
}

#[tauri::command]
pub fn list_water_meter_replacements(
    state: State<'_, AppState>,
) -> AppResult<Vec<WaterMeterReplacementDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, meter_id, meter_code_snapshot, house_no_snapshot, old_serial_no,
                old_final_reading, new_serial_no, new_initial_reading, replaced_date,
                reason, recorded_by, created_at
         FROM water_meter_replacements ORDER BY replaced_date DESC, id DESC LIMIT 200",
    )?;
    let list = stmt
        .query_map([], |r| {
            Ok(WaterMeterReplacementDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                meter_id: r.get(2)?,
                meter_code: r.get(3)?,
                house_no: r.get(4)?,
                old_serial_no: r.get(5)?,
                old_final_reading: r.get(6)?,
                new_serial_no: r.get(7)?,
                new_initial_reading: r.get(8)?,
                replaced_date: r.get(9)?,
                reason: r.get(10)?,
                recorded_by: r.get(11)?,
                created_at: r.get(12)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

#[tauri::command]
pub fn list_water_bills(
    state: State<'_, AppState>,
    billing_period: Option<String>,
    status: Option<String>,
) -> AppResult<Vec<WaterBillDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;
    let period_param = billing_period.filter(|s| !s.is_empty() && s != "all");
    let status_param = status.filter(|s| !s.is_empty() && s != "all");

    let mut stmt = conn.prepare(
        "SELECT b.id, b.uuid, b.bill_no, b.meter_id, b.meter_code_snapshot, b.household_id,
                b.house_no_snapshot, b.zone_name_snapshot, b.owner_name_snapshot,
                b.meter_size_snapshot, b.rate_plan_name_snapshot, b.billing_period,
                b.reading_date, b.prev_reading, b.curr_reading, b.is_rollover, b.units_used,
                b.water_charge, b.maintenance_fee, b.total_amount, b.tier_breakdown_json,
                b.status, b.payment_method, b.payment_ref, b.paid_date, b.paid_by,
                b.void_reason, b.voided_at, b.voided_by, b.note, b.created_by,
                b.created_at, b.updated_at
         FROM water_bills b
         WHERE (?1 IS NULL OR b.billing_period = ?1)
           AND (?2 IS NULL OR b.status = ?2)
         ORDER BY b.billing_period DESC, b.id DESC",
    )?;
    let list = stmt
        .query_map(params![period_param, status_param], map_bill_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

#[tauri::command]
pub fn create_water_bill(
    state: State<'_, AppState>,
    input: CreateWaterBillInput,
) -> AppResult<WaterBillDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.readings.create")?;
    let now = Utc::now().to_rfc3339();

    let bill_id = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_water_bill",
        &user.username,
        |tx| create_bill_in_tx(tx, &input, &user.username, &now),
    )?;
    state.sync_notify.notify_one();
    query_bill_by_id(&conn, bill_id)
}

#[tauri::command]
pub fn bulk_create_water_bills(
    state: State<'_, AppState>,
    inputs: Vec<CreateWaterBillInput>,
) -> AppResult<Vec<WaterBillDto>> {
    if inputs.is_empty() {
        return Err(AppError::Validation("กรุณากรอกเลขมิเตอร์อย่างน้อย 1 รายการ".into()));
    }
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.readings.create")?;
    let now = Utc::now().to_rfc3339();

    let ids = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "bulk_create_water_bills",
        &user.username,
        |tx| {
            let mut created = Vec::with_capacity(inputs.len());
            for item in &inputs {
                created.push(create_bill_in_tx(tx, item, &user.username, &now)?);
            }
            Ok(created)
        },
    )?;
    state.sync_notify.notify_one();

    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(query_bill_by_id(&conn, id)?);
    }
    Ok(out)
}

#[tauri::command]
pub fn pay_water_bill(
    state: State<'_, AppState>,
    input: PayWaterBillInput,
) -> AppResult<WaterBillDto> {
    validate_enum(&input.payment_method, WATER_PAYMENT_METHODS, "วิธีชำระเงิน")?;
    let paid_date = validate_iso_date(&input.paid_date, "วันที่ชำระเงิน")?;
    let payment_ref = input.payment_ref.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.bills.pay")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "pay_water_bill",
        &user.username,
        |tx| {
            let (cur_status, bill_no): (String, String) = tx
                .query_row(
                    "SELECT status, bill_no FROM water_bills WHERE id = ?1",
                    params![input.bill_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบิลค่าน้ำที่ระบุ".into()))?;
            if cur_status == "paid" {
                return Err(AppError::Validation("บิลนี้ชำระเงินเรียบร้อยแล้ว".into()));
            }
            validate_water_bill_transition(&cur_status, "paid")?;

            tx.execute(
                "UPDATE water_bills
                 SET status = 'paid', payment_method = ?1, payment_ref = ?2,
                     paid_date = ?3, paid_by = ?4, version = version + 1, updated_at = ?5
                 WHERE id = ?6",
                params![
                    input.payment_method,
                    payment_ref,
                    paid_date,
                    user.username,
                    now,
                    input.bill_id
                ],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "pay_water_bill",
                "water_bill",
                &input.bill_id.to_string(),
                Some(&serde_json::json!({ "status": cur_status }).to_string()),
                Some(&serde_json::json!({ "bill_no": bill_no, "status": "paid", "payment_method": input.payment_method }).to_string()),
            )?;
            outbox::enqueue_water_bill(tx, input.bill_id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    query_bill_by_id(&conn, input.bill_id)
}

#[tauri::command]
pub fn void_water_bill(
    state: State<'_, AppState>,
    bill_id: i64,
    reason: String,
) -> AppResult<WaterBillDto> {
    let reason = require_trimmed(&reason, "เหตุผลการยกเลิก")?;
    let now = Utc::now().to_rfc3339();

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "water.bills.void")?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "void_water_bill",
        &user.username,
        |tx| {
            let (cur_status, bill_no): (String, String) = tx
                .query_row(
                    "SELECT status, bill_no FROM water_bills WHERE id = ?1",
                    params![bill_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบิลค่าน้ำที่ระบุ".into()))?;
            if cur_status == "voided" {
                return Err(AppError::Validation("บิลนี้ถูกยกเลิกไปแล้ว".into()));
            }
            validate_water_bill_transition(&cur_status, "voided")?;

            tx.execute(
                "UPDATE water_bills
                 SET status = 'voided', void_reason = ?1, voided_at = ?2, voided_by = ?3,
                     version = version + 1, updated_at = ?2
                 WHERE id = ?4",
                params![reason, now, user.username, bill_id],
            )?;
            write_audit_log(
                tx,
                &user.username,
                "void_water_bill",
                "water_bill",
                &bill_id.to_string(),
                Some(&serde_json::json!({ "status": cur_status }).to_string()),
                Some(&serde_json::json!({ "bill_no": bill_no, "status": "voided", "reason": reason }).to_string()),
            )?;
            outbox::enqueue_water_bill(tx, bill_id, "update")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    query_bill_by_id(&conn, bill_id)
}

#[tauri::command]
pub fn get_water_monthly_report(
    state: State<'_, AppState>,
    billing_period: String,
) -> AppResult<WaterMonthlyReportDto> {
    let period = validate_billing_period(&billing_period)?;
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "water.view")?;

    let active_meters: i64 = conn.query_row(
        "SELECT COUNT(*) FROM water_meters WHERE status = 'active'",
        [],
        |r| r.get(0),
    )?;

    let mut stmt = conn.prepare(
        "SELECT z.code, z.name, b.status, b.units_used, b.total_amount
         FROM water_bills b
         JOIN households h ON h.id = b.household_id
         JOIN zones z ON z.id = h.zone_id
         WHERE b.billing_period = ?1",
    )?;
    let rows = stmt.query_map(params![period], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, f64>(4)?,
        ))
    })?;

    let (mut paid_bills, mut unpaid_bills, mut voided_bills, mut total_units) = (0, 0, 0, 0);
    let (mut total_billed, mut total_paid, mut total_unpaid) = (0.0, 0.0, 0.0);
    let mut zone_map: BTreeMap<String, WaterZoneSummaryDto> = BTreeMap::new();

    for row in rows {
        let (zcode, zname, status, units, amt) = row?;
        if status == "voided" {
            voided_bills += 1;
            continue;
        }
        let entry = zone_map.entry(zcode.clone()).or_insert(WaterZoneSummaryDto {
            zone_code: zcode,
            zone_name: zname,
            bill_count: 0,
            total_units: 0,
            billed_amount: 0.0,
            paid_amount: 0.0,
            unpaid_amount: 0.0,
        });
        entry.bill_count += 1;
        entry.total_units += units;
        entry.billed_amount = round2(entry.billed_amount + amt);

        total_units += units;
        total_billed = round2(total_billed + amt);

        if status == "paid" {
            paid_bills += 1;
            total_paid = round2(total_paid + amt);
            entry.paid_amount = round2(entry.paid_amount + amt);
        } else {
            unpaid_bills += 1;
            total_unpaid = round2(total_unpaid + amt);
            entry.unpaid_amount = round2(entry.unpaid_amount + amt);
        }
    }

    Ok(WaterMonthlyReportDto {
        billing_period: period,
        active_meters,
        billed_meters: paid_bills + unpaid_bills,
        paid_bills,
        unpaid_bills,
        voided_bills,
        total_units,
        total_billed,
        total_paid,
        total_unpaid,
        by_zone: zone_map.into_values().collect(),
    })
}
