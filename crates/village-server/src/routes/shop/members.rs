use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::shop::round2;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::routes::shop::next_shop_running_code;
use crate::routes::shop::settings::fetch_settings_tx;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopMemberDto {
    pub id: i64,
    pub uuid: String,
    pub member_code: String,
    pub resident_id: Option<i64>,
    pub resident_uuid: Option<String>,
    pub resident_code: Option<String>,
    pub house_no: Option<String>,
    pub zone_name: Option<String>,
    pub full_name: String,
    pub phone: String,
    pub address_note: String,
    pub joined_date: String,
    pub registration_fee_paid: f64,
    pub share_units: i64,
    pub share_capital: f64,
    pub credit_limit: f64,
    pub credit_balance: f64,
    pub status: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopResidentCandidateDto {
    pub id: i64,
    pub uuid: String,
    pub resident_code: String,
    pub full_name: String,
    pub house_no: String,
    pub zone_name: String,
    pub phone: String,
    pub address_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopShareTxDto {
    pub id: i64,
    pub uuid: String,
    pub tx_no: String,
    pub member_id: i64,
    pub member_name_snapshot: String,
    pub tx_type: String,
    pub units: i64,
    pub price_per_unit: f64,
    pub amount: f64,
    pub tx_date: String,
    pub note: String,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ResidentCandidatesQuery {
    pub include_member_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct ShareTxFilterQuery {
    pub member_id: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateShopMemberInput {
    #[serde(default)]
    pub resident_uuid: Option<String>,
    pub full_name: Option<String>,
    pub phone: Option<String>,
    pub address_note: Option<String>,
    pub joined_date: Option<String>,
    pub registration_fee_paid: Option<f64>,
    pub initial_share_units: Option<i64>,
    pub credit_limit: Option<f64>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateShopMemberInput {
    #[serde(default)]
    pub resident_uuid: Option<String>,
    pub full_name: Option<String>,
    pub phone: Option<String>,
    pub address_note: Option<String>,
    pub credit_limit: f64,
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RecordShareTxInput {
    pub member_id: i64,
    pub tx_type: String,
    pub units: i64,
    pub tx_date: Option<String>,
    pub note: Option<String>,
}

fn map_member_row(r: &sqlx::postgres::PgRow) -> ShopMemberDto {
    let created_at: DateTime<Utc> = r.get("created_at");
    let updated_at: DateTime<Utc> = r.get("updated_at");
    ShopMemberDto {
        id: r.get("id"),
        uuid: r.get("uuid"),
        member_code: r.get("member_code"),
        resident_id: None,
        resident_uuid: r.get("resident_uuid"),
        resident_code: r.get("resident_code"),
        house_no: r.get("house_no"),
        zone_name: r.get("zone_name"),
        full_name: r.get("full_name"),
        phone: r.get("phone"),
        address_note: r.get("address_note"),
        joined_date: r.get("joined_date"),
        registration_fee_paid: r.get("registration_fee_paid"),
        share_units: r.get("share_units"),
        share_capital: r.get("share_capital"),
        credit_limit: r.get("credit_limit"),
        credit_balance: r.get("credit_balance"),
        status: r.get("status"),
        note: r.get("note"),
        created_at: created_at.to_rfc3339(),
        updated_at: updated_at.to_rfc3339(),
    }
}

async fn resolve_resident_profile(
    tx: &mut Transaction<'_, Postgres>,
    tenant_uuid: Uuid,
    tenant_id_str: &str,
    resident_uuid_str: &str,
    exclude_member_id: Option<i64>,
) -> ApiResult<(String, String, String, String)> {
    let res_uuid = Uuid::parse_str(resident_uuid_str.trim())
        .map_err(|_| ApiError::bad_request("รหัสประชากร (UUID) ไม่ถูกต้อง"))?;
    let res_uuid_norm = res_uuid.to_string();

    let dup_exists: bool = if let Some(mid) = exclude_member_id {
        sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM shop_members WHERE tenant_id = $1 AND resident_uuid = $2 AND id <> $3)",
        )
        .bind(tenant_id_str)
        .bind(&res_uuid_norm)
        .bind(mid)
        .fetch_one(&mut **tx)
        .await?
    } else {
        sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM shop_members WHERE tenant_id = $1 AND resident_uuid = $2)",
        )
        .bind(tenant_id_str)
        .bind(&res_uuid_norm)
        .fetch_one(&mut **tx)
        .await?
    };

    if dup_exists {
        return Err(ApiError::conflict("ลูกบ้านรายนี้เป็นสมาชิกร้านค้าอยู่แล้ว"));
    }

    let row = sqlx::query(
        "SELECT TRIM(COALESCE(r.title_name, '') || r.first_name || ' ' || r.last_name) AS full_name,
                COALESCE(r.phone, '') AS phone,
                COALESCE(h.house_no, '') AS house_no,
                COALESCE(z.name, '') AS zone_name,
                r.status
         FROM residents r
         LEFT JOIN households h ON h.uuid = r.household_uuid
         LEFT JOIN zones z ON z.uuid = h.zone_uuid
         WHERE r.uuid = $1 AND r.tenant_id = $2",
    )
    .bind(res_uuid)
    .bind(tenant_uuid)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลประชากรที่เลือก"))?;

    let status: String = row.get("status");
    if status != "active" {
        return Err(ApiError::bad_request(
            "สามารถผูกสมาชิกร้านค้าได้เฉพาะลูกบ้านที่มีสถานะปกติเท่านั้น",
        ));
    }

    let full_name: String = row.get("full_name");
    let phone: String = row.get("phone");
    let house_no: String = row.get("house_no");
    let zone_name: String = row.get("zone_name");
    let address_summary = match (house_no.trim().is_empty(), zone_name.trim().is_empty()) {
        (false, false) => format!("บ้านเลขที่ {} {}", house_no.trim(), zone_name.trim()),
        (false, true) => format!("บ้านเลขที่ {}", house_no.trim()),
        (true, false) => zone_name.trim().to_string(),
        (true, true) => String::new(),
    };
    Ok((res_uuid_norm, full_name, phone.trim().to_string(), address_summary))
}

async fn fetch_member_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_uuid: Uuid,
    tenant_id_str: &str,
    id: i64,
) -> ApiResult<ShopMemberDto> {
    let row = sqlx::query(
        "SELECT m.id, m.uuid, m.member_code, m.resident_uuid, r.resident_code, h.house_no, z.name AS zone_name,
                CASE WHEN r.uuid IS NOT NULL THEN TRIM(COALESCE(r.title_name, '') || r.first_name || ' ' || r.last_name) ELSE m.full_name END AS full_name,
                CASE WHEN r.uuid IS NOT NULL AND TRIM(COALESCE(r.phone, '')) <> '' THEN r.phone ELSE m.phone END AS phone,
                CASE WHEN r.uuid IS NOT NULL AND h.house_no IS NOT NULL THEN TRIM('บ้านเลขที่ ' || h.house_no || ' ' || COALESCE(z.name, '')) ELSE m.address_note END AS address_note,
                m.joined_date, m.registration_fee_paid,
                m.share_units, m.share_capital, m.credit_limit, m.credit_balance,
                m.status, m.note, m.created_at, m.updated_at
         FROM shop_members m
         LEFT JOIN residents r ON r.uuid::text = m.resident_uuid AND r.tenant_id = $2
         LEFT JOIN households h ON h.uuid = r.household_uuid
         LEFT JOIN zones z ON z.uuid = h.zone_uuid
         WHERE m.id = $1 AND m.tenant_id = $3",
    )
    .bind(id)
    .bind(tenant_uuid)
    .bind(tenant_id_str)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลสมาชิกร้านค้า"))?;
    Ok(map_member_row(&row))
}

pub async fn list_resident_candidates(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ResidentCandidatesQuery>,
) -> ApiResult<Json<Vec<ShopResidentCandidateDto>>> {
    ctx.require_permission("shop.members.manage")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT r.uuid, r.resident_code,
                TRIM(COALESCE(r.title_name, '') || r.first_name || ' ' || r.last_name) AS full_name,
                COALESCE(h.house_no, '') AS house_no,
                COALESCE(z.name, '') AS zone_name,
                COALESCE(r.phone, '') AS phone
         FROM residents r
         LEFT JOIN households h ON h.uuid = r.household_uuid
         LEFT JOIN zones z ON z.uuid = h.zone_uuid
         WHERE r.tenant_id = $1
           AND r.status = 'active'
           AND NOT EXISTS (
               SELECT 1 FROM shop_members sm
               WHERE sm.tenant_id = $2
                 AND sm.resident_uuid = r.uuid::text
                 AND ($3::bigint IS NULL OR sm.id <> $3)
           )
         ORDER BY h.house_no ASC, r.first_name ASC",
    )
    .bind(ctx.tenant_id)
    .bind(&tid)
    .bind(q.include_member_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let uuid: Uuid = r.get("uuid");
            let house_no: String = r.get("house_no");
            let zone_name: String = r.get("zone_name");
            let address_summary = match (house_no.trim().is_empty(), zone_name.trim().is_empty()) {
                (false, false) => format!("บ้านเลขที่ {} {}", house_no.trim(), zone_name.trim()),
                (false, true) => format!("บ้านเลขที่ {}", house_no.trim()),
                (true, false) => zone_name.trim().to_string(),
                (true, true) => String::new(),
            };
            ShopResidentCandidateDto {
                id: (idx + 1) as i64,
                uuid: uuid.to_string(),
                resident_code: r.get("resident_code"),
                full_name: r.get("full_name"),
                house_no,
                zone_name,
                phone: r.get("phone"),
                address_summary,
            }
        })
        .collect();
    Ok(Json(list))
}

pub async fn list_members(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopMemberDto>>> {
    ctx.require_any_permission(&["shop.members.view", "shop.pos"])?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT m.id, m.uuid, m.member_code, m.resident_uuid, r.resident_code, h.house_no, z.name AS zone_name,
                CASE WHEN r.uuid IS NOT NULL THEN TRIM(COALESCE(r.title_name, '') || r.first_name || ' ' || r.last_name) ELSE m.full_name END AS full_name,
                CASE WHEN r.uuid IS NOT NULL AND TRIM(COALESCE(r.phone, '')) <> '' THEN r.phone ELSE m.phone END AS phone,
                CASE WHEN r.uuid IS NOT NULL AND h.house_no IS NOT NULL THEN TRIM('บ้านเลขที่ ' || h.house_no || ' ' || COALESCE(z.name, '')) ELSE m.address_note END AS address_note,
                m.joined_date, m.registration_fee_paid,
                m.share_units, m.share_capital, m.credit_limit, m.credit_balance,
                m.status, m.note, m.created_at, m.updated_at
         FROM shop_members m
         LEFT JOIN residents r ON r.uuid::text = m.resident_uuid AND r.tenant_id = $1
         LEFT JOIN households h ON h.uuid = r.household_uuid
         LEFT JOIN zones z ON z.uuid = h.zone_uuid
         WHERE m.tenant_id = $2
         ORDER BY m.member_code ASC",
    )
    .bind(ctx.tenant_id)
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows.iter().map(map_member_row).collect()))
}

pub async fn create_member(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateShopMemberInput>,
) -> ApiResult<Json<ShopMemberDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.members.manage")?;

    let initial_units = input.initial_share_units.unwrap_or(0);
    if initial_units < 0 {
        return Err(ApiError::bad_request("จำนวนหุ้นเริ่มต้นต้องไม่ติดลบ"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let joined_date = input
        .joined_date
        .filter(|d| !d.trim().is_empty())
        .unwrap_or(today);

    let mut tx = state.pool.begin().await?;

    let (resident_uuid, full_name, phone, address_note) =
        if let Some(ref ru) = input.resident_uuid.as_deref().filter(|s| !s.trim().is_empty()) {
            let (norm, fnm, ph, addr) =
                resolve_resident_profile(&mut tx, ctx.tenant_id, &tid, ru, None).await?;
            (Some(norm), fnm, ph, addr)
        } else {
            let name = input.full_name.unwrap_or_default().trim().to_string();
            if name.is_empty() {
                return Err(ApiError::bad_request("กรุณาระบุชื่อ-นามสกุลสมาชิก"));
            }
            (
                None,
                name,
                input.phone.unwrap_or_default().trim().to_string(),
                input.address_note.unwrap_or_default().trim().to_string(),
            )
        };

    let (_, settings) = fetch_settings_tx(&mut tx, &tid).await?;
    let fee = round2(input.registration_fee_paid.unwrap_or(settings.registration_fee).max(0.0));
    let credit_limit = round2(input.credit_limit.unwrap_or(settings.default_credit_limit).max(0.0));
    let share_capital = round2(initial_units as f64 * settings.share_price);

    let member_code =
        next_shop_running_code(&mut tx, &tid, "shop_members", "member_code", "SHM", false, 4)
            .await?;
    let member_uuid = Uuid::now_v7();
    let member_uuid_str = member_uuid.to_string();

    let member_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_members (
            uuid, tenant_id, origin_device_id, version, member_code, resident_uuid,
            full_name, phone, address_note, joined_date, registration_fee_paid,
            share_units, share_capital, credit_limit, credit_balance, status, note,
            created_at, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, $3, $4,
            $5, $6, $7, $8, $9,
            $10, $11, $12, 0, 'active', $13,
            $14, $14
         ) RETURNING id",
    )
    .bind(&member_uuid_str)
    .bind(&tid)
    .bind(&member_code)
    .bind(&resident_uuid)
    .bind(&full_name)
    .bind(&phone)
    .bind(&address_note)
    .bind(&joined_date)
    .bind(fee)
    .bind(initial_units)
    .bind(share_capital)
    .bind(credit_limit)
    .bind(input.note.unwrap_or_default().trim())
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    if initial_units > 0 {
        let tx_no = next_shop_running_code(
            &mut tx,
            &tid,
            "shop_share_transactions",
            "tx_no",
            "SHR",
            true,
            4,
        )
        .await?;
        let tx_uuid = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO shop_share_transactions (
                uuid, tenant_id, origin_device_id, tx_no, member_uuid, member_name_snapshot,
                tx_type, units, price_per_unit, amount, tx_date, note, recorded_by, created_at
             ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, 'buy', $6, $7, $8, $9, 'ซื้อหุ้นแรกเข้าสมาชิก', $10, $11)",
        )
        .bind(tx_uuid.to_string())
        .bind(&tid)
        .bind(&tx_no)
        .bind(&member_uuid_str)
        .bind(&full_name)
        .bind(initial_units)
        .bind(settings.share_price)
        .bind(share_capital)
        .bind(&joined_date)
        .bind(&ctx.username)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let _ = emit_sync_event(
            &mut tx,
            ctx.tenant_id,
            "shop_share_transactions",
            tx_uuid,
            "insert",
            &serde_json::json!({ "tx_no": tx_no, "member_uuid": member_uuid_str, "amount": share_capital }),
        )
        .await?;
    }

    let dto = fetch_member_by_id_tx(&mut tx, ctx.tenant_id, &tid, member_id).await?;
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE",
        "shop_members",
        &member_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_members", member_uuid, "upsert", &dto_val).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn update_member(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
    Json(input): Json<UpdateShopMemberInput>,
) -> ApiResult<Json<ShopMemberDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.members.manage")?;

    if input.credit_limit < 0.0 {
        return Err(ApiError::bad_request("วงเงินเชื่อต้องไม่ติดลบ"));
    }
    if !["active", "inactive", "resigned"].contains(&input.status.as_str()) {
        return Err(ApiError::bad_request("สถานะสมาชิกไม่ถูกต้อง"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    let before = fetch_member_by_id_tx(&mut tx, ctx.tenant_id, &tid, id).await?;

    if input.status == "resigned" && before.credit_balance > 0.0 {
        return Err(ApiError::bad_request(
            "ไม่สามารถบันทึกสมาชิกออกได้เนื่องจากยังมีหนี้เงินเชื่อคงค้าง",
        ));
    }

    let (resident_uuid, full_name, phone, address_note) =
        if let Some(ref ru) = input.resident_uuid.as_deref().filter(|s| !s.trim().is_empty()) {
            let (norm, fnm, ph, addr) =
                resolve_resident_profile(&mut tx, ctx.tenant_id, &tid, ru, Some(id)).await?;
            (Some(norm), fnm, ph, addr)
        } else {
            let name = input.full_name.unwrap_or_default().trim().to_string();
            if name.is_empty() {
                return Err(ApiError::bad_request("กรุณาระบุชื่อ-นามสกุลสมาชิก"));
            }
            (
                None,
                name,
                input.phone.unwrap_or_default().trim().to_string(),
                input.address_note.unwrap_or_default().trim().to_string(),
            )
        };

    sqlx::query(
        "UPDATE shop_members
         SET resident_uuid = $1, full_name = $2, phone = $3, address_note = $4,
             credit_limit = $5, status = $6, note = $7,
             version = version + 1, updated_at = $8
         WHERE id = $9 AND tenant_id = $10",
    )
    .bind(&resident_uuid)
    .bind(&full_name)
    .bind(&phone)
    .bind(&address_note)
    .bind(round2(input.credit_limit))
    .bind(&input.status)
    .bind(input.note.unwrap_or_default().trim())
    .bind(now)
    .bind(id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let after = fetch_member_by_id_tx(&mut tx, ctx.tenant_id, &tid, id).await?;
    let before_val = serde_json::to_value(&before).unwrap_or_default();
    let after_val = serde_json::to_value(&after).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "shop_members",
        &id.to_string(),
        Some(&before_val),
        Some(&after_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&after.uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_members", u, "upsert", &after_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(after))
}

pub async fn record_share_tx(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<RecordShareTxInput>,
) -> ApiResult<Json<ShopShareTxDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.members.manage")?;

    if input.tx_type != "buy" && input.tx_type != "withdraw" {
        return Err(ApiError::bad_request(
            "ประเภทรายการหุ้นต้องเป็น buy หรือ withdraw",
        ));
    }
    if input.units <= 0 {
        return Err(ApiError::bad_request("จำนวนหุ้นต้องมากกว่า 0 หุ้น"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let tx_date = input
        .tx_date
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());

    let mut tx = state.pool.begin().await?;
    let (_, settings) = fetch_settings_tx(&mut tx, &tid).await?;
    let member = fetch_member_by_id_tx(&mut tx, ctx.tenant_id, &tid, input.member_id).await?;
    let amount = round2(input.units as f64 * settings.share_price);

    let (new_units, new_capital) = if input.tx_type == "buy" {
        (
            member.share_units + input.units,
            round2(member.share_capital + amount),
        )
    } else {
        if input.units > member.share_units {
            return Err(ApiError::bad_request(format!(
                "ไม่สามารถถอนหุ้นได้: คงเหลือ {} หุ้น น้อยกว่าที่ขอถอน {} หุ้น",
                member.share_units, input.units
            )));
        }
        (
            member.share_units - input.units,
            round2((member.share_capital - amount).max(0.0)),
        )
    };

    let tx_no = next_shop_running_code(
        &mut tx,
        &tid,
        "shop_share_transactions",
        "tx_no",
        "SHR",
        true,
        4,
    )
    .await?;
    let tx_uuid = Uuid::now_v7();
    let note = input.note.unwrap_or_default().trim().to_string();

    let tx_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_share_transactions (
            uuid, tenant_id, origin_device_id, tx_no, member_uuid, member_name_snapshot,
            tx_type, units, price_per_unit, amount, tx_date, note, recorded_by, created_at
         ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id",
    )
    .bind(tx_uuid.to_string())
    .bind(&tid)
    .bind(&tx_no)
    .bind(&member.uuid)
    .bind(&member.full_name)
    .bind(&input.tx_type)
    .bind(input.units)
    .bind(settings.share_price)
    .bind(amount)
    .bind(&tx_date)
    .bind(&note)
    .bind(&ctx.username)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE shop_members
         SET share_units = $1, share_capital = $2, version = version + 1, updated_at = $3
         WHERE id = $4 AND tenant_id = $5",
    )
    .bind(new_units)
    .bind(new_capital)
    .bind(now)
    .bind(member.id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let dto = ShopShareTxDto {
        id: tx_id,
        uuid: tx_uuid.to_string(),
        tx_no,
        member_id: member.id,
        member_name_snapshot: member.full_name,
        tx_type: input.tx_type,
        units: input.units,
        price_per_unit: settings.share_price,
        amount,
        tx_date,
        note,
        recorded_by: ctx.username.clone(),
        created_at: now.to_rfc3339(),
    };
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "SHARE_TX",
        "shop_share_transactions",
        &tx_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "shop_share_transactions",
        tx_uuid,
        "insert",
        &dto_val,
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn list_share_transactions(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ShareTxFilterQuery>,
) -> ApiResult<Json<Vec<ShopShareTxDto>>> {
    ctx.require_permission("shop.members.view")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT st.id, st.uuid, st.tx_no, COALESCE(m.id, 0) AS member_id,
                st.member_name_snapshot, st.tx_type, st.units, st.price_per_unit,
                st.amount, st.tx_date, st.note, st.recorded_by, st.created_at
         FROM shop_share_transactions st
         LEFT JOIN shop_members m ON m.uuid = st.member_uuid AND m.tenant_id = st.tenant_id
         WHERE st.tenant_id = $1
           AND ($2::bigint IS NULL OR m.id = $2)
         ORDER BY st.id DESC LIMIT 300",
    )
    .bind(&tid)
    .bind(q.member_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let c: DateTime<Utc> = r.get("created_at");
            ShopShareTxDto {
                id: r.get("id"),
                uuid: r.get("uuid"),
                tx_no: r.get("tx_no"),
                member_id: r.get("member_id"),
                member_name_snapshot: r.get("member_name_snapshot"),
                tx_type: r.get("tx_type"),
                units: r.get("units"),
                price_per_unit: r.get("price_per_unit"),
                amount: r.get("amount"),
                tx_date: r.get("tx_date"),
                note: r.get("note"),
                recorded_by: r.get("recorded_by"),
                created_at: c.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}
