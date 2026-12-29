use chrono::Utc;
use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;
use village_core::crypto::PiiCipher;
use village_core::sync_rules::{resolve_lww, validate_certificate_transition, SyncDecision};

use crate::error::AppResult;

#[derive(Debug, Deserialize)]
pub struct RemoteSyncEvent {
    pub seq: i64,
    pub event_id: String,
    pub origin_device_id: String,
    pub entity_type: String,
    pub entity_uuid: String,
    pub operation: String,
    pub payload_json: Value,
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

fn opt_s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty())
        .map(ToString::to_string)
}

/// Applies a remote event pulled from Cloud Server into local SQLite idempotently.
pub fn apply_remote_event(
    tx: &Transaction<'_>,
    ev: &RemoteSyncEvent,
    cipher: &PiiCipher,
) -> AppResult<bool> {
    let p = &ev.payload_json;
    let now = Utc::now().to_rfc3339();
    let incoming_ts = opt_s(p, "updated_at").unwrap_or_else(|| now.clone());
    let created_ts = opt_s(p, "created_at").unwrap_or_else(|| incoming_ts.clone());

    match ev.entity_type.as_str() {
        "village_settings" => {
            let existing: Option<(String, String)> = tx
                .query_row(
                    "SELECT updated_at, origin_device_id FROM village_settings WHERE id = 1",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            if let Some((lt, ld)) = existing {
                if resolve_lww(&lt, &ld, &incoming_ts, &ev.origin_device_id)
                    != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }
            tx.execute(
                "UPDATE village_settings
                 SET village_name = ?1, moo_no = ?2, subdistrict = ?3, district = ?4,
                     province = ?5, postal_code = ?6, phone = ?7, head_name = ?8,
                     head_title = ?9, cert_prefix = ?10, promptpay_id = ?11,
                     promptpay_account_name = ?12, origin_device_id = ?13, updated_at = ?14
                 WHERE id = 1",
                params![
                    s(p, "village_name"),
                    s(p, "moo_no"),
                    s(p, "subdistrict"),
                    s(p, "district"),
                    s(p, "province"),
                    s(p, "postal_code"),
                    s(p, "phone"),
                    s(p, "head_name"),
                    s(p, "head_title"),
                    s(p, "cert_prefix"),
                    s(p, "promptpay_id"),
                    s(p, "promptpay_account_name"),
                    ev.origin_device_id,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "zones" => {
            let code = s(p, "code");
            // Reconcile natural key (`code`): if local has same zone code under a different UUID,
            // adopt Cloud's canonical UUID so `ON CONFLICT(uuid)` succeeds without UNIQUE constraint failure.
            if !code.is_empty() {
                if let Ok(local_id) = tx.query_row(
                    "SELECT id FROM zones WHERE code = ?1 AND uuid <> ?2",
                    params![code, ev.entity_uuid],
                    |r| r.get::<_, i64>(0),
                ) {
                    tx.execute(
                        "UPDATE zones SET uuid = ?1 WHERE id = ?2",
                        params![ev.entity_uuid, local_id],
                    )?;
                }
            }
            let existing: Option<(String, String)> = tx
                .query_row(
                    "SELECT updated_at, origin_device_id FROM zones WHERE uuid = ?1",
                    params![ev.entity_uuid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            if let Some((lt, ld)) = existing {
                if resolve_lww(&lt, &ld, &incoming_ts, &ev.origin_device_id)
                    != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }
            let is_active = if p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true) {
                1
            } else {
                0
            };
            tx.execute(
                "INSERT INTO zones (uuid, origin_device_id, code, name, leader_name, description, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    code = excluded.code,
                    name = excluded.name,
                    leader_name = excluded.leader_name,
                    description = excluded.description,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "code"),
                    s(p, "name"),
                    s(p, "leader_name"),
                    s(p, "description"),
                    is_active,
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "households" => {
            let Some(zone_id): Option<i64> = tx
                .query_row(
                    "SELECT id FROM zones WHERE uuid = ?1",
                    params![s(p, "zone_uuid")],
                    |r| r.get(0),
                )
                .ok()
            else {
                return Ok(false);
            };
            let hh_code = s(p, "household_code");
            let house_no = s(p, "house_no");
            if let Ok(local_id) = tx.query_row(
                "SELECT id FROM households WHERE (house_no = ?1 OR household_code = ?2) AND uuid <> ?3 LIMIT 1",
                params![house_no, hh_code, ev.entity_uuid],
                |r| r.get::<_, i64>(0),
            ) {
                tx.execute(
                    "UPDATE households SET uuid = ?1 WHERE id = ?2",
                    params![ev.entity_uuid, local_id],
                )?;
            }
            let existing: Option<(String, String)> = tx
                .query_row(
                    "SELECT updated_at, origin_device_id FROM households WHERE uuid = ?1",
                    params![ev.entity_uuid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            if let Some((lt, ld)) = existing {
                if resolve_lww(&lt, &ld, &incoming_ts, &ev.origin_device_id)
                    != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }
            let is_active = if p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true) {
                1
            } else {
                0
            };
            tx.execute(
                "INSERT INTO households (uuid, origin_device_id, household_code, house_no, zone_id, house_type, address_detail, phone, note, is_active, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    house_no = excluded.house_no,
                    zone_id = excluded.zone_id,
                    house_type = excluded.house_type,
                    address_detail = excluded.address_detail,
                    phone = excluded.phone,
                    note = excluded.note,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "household_code"),
                    s(p, "house_no"),
                    zone_id,
                    s(p, "house_type"),
                    s(p, "address_detail"),
                    s(p, "phone"),
                    s(p, "note"),
                    is_active,
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "residents" => {
            let Some(hh_id): Option<i64> = tx
                .query_row(
                    "SELECT id FROM households WHERE uuid = ?1",
                    params![s(p, "household_uuid")],
                    |r| r.get(0),
                )
                .ok()
            else {
                return Ok(false);
            };
            let existing: Option<(String, String)> = tx
                .query_row(
                    "SELECT updated_at, origin_device_id FROM residents WHERE uuid = ?1",
                    params![ev.entity_uuid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            if let Some((lt, ld)) = existing {
                if resolve_lww(&lt, &ld, &incoming_ts, &ev.origin_device_id)
                    != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }
            let flags = p
                .get("vulnerability_flags")
                .map(|v| v.to_string())
                .unwrap_or_else(|| "[]".into());
            // Security (Zero-Plaintext-on-Wire): prefer hashed/encrypted/masked fields from sync payload.
            // If an older peer ever sends raw `national_id`, immediately protect it at rest and never store plaintext.
            let (nid_enc, nid_hash, nid_masked) = match opt_s(p, "national_id") {
                Some(plain) => match cipher.protect_national_id(&plain) {
                    Ok(prot) => (Some(prot.encrypted), Some(prot.blind_index), Some(prot.masked)),
                    Err(_) => (
                        opt_s(p, "national_id_encrypted"),
                        opt_s(p, "national_id_hash"),
                        opt_s(p, "national_id_masked"),
                    ),
                },
                None => (
                    opt_s(p, "national_id_encrypted"),
                    opt_s(p, "national_id_hash"),
                    opt_s(p, "national_id_masked"),
                ),
            };
            tx.execute(
                "INSERT INTO residents (
                    uuid, origin_device_id, resident_code, household_id, title_name, first_name, last_name,
                    national_id, national_id_encrypted, national_id_hash, national_id_masked,
                    gender, birth_date, relation_to_head, status, phone, occupation,
                    vulnerability_flags, moved_in_date, moved_out_date, note, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,NULL,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    household_id = excluded.household_id,
                    title_name = excluded.title_name,
                    first_name = excluded.first_name,
                    last_name = excluded.last_name,
                    national_id = NULL,
                    national_id_encrypted = COALESCE(excluded.national_id_encrypted, residents.national_id_encrypted),
                    national_id_hash = COALESCE(excluded.national_id_hash, residents.national_id_hash),
                    national_id_masked = COALESCE(excluded.national_id_masked, residents.national_id_masked),
                    gender = excluded.gender,
                    birth_date = excluded.birth_date,
                    relation_to_head = excluded.relation_to_head,
                    status = excluded.status,
                    phone = excluded.phone,
                    occupation = excluded.occupation,
                    vulnerability_flags = excluded.vulnerability_flags,
                    moved_in_date = excluded.moved_in_date,
                    moved_out_date = excluded.moved_out_date,
                    note = excluded.note,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "resident_code"),
                    hh_id,
                    s(p, "title_name"),
                    s(p, "first_name"),
                    s(p, "last_name"),
                    nid_enc,
                    nid_hash,
                    nid_masked,
                    s(p, "gender"),
                    opt_s(p, "birth_date"),
                    s(p, "relation_to_head"),
                    s(p, "status"),
                    s(p, "phone"),
                    s(p, "occupation"),
                    flags,
                    opt_s(p, "moved_in_date"),
                    opt_s(p, "moved_out_date"),
                    s(p, "note"),
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "resident_movements" => {
            let Some(res_id): Option<i64> = tx
                .query_row(
                    "SELECT id FROM residents WHERE uuid = ?1",
                    params![s(p, "resident_uuid")],
                    |r| r.get(0),
                )
                .ok()
            else {
                return Ok(false);
            };
            let from_hh_id: Option<i64> = opt_s(p, "from_household_uuid").and_then(|hu| {
                tx.query_row("SELECT id FROM households WHERE uuid = ?1", params![hu], |r| r.get(0))
                    .ok()
            });
            let to_hh_id: Option<i64> = opt_s(p, "to_household_uuid").and_then(|hu| {
                tx.query_row("SELECT id FROM households WHERE uuid = ?1", params![hu], |r| r.get(0))
                    .ok()
            });
            let affected = tx.execute(
                "INSERT OR IGNORE INTO resident_movements (
                    uuid, origin_device_id, resident_id, resident_name_snapshot, movement_type,
                    from_household_id, from_house_no_snapshot, to_household_id, to_house_no_snapshot,
                    effective_date, reason, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    res_id,
                    s(p, "resident_name_snapshot"),
                    s(p, "movement_type"),
                    from_hh_id,
                    opt_s(p, "from_house_no_snapshot"),
                    to_hh_id,
                    opt_s(p, "to_house_no_snapshot"),
                    s(p, "effective_date"),
                    s(p, "reason"),
                    s(p, "recorded_by"),
                    created_ts
                ],
            )?;
            Ok(affected > 0)
        }
        "certificates" => {
            let Some(hh_id): Option<i64> = tx
                .query_row(
                    "SELECT id FROM households WHERE uuid = ?1",
                    params![s(p, "household_uuid")],
                    |r| r.get(0),
                )
                .ok()
            else {
                return Ok(false);
            };
            let res_id: Option<i64> = opt_s(p, "resident_uuid").and_then(|ru| {
                tx.query_row("SELECT id FROM residents WHERE uuid = ?1", params![ru], |r| r.get(0))
                    .ok()
            });
            let incoming_status = s(p, "status");
            if let Ok(cur_status) = tx.query_row(
                "SELECT status FROM certificates WHERE uuid = ?1",
                params![ev.entity_uuid],
                |r| r.get::<_, String>(0),
            ) {
                if cur_status != incoming_status {
                    if let Err(err) = validate_certificate_transition(&cur_status, incoming_status) {
                        tx.execute(
                            "INSERT OR IGNORE INTO sync_conflicts (uuid, entity_type, entity_uuid, local_json, remote_json, reason, created_at)
                             VALUES (?1, 'certificates', ?2, ?3, ?4, ?5, ?6)",
                            params![
                                Uuid::now_v7().to_string(),
                                ev.entity_uuid,
                                serde_json::json!({ "status": cur_status }).to_string(),
                                p.to_string(),
                                err.to_string(),
                                now
                            ],
                        )?;
                        return Ok(false);
                    }
                }
            }
            tx.execute(
                "INSERT INTO certificates (
                    uuid, origin_device_id, cert_no, cert_type, resident_id, household_id,
                    resident_name_snapshot, house_no_snapshot, purpose, issued_date,
                    signer_name_snapshot, signer_title_snapshot, status, void_reason,
                    voided_at, voided_by, created_by, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)
                 ON CONFLICT(uuid) DO UPDATE SET
                    status = excluded.status,
                    void_reason = excluded.void_reason,
                    voided_at = excluded.voided_at,
                    voided_by = excluded.voided_by,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "cert_no"),
                    s(p, "cert_type"),
                    res_id,
                    hh_id,
                    opt_s(p, "resident_name_snapshot"),
                    s(p, "house_no_snapshot"),
                    s(p, "purpose"),
                    s(p, "issued_date"),
                    s(p, "signer_name_snapshot"),
                    s(p, "signer_title_snapshot"),
                    incoming_status,
                    opt_s(p, "void_reason"),
                    opt_s(p, "voided_at"),
                    opt_s(p, "voided_by"),
                    s(p, "created_by"),
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "water_meter_sizes" => {
            if ev.operation == "delete" {
                tx.execute(
                    "DELETE FROM water_meter_sizes WHERE uuid = ?1",
                    params![ev.entity_uuid],
                )?;
                return Ok(true);
            }
            let code = s(p, "code");
            if !code.is_empty() {
                if let Ok(local_id) = tx.query_row(
                    "SELECT id FROM water_meter_sizes WHERE code = ?1 AND uuid <> ?2",
                    params![code, ev.entity_uuid],
                    |r| r.get::<_, i64>(0),
                ) {
                    tx.execute(
                        "UPDATE water_meter_sizes SET uuid = ?1 WHERE id = ?2",
                        params![ev.entity_uuid, local_id],
                    )?;
                }
            }
            let is_active = if p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true) {
                1
            } else {
                0
            };
            tx.execute(
                "INSERT INTO water_meter_sizes (uuid, origin_device_id, code, label, monthly_fee, is_active, created_at, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    code = excluded.code,
                    label = excluded.label,
                    monthly_fee = excluded.monthly_fee,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "code"),
                    s(p, "label"),
                    p.get("monthly_fee").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    is_active,
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "water_rate_plans" => {
            if ev.operation == "delete" {
                tx.execute(
                    "DELETE FROM water_rate_plans WHERE uuid = ?1",
                    params![ev.entity_uuid],
                )?;
                return Ok(true);
            }
            let code = s(p, "code");
            if !code.is_empty() {
                if let Ok(local_id) = tx.query_row(
                    "SELECT id FROM water_rate_plans WHERE code = ?1 AND uuid <> ?2",
                    params![code, ev.entity_uuid],
                    |r| r.get::<_, i64>(0),
                ) {
                    tx.execute(
                        "UPDATE water_rate_plans SET uuid = ?1 WHERE id = ?2",
                        params![ev.entity_uuid, local_id],
                    )?;
                }
            }
            let is_active = if p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true) {
                1
            } else {
                0
            };
            let tiers = p
                .get("tiers_json")
                .map(|v| v.to_string())
                .unwrap_or_else(|| "[]".into());
            tx.execute(
                "INSERT INTO water_rate_plans (
                    uuid, origin_device_id, code, name, pricing_mode, flat_rate_per_unit,
                    fixed_monthly_amount, min_charge, tiers_json, description, is_active, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    code = excluded.code,
                    name = excluded.name,
                    pricing_mode = excluded.pricing_mode,
                    flat_rate_per_unit = excluded.flat_rate_per_unit,
                    fixed_monthly_amount = excluded.fixed_monthly_amount,
                    min_charge = excluded.min_charge,
                    tiers_json = excluded.tiers_json,
                    description = excluded.description,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "code"),
                    s(p, "name"),
                    s(p, "pricing_mode"),
                    p.get("flat_rate_per_unit").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("fixed_monthly_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("min_charge").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    tiers,
                    s(p, "description"),
                    is_active,
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "water_meters" => {
            let Some(hh_id): Option<i64> = tx
                .query_row("SELECT id FROM households WHERE uuid = ?1", params![s(p, "household_uuid")], |r| r.get(0))
                .ok()
            else {
                return Ok(false);
            };
            let Some(sz_id): Option<i64> = tx
                .query_row("SELECT id FROM water_meter_sizes WHERE uuid = ?1", params![s(p, "meter_size_uuid")], |r| r.get(0))
                .ok()
            else {
                return Ok(false);
            };
            let Some(rp_id): Option<i64> = tx
                .query_row("SELECT id FROM water_rate_plans WHERE uuid = ?1", params![s(p, "rate_plan_uuid")], |r| r.get(0))
                .ok()
            else {
                return Ok(false);
            };
            tx.execute(
                "INSERT INTO water_meters (
                    uuid, origin_device_id, meter_code, serial_no, household_id, meter_size_id,
                    rate_plan_id, last_reading, status, installed_date, note, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    serial_no = excluded.serial_no,
                    household_id = excluded.household_id,
                    meter_size_id = excluded.meter_size_id,
                    rate_plan_id = excluded.rate_plan_id,
                    last_reading = excluded.last_reading,
                    status = excluded.status,
                    note = excluded.note,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "meter_code"),
                    s(p, "serial_no"),
                    hh_id,
                    sz_id,
                    rp_id,
                    p.get("last_reading").and_then(|v| v.as_i64()).unwrap_or(0),
                    s(p, "status"),
                    opt_s(p, "installed_date"),
                    s(p, "note"),
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        "water_bills" => {
            let Some(meter_id): Option<i64> = tx
                .query_row("SELECT id FROM water_meters WHERE uuid = ?1", params![s(p, "meter_uuid")], |r| r.get(0))
                .ok()
            else {
                return Ok(false);
            };
            let Some(hh_id): Option<i64> = tx
                .query_row("SELECT id FROM households WHERE uuid = ?1", params![s(p, "household_uuid")], |r| r.get(0))
                .ok()
            else {
                return Ok(false);
            };
            let bd = p
                .get("tier_breakdown_json")
                .map(|v| v.to_string())
                .unwrap_or_else(|| "[]".into());
            tx.execute(
                "INSERT INTO water_bills (
                    uuid, origin_device_id, bill_no, meter_id, household_id, house_no_snapshot,
                    zone_name_snapshot, owner_name_snapshot, meter_code_snapshot, meter_size_snapshot,
                    rate_plan_name_snapshot, billing_period, reading_date, prev_reading, curr_reading,
                    is_rollover, units_used, water_charge, maintenance_fee, total_amount,
                    tier_breakdown_json, status, payment_method, payment_ref, paid_date, paid_by,
                    void_reason, voided_at, voided_by, note, created_by, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33)
                 ON CONFLICT(uuid) DO UPDATE SET
                    status = excluded.status,
                    payment_method = excluded.payment_method,
                    payment_ref = excluded.payment_ref,
                    paid_date = excluded.paid_date,
                    paid_by = excluded.paid_by,
                    void_reason = excluded.void_reason,
                    voided_at = excluded.voided_at,
                    voided_by = excluded.voided_by,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "bill_no"),
                    meter_id,
                    hh_id,
                    s(p, "house_no_snapshot"),
                    s(p, "zone_name_snapshot"),
                    s(p, "owner_name_snapshot"),
                    s(p, "meter_code_snapshot"),
                    s(p, "meter_size_snapshot"),
                    s(p, "rate_plan_name_snapshot"),
                    s(p, "billing_period"),
                    s(p, "reading_date"),
                    p.get("prev_reading").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("curr_reading").and_then(|v| v.as_i64()).unwrap_or(0),
                    if p.get("is_rollover").and_then(|b| b.as_bool()).unwrap_or(false) { 1 } else { 0 },
                    p.get("units_used").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("water_charge").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("maintenance_fee").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    bd,
                    s(p, "status"),
                    opt_s(p, "payment_method"),
                    opt_s(p, "payment_ref"),
                    opt_s(p, "paid_date"),
                    opt_s(p, "paid_by"),
                    opt_s(p, "void_reason"),
                    opt_s(p, "voided_at"),
                    opt_s(p, "voided_by"),
                    s(p, "note"),
                    s(p, "created_by"),
                    created_ts,
                    incoming_ts
                ],
            )?;
            Ok(true)
        }
        other if other.starts_with("shop_") => {
            crate::sync::shop_apply::apply_remote_shop_event(tx, ev)
        }
        other if other.starts_with("fund_") || other == "user_fund_access" => {
            crate::sync::fund_apply::apply_remote_fund_event(tx, ev)
        }
        _ => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;
    use rusqlite::Connection;
    use serde_json::json;

    #[test]
    fn remote_zone_and_household_lww_sync_apply_works() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        run_migrations(&conn).unwrap();

        let z_uuid = Uuid::now_v7().to_string();
        let h_uuid = Uuid::now_v7().to_string();

        let cipher = PiiCipher::from_secrets(
            "test-pii-enc-key-at-least-32-characters-long",
            "test-pii-hmac-key-at-least-32-characters-long",
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        let ev_z = RemoteSyncEvent {
            seq: 1,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "DEV-S2".into(),
            entity_type: "zones".into(),
            entity_uuid: z_uuid.clone(),
            operation: "create".into(),
            payload_json: json!({
                "code": "Z09",
                "name": "คุ้มใหม่จาก S2",
                "is_active": true,
                "updated_at": "2026-12-24T12:00:00Z"
            }),
        };
        assert!(apply_remote_event(&tx, &ev_z, &cipher).unwrap());

        let ev_h = RemoteSyncEvent {
            seq: 2,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "DEV-S2".into(),
            entity_type: "households".into(),
            entity_uuid: h_uuid.clone(),
            operation: "create".into(),
            payload_json: json!({
                "household_code": "HH-S2-0001",
                "house_no": "88/8",
                "zone_uuid": z_uuid,
                "house_type": "owned",
                "is_active": true,
                "updated_at": "2026-12-24T12:01:00Z"
            }),
        };
        assert!(apply_remote_event(&tx, &ev_h, &cipher).unwrap());

        // Older LWW timestamp must be ignored
        let stale_z = RemoteSyncEvent {
            seq: 3,
            event_id: Uuid::now_v7().to_string(),
            origin_device_id: "DEV-S1".into(),
            entity_type: "zones".into(),
            entity_uuid: z_uuid.clone(),
            operation: "update".into(),
            payload_json: json!({
                "code": "Z09",
                "name": "ชื่อเก่ากว่า",
                "is_active": true,
                "updated_at": "2026-12-24T11:00:00Z"
            }),
        };
        assert!(!apply_remote_event(&tx, &stale_z, &cipher).unwrap());
        tx.commit().unwrap();

        let z_name: String = conn
            .query_row("SELECT name FROM zones WHERE uuid = ?1", params![z_uuid], |r| r.get(0))
            .unwrap();
        assert_eq!(z_name, "คุ้มใหม่จาก S2");
    }
}
