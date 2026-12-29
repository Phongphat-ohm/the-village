use axum::extract::{Path, State};
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;
use village_core::fund::build_entry_fee_journal;
use village_core::validation::validate_iso_date;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

use super::helper::{next_fund_running_code, post_journal_entry_pg, require_fund_access};

#[derive(Debug, Deserialize)]
pub struct EnrollFundMemberInput {
    pub fund_id: i64,
    pub resident_uuid: Uuid,
    pub joined_date: String,
    pub cash_account_id: Option<i64>,
    #[serde(default)]
    pub note: String,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateMemberNoteInput {
    pub note: String,
}

#[derive(Debug, Deserialize)]
pub struct ChangeFundMemberStatusInput {
    pub member_id: i64,
    pub status: String,
    pub exit_date: Option<String>,
    #[serde(default)]
    pub reason: String,
}

pub async fn list_resident_candidates(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.members.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT r.uuid AS resident_uuid, r.resident_code,
                r.title_name || r.first_name || ' ' || r.last_name AS full_name,
                COALESCE(h.house_no, '-') AS house_no,
                COALESCE(r.national_id_masked, '') AS national_id_masked,
                COALESCE(r.phone, '') AS phone
         FROM residents r
         LEFT JOIN households h ON h.uuid = r.household_uuid
         WHERE r.tenant_id = $1 AND r.status = 'active'
           AND NOT EXISTS (
               SELECT 1 FROM fund_members fm
               WHERE fm.fund_id = $2 AND fm.resident_id = r.uuid
           )
         ORDER BY r.resident_code ASC",
    )
    .bind(ctx.tenant_id)
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                let ru: Uuid = r.get("resident_uuid");
                json!({
                    "resident_id": 0,
                    "resident_uuid": ru.to_string(),
                    "resident_code": r.get::<String, _>("resident_code"),
                    "full_name": r.get::<String, _>("full_name"),
                    "house_no": r.get::<String, _>("house_no"),
                    "national_id_masked": r.get::<String, _>("national_id_masked"),
                    "phone": r.get::<String, _>("phone"),
                })
            })
            .collect(),
    ))
}

pub async fn list_members(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(fund_id): Path<i64>,
) -> ApiResult<Json<Vec<serde_json::Value>>> {
    ctx.require_permission("fund.members.view")?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    let rows = sqlx::query(
        "SELECT fm.id, fm.uuid, fm.fund_id, fm.resident_id AS resident_uuid, r.resident_code, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name AS full_name,
                COALESCE(h.house_no, '-') AS house_no,
                COALESCE(r.national_id_masked, '') AS national_id_masked,
                COALESCE(r.phone, '') AS phone,
                fm.joined_date, fm.status, fm.exit_date, fm.exit_reason, fm.note,
                (SELECT COUNT(*)::BIGINT FROM fund_deposit_accounts da WHERE da.member_id = fm.id AND da.status != 'closed') AS dep_cnt,
                (SELECT COALESCE(SUM(da.balance_satang), 0)::BIGINT FROM fund_deposit_accounts da WHERE da.member_id = fm.id AND da.status != 'closed') AS dep_sum,
                (SELECT COUNT(*)::BIGINT FROM fund_loan_contracts lc WHERE lc.member_id = fm.id AND lc.status != 'closed') AS loan_cnt,
                (SELECT COUNT(*)::BIGINT FROM fund_loan_guarantors lg
                    JOIN fund_loan_contracts lc ON lc.id = lg.contract_id
                    WHERE lg.guarantor_member_id = fm.id AND lg.status = 'active' AND lc.status != 'closed') AS guar_cnt,
                fm.created_at
         FROM fund_members fm
         JOIN residents r ON r.uuid = fm.resident_id
         LEFT JOIN households h ON h.uuid = r.household_uuid
         WHERE fm.fund_id = $1
         ORDER BY fm.member_no ASC",
    )
    .bind(fund_id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(|r| {
                let ru: Uuid = r.get("resident_uuid");
                json!({
                    "id": r.get::<i64, _>("id"),
                    "uuid": r.get::<String, _>("uuid"),
                    "fund_id": r.get::<i64, _>("fund_id"),
                    "resident_id": 0,
                    "resident_uuid": ru.to_string(),
                    "resident_code": r.get::<String, _>("resident_code"),
                    "member_no": r.get::<String, _>("member_no"),
                    "full_name": r.get::<String, _>("full_name"),
                    "house_no": r.get::<String, _>("house_no"),
                    "national_id_masked": r.get::<String, _>("national_id_masked"),
                    "phone": r.get::<String, _>("phone"),
                    "joined_date": r.get::<String, _>("joined_date"),
                    "status": r.get::<String, _>("status"),
                    "exit_date": r.get::<Option<String>, _>("exit_date"),
                    "exit_reason": r.get::<String, _>("exit_reason"),
                    "note": r.get::<String, _>("note"),
                    "deposit_account_count": r.get::<i64, _>("dep_cnt"),
                    "total_deposit_satang": r.get::<i64, _>("dep_sum"),
                    "active_loan_count": r.get::<i64, _>("loan_cnt"),
                    "active_guarantee_count": r.get::<i64, _>("guar_cnt"),
                    "created_at": r.get::<String, _>("created_at"),
                })
            })
            .collect(),
    ))
}

pub async fn enroll_member(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<EnrollFundMemberInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.members.manage")?;
    require_fund_access(&state.pool, &ctx, input.fund_id).await?;
    validate_iso_date(&input.joined_date, "วันที่สมัครสมาชิก")?;

    let mut tx = state.pool.begin().await?;
    let entry_fee: i64 = sqlx::query_scalar(
        "SELECT entry_fee_satang FROM fund_entities WHERE id = $1",
    )
    .bind(input.fund_id)
    .fetch_one(&mut *tx)
    .await?;

    let member_no = next_fund_running_code(
        &mut tx,
        &ctx.tenant_id.to_string(),
        "fund_members",
        "member_no",
        "FM",
        5,
    )
    .await?;
    let now = Utc::now().to_rfc3339();
    let member_id: i64 = sqlx::query_scalar(
        "INSERT INTO fund_members (
            uuid, tenant_id, origin_device_id, version, fund_id, resident_id, member_no,
            joined_date, status, note, created_at, updated_at
         ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, 'active', $7, $8, $8)
         RETURNING id",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(ctx.tenant_id.to_string())
    .bind(input.fund_id)
    .bind(input.resident_uuid)
    .bind(&member_no)
    .bind(&input.joined_date)
    .bind(input.note.trim())
    .bind(&now)
    .fetch_one(&mut *tx)
    .await?;

    if entry_fee > 0 {
        let cash_id = input
            .cash_account_id
            .ok_or_else(|| ApiError::bad_request("กรุณาเลือกบัญชีรับค่าธรรมเนียมแรกเข้า"))?;
        let acc_type: String = sqlx::query_scalar(
            "SELECT account_type FROM fund_cash_accounts WHERE id = $1 AND fund_id = $2",
        )
        .bind(cash_id)
        .bind(input.fund_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบบัญชีเงินสด/ธนาคารที่เลือก"))?;
        let lines = build_entry_fee_journal(acc_type == "bank", entry_fee, &format!("ค่าธรรมเนียมแรกเข้า {member_no}"))?;
        let idemp = input
            .idempotency_key
            .unwrap_or_else(|| format!("FEE-{member_id}-{member_no}"));
        post_journal_entry_pg(
            &mut tx,
            &ctx.tenant_id.to_string(),
            input.fund_id,
            &input.joined_date,
            "entry_fee",
            &member_id.to_string(),
            &format!("ค่าธรรมเนียมแรกเข้า {member_no}"),
            &lines,
            &idemp,
            &ctx.username,
        )
        .await?;
        sqlx::query(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang + $1, version = version + 1, updated_at = $2 WHERE id = $3",
        )
        .bind(entry_fee)
        .bind(&now)
        .bind(cash_id)
        .execute(&mut *tx)
        .await?;
    }

    let seq = super::sync_emit::emit_member(&mut tx, ctx.tenant_id, member_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "member_no": member_no })))
}

pub async fn update_member_note(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(member_id): Path<i64>,
    Json(input): Json<UpdateMemberNoteInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.members.manage")?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_members WHERE id = $1")
        .bind(member_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสมาชิกกองทุน"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;
    sqlx::query(
        "UPDATE fund_members SET note = $1, version = version + 1, updated_at = $2 WHERE id = $3",
    )
    .bind(input.note.trim())
    .bind(Utc::now().to_rfc3339())
    .bind(member_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn change_member_status(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<ChangeFundMemberStatusInput>,
) -> ApiResult<Json<serde_json::Value>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("fund.members.manage")?;
    let mut tx = state.pool.begin().await?;
    let fund_id: i64 = sqlx::query_scalar("SELECT fund_id FROM fund_members WHERE id = $1")
        .bind(input.member_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสมาชิกกองทุน"))?;
    require_fund_access(&state.pool, &ctx, fund_id).await?;

    if input.status == "resigned" || input.status == "deceased" {
        let dep_cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM fund_deposit_accounts WHERE member_id = $1 AND status != 'closed'",
        )
        .bind(input.member_id)
        .fetch_one(&mut *tx)
        .await?;
        let loan_cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM fund_loan_contracts WHERE member_id = $1 AND status != 'closed'",
        )
        .bind(input.member_id)
        .fetch_one(&mut *tx)
        .await?;
        if dep_cnt > 0 || loan_cnt > 0 {
            return Err(ApiError::bad_request(
                "ต้องปิดบัญชีเงินฝากและชำระหนี้ให้ครบก่อนลาออกหรือยุติสถานะสมาชิก (Clear-Before-Exit)",
            ));
        }
    }

    sqlx::query(
        "UPDATE fund_members SET status = $1, exit_date = $2, exit_reason = $3, version = version + 1, updated_at = $4 WHERE id = $5",
    )
    .bind(&input.status)
    .bind(input.exit_date.as_deref())
    .bind(input.reason.trim())
    .bind(Utc::now().to_rfc3339())
    .bind(input.member_id)
    .execute(&mut *tx)
    .await?;
    let seq = super::sync_emit::emit_member(&mut tx, ctx.tenant_id, input.member_id).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    Ok(Json(json!({ "ok": true })))
}
