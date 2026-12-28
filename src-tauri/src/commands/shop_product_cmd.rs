use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{calculate_weighted_average_cost, classify_stock_alert, round2, round3};

use crate::commands::shop_settings_cmd::load_shop_settings;
use crate::db::{next_running_code, shop_outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{require_any_permission, require_permission};
use crate::state::AppState;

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

fn build_product_row(
    r: &rusqlite::Row<'_>,
    today_iso: &str,
    default_stale_days: i64,
) -> rusqlite::Result<ShopProductDto> {
    let stock_qty: f64 = r.get(10)?;
    let min_stock: f64 = r.get(11)?;
    let stale_override: Option<i64> = r.get(12)?;
    let last_sold_at: Option<String> = r.get(13)?;
    let threshold = stale_override.unwrap_or(default_stale_days);
    let (alert_status, days_since) =
        classify_stock_alert(stock_qty, min_stock, last_sold_at.as_deref(), today_iso, threshold);

    Ok(ShopProductDto {
        id: r.get(0)?,
        uuid: r.get(1)?,
        sku: r.get(2)?,
        barcode: r.get(3)?,
        name: r.get(4)?,
        category_id: r.get(5)?,
        category_name: r.get(6)?,
        sale_mode: r.get(7)?,
        unit_name: r.get(8)?,
        cost_price: r.get(9)?,
        sale_price: r.get(14)?,
        stock_qty,
        min_stock,
        stale_days_override: stale_override,
        last_sold_at,
        alert_status: alert_status.to_string(),
        days_since_last_sale: days_since,
        is_active: r.get::<_, i64>(15)? != 0,
        updated_at: r.get(16)?,
        measure_group: r.get(17)?,
        base_unit: r.get(18)?,
        description: r.get(19)?,
    })
}

fn query_products(conn: &Connection, include_inactive: bool) -> AppResult<Vec<ShopProductDto>> {
    let settings = load_shop_settings(conn)?;
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let where_clause = if include_inactive { "" } else { "WHERE p.is_active = 1" };
    let sql = format!(
        "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.category_id, c.name,
                p.sale_mode, p.unit_name, p.cost_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.sale_price, p.is_active, p.updated_at,
                p.measure_group, p.base_unit, p.description
         FROM shop_products p
         JOIN shop_categories c ON c.id = p.category_id
         {where_clause}
         ORDER BY p.name ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt
        .query_map([], |r| build_product_row(r, &today_iso, settings.stale_stock_days))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn list_shop_categories(state: State<'_, AppState>) -> AppResult<Vec<ShopCategoryDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(&state, &conn, &["shop.products.view", "shop.pos"])?;
    let mut stmt = conn.prepare(
        "SELECT c.id, c.uuid, c.code, c.name, c.description, c.is_active,
                COALESCE(pc.cnt, 0),
                c.updated_at
         FROM shop_categories c
         LEFT JOIN (
             SELECT category_id, COUNT(*) AS cnt
             FROM shop_products
             GROUP BY category_id
         ) pc ON pc.category_id = c.id
         ORDER BY c.code ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopCategoryDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                code: r.get(2)?,
                name: r.get(3)?,
                description: r.get(4)?,
                is_active: r.get::<_, i64>(5)? != 0,
                product_count: r.get(6)?,
                updated_at: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn save_shop_category(
    state: State<'_, AppState>,
    input: SaveCategoryInput,
) -> AppResult<ShopCategoryDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;

    let code = input.code.trim().to_uppercase();
    let name = input.name.trim().to_string();
    if code.is_empty() || name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุรหัสและชื่อหมวดหมู่สินค้า".into()));
    }
    let desc = input.description.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_shop_category",
        &user.username,
        |tx| {
            let (id, uuid) = if let Some(existing_id) = input.id {
                let u: String = tx.query_row(
                    "SELECT uuid FROM shop_categories WHERE id = ?1",
                    params![existing_id],
                    |r| r.get(0),
                )?;
                tx.execute(
                    "UPDATE shop_categories SET code = ?1, name = ?2, description = ?3, version = version + 1, updated_at = ?4 WHERE id = ?5",
                    params![code, name, desc, now, existing_id],
                )?;
                (existing_id, u)
            } else {
                let u = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_categories (uuid, code, name, description, is_active, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
                    params![u, code, name, desc, now],
                )?;
                (tx.last_insert_rowid(), u)
            };
            let count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM shop_products WHERE category_id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            let dto = ShopCategoryDto {
                id,
                uuid: uuid.clone(),
                code,
                name,
                description: desc,
                is_active: true,
                product_count: count,
                updated_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "UPSERT",
                "shop_categories",
                &id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_category(tx, id, "upsert");
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn toggle_shop_category_active(state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;
    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_shop_category_active",
        &user.username,
        |tx| {
            let cur: i64 = tx.query_row(
                "SELECT is_active FROM shop_categories WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            let next = if cur == 0 { 1 } else { 0 };
            tx.execute(
                "UPDATE shop_categories SET is_active = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![next, now, id],
            )?;
            let _ = shop_outbox::enqueue_shop_category(tx, id, "upsert");
            Ok(next != 0)
        },
    )
}

#[tauri::command]
pub fn list_shop_products(
    state: State<'_, AppState>,
    include_inactive: Option<bool>,
) -> AppResult<Vec<ShopProductDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(&state, &conn, &["shop.products.view", "shop.pos"])?;
    query_products(&conn, include_inactive.unwrap_or(true))
}

#[tauri::command]
pub fn lookup_shop_product_by_barcode(
    state: State<'_, AppState>,
    code: String,
) -> AppResult<Option<ShopProductDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.pos")?;
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let settings = load_shop_settings(&conn)?;
    let today_iso = Local::now().format("%Y-%m-%d").to_string();
    let res = conn.query_row(
        "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.category_id, c.name,
                p.sale_mode, p.unit_name, p.cost_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.sale_price, p.is_active, p.updated_at,
                p.measure_group, p.base_unit, p.description
         FROM shop_products p
         JOIN shop_categories c ON c.id = p.category_id
         WHERE p.is_active = 1 AND (p.barcode = ?1 OR UPPER(p.sku) = UPPER(?1))
         LIMIT 1",
        params![trimmed],
        |r| build_product_row(r, &today_iso, settings.stale_stock_days),
    );
    match res {
        Ok(dto) => Ok(Some(dto)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

#[tauri::command]
pub fn save_shop_product(
    state: State<'_, AppState>,
    input: SaveProductInput,
) -> AppResult<ShopProductDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;

    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อสินค้า".into()));
    }
    let measure_group = input
        .measure_group
        .clone()
        .unwrap_or_else(|| if input.sale_mode == "weight_kg" { "weight".into() } else { "unit".into() });
    if !["unit", "weight", "volume", "length"].contains(&measure_group.as_str()) {
        return Err(AppError::Validation("กลุ่มหน่วยวัดไม่ถูกต้อง".into()));
    }
    let base_unit = input.base_unit.clone().unwrap_or_else(|| match measure_group.as_str() {
        "weight" => "kg".into(),
        "volume" => "l".into(),
        "length" => "m".into(),
        _ => "unit".into(),
    });
    let (expected_group, _) = village_core::shop::measure_unit_factor(&base_unit)?;
    if expected_group != measure_group {
        return Err(AppError::Validation("หน่วยหลักไม่ตรงกับกลุ่มหน่วยวัดที่เลือก".into()));
    }
    let effective_sale_mode = if measure_group == "unit" { "unit" } else { "weight_kg" };
    if input.sale_price < 0.0 || input.cost_price < 0.0 || input.min_stock < 0.0 {
        return Err(AppError::Validation("ราคาและจุดสั่งซื้อขั้นต่ำต้องไม่ติดลบ".into()));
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
    let description = input
        .description
        .unwrap_or_default()
        .trim()
        .to_string();

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_shop_product",
        &user.username,
        |tx| {
            let id = if let Some(existing_id) = input.id {
                tx.execute(
                    "UPDATE shop_products
                     SET barcode = ?1, name = ?2, description = ?3, category_id = ?4, sale_mode = ?5,
                         measure_group = ?6, base_unit = ?7,
                         unit_name = ?8, cost_price = ?9, sale_price = ?10, min_stock = ?11,
                         stale_days_override = ?12, version = version + 1, updated_at = ?13
                     WHERE id = ?14",
                    params![
                        barcode,
                        name,
                        description,
                        input.category_id,
                        effective_sale_mode,
                        measure_group,
                        base_unit,
                        unit_name,
                        round2(input.cost_price),
                        round2(input.sale_price),
                        round3(input.min_stock),
                        input.stale_days_override,
                        now,
                        existing_id,
                    ],
                )?;
                existing_id
            } else {
                let sku = next_running_code(tx, "PRD", false, 4)?;
                let uuid = Uuid::now_v7().to_string();
                let init_stock = round3(input.initial_stock.unwrap_or(0.0).max(0.0));
                tx.execute(
                    "INSERT INTO shop_products (
                        uuid, sku, barcode, name, description, category_id, sale_mode, measure_group, base_unit, unit_name,
                        cost_price, sale_price, stock_qty, min_stock, stale_days_override,
                        is_active, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 1, ?16, ?16)",
                    params![
                        uuid,
                        sku,
                        barcode,
                        name,
                        description,
                        input.category_id,
                        effective_sale_mode,
                        measure_group,
                        base_unit,
                        unit_name,
                        round2(input.cost_price),
                        round2(input.sale_price),
                        init_stock,
                        round3(input.min_stock),
                        input.stale_days_override,
                        now,
                    ],
                )?;
                let new_id = tx.last_insert_rowid();
                if init_stock > 0.0 {
                    tx.execute(
                        "INSERT INTO shop_stock_movements (
                            uuid, product_id, product_name_snapshot, movement_type,
                            qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                         ) VALUES (?1, ?2, ?3, 'stock_in', ?4, ?4, ?5, 'initial', '', 'ยอดสต็อกตั้งต้น', ?6, ?7)",
                        params![
                            Uuid::now_v7().to_string(),
                            new_id,
                            name,
                            init_stock,
                            round2(input.cost_price),
                            user.username,
                            now,
                        ],
                    )?;
                    let mov_id = tx.last_insert_rowid();
                    let _ = shop_outbox::enqueue_shop_product(tx, new_id, "upsert");
                    let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
                }
                new_id
            };

            let settings = load_shop_settings(tx)?;
            let today_iso = Local::now().format("%Y-%m-%d").to_string();
            let dto = tx.query_row(
                "SELECT p.id, p.uuid, p.sku, p.barcode, p.name, p.category_id, c.name,
                        p.sale_mode, p.unit_name, p.cost_price, p.stock_qty, p.min_stock,
                        p.stale_days_override, p.last_sold_at, p.sale_price, p.is_active, p.updated_at,
                        p.measure_group, p.base_unit, p.description
                 FROM shop_products p JOIN shop_categories c ON c.id = p.category_id WHERE p.id = ?1",
                params![id],
                |r| build_product_row(r, &today_iso, settings.stale_stock_days),
            )?;
            write_audit_log(
                tx,
                &user.username,
                "UPSERT",
                "shop_products",
                &id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_product(tx, id, "upsert");
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn toggle_shop_product_active(state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;
    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_shop_product_active",
        &user.username,
        |tx| {
            let cur: i64 = tx.query_row(
                "SELECT is_active FROM shop_products WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            let next = if cur == 0 { 1 } else { 0 };
            tx.execute(
                "UPDATE shop_products SET is_active = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![next, now, id],
            )?;
            let _ = shop_outbox::enqueue_shop_product(tx, id, "upsert");
            Ok(next != 0)
        },
    )
}

#[tauri::command]
pub fn record_shop_stock_movement(
    state: State<'_, AppState>,
    input: StockAdjustInput,
) -> AppResult<ShopStockMovementDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.stock.adjust")?;

    if input.qty <= 0.0 {
        return Err(AppError::Validation("จำนวนสินค้าต้องมากกว่า 0".into()));
    }
    if !["stock_in", "adjust_in", "adjust_out", "damage"].contains(&input.movement_type.as_str()) {
        return Err(AppError::Validation("ประเภทการเคลื่อนไหวสต็อกไม่ถูกต้อง".into()));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_shop_stock_movement",
        &user.username,
        |tx| {
            let (name, cur_qty, cur_cost): (String, f64, f64) = tx.query_row(
                "SELECT name, stock_qty, cost_price FROM shop_products WHERE id = ?1",
                params![input.product_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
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

            tx.execute(
                "UPDATE shop_products SET stock_qty = ?1, cost_price = ?2, version = version + 1, updated_at = ?3 WHERE id = ?4",
                params![new_qty, new_cost, now, input.product_id],
            )?;

            let mov_uuid = Uuid::now_v7().to_string();
            let note = input.note.unwrap_or_default().trim().to_string();
            tx.execute(
                "INSERT INTO shop_stock_movements (
                    uuid, product_id, product_name_snapshot, movement_type,
                    qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'manual', '', ?8, ?9, ?10)",
                params![
                    mov_uuid,
                    input.product_id,
                    name,
                    input.movement_type,
                    qty_change,
                    new_qty,
                    unit_cost,
                    note,
                    user.username,
                    now,
                ],
            )?;
            let mov_id = tx.last_insert_rowid();
            let dto = ShopStockMovementDto {
                id: mov_id,
                uuid: mov_uuid.clone(),
                product_id: input.product_id,
                product_name_snapshot: name,
                movement_type: input.movement_type,
                qty_change,
                qty_after: new_qty,
                unit_cost,
                ref_type: "manual".into(),
                ref_id: "".into(),
                note,
                recorded_by: user.username.clone(),
                created_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "STOCK_ADJUST",
                "shop_stock_movements",
                &mov_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_product(tx, input.product_id, "upsert");
            let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn list_shop_stock_movements(
    state: State<'_, AppState>,
    product_id: Option<i64>,
) -> AppResult<Vec<ShopStockMovementDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.products.view")?;
    let sql = if product_id.is_some() {
        "SELECT id, uuid, product_id, product_name_snapshot, movement_type,
                qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
         FROM shop_stock_movements WHERE product_id = ?1 ORDER BY id DESC LIMIT 300"
    } else {
        "SELECT id, uuid, product_id, product_name_snapshot, movement_type,
                qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
         FROM shop_stock_movements ORDER BY id DESC LIMIT 300"
    };
    let mut stmt = conn.prepare(sql)?;
    let mapper = |r: &rusqlite::Row<'_>| {
        Ok(ShopStockMovementDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            product_id: r.get(2)?,
            product_name_snapshot: r.get(3)?,
            movement_type: r.get(4)?,
            qty_change: r.get(5)?,
            qty_after: r.get(6)?,
            unit_cost: r.get(7)?,
            ref_type: r.get(8)?,
            ref_id: r.get(9)?,
            note: r.get(10)?,
            recorded_by: r.get(11)?,
            created_at: r.get(12)?,
        })
    };
    let rows = match product_id {
        Some(pid) => stmt.query_map(params![pid], mapper)?.collect::<Result<Vec<_>, _>>()?,
        None => stmt.query_map([], mapper)?.collect::<Result<Vec<_>, _>>()?,
    };
    Ok(rows)
}

#[tauri::command]
pub fn get_shop_stock_alerts(state: State<'_, AppState>) -> AppResult<ShopStockAlertsSummary> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(&state, &conn, &["shop.products.view", "shop.pos", "dashboard.view"])?;
    let products = query_products(&conn, false)?;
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
    Ok(ShopStockAlertsSummary {
        out_of_stock,
        low_stock,
        stale_stock,
    })
}

#[derive(Debug, Clone, Deserialize)]
pub struct BulkImportProductRowInput {
    pub barcode: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub category_name: Option<String>,
    pub sale_mode: Option<String>,
    pub measure_group: Option<String>,
    pub base_unit: Option<String>,
    pub unit_name: Option<String>,
    pub cost_price: Option<f64>,
    pub sale_price: f64,
    pub initial_stock: Option<f64>,
    pub min_stock: Option<f64>,
    pub stale_days_override: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BulkImportProductsInput {
    pub rows: Vec<BulkImportProductRowInput>,
    pub duplicate_mode: String,
    pub default_category_id: i64,
    pub auto_create_categories: bool,
    pub add_stock_on_update: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BulkImportProductsResult {
    pub inserted_count: i64,
    pub updated_count: i64,
    pub skipped_duplicate_count: i64,
    pub skipped_invalid_count: i64,
    pub created_categories_count: i64,
    pub created_category_names: Vec<String>,
    pub errors: Vec<String>,
}

fn resolve_measure_fields(row: &BulkImportProductRowInput) -> (String, String, String, String) {
    let measure_group = row
        .measure_group
        .as_deref()
        .map(str::trim)
        .filter(|g| ["unit", "weight", "volume", "length"].contains(g))
        .unwrap_or_else(|| {
            if row.sale_mode.as_deref() == Some("weight_kg") {
                "weight"
            } else {
                "unit"
            }
        })
        .to_string();

    let default_base = match measure_group.as_str() {
        "weight" => "kg",
        "volume" => "l",
        "length" => "m",
        _ => "unit",
    };
    let base_unit = row
        .base_unit
        .as_deref()
        .map(str::trim)
        .filter(|u| {
            village_core::shop::measure_unit_factor(u)
                .map(|(grp, _)| grp == measure_group)
                .unwrap_or(false)
        })
        .unwrap_or(default_base)
        .to_string();

    let sale_mode = if measure_group == "unit" {
        "unit".to_string()
    } else {
        "weight_kg".to_string()
    };

    let unit_name = row
        .unit_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| match base_unit.as_str() {
            "kg" => "กก.".to_string(),
            "kheed" => "ขีด".to_string(),
            "g" => "กรัม".to_string(),
            "l" => "ลิตร".to_string(),
            "ml" => "มล.".to_string(),
            "m" => "เมตร".to_string(),
            "cm" => "ซม.".to_string(),
            _ => "ชิ้น".to_string(),
        });

    (measure_group, base_unit, sale_mode, unit_name)
}

fn bulk_import_products_in_tx(
    conn: &mut Connection,
    logs_dir: &std::path::Path,
    actor_username: &str,
    input: &BulkImportProductsInput,
) -> AppResult<BulkImportProductsResult> {
    if input.rows.is_empty() {
        return Err(AppError::Validation("ไม่พบรายการสินค้าสำหรับนำเข้า".into()));
    }
    if input.duplicate_mode != "skip" && input.duplicate_mode != "update" {
        return Err(AppError::Validation("โหมดจัดการสินค้าซ้ำไม่ถูกต้อง".into()));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        conn,
        logs_dir,
        "bulk_import_shop_products",
        actor_username,
        |tx| {
            // Verify default category exists
            let default_cat_exists: bool = tx
                .query_row(
                    "SELECT COUNT(*) FROM shop_categories WHERE id = ?1",
                    params![input.default_category_id],
                    |r| r.get::<_, i64>(0),
                )
                .map(|c| c > 0)
                .unwrap_or(false);
            if !default_cat_exists {
                return Err(AppError::NotFound("ไม่พบหมวดหมู่ตั้งต้นที่เลือก".into()));
            }

            // Build lookup maps for categories (by lower code & lower name)
            let mut cat_by_key: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            {
                let mut stmt = tx.prepare("SELECT id, code, name FROM shop_categories")?;
                let rows = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?;
                for row in rows {
                    let (id, code, name) = row?;
                    cat_by_key.insert(code.trim().to_lowercase(), id);
                    cat_by_key.insert(name.trim().to_lowercase(), id);
                }
            }

            // Build lookup maps for existing products (by trimmed barcode & lower name)
            let mut prod_by_barcode: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            let mut prod_by_name: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            {
                let mut stmt =
                    tx.prepare("SELECT id, barcode, name FROM shop_products")?;
                let rows = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?;
                for row in rows {
                    let (id, bc, name) = row?;
                    if let Some(b) = bc.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                        prod_by_barcode.insert(b, id);
                    }
                    prod_by_name.insert(name.trim().to_lowercase(), id);
                }
            }

            let mut inserted_count = 0i64;
            let mut updated_count = 0i64;
            let mut skipped_duplicate_count = 0i64;
            let mut skipped_invalid_count = 0i64;
            let mut created_category_names: Vec<String> = Vec::new();
            let mut errors: Vec<String> = Vec::new();

            for (idx, row) in input.rows.iter().enumerate() {
                let row_no = idx + 1;
                let name = row.name.trim().to_string();
                if name.is_empty() {
                    skipped_invalid_count += 1;
                    errors.push(format!("แถว {row_no}: ไม่มีชื่อสินค้า"));
                    continue;
                }
                if !row.sale_price.is_finite() || row.sale_price < 0.0 {
                    skipped_invalid_count += 1;
                    errors.push(format!("แถว {row_no} ({name}): ราคาขายไม่ถูกต้อง"));
                    continue;
                }

                let cost_price = row.cost_price.unwrap_or(0.0);
                let min_stock = row.min_stock.unwrap_or(5.0);
                let initial_stock = row.initial_stock.unwrap_or(0.0);
                if !cost_price.is_finite() || cost_price < 0.0 || !min_stock.is_finite() || min_stock < 0.0 {
                    skipped_invalid_count += 1;
                    errors.push(format!("แถว {row_no} ({name}): ราคาทุนหรือสต็อกขั้นต่ำไม่ถูกต้อง"));
                    continue;
                }
                if !initial_stock.is_finite() || initial_stock < 0.0 {
                    skipped_invalid_count += 1;
                    errors.push(format!("แถว {row_no} ({name}): จำนวนสต็อกต้องไม่ติดลบ"));
                    continue;
                }

                let barcode = row
                    .barcode
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string);
                let description = row
                    .description
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .to_string();
                let (measure_group, base_unit, sale_mode, unit_name) = resolve_measure_fields(row);

                // Resolve category
                let category_id = if let Some(cat_raw) = row
                    .category_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let key = cat_raw.to_lowercase();
                    if let Some(&cid) = cat_by_key.get(&key) {
                        cid
                    } else if input.auto_create_categories {
                        let mut code = next_running_code(tx, "CAT", false, 4)?;
                        while cat_by_key.contains_key(&code.to_lowercase()) {
                            code = next_running_code(tx, "CAT", false, 4)?;
                        }
                        let cat_uuid = Uuid::now_v7().to_string();
                        tx.execute(
                            "INSERT INTO shop_categories (uuid, code, name, description, is_active, created_at, updated_at)
                             VALUES (?1, ?2, ?3, '', 1, ?4, ?4)",
                            params![cat_uuid, code, cat_raw, now],
                        )?;
                        let new_cid = tx.last_insert_rowid();
                        cat_by_key.insert(code.to_lowercase(), new_cid);
                        cat_by_key.insert(key, new_cid);
                        created_category_names.push(cat_raw.to_string());
                        let _ = shop_outbox::enqueue_shop_category(tx, new_cid, "upsert");
                        new_cid
                    } else {
                        input.default_category_id
                    }
                } else {
                    input.default_category_id
                };

                // Detect duplicate by barcode first, then by name
                let dup_id = barcode
                    .as_deref()
                    .and_then(|b| prod_by_barcode.get(b).copied())
                    .or_else(|| prod_by_name.get(&name.to_lowercase()).copied());

                if let Some(existing_id) = dup_id {
                    if input.duplicate_mode == "skip" {
                        skipped_duplicate_count += 1;
                        continue;
                    }

                    // Update existing product
                    let (cur_qty, cur_cost): (f64, f64) = tx.query_row(
                        "SELECT stock_qty, cost_price FROM shop_products WHERE id = ?1",
                        params![existing_id],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )?;

                    let add_qty = if input.add_stock_on_update && initial_stock > 0.0 {
                        round3(initial_stock)
                    } else {
                        0.0
                    };
                    let new_qty = round3(cur_qty + add_qty);
                    let new_cost = if add_qty > 0.0 && cost_price > 0.0 {
                        calculate_weighted_average_cost(cur_qty, cur_cost, add_qty, round2(cost_price))?
                    } else if row.cost_price.is_some() {
                        round2(cost_price)
                    } else {
                        cur_cost
                    };

                    tx.execute(
                        "UPDATE shop_products
                         SET barcode = COALESCE(?1, barcode),
                             name = ?2,
                             description = CASE WHEN ?3 <> '' THEN ?3 ELSE description END,
                             category_id = ?4,
                             sale_mode = ?5,
                             measure_group = ?6,
                             base_unit = ?7,
                             unit_name = ?8,
                             cost_price = ?9,
                             sale_price = ?10,
                             stock_qty = ?11,
                             min_stock = ?12,
                             stale_days_override = COALESCE(?13, stale_days_override),
                             version = version + 1,
                             updated_at = ?14
                         WHERE id = ?15",
                        params![
                            barcode,
                            name,
                            description,
                            category_id,
                            sale_mode,
                            measure_group,
                            base_unit,
                            unit_name,
                            new_cost,
                            round2(row.sale_price),
                            new_qty,
                            round3(min_stock),
                            row.stale_days_override,
                            now,
                            existing_id,
                        ],
                    )?;

                    if add_qty > 0.0 {
                        tx.execute(
                            "INSERT INTO shop_stock_movements (
                                uuid, product_id, product_name_snapshot, movement_type,
                                qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                             ) VALUES (?1, ?2, ?3, 'stock_in', ?4, ?5, ?6, 'import', '', 'นำเข้าสต็อกเพิ่มจากไฟล์ Excel/CSV', ?7, ?8)",
                            params![
                                Uuid::now_v7().to_string(),
                                existing_id,
                                name,
                                add_qty,
                                new_qty,
                                round2(cost_price),
                                actor_username,
                                now,
                            ],
                        )?;
                        let mov_id = tx.last_insert_rowid();
                        let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
                    }

                    if let Some(ref b) = barcode {
                        prod_by_barcode.insert(b.clone(), existing_id);
                    }
                    prod_by_name.insert(name.to_lowercase(), existing_id);
                    let _ = shop_outbox::enqueue_shop_product(tx, existing_id, "upsert");
                    updated_count += 1;
                } else {
                    // Insert new product
                    let sku = next_running_code(tx, "PRD", false, 4)?;
                    let uuid = Uuid::now_v7().to_string();
                    let init_qty = round3(initial_stock);
                    tx.execute(
                        "INSERT INTO shop_products (
                            uuid, sku, barcode, name, description, category_id, sale_mode, measure_group, base_unit, unit_name,
                            cost_price, sale_price, stock_qty, min_stock, stale_days_override,
                            is_active, created_at, updated_at
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 1, ?16, ?16)",
                        params![
                            uuid,
                            sku,
                            barcode,
                            name,
                            description,
                            category_id,
                            sale_mode,
                            measure_group,
                            base_unit,
                            unit_name,
                            round2(cost_price),
                            round2(row.sale_price),
                            init_qty,
                            round3(min_stock),
                            row.stale_days_override,
                            now,
                        ],
                    )?;
                    let new_id = tx.last_insert_rowid();
                    if init_qty > 0.0 {
                        tx.execute(
                            "INSERT INTO shop_stock_movements (
                                uuid, product_id, product_name_snapshot, movement_type,
                                qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                             ) VALUES (?1, ?2, ?3, 'stock_in', ?4, ?4, ?5, 'import', '', 'ยอดสต็อกตั้งต้นจากการนำเข้าไฟล์', ?6, ?7)",
                            params![
                                Uuid::now_v7().to_string(),
                                new_id,
                                name,
                                init_qty,
                                round2(cost_price),
                                actor_username,
                                now,
                            ],
                        )?;
                        let mov_id = tx.last_insert_rowid();
                        let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
                    }
                    if let Some(ref b) = barcode {
                        prod_by_barcode.insert(b.clone(), new_id);
                    }
                    prod_by_name.insert(name.to_lowercase(), new_id);
                    let _ = shop_outbox::enqueue_shop_product(tx, new_id, "upsert");
                    inserted_count += 1;
                }
            }

            let result = BulkImportProductsResult {
                inserted_count,
                updated_count,
                skipped_duplicate_count,
                skipped_invalid_count,
                created_categories_count: created_category_names.len() as i64,
                created_category_names,
                errors,
            };

            write_audit_log(
                tx,
                actor_username,
                "BULK_IMPORT",
                "shop_products",
                "batch",
                None,
                Some(&serde_json::to_string(&result).unwrap_or_default()),
            )?;

            Ok(result)
        },
    )
}

#[tauri::command]
pub fn bulk_import_shop_products(
    state: State<'_, AppState>,
    input: BulkImportProductsInput,
) -> AppResult<BulkImportProductsResult> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;
    bulk_import_products_in_tx(&mut conn, &state.paths.logs_dir, &user.username, &input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::run_migrations;

    #[test]
    fn bulk_import_handles_categories_duplicates_and_stock() {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).unwrap();
        let tmp_logs = std::env::temp_dir().join(format!("village_import_test_{}", Uuid::now_v7()));
        let _ = std::fs::create_dir_all(&tmp_logs);

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO shop_categories (uuid, code, name, description, is_active, created_at, updated_at)
             VALUES (?1, 'CAT-0001', 'ทั่วไป', '', 1, ?2, ?2)",
            params![Uuid::now_v7().to_string(), now],
        )
        .unwrap();
        let default_cat_id = conn.last_insert_rowid();

        let res1 = bulk_import_products_in_tx(
            &mut conn,
            &tmp_logs,
            "tester",
            &BulkImportProductsInput {
                rows: vec![
                    BulkImportProductRowInput {
                        barcode: Some("8850001".into()),
                        name: "น้ำดื่ม 600 มล.".into(),
                        description: Some("ขวดใส".into()),
                        category_name: Some("เครื่องดื่ม".into()),
                        sale_mode: None,
                        measure_group: None,
                        base_unit: None,
                        unit_name: Some("ขวด".into()),
                        cost_price: Some(5.0),
                        sale_price: 10.0,
                        initial_stock: Some(20.0),
                        min_stock: Some(5.0),
                        stale_days_override: None,
                    },
                    BulkImportProductRowInput {
                        barcode: None,
                        name: "   ".into(),
                        description: None,
                        category_name: None,
                        sale_mode: None,
                        measure_group: None,
                        base_unit: None,
                        unit_name: None,
                        cost_price: None,
                        sale_price: 10.0,
                        initial_stock: None,
                        min_stock: None,
                        stale_days_override: None,
                    },
                ],
                duplicate_mode: "skip".into(),
                default_category_id: default_cat_id,
                auto_create_categories: true,
                add_stock_on_update: false,
            },
        )
        .unwrap();

        assert_eq!(res1.inserted_count, 1);
        assert_eq!(res1.skipped_invalid_count, 1);
        assert_eq!(res1.created_categories_count, 1);

        // Second import in skip mode
        let res2 = bulk_import_products_in_tx(
            &mut conn,
            &tmp_logs,
            "tester",
            &BulkImportProductsInput {
                rows: vec![BulkImportProductRowInput {
                    barcode: Some("8850001".into()),
                    name: "น้ำดื่ม 600 มล.".into(),
                    description: None,
                    category_name: Some("เครื่องดื่ม".into()),
                    sale_mode: None,
                    measure_group: None,
                    base_unit: None,
                    unit_name: Some("ขวด".into()),
                    cost_price: Some(6.0),
                    sale_price: 12.0,
                    initial_stock: Some(10.0),
                    min_stock: Some(5.0),
                    stale_days_override: None,
                }],
                duplicate_mode: "skip".into(),
                default_category_id: default_cat_id,
                auto_create_categories: true,
                add_stock_on_update: false,
            },
        )
        .unwrap();
        assert_eq!(res2.skipped_duplicate_count, 1);
        assert_eq!(res2.updated_count, 0);

        // Third import in update mode with add_stock_on_update = true
        let res3 = bulk_import_products_in_tx(
            &mut conn,
            &tmp_logs,
            "tester",
            &BulkImportProductsInput {
                rows: vec![BulkImportProductRowInput {
                    barcode: Some("8850001".into()),
                    name: "น้ำดื่ม 600 มล.".into(),
                    description: None,
                    category_name: Some("เครื่องดื่ม".into()),
                    sale_mode: None,
                    measure_group: None,
                    base_unit: None,
                    unit_name: Some("ขวด".into()),
                    cost_price: Some(8.0),
                    sale_price: 12.0,
                    initial_stock: Some(10.0),
                    min_stock: Some(5.0),
                    stale_days_override: None,
                }],
                duplicate_mode: "update".into(),
                default_category_id: default_cat_id,
                auto_create_categories: true,
                add_stock_on_update: true,
            },
        )
        .unwrap();
        assert_eq!(res3.updated_count, 1);
        let (price, stock): (f64, f64) = conn
            .query_row(
                "SELECT sale_price, stock_qty FROM shop_products WHERE barcode = '8850001'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(price, 12.0);
        assert_eq!(stock, 30.0);

        let _ = std::fs::remove_dir_all(&tmp_logs);
    }
}
