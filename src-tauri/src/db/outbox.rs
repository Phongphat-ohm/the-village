use chrono::Utc;
use rusqlite::{params, Transaction};
use serde_json::json;
use uuid::Uuid;

use crate::error::AppResult;

pub(crate) fn is_online(tx: &Transaction<'_>) -> bool {
    tx.query_row("SELECT mode FROM device_config WHERE id = 1", [], |r| {
        r.get::<_, String>(0)
    })
    .map(|m| m == "online")
    .unwrap_or(false)
}

/// Fast no-op when `device_config.mode == "offline"`.
pub fn enqueue_event(
    tx: &Transaction<'_>,
    entity_type: &str,
    entity_uuid: &str,
    operation: &str,
    payload_json: &str,
) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO sync_outbox (event_id, entity_type, entity_uuid, operation, payload_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            Uuid::now_v7().to_string(),
            entity_type,
            entity_uuid,
            operation,
            payload_json,
            Utc::now().to_rfc3339()
        ],
    )?;
    Ok(())
}

pub fn enqueue_zone(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, code, name, leader_name, description, is_active, created_at, updated_at
         FROM zones WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "leader_name": r.get::<_, String>(3)?,
                "description": r.get::<_, String>(4)?,
                "is_active": r.get::<_, i64>(5)? != 0,
                "created_at": r.get::<_, String>(6)?,
                "updated_at": r.get::<_, String>(7)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "zones", &uuid, op, &payload)
}

pub fn enqueue_household(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT h.uuid, h.household_code, h.house_no, z.uuid, h.house_type, h.address_detail,
                h.phone, h.note, h.is_active, h.created_at, h.updated_at
         FROM households h JOIN zones z ON z.id = h.zone_id WHERE h.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "household_code": r.get::<_, String>(1)?,
                "house_no": r.get::<_, String>(2)?,
                "zone_uuid": r.get::<_, String>(3)?,
                "house_type": r.get::<_, String>(4)?,
                "address_detail": r.get::<_, String>(5)?,
                "phone": r.get::<_, String>(6)?,
                "note": r.get::<_, String>(7)?,
                "is_active": r.get::<_, i64>(8)? != 0,
                "created_at": r.get::<_, String>(9)?,
                "updated_at": r.get::<_, String>(10)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "households", &uuid, op, &payload)
}

pub fn enqueue_resident(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT r.uuid, r.resident_code, h.uuid, r.title_name, r.first_name, r.last_name,
                r.national_id_encrypted, r.national_id_hash, r.national_id_masked,
                r.gender, r.birth_date, r.relation_to_head, r.status,
                r.phone, r.occupation, r.vulnerability_flags, r.moved_in_date, r.moved_out_date,
                r.note, r.created_at, r.updated_at
         FROM residents r JOIN households h ON h.id = r.household_id WHERE r.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let flags_raw: String = r.get(15)?;
            let flags: serde_json::Value = serde_json::from_str(&flags_raw).unwrap_or_else(|_| json!([]));
            // Security: NEVER enqueue raw plaintext national_id — only AEAD ciphertext, HMAC hash, and PDPA mask.
            let val = json!({
                "resident_code": r.get::<_, String>(1)?,
                "household_uuid": r.get::<_, String>(2)?,
                "title_name": r.get::<_, String>(3)?,
                "first_name": r.get::<_, String>(4)?,
                "last_name": r.get::<_, String>(5)?,
                "national_id_encrypted": r.get::<_, Option<String>>(6)?,
                "national_id_hash": r.get::<_, Option<String>>(7)?,
                "national_id_masked": r.get::<_, Option<String>>(8)?,
                "gender": r.get::<_, String>(9)?,
                "birth_date": r.get::<_, Option<String>>(10)?,
                "relation_to_head": r.get::<_, String>(11)?,
                "status": r.get::<_, String>(12)?,
                "phone": r.get::<_, String>(13)?,
                "occupation": r.get::<_, String>(14)?,
                "vulnerability_flags": flags,
                "moved_in_date": r.get::<_, Option<String>>(16)?,
                "moved_out_date": r.get::<_, Option<String>>(17)?,
                "note": r.get::<_, String>(18)?,
                "created_at": r.get::<_, String>(19)?,
                "updated_at": r.get::<_, String>(20)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "residents", &uuid, op, &payload)
}

pub fn enqueue_certificate(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT c.uuid, c.cert_no, c.cert_type,
                (SELECT r.uuid FROM residents r WHERE r.id = c.resident_id),
                h.uuid, c.resident_name_snapshot, c.house_no_snapshot, c.purpose, c.issued_date,
                c.signer_name_snapshot, c.signer_title_snapshot, c.status, c.void_reason,
                c.voided_at, c.voided_by, c.created_by, c.created_at, c.updated_at
         FROM certificates c JOIN households h ON h.id = c.household_id WHERE c.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "cert_no": r.get::<_, String>(1)?,
                "cert_type": r.get::<_, String>(2)?,
                "resident_uuid": r.get::<_, Option<String>>(3)?,
                "household_uuid": r.get::<_, String>(4)?,
                "resident_name_snapshot": r.get::<_, Option<String>>(5)?,
                "house_no_snapshot": r.get::<_, String>(6)?,
                "purpose": r.get::<_, String>(7)?,
                "issued_date": r.get::<_, String>(8)?,
                "signer_name_snapshot": r.get::<_, String>(9)?,
                "signer_title_snapshot": r.get::<_, String>(10)?,
                "status": r.get::<_, String>(11)?,
                "void_reason": r.get::<_, Option<String>>(12)?,
                "voided_at": r.get::<_, Option<String>>(13)?,
                "voided_by": r.get::<_, Option<String>>(14)?,
                "created_by": r.get::<_, String>(15)?,
                "created_at": r.get::<_, String>(16)?,
                "updated_at": r.get::<_, String>(17)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "certificates", &uuid, op, &payload)
}

pub fn enqueue_settings(tx: &Transaction<'_>) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, village_name, moo_no, subdistrict, district, province, postal_code, phone, head_name, head_title, cert_prefix, promptpay_id, promptpay_account_name, updated_at
         FROM village_settings WHERE id = 1",
        [],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "village_name": r.get::<_, String>(1)?,
                "moo_no": r.get::<_, String>(2)?,
                "subdistrict": r.get::<_, String>(3)?,
                "district": r.get::<_, String>(4)?,
                "province": r.get::<_, String>(5)?,
                "postal_code": r.get::<_, String>(6)?,
                "phone": r.get::<_, String>(7)?,
                "head_name": r.get::<_, String>(8)?,
                "head_title": r.get::<_, String>(9)?,
                "cert_prefix": r.get::<_, String>(10)?,
                "promptpay_id": r.get::<_, String>(11)?,
                "promptpay_account_name": r.get::<_, String>(12)?,
                "updated_at": r.get::<_, String>(13)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "village_settings", &uuid, "update", &payload)
}

pub fn enqueue_movement(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT m.uuid, r.uuid, m.resident_name_snapshot, m.movement_type,
                (SELECT h.uuid FROM households h WHERE h.id = m.from_household_id),
                m.from_house_no_snapshot,
                (SELECT h.uuid FROM households h WHERE h.id = m.to_household_id),
                m.to_house_no_snapshot,
                m.effective_date, m.reason, m.recorded_by, m.created_at
         FROM resident_movements m
         JOIN residents r ON r.id = m.resident_id
         WHERE m.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "resident_uuid": r.get::<_, String>(1)?,
                "resident_name_snapshot": r.get::<_, String>(2)?,
                "movement_type": r.get::<_, String>(3)?,
                "from_household_uuid": r.get::<_, Option<String>>(4)?,
                "from_house_no_snapshot": r.get::<_, Option<String>>(5)?,
                "to_household_uuid": r.get::<_, Option<String>>(6)?,
                "to_house_no_snapshot": r.get::<_, Option<String>>(7)?,
                "effective_date": r.get::<_, String>(8)?,
                "reason": r.get::<_, String>(9)?,
                "recorded_by": r.get::<_, String>(10)?,
                "created_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "resident_movements", &uuid, "create", &payload)
}

/// Enqueues a complete ordered snapshot of all local domain records into `sync_outbox`
/// in strict Foreign Key dependency order:
/// `village_settings` -> `zones` -> `households` -> `residents` -> `resident_movements` -> `certificates`.
/// Clears any unsynced outbox items first so out-of-order / stuck child events never block parent rows.
pub fn enqueue_all_local_snapshot(tx: &Transaction<'_>) -> AppResult<usize> {
    if !is_online(tx) {
        return Ok(0);
    }
    tx.execute("DELETE FROM sync_outbox WHERE synced_at IS NULL", [])?;

    let mut count = 0_usize;

    enqueue_settings(tx)?;
    count += 1;

    let zone_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM zones ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in zone_ids {
        enqueue_zone(tx, id, "upsert")?;
        count += 1;
    }

    let hh_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM households ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in hh_ids {
        enqueue_household(tx, id, "upsert")?;
        count += 1;
    }

    let res_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM residents ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in res_ids {
        enqueue_resident(tx, id, "upsert")?;
        count += 1;
    }

    let mv_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM resident_movements ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in mv_ids {
        enqueue_movement(tx, id)?;
        count += 1;
    }

    let cert_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM certificates ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in cert_ids {
        enqueue_certificate(tx, id, "upsert")?;
        count += 1;
    }

    // Waterworks entities in strict FK order
    let wsize_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM water_meter_sizes ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in wsize_ids {
        enqueue_water_meter_size(tx, id, "upsert")?;
        count += 1;
    }

    let wrate_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM water_rate_plans ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in wrate_ids {
        enqueue_water_rate_plan(tx, id, "upsert")?;
        count += 1;
    }

    let wmeter_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM water_meters ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in wmeter_ids {
        enqueue_water_meter(tx, id, "upsert")?;
        count += 1;
    }

    let wrep_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM water_meter_replacements ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in wrep_ids {
        enqueue_water_meter_replacement(tx, id)?;
        count += 1;
    }

    let wbill_ids: Vec<i64> = {
        let mut stmt = tx.prepare("SELECT id FROM water_bills ORDER BY id ASC")?;
        let rows: Vec<i64> = stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
        rows
    };
    for id in wbill_ids {
        enqueue_water_bill(tx, id, "upsert")?;
        count += 1;
    }

    // Village Shop Fund entities in strict FK order
    count += crate::db::shop_outbox::enqueue_all_shop_snapshot(tx)?;

    // Community Fund entities & Per-Fund RBAC scopes in strict FK order
    count += crate::db::fund_outbox::enqueue_all_fund_snapshot(tx)?;

    Ok(count)
}

pub fn enqueue_water_meter_size(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, code, label, monthly_fee, is_active, created_at, updated_at
         FROM water_meter_sizes WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "code": r.get::<_, String>(1)?,
                "label": r.get::<_, String>(2)?,
                "monthly_fee": r.get::<_, f64>(3)?,
                "is_active": r.get::<_, i64>(4)? != 0,
                "created_at": r.get::<_, String>(5)?,
                "updated_at": r.get::<_, String>(6)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "water_meter_sizes", &uuid, op, &payload)
}

pub fn enqueue_water_rate_plan(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, code, name, pricing_mode, flat_rate_per_unit, fixed_monthly_amount,
                min_charge, tiers_json, description, is_active, created_at, updated_at
         FROM water_rate_plans WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let tiers_raw: String = r.get(7)?;
            let tiers: serde_json::Value = serde_json::from_str(&tiers_raw).unwrap_or_else(|_| json!([]));
            let val = json!({
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "pricing_mode": r.get::<_, String>(3)?,
                "flat_rate_per_unit": r.get::<_, f64>(4)?,
                "fixed_monthly_amount": r.get::<_, f64>(5)?,
                "min_charge": r.get::<_, f64>(6)?,
                "tiers_json": tiers,
                "description": r.get::<_, String>(8)?,
                "is_active": r.get::<_, i64>(9)? != 0,
                "created_at": r.get::<_, String>(10)?,
                "updated_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "water_rate_plans", &uuid, op, &payload)
}

pub fn enqueue_water_meter(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT m.uuid, m.meter_code, m.serial_no, h.uuid, s.uuid, p.uuid,
                m.last_reading, m.status, m.installed_date, m.note, m.created_at, m.updated_at
         FROM water_meters m
         JOIN households h ON h.id = m.household_id
         JOIN water_meter_sizes s ON s.id = m.meter_size_id
         JOIN water_rate_plans p ON p.id = m.rate_plan_id
         WHERE m.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "meter_code": r.get::<_, String>(1)?,
                "serial_no": r.get::<_, String>(2)?,
                "household_uuid": r.get::<_, String>(3)?,
                "meter_size_uuid": r.get::<_, String>(4)?,
                "rate_plan_uuid": r.get::<_, String>(5)?,
                "last_reading": r.get::<_, i64>(6)?,
                "status": r.get::<_, String>(7)?,
                "installed_date": r.get::<_, Option<String>>(8)?,
                "note": r.get::<_, String>(9)?,
                "created_at": r.get::<_, String>(10)?,
                "updated_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "water_meters", &uuid, op, &payload)
}

pub fn enqueue_water_meter_replacement(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT r.uuid, m.uuid, r.meter_code_snapshot, r.house_no_snapshot, r.old_serial_no,
                r.old_final_reading, r.new_serial_no, r.new_initial_reading, r.replaced_date,
                r.reason, r.recorded_by, r.created_at
         FROM water_meter_replacements r
         JOIN water_meters m ON m.id = r.meter_id
         WHERE r.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "meter_uuid": r.get::<_, String>(1)?,
                "meter_code_snapshot": r.get::<_, String>(2)?,
                "house_no_snapshot": r.get::<_, String>(3)?,
                "old_serial_no": r.get::<_, String>(4)?,
                "old_final_reading": r.get::<_, i64>(5)?,
                "new_serial_no": r.get::<_, String>(6)?,
                "new_initial_reading": r.get::<_, i64>(7)?,
                "replaced_date": r.get::<_, String>(8)?,
                "reason": r.get::<_, String>(9)?,
                "recorded_by": r.get::<_, String>(10)?,
                "created_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "water_meter_replacements", &uuid, "create", &payload)
}

pub fn enqueue_water_bill(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT b.uuid, b.bill_no, m.uuid, h.uuid, b.house_no_snapshot, b.zone_name_snapshot,
                b.owner_name_snapshot, b.meter_code_snapshot, b.meter_size_snapshot,
                b.rate_plan_name_snapshot, b.billing_period, b.reading_date, b.prev_reading,
                b.curr_reading, b.is_rollover, b.units_used, b.water_charge, b.maintenance_fee,
                b.total_amount, b.tier_breakdown_json, b.status, b.payment_method, b.payment_ref,
                b.paid_date, b.paid_by, b.void_reason, b.voided_at, b.voided_by, b.note,
                b.created_by, b.created_at, b.updated_at
         FROM water_bills b
         JOIN water_meters m ON m.id = b.meter_id
         JOIN households h ON h.id = b.household_id
         WHERE b.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let bd_raw: String = r.get(19)?;
            let bd: serde_json::Value = serde_json::from_str(&bd_raw).unwrap_or_else(|_| json!([]));
            let val = json!({
                "bill_no": r.get::<_, String>(1)?,
                "meter_uuid": r.get::<_, String>(2)?,
                "household_uuid": r.get::<_, String>(3)?,
                "house_no_snapshot": r.get::<_, String>(4)?,
                "zone_name_snapshot": r.get::<_, String>(5)?,
                "owner_name_snapshot": r.get::<_, String>(6)?,
                "meter_code_snapshot": r.get::<_, String>(7)?,
                "meter_size_snapshot": r.get::<_, String>(8)?,
                "rate_plan_name_snapshot": r.get::<_, String>(9)?,
                "billing_period": r.get::<_, String>(10)?,
                "reading_date": r.get::<_, String>(11)?,
                "prev_reading": r.get::<_, i64>(12)?,
                "curr_reading": r.get::<_, i64>(13)?,
                "is_rollover": r.get::<_, i64>(14)? != 0,
                "units_used": r.get::<_, i64>(15)?,
                "water_charge": r.get::<_, f64>(16)?,
                "maintenance_fee": r.get::<_, f64>(17)?,
                "total_amount": r.get::<_, f64>(18)?,
                "tier_breakdown_json": bd,
                "status": r.get::<_, String>(20)?,
                "payment_method": r.get::<_, Option<String>>(21)?,
                "payment_ref": r.get::<_, Option<String>>(22)?,
                "paid_date": r.get::<_, Option<String>>(23)?,
                "paid_by": r.get::<_, Option<String>>(24)?,
                "void_reason": r.get::<_, Option<String>>(25)?,
                "voided_at": r.get::<_, Option<String>>(26)?,
                "voided_by": r.get::<_, Option<String>>(27)?,
                "note": r.get::<_, String>(28)?,
                "created_by": r.get::<_, String>(29)?,
                "created_at": r.get::<_, String>(30)?,
                "updated_at": r.get::<_, String>(31)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "water_bills", &uuid, op, &payload)
}
