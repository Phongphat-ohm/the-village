use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::crypto::{redact_pii, PiiCipher};
use village_core::sync_rules::{
    policy_for_entity, resolve_lww, validate_certificate_transition, ConflictPolicy, SyncDecision,
};

use crate::error::{ApiError, ApiResult};
use crate::routes::sync::PushEventInput;

fn parse_uuid(raw: &str) -> ApiResult<Uuid> {
    Uuid::parse_str(raw).map_err(|_| ApiError::bad_request(format!("UUID ไม่ถูกต้อง: {raw}")))
}

fn parse_ts(v: &Value, key: &str) -> DateTime<Utc> {
    v.get(key)
        .and_then(|s| s.as_str())
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or_else(Utc::now)
}

fn str_field<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|s| s.as_str()).unwrap_or("")
}

fn opt_str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

/// Applies a single pushed sync event into PostgreSQL domain tables using Hybrid Conflict Policy.
/// Returns `Ok(true)` if materialized/applied, `Ok(false)` if kept existing or queued conflict.
pub async fn apply_event_to_pg(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    origin_device_id: &str,
    ev: &PushEventInput,
    cipher: &PiiCipher,
) -> ApiResult<bool> {
    let policy = policy_for_entity(&ev.entity_type);
    let p = &ev.payload_json;

    match ev.entity_type.as_str() {
        "village_settings" => {
            let incoming_ts = parse_ts(p, "updated_at");
            let existing = sqlx::query(
                "SELECT updated_at, village_name FROM village_settings WHERE tenant_id = $1",
            )
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await?;

            if let Some(row) = existing {
                let local_ts: DateTime<Utc> = row.get("updated_at");
                let dec = resolve_lww(
                    &local_ts.to_rfc3339(),
                    "CLOUD",
                    &incoming_ts.to_rfc3339(),
                    origin_device_id,
                );
                if dec != SyncDecision::ApplyIncoming {
                    return Ok(false);
                }
            }

            sqlx::query(
                "INSERT INTO village_settings (
                    tenant_id, village_name, moo_no, subdistrict, district, province,
                    postal_code, phone, head_name, head_title, cert_prefix, version, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12)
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
                    version = village_settings.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(tenant_id)
            .bind(str_field(p, "village_name"))
            .bind(str_field(p, "moo_no"))
            .bind(str_field(p, "subdistrict"))
            .bind(str_field(p, "district"))
            .bind(str_field(p, "province"))
            .bind(str_field(p, "postal_code"))
            .bind(str_field(p, "phone"))
            .bind(str_field(p, "head_name"))
            .bind(str_field(p, "head_title"))
            .bind(str_field(p, "cert_prefix"))
            .bind(incoming_ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "zones" => {
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let incoming_ts = parse_ts(p, "updated_at");
            if let Some(row) = sqlx::query(
                "SELECT updated_at, origin_device_id FROM zones WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(uuid)
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await?
            {
                let local_ts: DateTime<Utc> = row.get("updated_at");
                let local_dev: String = row.get("origin_device_id");
                if resolve_lww(
                    &local_ts.to_rfc3339(),
                    &local_dev,
                    &incoming_ts.to_rfc3339(),
                    origin_device_id,
                ) != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }

            sqlx::query(
                "INSERT INTO zones (uuid, tenant_id, origin_device_id, version, code, name, leader_name, description, is_active, created_at, updated_at)
                 VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    version = zones.version + 1,
                    code = EXCLUDED.code,
                    name = EXCLUDED.name,
                    leader_name = EXCLUDED.leader_name,
                    description = EXCLUDED.description,
                    is_active = EXCLUDED.is_active,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(origin_device_id)
            .bind(str_field(p, "code"))
            .bind(str_field(p, "name"))
            .bind(str_field(p, "leader_name"))
            .bind(str_field(p, "description"))
            .bind(p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true))
            .bind(parse_ts(p, "created_at"))
            .bind(incoming_ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "households" => {
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let zone_uuid = parse_uuid(str_field(p, "zone_uuid"))?;
            let incoming_ts = parse_ts(p, "updated_at");
            if let Some(row) = sqlx::query(
                "SELECT updated_at, origin_device_id FROM households WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(uuid)
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await?
            {
                let local_ts: DateTime<Utc> = row.get("updated_at");
                let local_dev: String = row.get("origin_device_id");
                if resolve_lww(
                    &local_ts.to_rfc3339(),
                    &local_dev,
                    &incoming_ts.to_rfc3339(),
                    origin_device_id,
                ) != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }

            sqlx::query(
                "INSERT INTO households (uuid, tenant_id, origin_device_id, version, household_code, house_no, zone_uuid, house_type, address_detail, phone, note, is_active, created_at, updated_at)
                 VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    version = households.version + 1,
                    house_no = EXCLUDED.house_no,
                    zone_uuid = EXCLUDED.zone_uuid,
                    house_type = EXCLUDED.house_type,
                    address_detail = EXCLUDED.address_detail,
                    phone = EXCLUDED.phone,
                    note = EXCLUDED.note,
                    is_active = EXCLUDED.is_active,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(origin_device_id)
            .bind(str_field(p, "household_code"))
            .bind(str_field(p, "house_no"))
            .bind(zone_uuid)
            .bind(str_field(p, "house_type"))
            .bind(str_field(p, "address_detail"))
            .bind(str_field(p, "phone"))
            .bind(str_field(p, "note"))
            .bind(p.get("is_active").and_then(|b| b.as_bool()).unwrap_or(true))
            .bind(parse_ts(p, "created_at"))
            .bind(incoming_ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "residents" => {
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let hh_uuid = parse_uuid(str_field(p, "household_uuid"))?;
            let incoming_ts = parse_ts(p, "updated_at");
            if let Some(row) = sqlx::query(
                "SELECT updated_at, origin_device_id FROM residents WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(uuid)
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await?
            {
                let local_ts: DateTime<Utc> = row.get("updated_at");
                let local_dev: String = row.get("origin_device_id");
                if resolve_lww(
                    &local_ts.to_rfc3339(),
                    &local_dev,
                    &incoming_ts.to_rfc3339(),
                    origin_device_id,
                ) != SyncDecision::ApplyIncoming
                {
                    return Ok(false);
                }
            }

            let flags = p
                .get("vulnerability_flags")
                .cloned()
                .unwrap_or_else(|| serde_json::json!([]));

            let (nid_enc, nid_hash, nid_masked) = match opt_str_field(p, "national_id") {
                Some(plain) => match cipher.protect_national_id(&plain) {
                    Ok(prot) => (Some(prot.encrypted), Some(prot.blind_index), Some(prot.masked)),
                    Err(_) => (None, None, opt_str_field(p, "national_id_masked")),
                },
                None => (
                    opt_str_field(p, "national_id_encrypted"),
                    opt_str_field(p, "national_id_hash"),
                    opt_str_field(p, "national_id_masked"),
                ),
            };

            sqlx::query(
                "INSERT INTO residents (
                    uuid, tenant_id, origin_device_id, version, resident_code, household_uuid,
                    title_name, first_name, last_name, national_id, national_id_encrypted,
                    national_id_hash, national_id_masked, gender, birth_date,
                    relation_to_head, status, phone, occupation, vulnerability_flags,
                    moved_in_date, moved_out_date, note, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,NULL,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    version = residents.version + 1,
                    household_uuid = EXCLUDED.household_uuid,
                    title_name = EXCLUDED.title_name,
                    first_name = EXCLUDED.first_name,
                    last_name = EXCLUDED.last_name,
                    national_id = NULL,
                    national_id_encrypted = COALESCE(EXCLUDED.national_id_encrypted, residents.national_id_encrypted),
                    national_id_hash = COALESCE(EXCLUDED.national_id_hash, residents.national_id_hash),
                    national_id_masked = COALESCE(EXCLUDED.national_id_masked, residents.national_id_masked),
                    gender = EXCLUDED.gender,
                    birth_date = EXCLUDED.birth_date,
                    relation_to_head = EXCLUDED.relation_to_head,
                    status = EXCLUDED.status,
                    phone = EXCLUDED.phone,
                    occupation = EXCLUDED.occupation,
                    vulnerability_flags = EXCLUDED.vulnerability_flags,
                    moved_in_date = EXCLUDED.moved_in_date,
                    moved_out_date = EXCLUDED.moved_out_date,
                    note = EXCLUDED.note,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(origin_device_id)
            .bind(str_field(p, "resident_code"))
            .bind(hh_uuid)
            .bind(str_field(p, "title_name"))
            .bind(str_field(p, "first_name"))
            .bind(str_field(p, "last_name"))
            .bind(nid_enc)
            .bind(nid_hash)
            .bind(nid_masked)
            .bind(str_field(p, "gender"))
            .bind(opt_str_field(p, "birth_date"))
            .bind(str_field(p, "relation_to_head"))
            .bind(str_field(p, "status"))
            .bind(str_field(p, "phone"))
            .bind(str_field(p, "occupation"))
            .bind(flags)
            .bind(opt_str_field(p, "moved_in_date"))
            .bind(opt_str_field(p, "moved_out_date"))
            .bind(str_field(p, "note"))
            .bind(parse_ts(p, "created_at"))
            .bind(incoming_ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "resident_movements" => {
            debug_assert_eq!(policy, ConflictPolicy::AppendOnly);
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let res_uuid = parse_uuid(str_field(p, "resident_uuid"))?;
            let from_hh = opt_str_field(p, "from_household_uuid")
                .and_then(|s| Uuid::parse_str(&s).ok());
            let to_hh = opt_str_field(p, "to_household_uuid")
                .and_then(|s| Uuid::parse_str(&s).ok());

            let res = sqlx::query(
                "INSERT INTO resident_movements (
                    uuid, tenant_id, origin_device_id, resident_uuid, resident_name_snapshot,
                    movement_type, from_household_uuid, from_house_no_snapshot,
                    to_household_uuid, to_house_no_snapshot, effective_date, reason, recorded_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(origin_device_id)
            .bind(res_uuid)
            .bind(str_field(p, "resident_name_snapshot"))
            .bind(str_field(p, "movement_type"))
            .bind(from_hh)
            .bind(opt_str_field(p, "from_house_no_snapshot"))
            .bind(to_hh)
            .bind(opt_str_field(p, "to_house_no_snapshot"))
            .bind(str_field(p, "effective_date"))
            .bind(str_field(p, "reason"))
            .bind(str_field(p, "recorded_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(res.rows_affected() > 0)
        }
        "certificates" => {
            debug_assert_eq!(policy, ConflictPolicy::StateMachine);
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let hh_uuid = parse_uuid(str_field(p, "household_uuid"))?;
            let res_uuid = opt_str_field(p, "resident_uuid").and_then(|s| Uuid::parse_str(&s).ok());
            let incoming_status = str_field(p, "status");
            let incoming_ts = parse_ts(p, "updated_at");

            if let Some(row) = sqlx::query(
                "SELECT status, purpose FROM certificates WHERE uuid = $1 AND tenant_id = $2",
            )
            .bind(uuid)
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await?
            {
                let cur_status: String = row.get("status");
                if cur_status != incoming_status {
                    if let Err(err) = validate_certificate_transition(&cur_status, incoming_status) {
                        sqlx::query(
                            "INSERT INTO sync_conflicts (id, tenant_id, entity_type, entity_uuid, local_json, remote_json, reason)
                             VALUES ($1,$2,'certificates',$3,$4,$5,$6)",
                        )
                        .bind(Uuid::now_v7())
                        .bind(tenant_id)
                        .bind(&ev.entity_uuid)
                        .bind(serde_json::json!({ "status": cur_status }))
                        .bind(p)
                        .bind(err.to_string())
                        .execute(&mut **tx)
                        .await?;
                        return Ok(false);
                    }
                }
            }

            sqlx::query(
                "INSERT INTO certificates (
                    uuid, tenant_id, origin_device_id, version, cert_no, cert_type,
                    resident_uuid, household_uuid, resident_name_snapshot, house_no_snapshot,
                    purpose, issued_date, signer_name_snapshot, signer_title_snapshot,
                    status, void_reason, voided_at, voided_by, created_by, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
                 ON CONFLICT (uuid) DO UPDATE SET
                    status = EXCLUDED.status,
                    void_reason = EXCLUDED.void_reason,
                    voided_at = EXCLUDED.voided_at,
                    voided_by = EXCLUDED.voided_by,
                    version = certificates.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(origin_device_id)
            .bind(str_field(p, "cert_no"))
            .bind(str_field(p, "cert_type"))
            .bind(res_uuid)
            .bind(hh_uuid)
            .bind(opt_str_field(p, "resident_name_snapshot"))
            .bind(str_field(p, "house_no_snapshot"))
            .bind(str_field(p, "purpose"))
            .bind(str_field(p, "issued_date"))
            .bind(str_field(p, "signer_name_snapshot"))
            .bind(str_field(p, "signer_title_snapshot"))
            .bind(incoming_status)
            .bind(opt_str_field(p, "void_reason"))
            .bind(opt_str_field(p, "voided_at").and_then(|s| DateTime::parse_from_rfc3339(&s).ok()).map(|d| d.with_timezone(&Utc)))
            .bind(opt_str_field(p, "voided_by"))
            .bind(str_field(p, "created_by"))
            .bind(parse_ts(p, "created_at"))
            .bind(incoming_ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "audit_logs" => {
            let uuid = parse_uuid(&ev.entity_uuid)?;
            let res = sqlx::query(
                "INSERT INTO audit_logs (uuid, tenant_id, username, action, entity_type, entity_id, before_json, after_json, created_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(uuid)
            .bind(tenant_id)
            .bind(str_field(p, "username"))
            .bind(str_field(p, "action"))
            .bind(str_field(p, "entity_type"))
            .bind(str_field(p, "entity_id"))
            .bind(opt_str_field(p, "before_json").map(|v| redact_pii(&v)))
            .bind(opt_str_field(p, "after_json").map(|v| redact_pii(&v)))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(res.rows_affected() > 0)
        }
        _ => Ok(true),
    }
}
