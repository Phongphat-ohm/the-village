use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{calculate_weighted_average_cost, classify_stock_alert, round2, round3};

use crate::commands::shop_settings_cmd::load_shop_settings;
use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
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
            let _ = outbox::enqueue_event(
                tx,
                "shop_categories",
                &uuid,
                "upsert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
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
            let _ = outbox::enqueue_event(
                tx,
                "shop_products",
                &dto.uuid,
                "upsert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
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
            let _ = outbox::enqueue_event(
                tx,
                "shop_stock_movements",
                &mov_uuid,
                "insert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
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
