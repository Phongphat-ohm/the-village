use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::shop::{calculate_weighted_average_cost, classify_stock_alert, round2, round3};

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::routes::shop::settings::fetch_settings_tx;
use crate::routes::shop::{ensure_shop_settings_row, next_shop_running_code};
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCategoryDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub description: String,
    pub is_active: bool,
    pub product_count: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopProductDto {
    pub id: i64,
    pub uuid: String,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub description: String,
    pub category_id: i64,
    pub category_name: String,
    pub sale_mode: String,
    pub measure_group: String,
    pub base_unit: String,
    pub unit_name: String,
    pub cost_price: f64,
    pub sale_price: f64,
    pub stock_qty: f64,
    pub min_stock: f64,
    pub stale_days_override: Option<i64>,
    pub last_sold_at: Option<String>,
    pub alert_status: String,
    pub days_since_last_sale: Option<i64>,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopStockMovementDto {
    pub id: i64,
    pub uuid: String,
    pub product_id: i64,
    pub product_name_snapshot: String,
    pub movement_type: String,
    pub qty_change: f64,
    pub qty_after: f64,
    pub unit_cost: f64,
    pub ref_type: String,
    pub ref_id: String,
    pub note: String,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopStockAlertsSummary {
    pub out_of_stock: Vec<ShopProductDto>,
    pub low_stock: Vec<ShopProductDto>,
    pub stale_stock: Vec<ShopProductDto>,
}

#[derive(Debug, Deserialize)]
pub struct ListProductsQuery {
    pub include_inactive: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct BarcodeLookupQuery {
    pub code: String,
}

#[derive(Debug, Deserialize)]
pub struct StockMovementsQuery {
    pub product_id: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveCategoryInput {
    pub id: Option<i64>,
    pub code: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveProductInput {
    pub id: Option<i64>,
    pub barcode: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub category_id: i64,
    pub sale_mode: String,
    pub measure_group: Option<String>,
    pub base_unit: Option<String>,
    pub unit_name: String,
    pub cost_price: f64,
    pub sale_price: f64,
    pub initial_stock: Option<f64>,
    pub min_stock: f64,
    pub stale_days_override: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StockAdjustInput {
    pub product_id: i64,
    pub movement_type: String,
    pub qty: f64,
    pub unit_cost: Option<f64>,
    pub note: Option<String>,
}

fn map_product_row(
    r: &sqlx::postgres::PgRow,
    today_iso: &str,
    default_stale_days: i64,
) -> ShopProductDto {
    let stock_qty: f64 = r.get("stock_qty");
    let min_stock: f64 = r.get("min_stock");
    let stale_override: Option<i64> = r.get("stale_days_override");
    let last_sold_at: Option<String> = r.get("last_sold_at");
    let threshold = stale_override.unwrap_or(default_stale_days);
    let (alert_status, days_since) = classify_stock_alert(
        stock_qty,
        min_stock,
        last_sold_at.as_deref(),
        today_iso,
        threshold,
    );
    let updated_at: DateTime<Utc> = r.get("updated_at");

    ShopProductDto {
        id: r.get("id"),
        uuid: r.get("uuid"),
        sku: r.get("sku"),
        barcode: r.get("barcode"),
        name: r.get("name"),
        description: r.get("description"),
        category_id: r.get("category_id"),
        category_name: r.get("category_name"),
        sale_mode: r.get("sale_mode"),
        measure_group: r.get("measure_group"),
        base_unit: r.get("base_unit"),
        unit_name: r.get("unit_name"),
        cost_price: r.get("cost_price"),
        sale_price: r.get("sale_price"),
        stock_qty,
        min_stock,
        stale_days_override: stale_override,
        last_sold_at,
        alert_status: alert_status.to_string(),
        days_since_last_sale: days_since,
        is_active: r.get("is_active"),
        updated_at: updated_at.to_rfc3339(),
    }
}

async fn query_products_pool(
    pool: &PgPool,
    tenant_id_str: &str,
    include_inactive: bool,
) -> ApiResult<Vec<ShopProductDto>> {
    let settings = ensure_shop_settings_row(pool, tenant_id_str).await?;
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let rows = sqlx::query(
        "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.description,
                COALESCE(c.id, 0) AS category_id, COALESCE(c.name, 'ทั่วไป') AS category_name,
                p.sale_mode, p.measure_group, p.base_unit, p.unit_name,
                p.cost_price, p.sale_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.is_active, p.updated_at
         FROM shop_products p
         LEFT JOIN shop_categories c ON c.uuid = p.category_uuid AND c.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1 AND ($2 OR p.is_active = TRUE)
         ORDER BY p.name ASC",
    )
    .bind(tenant_id_str)
    .bind(include_inactive)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .iter()
        .map(|r| map_product_row(r, &today_iso, settings.stale_stock_days))
        .collect())
}

async fn fetch_product_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    id: i64,
    default_stale_days: i64,
) -> ApiResult<ShopProductDto> {
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let row = sqlx::query(
        "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.description,
                COALESCE(c.id, 0) AS category_id, COALESCE(c.name, 'ทั่วไป') AS category_name,
                p.sale_mode, p.measure_group, p.base_unit, p.unit_name,
                p.cost_price, p.sale_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.is_active, p.updated_at
         FROM shop_products p
         LEFT JOIN shop_categories c ON c.uuid = p.category_uuid AND c.tenant_id = p.tenant_id
         WHERE p.id = $1 AND p.tenant_id = $2",
    )
    .bind(id)
    .bind(tenant_id_str)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลสินค้า"))?;

    Ok(map_product_row(&row, &today_iso, default_stale_days))
}

pub async fn list_categories(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopCategoryDto>>> {
    ctx.require_any_permission(&["shop.products.view", "shop.pos"])?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT c.id, c.uuid, c.code, c.name, c.description, c.is_active,
                COALESCE(pc.cnt, 0) AS product_count,
                c.updated_at
         FROM shop_categories c
         LEFT JOIN (
             SELECT category_uuid, COUNT(*) AS cnt
             FROM shop_products
             WHERE tenant_id = $1
             GROUP BY category_uuid
         ) pc ON pc.category_uuid = c.uuid
         WHERE c.tenant_id = $1
         ORDER BY c.code ASC",
    )
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let u: DateTime<Utc> = r.get("updated_at");
            ShopCategoryDto {
                id: r.get("id"),
                uuid: r.get("uuid"),
                code: r.get("code"),
                name: r.get("name"),
                description: r.get("description"),
                is_active: r.get("is_active"),
                product_count: r.get("product_count"),
                updated_at: u.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}

pub async fn save_category(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveCategoryInput>,
) -> ApiResult<Json<ShopCategoryDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;

    let code = input.code.trim().to_uppercase();
    let name = input.name.trim().to_string();
    if code.is_empty() || name.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุรหัสและชื่อหมวดหมู่สินค้า"));
    }
    let desc = input.description.unwrap_or_default().trim().to_string();
    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let (id, uuid, is_active) = if let Some(existing_id) = input.id {
        let row = sqlx::query(
            "SELECT uuid, is_active FROM shop_categories WHERE id = $1 AND tenant_id = $2",
        )
        .bind(existing_id)
        .bind(&tid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบหมวดหมู่สินค้าที่ต้องการแก้ไข"))?;
        let u: String = row.get("uuid");
        let active: bool = row.get("is_active");
        sqlx::query(
            "UPDATE shop_categories
             SET code = $1, name = $2, description = $3, version = version + 1, updated_at = $4
             WHERE id = $5 AND tenant_id = $6",
        )
        .bind(&code)
        .bind(&name)
        .bind(&desc)
        .bind(now)
        .bind(existing_id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
        (existing_id, u, active)
    } else {
        let u = Uuid::now_v7().to_string();
        let new_id: i64 = sqlx::query_scalar(
            "INSERT INTO shop_categories (
                uuid, tenant_id, origin_device_id, version, code, name, description,
                is_active, created_at, updated_at
             ) VALUES ($1, $2, 'CLOUD', 1, $3, $4, $5, TRUE, $6, $6)
             RETURNING id",
        )
        .bind(&u)
        .bind(&tid)
        .bind(&code)
        .bind(&name)
        .bind(&desc)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        (new_id, u, true)
    };

    let product_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM shop_products WHERE tenant_id = $1 AND category_uuid = $2",
    )
    .bind(&tid)
    .bind(&uuid)
    .fetch_one(&mut *tx)
    .await?;

    let dto = ShopCategoryDto {
        id,
        uuid: uuid.clone(),
        code,
        name,
        description: desc,
        is_active,
        product_count,
        updated_at: now.to_rfc3339(),
    };
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPSERT",
        "shop_categories",
        &id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_categories", u, "upsert", &dto_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(dto))
}

pub async fn toggle_category_active(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<bool>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;
    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let cur: bool = sqlx::query_scalar(
        "SELECT is_active FROM shop_categories WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบหมวดหมู่สินค้า"))?;
    let next = !cur;
    sqlx::query(
        "UPDATE shop_categories SET is_active = $1, version = version + 1, updated_at = $2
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

pub async fn list_products(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ListProductsQuery>,
) -> ApiResult<Json<Vec<ShopProductDto>>> {
    ctx.require_any_permission(&["shop.products.view", "shop.pos"])?;
    let tid = ctx.tenant_id.to_string();
    let list = query_products_pool(&state.pool, &tid, q.include_inactive.unwrap_or(true)).await?;
    Ok(Json(list))
}

pub async fn lookup_product_by_barcode(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<BarcodeLookupQuery>,
) -> ApiResult<Json<Option<ShopProductDto>>> {
    ctx.require_permission("shop.pos")?;
    let trimmed = q.code.trim();
    if trimmed.is_empty() {
        return Ok(Json(None));
    }
    let tid = ctx.tenant_id.to_string();
    let settings = ensure_shop_settings_row(&state.pool, &tid).await?;
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let row = sqlx::query(
        "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.description,
                COALESCE(c.id, 0) AS category_id, COALESCE(c.name, 'ทั่วไป') AS category_name,
                p.sale_mode, p.measure_group, p.base_unit, p.unit_name,
                p.cost_price, p.sale_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.is_active, p.updated_at
         FROM shop_products p
         LEFT JOIN shop_categories c ON c.uuid = p.category_uuid AND c.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1 AND p.is_active = TRUE
           AND (p.barcode = $2 OR UPPER(p.sku) = UPPER($2))
         LIMIT 1",
    )
    .bind(&tid)
    .bind(trimmed)
    .fetch_optional(&state.pool)
    .await?;

    Ok(Json(
        row.as_ref()
            .map(|r| map_product_row(r, &today_iso, settings.stale_stock_days)),
    ))
}

pub async fn save_product(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<SaveProductInput>,
) -> ApiResult<Json<ShopProductDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;

    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุชื่อสินค้า"));
    }
    let measure_group = input.measure_group.clone().unwrap_or_else(|| {
        if input.sale_mode == "weight_kg" {
            "weight".into()
        } else {
            "unit".into()
        }
    });
    if !["unit", "weight", "volume", "length"].contains(&measure_group.as_str()) {
        return Err(ApiError::bad_request("กลุ่มหน่วยวัดไม่ถูกต้อง"));
    }
    let base_unit = input.base_unit.clone().unwrap_or_else(|| match measure_group.as_str() {
        "weight" => "kg".into(),
        "volume" => "l".into(),
        "length" => "m".into(),
        _ => "unit".into(),
    });
    let (expected_group, _) = village_core::shop::measure_unit_factor(&base_unit)?;
    if expected_group != measure_group {
        return Err(ApiError::bad_request(
            "หน่วยหลักไม่ตรงกับกลุ่มหน่วยวัดที่เลือก",
        ));
    }
    let effective_sale_mode = if measure_group == "unit" {
        "unit"
    } else {
        "weight_kg"
    };
    if input.sale_price < 0.0 || input.cost_price < 0.0 || input.min_stock < 0.0 {
        return Err(ApiError::bad_request(
            "ราคาและจุดสั่งซื้อขั้นต่ำต้องไม่ติดลบ",
        ));
    }
    let unit_name = if input.unit_name.trim().is_empty() {
        match base_unit.as_str() {
            "kg" => "กก.".to_string(),
            "kheed" => "ขีด".to_string(),
            "g" => "กรัม".to_string(),
            "l" => "ลิตร".to_string(),
            "ml" => "มล.".to_string(),
            "m" => "เมตร".to_string(),
            "cm" => "ซม.".to_string(),
            _ => "ชิ้น".to_string(),
        }
    } else {
        input.unit_name.trim().to_string()
    };
    let barcode = input
        .barcode
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty());
    let description = input.description.unwrap_or_default().trim().to_string();

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;

    let category_uuid: String = sqlx::query_scalar(
        "SELECT uuid FROM shop_categories WHERE id = $1 AND tenant_id = $2",
    )
    .bind(input.category_id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบหมวดหมู่สินค้าที่เลือก"))?;

    let id = if let Some(existing_id) = input.id {
        let updated = sqlx::query(
            "UPDATE shop_products
             SET barcode = $1, name = $2, description = $3, category_uuid = $4,
                 sale_mode = $5, measure_group = $6, base_unit = $7, unit_name = $8,
                 cost_price = $9, sale_price = $10, min_stock = $11,
                 stale_days_override = $12, version = version + 1, updated_at = $13
             WHERE id = $14 AND tenant_id = $15",
        )
        .bind(&barcode)
        .bind(&name)
        .bind(&description)
        .bind(&category_uuid)
        .bind(effective_sale_mode)
        .bind(&measure_group)
        .bind(&base_unit)
        .bind(&unit_name)
        .bind(round2(input.cost_price))
        .bind(round2(input.sale_price))
        .bind(round3(input.min_stock))
        .bind(input.stale_days_override)
        .bind(now)
        .bind(existing_id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(ApiError::not_found("ไม่พบสินค้าที่ต้องการแก้ไข"));
        }
        existing_id
    } else {
        let sku =
            next_shop_running_code(&mut tx, &tid, "shop_products", "sku", "PRD", false, 4).await?;
        let uuid = Uuid::now_v7().to_string();
        let init_stock = round3(input.initial_stock.unwrap_or(0.0).max(0.0));
        let new_id: i64 = sqlx::query_scalar(
            "INSERT INTO shop_products (
                uuid, tenant_id, origin_device_id, version, sku, barcode, name, description,
                category_uuid, sale_mode, measure_group, base_unit, unit_name,
                cost_price, sale_price, stock_qty, min_stock, stale_days_override,
                is_active, created_at, updated_at
             ) VALUES (
                $1, $2, 'CLOUD', 1, $3, $4, $5, $6,
                $7, $8, $9, $10, $11,
                $12, $13, $14, $15, $16,
                TRUE, $17, $17
             ) RETURNING id",
        )
        .bind(&uuid)
        .bind(&tid)
        .bind(&sku)
        .bind(&barcode)
        .bind(&name)
        .bind(&description)
        .bind(&category_uuid)
        .bind(effective_sale_mode)
        .bind(&measure_group)
        .bind(&base_unit)
        .bind(&unit_name)
        .bind(round2(input.cost_price))
        .bind(round2(input.sale_price))
        .bind(init_stock)
        .bind(round3(input.min_stock))
        .bind(input.stale_days_override)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;

        if init_stock > 0.0 {
            sqlx::query(
                "INSERT INTO shop_stock_movements (
                    uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
                    movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
                    note, recorded_by, created_at
                 ) VALUES ($1, $2, 'CLOUD', $3, $4, 'stock_in', $5, $5, $6, 'initial', '', 'ยอดสต็อกตั้งต้น', $7, $8)",
            )
            .bind(Uuid::now_v7().to_string())
            .bind(&tid)
            .bind(&uuid)
            .bind(&name)
            .bind(init_stock)
            .bind(round2(input.cost_price))
            .bind(&ctx.username)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        new_id
    };

    let (_, settings) = fetch_settings_tx(&mut tx, &tid).await?;
    let dto = fetch_product_by_id_tx(&mut tx, &tid, id, settings.stale_stock_days).await?;
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPSERT",
        "shop_products",
        &id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&dto.uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_products", u, "upsert", &dto_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(dto))
}

pub async fn toggle_product_active(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(id): Path<i64>,
) -> ApiResult<Json<bool>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.products.manage")?;
    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let cur: bool = sqlx::query_scalar(
        "SELECT is_active FROM shop_products WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสินค้า"))?;
    let next = !cur;
    sqlx::query(
        "UPDATE shop_products SET is_active = $1, version = version + 1, updated_at = $2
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

pub async fn record_stock_movement(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<StockAdjustInput>,
) -> ApiResult<Json<ShopStockMovementDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.stock.adjust")?;

    if input.qty <= 0.0 {
        return Err(ApiError::bad_request("จำนวนสินค้าต้องมากกว่า 0"));
    }
    if !["stock_in", "adjust_in", "adjust_out", "damage"].contains(&input.movement_type.as_str()) {
        return Err(ApiError::bad_request("ประเภทการเคลื่อนไหวสต็อกไม่ถูกต้อง"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;

    let row = sqlx::query(
        "SELECT uuid, name, stock_qty, cost_price FROM shop_products WHERE id = $1 AND tenant_id = $2",
    )
    .bind(input.product_id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบสินค้าที่เลือก"))?;

    let prod_uuid: String = row.get("uuid");
    let name: String = row.get("name");
    let cur_qty: f64 = row.get("stock_qty");
    let cur_cost: f64 = row.get("cost_price");

    let qty = round3(input.qty);
    let qty_change = match input.movement_type.as_str() {
        "stock_in" | "adjust_in" => qty,
        _ => -qty,
    };
    let new_qty = round3(cur_qty + qty_change);
    let unit_cost = round2(input.unit_cost.unwrap_or(cur_cost).max(0.0));
    let new_cost = if input.movement_type == "stock_in" && input.unit_cost.is_some() {
        calculate_weighted_average_cost(cur_qty, cur_cost, qty, unit_cost)?
    } else {
        cur_cost
    };

    sqlx::query(
        "UPDATE shop_products SET stock_qty = $1, cost_price = $2, version = version + 1, updated_at = $3
         WHERE id = $4 AND tenant_id = $5",
    )
    .bind(new_qty)
    .bind(new_cost)
    .bind(now)
    .bind(input.product_id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let mov_uuid = Uuid::now_v7();
    let note = input.note.unwrap_or_default().trim().to_string();
    let mov_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_stock_movements (
            uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
            movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
            note, recorded_by, created_at
         ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6, $7, $8, 'manual', '', $9, $10, $11)
         RETURNING id",
    )
    .bind(mov_uuid.to_string())
    .bind(&tid)
    .bind(&prod_uuid)
    .bind(&name)
    .bind(&input.movement_type)
    .bind(qty_change)
    .bind(new_qty)
    .bind(unit_cost)
    .bind(&note)
    .bind(&ctx.username)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    let dto = ShopStockMovementDto {
        id: mov_id,
        uuid: mov_uuid.to_string(),
        product_id: input.product_id,
        product_name_snapshot: name,
        movement_type: input.movement_type,
        qty_change,
        qty_after: new_qty,
        unit_cost,
        ref_type: "manual".into(),
        ref_id: "".into(),
        note,
        recorded_by: ctx.username.clone(),
        created_at: now.to_rfc3339(),
    };
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "STOCK_ADJUST",
        "shop_stock_movements",
        &mov_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "shop_stock_movements",
        mov_uuid,
        "insert",
        &dto_val,
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn list_stock_movements(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<StockMovementsQuery>,
) -> ApiResult<Json<Vec<ShopStockMovementDto>>> {
    ctx.require_permission("shop.products.view")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT sm.id, sm.uuid, COALESCE(p.id, 0) AS product_id, sm.product_name_snapshot,
                sm.movement_type, sm.qty_change, sm.qty_after, sm.unit_cost,
                sm.ref_type, sm.ref_id, sm.note, sm.recorded_by, sm.created_at
         FROM shop_stock_movements sm
         LEFT JOIN shop_products p ON p.uuid = sm.product_uuid AND p.tenant_id = sm.tenant_id
         WHERE sm.tenant_id = $1
           AND ($2::bigint IS NULL OR p.id = $2)
         ORDER BY sm.id DESC LIMIT 300",
    )
    .bind(&tid)
    .bind(q.product_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let c: DateTime<Utc> = r.get("created_at");
            ShopStockMovementDto {
                id: r.get("id"),
                uuid: r.get("uuid"),
                product_id: r.get("product_id"),
                product_name_snapshot: r.get("product_name_snapshot"),
                movement_type: r.get("movement_type"),
                qty_change: r.get("qty_change"),
                qty_after: r.get("qty_after"),
                unit_cost: r.get("unit_cost"),
                ref_type: r.get("ref_type"),
                ref_id: r.get("ref_id"),
                note: r.get("note"),
                recorded_by: r.get("recorded_by"),
                created_at: c.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}

pub async fn get_stock_alerts(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<ShopStockAlertsSummary>> {
    ctx.require_any_permission(&["shop.products.view", "shop.pos", "dashboard.view"])?;
    let tid = ctx.tenant_id.to_string();
    let products = query_products_pool(&state.pool, &tid, false).await?;
    let mut out_of_stock = Vec::new();
    let mut low_stock = Vec::new();
    let mut stale_stock = Vec::new();

    for p in products {
        match p.alert_status.as_str() {
            "out_of_stock" => out_of_stock.push(p),
            "low_stock" => low_stock.push(p),
            "stale_stock" => stale_stock.push(p),
            _ => {}
        }
    }
    Ok(Json(ShopStockAlertsSummary {
        out_of_stock,
        low_stock,
        stale_stock,
    }))
}
