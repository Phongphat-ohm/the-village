use chrono::{Local, Utc};
use rusqlite::params;
use serde::Deserialize;
use tauri::State;
use uuid::Uuid;
use village_core::models::CertificateDto;
use village_core::sync_rules::validate_certificate_transition;
use village_core::validation::{require_trimmed, validate_enum, validate_iso_date};

use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

const ALLOWED_CERT_TYPES: &[&str] = &["residency", "household_record"];

#[derive(Debug, Deserialize)]
pub struct IssueCertificateInput {
    pub cert_type: String,
    pub household_id: i64,
    pub resident_id: Option<i64>,
    pub purpose: String,
    pub issued_date: Option<String>,
}

#[tauri::command]
pub fn list_certificates(
    state: State<'_, AppState>,
    status: Option<String>,
) -> AppResult<Vec<CertificateDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "certificates.view")?;

    let status_param = status.filter(|s| !s.is_empty() && s != "all");
    let mut stmt = conn.prepare(
        "SELECT id, uuid, cert_no, cert_type, resident_id, household_id,
                resident_name_snapshot, house_no_snapshot, purpose, issued_date,
                signer_name_snapshot, signer_title_snapshot, status,
                void_reason, voided_at, voided_by, created_by, created_at
         FROM certificates
         WHERE (?1 IS NULL OR status = ?1)
         ORDER BY id DESC
         LIMIT 500",
    )?;

    let rows = stmt.query_map(params![status_param], |r| {
        Ok(CertificateDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            cert_no: r.get(2)?,
            cert_type: r.get(3)?,
            resident_id: r.get(4)?,
            household_id: r.get(5)?,
            resident_name_snapshot: r.get(6)?,
            house_no_snapshot: r.get(7)?,
            purpose: r.get(8)?,
            issued_date: r.get(9)?,
            signer_name_snapshot: r.get(10)?,
            signer_title_snapshot: r.get(11)?,
            status: r.get(12)?,
            void_reason: r.get(13)?,
            voided_at: r.get(14)?,
            voided_by: r.get(15)?,
            created_by: r.get(16)?,
            created_at: r.get(17)?,
        })
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn issue_certificate(
    state: State<'_, AppState>,
    input: IssueCertificateInput,
) -> AppResult<CertificateDto> {
    validate_enum(&input.cert_type, ALLOWED_CERT_TYPES, "ประเภทหนังสือรับรอง")?;
    let purpose = require_trimmed(&input.purpose, "วัตถุประสงค์การขอหนังสือรับรอง")?;
    let issued_date = match input.issued_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => validate_iso_date(d, "วันที่ออกเอกสาร")?,
        None => Local::now().format("%Y-%m-%d").to_string(),
    };

    if input.cert_type == "residency" && input.resident_id.is_none() {
        return Err(AppError::Validation(
            "กรุณาเลือกลูกบ้านสำหรับหนังสือรับรองการอยู่อาศัย".into(),
        ));
    }

    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "certificates.issue")?;
    let now = Utc::now().to_rfc3339();

    let cert = with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "issue_certificate",
        &user.username,
        |tx| {
            let (cert_prefix, head_name, head_title): (String, String, String) = tx.query_row(
                "SELECT cert_prefix, head_name, head_title FROM village_settings WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let prefix = if cert_prefix.trim().is_empty() {
                "CERT"
            } else {
                cert_prefix.trim()
            };

            let house_no: String = tx
                .query_row(
                    "SELECT house_no FROM households WHERE id = ?1",
                    params![input.household_id],
                    |r| r.get(0),
                )
                .map_err(|_| AppError::NotFound("ไม่พบข้อมูลบ้านเลขที่ที่เลือก".into()))?;

            let resident_name: Option<String> = if let Some(rid) = input.resident_id {
                let name: String = tx
                    .query_row(
                        "SELECT (title_name || first_name || ' ' || last_name) FROM residents WHERE id = ?1",
                        params![rid],
                        |r| r.get(0),
                    )
                    .map_err(|_| AppError::NotFound("ไม่พบข้อมูลลูกบ้านที่เลือก".into()))?;
                Some(name)
            } else {
                None
            };

            let cert_no = next_running_code(tx, prefix, true, 4)?;
            let uuid = Uuid::now_v7().to_string();

            tx.execute(
                "INSERT INTO certificates (
                    uuid, cert_no, cert_type, resident_id, household_id,
                    resident_name_snapshot, house_no_snapshot, purpose, issued_date,
                    signer_name_snapshot, signer_title_snapshot, status,
                    created_by, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'issued', ?12, ?13, ?13)",
                params![
                    uuid,
                    cert_no,
                    input.cert_type,
                    input.resident_id,
                    input.household_id,
                    resident_name,
                    house_no,
                    purpose,
                    issued_date,
                    head_name,
                    head_title,
                    user.username,
                    now
                ],
            )?;
            let id = tx.last_insert_rowid();

            write_audit_log(
                tx,
                &user.username,
                "issue",
                "certificate",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "cert_no": cert_no, "cert_type": input.cert_type }).to_string()),
            )?;
            outbox::enqueue_certificate(tx, id, "create")?;

            Ok(CertificateDto {
                id,
                uuid,
                cert_no,
                cert_type: input.cert_type.clone(),
                resident_id: input.resident_id,
                household_id: input.household_id,
                resident_name_snapshot: resident_name,
                house_no_snapshot: house_no,
                purpose,
                issued_date,
                signer_name_snapshot: head_name,
                signer_title_snapshot: head_title,
                status: "issued".into(),
                void_reason: None,
                voided_at: None,
                voided_by: None,
                created_by: user.username.clone(),
                created_at: now,
            })
        },
    )?;

    Ok(cert)
}

#[tauri::command]
pub fn void_certificate(
    state: State<'_, AppState>,
    id: i64,
    reason: String,
) -> AppResult<()> {
    let void_reason = require_trimmed(&reason, "เหตุผลการยกเลิกหนังสือรับรอง")?;
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "certificates.void")?;
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "void_certificate",
        &user.username,
        |tx| {
            let (cur_status, cert_no): (String, String) = tx
                .query_row(
                    "SELECT status, cert_no FROM certificates WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| AppError::NotFound("ไม่พบหนังสือรับรองที่ต้องการยกเลิก".into()))?;

            validate_certificate_transition(&cur_status, "voided")?;

            tx.execute(
                "UPDATE certificates
                 SET status = 'voided', void_reason = ?1, voided_at = ?2, voided_by = ?3,
                     version = version + 1, updated_at = ?2
                 WHERE id = ?4",
                params![void_reason, now, user.username, id],
            )?;

            write_audit_log(
                tx,
                &user.username,
                "void",
                "certificate",
                &id.to_string(),
                Some(&serde_json::json!({ "cert_no": cert_no, "status": cur_status }).to_string()),
                Some(&serde_json::json!({ "status": "voided", "void_reason": void_reason }).to_string()),
            )?;
            outbox::enqueue_certificate(tx, id, "void")?;
            Ok(())
        },
    )?;
    state.sync_notify.notify_one();
    Ok(())
}
