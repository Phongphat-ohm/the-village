use std::collections::HashSet;

use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::shop::{
    generate_coupon_batch_codes, round2, validate_coupon_rules, CouponRuleInput,
};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCouponDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub batch_id: Option<i64>,
    pub batch_name: String,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub used_count: i64,
    pub stackable: bool,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveCouponInput {
    pub id: Option<i64>,
    pub code: String,
    pub name: String,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub stackable: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GenerateCouponBatchInput {
    pub batch_name: String,
    pub prefix: String,
    pub code_pattern: String,
    pub count: usize,
    pub seq_start: Option<usize>,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses_per_coupon: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub stackable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCouponBatchDto {
    pub id: i64,
    pub uuid: String,
    pub batch_name: String,
    pub prefix: String,
    pub code_pattern: String,
    pub total_generated: i64,
    pub discount_type: String,
    pub discount_value: f64,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub created_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GenerateCouponBatchResult {
    pub batch: ShopCouponBatchDto,
    pub coupons: Vec<ShopCouponDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCardTemplateDto {
    pub id: i64,
    pub uuid: String,
    pub name: String,
    pub description: String,
    pub template_json: String,
    pub print_config_json: String,
    pub is_default: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveCardTemplateInput {
    pub id: Option<i64>,
    pub name: String,
    pub description: Option<String>,
    pub template_json: String,
    pub print_config_json: String,
    pub is_default: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ValidateCouponInput {
    pub code: String,
    pub eligible_amount: f64,
    pub member_id: Option<i64>,
    pub has_other_discount: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CouponValidationResult {
    pub coupon: ShopCouponDto,
    pub discount_amount: f64,
}

fn map_coupon_row(r: &sqlx::postgres::PgRow) -> ShopCouponDto {
    let u: DateTime<Utc> = r.get("updated_at");
    ShopCouponDto {
        id: r.get("id"),
        uuid: r.get("uuid"),
        code: r.get("code"),
        name: r.get("name"),
        batch_id: r.get("batch_id"),
        batch_name: r.get("batch_name"),
        discount_type: r.get("discount_type"),
        discount_value: r.get("discount_value"),
        max_discount_amount: r.get("max_discount_amount"),
        min_purchase: r.get("min_purchase"),
        start_date: r.get("start_date"),
        end_date: r.get("end_date"),
        max_uses: r.get("max_uses"),
        max_uses_per_member: r.get("max_uses_per_member"),
        used_count: r.get("used_count"),
        stackable: r.get("stackable"),
        is_active: r.get("is_active"),
        updated_at: u.to_rfc3339(),
    }
}

pub async fn load_coupon_by_code_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    code: &str,
) -> ApiResult<ShopCouponDto> {
    let row = sqlx::query(
        "SELECT c.id, c.uuid, c.code, c.name, b.id AS batch_id, c.batch_name,
                c.discount_type, c.discount_value, c.max_discount_amount,
                c.min_purchase, c.start_date, c.end_date, c.max_uses, c.max_uses_per_member,
                c.used_count, c.stackable, c.is_active, c.updated_at
         FROM shop_coupons c
         LEFT JOIN shop_coupon_batches b ON b.uuid = c.batch_uuid AND b.tenant_id = c.tenant_id
         WHERE c.tenant_id = $1 AND UPPER(c.code) = UPPER($2)",
    )
    .bind(tenant_id_str)
    .bind(code.trim())
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found(format!("ไม่พบรหัสคูปอง '{}'", code.trim().to_uppercase())))?;
    Ok(map_coupon_row(&row))
}

pub async fn count_member_coupon_uses_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    coupon_uuid: &str,
    member_uuid: Option<&str>,
) -> i64 {
    let Some(mu) = member_uuid else { return 0 };
    sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM shop_coupon_redemptions
         WHERE tenant_id = $1 AND coupon_uuid = $2 AND member_uuid = $3 AND status = 'applied'",
    )
    .bind(tenant_id_str)
    .bind(coupon_uuid)
    .bind(mu)
    .fetch_one(&mut **tx)
    .await
    .unwrap_or(0)
}

pub async fn list_coupons(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCouponDto>>> {
    ctx.require_any_permission(&["shop.coupons.manage", "shop.pos"])?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT c.id, c.uuid, c.code, c.name, b.id AS batch_id, c.batch_name,
                c.discount_type, c.discount_value, c.max_discount_amount,
                c.min_purchase, c.start_date, c.end_date, c.max_uses, c.max_uses_per_member,
                c.used_count, c.stackable, c.is_active, c.updated_at
         FROM shop_coupons c
         LEFT JOIN shop_coupon_batches b ON b.uuid = c.batch_uuid AND b.tenant_id = c.tenant_id
         WHERE c.tenant_id = $1
         ORDER BY c.id DESC",
    )
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.iter().map(map_coupon_row).collect()))
}

pub async fn save_coupon(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveCouponInput>,
) -> ApiResult<Json<ShopCouponDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.coupons.manage")?;

    let code = input.code.trim().to_uppercase();
    let name = input.name.trim().to_string();
    if code.is_empty() || name.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุรหัสและชื่อคูปอง"));
    }
    if input.discount_type != "fixed" && input.discount_type != "percent" {
        return Err(ApiError::bad_request(
            "ประเภทส่วนลดต้องเป็น fixed หรือ percent",
        ));
    }
    if input.discount_value <= 0.0 {
        return Err(ApiError::bad_request("มูลค่าส่วนลดต้องมากกว่า 0"));
    }
    if input.discount_type == "percent" && input.discount_value > 100.0 {
        return Err(ApiError::bad_request("ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let start_date = input.start_date.filter(|s| !s.trim().is_empty());
    let end_date = input.end_date.filter(|s| !s.trim().is_empty());

    let mut tx = state.pool.begin().await?;
    let id = if let Some(existing_id) = input.id {
        let res = sqlx::query(
            "UPDATE shop_coupons SET
                code = $1, name = $2, discount_type = $3, discount_value = $4,
                max_discount_amount = $5, min_purchase = $6, start_date = $7,
                end_date = $8, max_uses = $9, max_uses_per_member = $10,
                stackable = $11, version = version + 1, updated_at = $12
             WHERE id = $13 AND tenant_id = $14",
        )
        .bind(&code)
        .bind(&name)
        .bind(&input.discount_type)
        .bind(round2(input.discount_value))
        .bind(input.max_discount_amount.map(round2))
        .bind(round2(input.min_purchase.max(0.0)))
        .bind(&start_date)
        .bind(&end_date)
        .bind(input.max_uses)
        .bind(input.max_uses_per_member)
        .bind(input.stackable)
        .bind(now)
        .bind(existing_id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() == 0 {
            return Err(ApiError::not_found("ไม่พบคูปองที่ต้องการแก้ไข"));
        }
        existing_id
    } else {
        let uuid = Uuid::now_v7().to_string();
        sqlx::query_scalar::<_, i64>(
            "INSERT INTO shop_coupons (
                uuid, tenant_id, origin_device_id, version, code, name,
                discount_type, discount_value, max_discount_amount, min_purchase,
                start_date, end_date, max_uses, max_uses_per_member,
                used_count, stackable, is_active, created_at, updated_at
             ) VALUES (
                $1, $2, 'CLOUD', 1, $3, $4,
                $5, $6, $7, $8,
                $9, $10, $11, $12,
                0, $13, TRUE, $14, $14
             ) RETURNING id",
        )
        .bind(&uuid)
        .bind(&tid)
        .bind(&code)
        .bind(&name)
        .bind(&input.discount_type)
        .bind(round2(input.discount_value))
        .bind(input.max_discount_amount.map(round2))
        .bind(round2(input.min_purchase.max(0.0)))
        .bind(&start_date)
        .bind(&end_date)
        .bind(input.max_uses)
        .bind(input.max_uses_per_member)
        .bind(input.stackable)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?
    };

    let dto = load_coupon_by_code_tx(&mut tx, &tid, &code).await?;
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPSERT",
        "shop_coupons",
        &id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&dto.uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_coupons", u, "upsert", &dto_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(dto))
}

pub async fn toggle_coupon_active(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<bool>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.coupons.manage")?;
    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let cur: bool = sqlx::query_scalar(
        "SELECT is_active FROM shop_coupons WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบคูปอง"))?;
    let next = !cur;
    sqlx::query(
        "UPDATE shop_coupons SET is_active = $1, version = version + 1, updated_at = $2
         WHERE id = $3 AND tenant_id = $4",
    )
    .bind(next)
    .bind(now)
    .bind(id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(next))
}

pub async fn validate_coupon(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<ValidateCouponInput>,
) -> ApiResult<Json<CouponValidationResult>> {
    ctx.require_permission("shop.pos")?;
    let tid = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    let coupon = load_coupon_by_code_tx(&mut tx, &tid, &input.code).await?;

    let member_uuid: Option<String> = if let Some(mid) = input.member_id {
        sqlx::query_scalar("SELECT uuid FROM shop_members WHERE id = $1 AND tenant_id = $2")
            .bind(mid)
            .bind(&tid)
            .fetch_optional(&mut *tx)
            .await?
    } else {
        None
    };

    let member_used =
        count_member_coupon_uses_tx(&mut tx, &tid, &coupon.uuid, member_uuid.as_deref()).await;
    let today = Local::now().format("%Y-%m-%d").to_string();
    let rule = CouponRuleInput {
        discount_type: coupon.discount_type.clone(),
        discount_value: coupon.discount_value,
        max_discount_amount: coupon.max_discount_amount,
        min_purchase: coupon.min_purchase,
        start_date: coupon.start_date.clone(),
        end_date: coupon.end_date.clone(),
        max_uses: coupon.max_uses,
        used_count: coupon.used_count,
        max_uses_per_member: coupon.max_uses_per_member,
        member_used_count: member_used,
        stackable: coupon.stackable,
        is_active: coupon.is_active,
    };
    let discount_amount = validate_coupon_rules(
        &rule,
        input.eligible_amount,
        &today,
        input.has_other_discount,
        input.member_id.is_some(),
    )?;
    tx.commit().await?;
    Ok(Json(CouponValidationResult {
        coupon,
        discount_amount,
    }))
}

pub async fn generate_coupon_batch(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<GenerateCouponBatchInput>,
) -> ApiResult<Json<GenerateCouponBatchResult>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.coupons.manage")?;

    let batch_name = input.batch_name.trim().to_string();
    if batch_name.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุชื่อชุดแคมเปญคูปอง"));
    }
    if input.discount_type != "fixed" && input.discount_type != "percent" {
        return Err(ApiError::bad_request(
            "ประเภทส่วนลดต้องเป็น fixed หรือ percent",
        ));
    }
    if input.discount_value <= 0.0 {
        return Err(ApiError::bad_request("มูลค่าส่วนลดต้องมากกว่า 0"));
    }
    if input.discount_type == "percent" && input.discount_value > 100.0 {
        return Err(ApiError::bad_request("ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;

    let existing_list: Vec<String> =
        sqlx::query_scalar("SELECT UPPER(code) FROM shop_coupons WHERE tenant_id = $1")
            .bind(&tid)
            .fetch_all(&mut *tx)
            .await?;
    let existing_codes: HashSet<String> = existing_list.into_iter().collect();

    let codes = generate_coupon_batch_codes(
        &input.prefix,
        &input.code_pattern,
        input.count,
        input.seq_start.unwrap_or(1),
        &existing_codes,
    )?;

    let clean_prefix: String = input
        .prefix
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    let start_date = input.start_date.filter(|s| !s.trim().is_empty());
    let end_date = input.end_date.filter(|s| !s.trim().is_empty());
    let disc_val = round2(input.discount_value);
    let min_pur = round2(input.min_purchase.max(0.0));
    let max_disc = input.max_discount_amount.map(round2);
    let max_uses = Some(input.max_uses_per_coupon.unwrap_or(1).max(1));
    let batch_uuid = Uuid::now_v7();
    let batch_uuid_str = batch_uuid.to_string();

    let batch_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_coupon_batches (
            uuid, tenant_id, origin_device_id, batch_name, prefix, code_pattern,
            total_generated, discount_type, discount_value, min_purchase,
            start_date, end_date, created_by, created_at
         ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id",
    )
    .bind(&batch_uuid_str)
    .bind(&tid)
    .bind(&batch_name)
    .bind(&clean_prefix)
    .bind(&input.code_pattern)
    .bind(codes.len() as i64)
    .bind(&input.discount_type)
    .bind(disc_val)
    .bind(min_pur)
    .bind(&start_date)
    .bind(&end_date)
    .bind(&ctx.username)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    let mut created_coupons = Vec::with_capacity(codes.len());
    for code in &codes {
        let c_uuid = Uuid::now_v7().to_string();
        sqlx::query(
            "INSERT INTO shop_coupons (
                uuid, tenant_id, origin_device_id, version, code, name, batch_uuid, batch_name,
                discount_type, discount_value, max_discount_amount, min_purchase,
                start_date, end_date, max_uses, max_uses_per_member,
                used_count, stackable, is_active, created_at, updated_at
             ) VALUES (
                $1, $2, 'CLOUD', 1, $3, $4, $5, $6,
                $7, $8, $9, $10,
                $11, $12, $13, $14,
                0, $15, TRUE, $16, $16
             )",
        )
        .bind(&c_uuid)
        .bind(&tid)
        .bind(code)
        .bind(&batch_name)
        .bind(&batch_uuid_str)
        .bind(&batch_name)
        .bind(&input.discount_type)
        .bind(disc_val)
        .bind(max_disc)
        .bind(min_pur)
        .bind(&start_date)
        .bind(&end_date)
        .bind(max_uses)
        .bind(input.max_uses_per_member)
        .bind(input.stackable)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let dto = load_coupon_by_code_tx(&mut tx, &tid, code).await?;
        created_coupons.push(dto);
    }

    let batch_dto = ShopCouponBatchDto {
        id: batch_id,
        uuid: batch_uuid_str,
        batch_name,
        prefix: clean_prefix,
        code_pattern: input.code_pattern,
        total_generated: created_coupons.len() as i64,
        discount_type: input.discount_type,
        discount_value: disc_val,
        min_purchase: min_pur,
        start_date,
        end_date,
        created_by: ctx.username.clone(),
        created_at: now.to_rfc3339(),
    };
    let batch_val = serde_json::to_value(&batch_dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREATE_BATCH",
        "shop_coupon_batches",
        &batch_id.to_string(),
        None,
        Some(&batch_val),
    )
    .await?;
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "shop_coupon_batches",
        batch_uuid,
        "insert",
        &batch_val,
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(GenerateCouponBatchResult {
        batch: batch_dto,
        coupons: created_coupons,
    }))
}

pub async fn list_coupon_batches(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCouponBatchDto>>> {
    ctx.require_permission("shop.coupons.manage")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT id, uuid, batch_name, prefix, code_pattern, total_generated,
                discount_type, discount_value, min_purchase, start_date, end_date,
                created_by, created_at
         FROM shop_coupon_batches WHERE tenant_id = $1 ORDER BY id DESC",
    )
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let c: DateTime<Utc> = r.get("created_at");
            ShopCouponBatchDto {
                id: r.get("id"),
                uuid: r.get("uuid"),
                batch_name: r.get("batch_name"),
                prefix: r.get("prefix"),
                code_pattern: r.get("code_pattern"),
                total_generated: r.get("total_generated"),
                discount_type: r.get("discount_type"),
                discount_value: r.get("discount_value"),
                min_purchase: r.get("min_purchase"),
                start_date: r.get("start_date"),
                end_date: r.get("end_date"),
                created_by: r.get("created_by"),
                created_at: c.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}

async fn list_templates_table(
    pool: &sqlx::PgPool,
    tenant_id_str: &str,
    table: &str,
) -> ApiResult<Vec<ShopCardTemplateDto>> {
    let sql = format!(
        "SELECT id, uuid, name, description, template_json, print_config_json, is_default, updated_at
         FROM {table} WHERE tenant_id = $1 ORDER BY is_default DESC, id DESC"
    );
    let rows = sqlx::query(&sql).bind(tenant_id_str).fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let u: DateTime<Utc> = r.get("updated_at");
            ShopCardTemplateDto {
                id: r.get("id"),
                uuid: r.get("uuid"),
                name: r.get("name"),
                description: r.get("description"),
                template_json: r.get("template_json"),
                print_config_json: r.get("print_config_json"),
                is_default: r.get("is_default"),
                updated_at: u.to_rfc3339(),
            }
        })
        .collect())
}

async fn save_template_table(
    state: &ServerState,
    ctx: &AuthContext,
    table: &str,
    audit_action: &str,
    empty_name_err: &str,
    input: SaveCardTemplateInput,
) -> ApiResult<ShopCardTemplateDto> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(ApiError::bad_request(empty_name_err));
    }
    let desc = input.description.unwrap_or_default().trim().to_string();
    let is_def = input.is_default.unwrap_or(false);
    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    if is_def {
        let reset_sql = format!("UPDATE {table} SET is_default = FALSE WHERE tenant_id = $1");
        sqlx::query(&reset_sql).bind(&tid).execute(&mut *tx).await?;
    }

    let (id, uuid) = if let Some(existing_id) = input.id {
        let sel_sql = format!("SELECT uuid FROM {table} WHERE id = $1 AND tenant_id = $2");
        let u: String = sqlx::query_scalar(&sel_sql)
            .bind(existing_id)
            .bind(&tid)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| ApiError::not_found("ไม่พบแม่แบบที่ต้องการแก้ไข"))?;
        let upd_sql = format!(
            "UPDATE {table}
             SET name = $1, description = $2, template_json = $3, print_config_json = $4,
                 is_default = $5, version = version + 1, updated_at = $6
             WHERE id = $7 AND tenant_id = $8"
        );
        sqlx::query(&upd_sql)
            .bind(&name)
            .bind(&desc)
            .bind(&input.template_json)
            .bind(&input.print_config_json)
            .bind(is_def)
            .bind(now)
            .bind(existing_id)
            .bind(&tid)
            .execute(&mut *tx)
            .await?;
        (existing_id, u)
    } else {
        let u = Uuid::now_v7().to_string();
        let ins_sql = format!(
            "INSERT INTO {table} (
                uuid, tenant_id, origin_device_id, version, name, description,
                template_json, print_config_json, is_default, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, $6, $7, $8, $8)
             RETURNING id"
        );
        let new_id: i64 = sqlx::query_scalar(&ins_sql)
            .bind(&u)
            .bind(&tid)
            .bind(&name)
            .bind(&desc)
            .bind(&input.template_json)
            .bind(&input.print_config_json)
            .bind(is_def)
            .bind(now)
            .fetch_one(&mut *tx)
            .await?;
        (new_id, u)
    };

    let dto = ShopCardTemplateDto {
        id,
        uuid: uuid.clone(),
        name,
        description: desc,
        template_json: input.template_json,
        print_config_json: input.print_config_json,
        is_default: is_def,
        updated_at: now.to_rfc3339(),
    };
    let audit_val = serde_json::json!({ "id": id, "name": dto.name });
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        audit_action,
        table,
        &id.to_string(),
        None,
        Some(&audit_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&uuid) {
        let dto_val = serde_json::to_value(&dto).unwrap_or_default();
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, table, u, "upsert", &dto_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }
    Ok(dto)
}

pub async fn list_card_templates(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCardTemplateDto>>> {
    ctx.require_permission("shop.coupons.manage")?;
    let tid = ctx.tenant_id.to_string();
    Ok(Json(
        list_templates_table(&state.pool, &tid, "shop_card_templates").await?,
    ))
}

pub async fn save_card_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveCardTemplateInput>,
) -> ApiResult<Json<ShopCardTemplateDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.coupons.manage")?;
    Ok(Json(
        save_template_table(
            &state,
            &ctx,
            "shop_card_templates",
            "UPSERT_TEMPLATE",
            "กรุณาระบุชื่อแม่แบบบัตรส่วนลด",
            input,
        )
        .await?,
    ))
}

pub async fn delete_card_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<()>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.coupons.manage")?;
    let tid = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM shop_card_templates WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE_TEMPLATE",
        "shop_card_templates",
        &id.to_string(),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(()))
}

pub async fn list_price_tag_templates(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCardTemplateDto>>> {
    ctx.require_any_permission(&["shop.products.view", "shop.products.manage", "shop.pos"])?;
    let tid = ctx.tenant_id.to_string();
    Ok(Json(
        list_templates_table(&state.pool, &tid, "shop_price_tag_templates").await?,
    ))
}

pub async fn save_price_tag_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveCardTemplateInput>,
) -> ApiResult<Json<ShopCardTemplateDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;
    Ok(Json(
        save_template_table(
            &state,
            &ctx,
            "shop_price_tag_templates",
            "UPSERT_PRICE_TAG_TEMPLATE",
            "กรุณาระบุชื่อแม่แบบป้ายราคา",
            input,
        )
        .await?,
    ))
}

pub async fn delete_price_tag_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<()>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;
    let tid = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM shop_price_tag_templates WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE_PRICE_TAG_TEMPLATE",
        "shop_price_tag_templates",
        &id.to_string(),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(()))
}

pub async fn list_member_card_templates(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCardTemplateDto>>> {
    ctx.require_any_permission(&["shop.members.view", "shop.members.manage"])?;
    let tid = ctx.tenant_id.to_string();
    Ok(Json(
        list_templates_table(&state.pool, &tid, "shop_member_card_templates").await?,
    ))
}

pub async fn save_member_card_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveCardTemplateInput>,
) -> ApiResult<Json<ShopCardTemplateDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.members.manage")?;
    Ok(Json(
        save_template_table(
            &state,
            &ctx,
            "shop_member_card_templates",
            "UPSERT_MEMBER_CARD_TEMPLATE",
            "กรุณาระบุชื่อแม่แบบบัตรสมาชิก",
            input,
        )
        .await?,
    ))
}

pub async fn delete_member_card_template(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<()>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.members.manage")?;
    let tid = ctx.tenant_id.to_string();
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM shop_member_card_templates WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "DELETE_MEMBER_CARD_TEMPLATE",
        "shop_member_card_templates",
        &id.to_string(),
        None,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(()))
}
