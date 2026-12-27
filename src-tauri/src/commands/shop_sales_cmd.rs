use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{round2, round3};
use village_core::sync_rules::validate_shop_sale_transition;

use crate::commands::shop_pos_cmd::{ShopSaleDto, ShopSaleItemDto};
use crate::db::{next_running_code, shop_outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Deserialize)]
pub struct ReturnItemInput {
    pub sale_item_id: i64,
    pub qty: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateSaleReturnInput {
    pub sale_id: i64,
    pub reason: String,
    pub refund_method: String,
    pub items: Vec<ReturnItemInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopSaleReturnDto {
    pub id: i64,
    pub return_no: String,
    pub sale_id: i64,
    pub receipt_no_snapshot: String,
    pub member_id: Option<i64>,
    pub return_date: String,
    pub reason: String,
    pub refund_method: String,
    pub total_refund_amount: f64,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CollectCreditInput {
    pub member_id: i64,
    pub amount: f64,
    pub payment_method: String,
    pub transfer_ref: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCreditPaymentDto {
    pub id: i64,
    pub payment_no: String,
    pub member_id: i64,
    pub member_name_snapshot: String,
    pub payment_date: String,
    pub payment_method: String,
    pub transfer_ref: String,
    pub amount: f64,
    pub balance_before: f64,
    pub balance_after: f64,
    pub note: String,
    pub recorded_by: String,
    pub created_at: String,
}

fn load_sale_items(conn: &Connection, sale_id: i64) -> AppResult<Vec<ShopSaleItemDto>> {
    let mut stmt = conn.prepare(
        "SELECT id, product_id, product_sku_snapshot, product_name_snapshot,
                sale_mode_snapshot, unit_name_snapshot, qty, unit_price, unit_cost_snapshot,
                discount_type, discount_value, discount_amount, line_total, returned_qty
         FROM shop_sale_items WHERE sale_id = ?1 ORDER BY id ASC",
    )?;
    let rows = stmt
        .query_map(params![sale_id], |r| {
            Ok(ShopSaleItemDto {
                id: r.get(0)?,
                product_id: r.get(1)?,
                product_sku_snapshot: r.get(2)?,
                product_name_snapshot: r.get(3)?,
                sale_mode_snapshot: r.get(4)?,
                unit_name_snapshot: r.get(5)?,
                qty: r.get(6)?,
                unit_price: r.get(7)?,
                unit_cost_snapshot: r.get(8)?,
                discount_type: r.get(9)?,
                discount_value: r.get(10)?,
                discount_amount: r.get(11)?,
                line_total: r.get(12)?,
                returned_qty: r.get(13)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn load_sale_by_id(conn: &Connection, sale_id: i64) -> AppResult<ShopSaleDto> {
    let mut sale = conn.query_row(
        "SELECT id, uuid, receipt_no, sale_date, member_id, member_code_snapshot, member_name_snapshot,
                subtotal, item_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount,
                coupon_id, coupon_code_snapshot, coupon_discount_amount,
                total_amount, total_cost, returned_amount,
                payment_method, payment_status, paid_amount, change_amount, transfer_ref,
                status, void_reason, voided_at, voided_by, cashier_username, note, created_at
         FROM shop_sales WHERE id = ?1",
        params![sale_id],
        |r| {
            Ok(ShopSaleDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                receipt_no: r.get(2)?,
                sale_date: r.get(3)?,
                member_id: r.get(4)?,
                member_code_snapshot: r.get(5)?,
                member_name_snapshot: r.get(6)?,
                subtotal: r.get(7)?,
                item_discount_total: r.get(8)?,
                bill_discount_type: r.get(9)?,
                bill_discount_value: r.get(10)?,
                bill_discount_amount: r.get(11)?,
                coupon_id: r.get(12)?,
                coupon_code_snapshot: r.get(13)?,
                coupon_discount_amount: r.get(14)?,
                total_amount: r.get(15)?,
                total_cost: r.get(16)?,
                returned_amount: r.get(17)?,
                payment_method: r.get(18)?,
                payment_status: r.get(19)?,
                paid_amount: r.get(20)?,
                change_amount: r.get(21)?,
                transfer_ref: r.get(22)?,
                status: r.get(23)?,
                void_reason: r.get(24)?,
                voided_at: r.get(25)?,
                voided_by: r.get(26)?,
                cashier_username: r.get(27)?,
                note: r.get(28)?,
                created_at: r.get(29)?,
                items: vec![],
            })
        },
    )?;
    sale.items = load_sale_items(conn, sale_id)?;
    Ok(sale)
}

#[tauri::command]
pub fn list_shop_sales(
    state: State<'_, AppState>,
    start_date: Option<String>,
    end_date: Option<String>,
) -> AppResult<Vec<ShopSaleDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.sales.view")?;
    let sd = start_date.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "2000-01-01".into());
    let ed = end_date.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "2999-12-31".into());

    let mut stmt = conn.prepare(
        "SELECT id, uuid, receipt_no, sale_date, member_id, member_code_snapshot, member_name_snapshot,
                subtotal, item_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount,
                coupon_id, coupon_code_snapshot, coupon_discount_amount,
                total_amount, total_cost, returned_amount,
                payment_method, payment_status, paid_amount, change_amount, transfer_ref,
                status, void_reason, voided_at, voided_by, cashier_username, note, created_at
         FROM shop_sales
         WHERE sale_date BETWEEN ?1 AND ?2
         ORDER BY id DESC LIMIT 500",
    )?;
    let mut sales = stmt
        .query_map(params![sd, ed], |r| {
            Ok(ShopSaleDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                receipt_no: r.get(2)?,
                sale_date: r.get(3)?,
                member_id: r.get(4)?,
                member_code_snapshot: r.get(5)?,
                member_name_snapshot: r.get(6)?,
                subtotal: r.get(7)?,
                item_discount_total: r.get(8)?,
                bill_discount_type: r.get(9)?,
                bill_discount_value: r.get(10)?,
                bill_discount_amount: r.get(11)?,
                coupon_id: r.get(12)?,
                coupon_code_snapshot: r.get(13)?,
                coupon_discount_amount: r.get(14)?,
                total_amount: r.get(15)?,
                total_cost: r.get(16)?,
                returned_amount: r.get(17)?,
                payment_method: r.get(18)?,
                payment_status: r.get(19)?,
                paid_amount: r.get(20)?,
                change_amount: r.get(21)?,
                transfer_ref: r.get(22)?,
                status: r.get(23)?,
                void_reason: r.get(24)?,
                voided_at: r.get(25)?,
                voided_by: r.get(26)?,
                cashier_username: r.get(27)?,
                note: r.get(28)?,
                created_at: r.get(29)?,
                items: vec![],
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    if !sales.is_empty() {
        let placeholders: String = (0..sales.len()).map(|_| "?").collect::<Vec<_>>().join(",");
        let items_sql = format!(
            "SELECT sale_id, id, product_id, product_sku_snapshot, product_name_snapshot,
                    sale_mode_snapshot, unit_name_snapshot, qty, unit_price, unit_cost_snapshot,
                    discount_type, discount_value, discount_amount, line_total, returned_qty
             FROM shop_sale_items
             WHERE sale_id IN ({placeholders})
             ORDER BY sale_id ASC, id ASC"
        );
        let mut item_stmt = conn.prepare(&items_sql)?;
        let sale_ids: Vec<&dyn rusqlite::ToSql> = sales
            .iter()
            .map(|s| &s.id as &dyn rusqlite::ToSql)
            .collect();
        let mut items_map: std::collections::HashMap<i64, Vec<ShopSaleItemDto>> =
            std::collections::HashMap::with_capacity(sales.len());
        let rows = item_stmt.query_map(sale_ids.as_slice(), |r| {
            Ok((
                r.get::<_, i64>(0)?,
                ShopSaleItemDto {
                    id: r.get(1)?,
                    product_id: r.get(2)?,
                    product_sku_snapshot: r.get(3)?,
                    product_name_snapshot: r.get(4)?,
                    sale_mode_snapshot: r.get(5)?,
                    unit_name_snapshot: r.get(6)?,
                    qty: r.get(7)?,
                    unit_price: r.get(8)?,
                    unit_cost_snapshot: r.get(9)?,
                    discount_type: r.get(10)?,
                    discount_value: r.get(11)?,
                    discount_amount: r.get(12)?,
                    line_total: r.get(13)?,
                    returned_qty: r.get(14)?,
                },
            ))
        })?;
        for row in rows {
            let (sid, item) = row?;
            items_map.entry(sid).or_default().push(item);
        }
        for s in &mut sales {
            if let Some(list) = items_map.remove(&s.id) {
                s.items = list;
            }
        }
    }
    Ok(sales)
}

#[tauri::command]
pub fn void_shop_sale(
    state: State<'_, AppState>,
    sale_id: i64,
    reason: String,
) -> AppResult<ShopSaleDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.sales.void")?;
    let clean_reason = reason.trim().to_string();
    if clean_reason.is_empty() {
        return Err(AppError::Validation("กรุณาระบุเหตุผลการยกเลิกบิลขาย".into()));
    }
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "void_shop_sale",
        &user.username,
        |tx| {
            let before = load_sale_by_id(tx, sale_id)?;
            validate_shop_sale_transition(&before.status, "voided")?;
            if before.returned_amount > 0.0 {
                return Err(AppError::InvalidOperation(
                    "ไม่สามารถยกเลิกทั้งบิลได้เนื่องจากมีการคืนสินค้าบางส่วนไปแล้ว".into(),
                ));
            }
            if before.payment_method == "credit" && before.payment_status != "unpaid" {
                return Err(AppError::InvalidOperation(
                    "ไม่สามารถยกเลิกบิลเงินเชื่อที่รับชำระหนี้ไปแล้วได้".into(),
                ));
            }

            // Reverse stock for every item
            for item in &before.items {
                let cur_qty: f64 = tx.query_row(
                    "SELECT stock_qty FROM shop_products WHERE id = ?1",
                    params![item.product_id],
                    |r| r.get(0),
                )?;
                let new_qty = round3(cur_qty + item.qty);
                tx.execute(
                    "UPDATE shop_products SET stock_qty = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                    params![new_qty, now, item.product_id],
                )?;
                tx.execute(
                    "INSERT INTO shop_stock_movements (
                        uuid, product_id, product_name_snapshot, movement_type,
                        qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                     ) VALUES (?1, ?2, ?3, 'void_reversal', ?4, ?5, ?6, 'void', ?7, ?8, ?9, ?10)",
                    params![
                        Uuid::now_v7().to_string(),
                        item.product_id,
                        item.product_name_snapshot,
                        item.qty,
                        new_qty,
                        item.unit_cost_snapshot,
                        before.receipt_no,
                        clean_reason,
                        user.username,
                        now,
                    ],
                )?;
                let mov_id = tx.last_insert_rowid();
                let _ = shop_outbox::enqueue_shop_product(tx, item.product_id, "upsert");
                let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
            }

            // Reverse coupon usage if applied
            if let Some(cid) = before.coupon_id {
                tx.execute(
                    "UPDATE shop_coupon_redemptions SET status = 'reversed' WHERE sale_id = ?1 AND status = 'applied'",
                    params![sale_id],
                )?;
                tx.execute(
                    "UPDATE shop_coupons SET used_count = MAX(0, used_count - 1), version = version + 1, updated_at = ?1 WHERE id = ?2",
                    params![now, cid],
                )?;
            }

            // Reverse member credit debt if credit sale
            if before.payment_method == "credit" {
                if let Some(mid) = before.member_id {
                    tx.execute(
                        "UPDATE shop_members
                         SET credit_balance = MAX(0, ROUND(credit_balance - ?1, 2)), version = version + 1, updated_at = ?2
                         WHERE id = ?3",
                        params![before.total_amount, now, mid],
                    )?;
                }
            }

            tx.execute(
                "UPDATE shop_sales
                 SET status = 'voided', void_reason = ?1, voided_at = ?2, voided_by = ?3,
                     version = version + 1, updated_at = ?2
                 WHERE id = ?4",
                params![clean_reason, now, user.username, sale_id],
            )?;
            let after = load_sale_by_id(tx, sale_id)?;
            write_audit_log(
                tx,
                &user.username,
                "VOID",
                "shop_sales",
                &sale_id.to_string(),
                Some(&serde_json::to_string(&before).unwrap_or_default()),
                Some(&serde_json::to_string(&after).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_sale(tx, sale_id, "upsert");
            if let Some(cid) = before.coupon_id {
                let _ = shop_outbox::enqueue_shop_coupon(tx, cid, "upsert");
            }
            if before.payment_method == "credit" {
                if let Some(mid) = before.member_id {
                    let _ = shop_outbox::enqueue_shop_member(tx, mid, "upsert");
                }
            }
            Ok(after)
        },
    )
}

#[tauri::command]
pub fn create_shop_sale_return(
    state: State<'_, AppState>,
    input: CreateSaleReturnInput,
) -> AppResult<ShopSaleReturnDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.sales.void")?;
    let reason = input.reason.trim().to_string();
    if reason.is_empty() {
        return Err(AppError::Validation("กรุณาระบุเหตุผลการคืนสินค้า".into()));
    }
    if input.items.is_empty() {
        return Err(AppError::Validation("กรุณาเลือกรายการสินค้าที่ต้องการคืน".into()));
    }
    if !["cash", "transfer", "credit_deduct"].contains(&input.refund_method.as_str()) {
        return Err(AppError::Validation("วิธีคืนเงินไม่ถูกต้อง".into()));
    }

    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_shop_sale_return",
        &user.username,
        |tx| {
            let sale = load_sale_by_id(tx, input.sale_id)?;
            if sale.status == "voided" {
                return Err(AppError::InvalidOperation("บิลนี้ถูกยกเลิกไปแล้ว ไม่สามารถคืนสินค้าได้".into()));
            }
            if input.refund_method == "credit_deduct" && sale.member_id.is_none() {
                return Err(AppError::Validation("การหักหนี้เงินเชื่อใช้ได้เฉพาะบิลของสมาชิกเท่านั้น".into()));
            }

            let return_no = next_running_code(tx, "RET", true, 4)?;
            let return_uuid = Uuid::now_v7().to_string();
            let mut total_refund = 0.0;
            let mut staged = Vec::new();

            for req in &input.items {
                if req.qty <= 0.0 {
                    continue;
                }
                let item = sale
                    .items
                    .iter()
                    .find(|i| i.id == req.sale_item_id)
                    .ok_or_else(|| AppError::NotFound("ไม่พบรายการสินค้าในบิลนี้".into()))?;
                let remaining = round3(item.qty - item.returned_qty);
                let qty = round3(req.qty);
                if qty > remaining {
                    return Err(AppError::InvalidOperation(format!(
                        "จำนวนคืน '{}' เกินจำนวนที่เหลือให้คืนได้ ({} {})",
                        item.product_name_snapshot, remaining, item.unit_name_snapshot
                    )));
                }
                let unit_net = round2(item.line_total / item.qty);
                let line_refund = round2(qty * unit_net);
                total_refund = round2(total_refund + line_refund);
                staged.push((item.clone(), qty, unit_net, line_refund));
            }

            if staged.is_empty() {
                return Err(AppError::Validation("กรุณาระบุจำนวนสินค้าที่จะคืนอย่างน้อย 1 รายการ".into()));
            }

            tx.execute(
                "INSERT INTO shop_sale_returns (
                    uuid, return_no, sale_id, receipt_no_snapshot, member_id,
                    return_date, reason, refund_method, total_refund_amount, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    return_uuid,
                    return_no,
                    sale.id,
                    sale.receipt_no,
                    sale.member_id,
                    today,
                    reason,
                    input.refund_method,
                    total_refund,
                    user.username,
                    now,
                ],
            )?;
            let return_id = tx.last_insert_rowid();

            for (item, qty, unit_net, line_refund) in staged {
                tx.execute(
                    "INSERT INTO shop_sale_return_items (
                        uuid, return_id, sale_item_id, product_id, product_name_snapshot,
                        qty_returned, unit_refund_amount, line_refund_total
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        Uuid::now_v7().to_string(),
                        return_id,
                        item.id,
                        item.product_id,
                        item.product_name_snapshot,
                        qty,
                        unit_net,
                        line_refund,
                    ],
                )?;
                tx.execute(
                    "UPDATE shop_sale_items SET returned_qty = ROUND(returned_qty + ?1, 3) WHERE id = ?2",
                    params![qty, item.id],
                )?;
                let cur_qty: f64 = tx.query_row(
                    "SELECT stock_qty FROM shop_products WHERE id = ?1",
                    params![item.product_id],
                    |r| r.get(0),
                )?;
                let new_qty = round3(cur_qty + qty);
                tx.execute(
                    "UPDATE shop_products SET stock_qty = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                    params![new_qty, now, item.product_id],
                )?;
                tx.execute(
                    "INSERT INTO shop_stock_movements (
                        uuid, product_id, product_name_snapshot, movement_type,
                        qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                     ) VALUES (?1, ?2, ?3, 'return_in', ?4, ?5, ?6, 'return', ?7, ?8, ?9, ?10)",
                    params![
                        Uuid::now_v7().to_string(),
                        item.product_id,
                        item.product_name_snapshot,
                        qty,
                        new_qty,
                        item.unit_cost_snapshot,
                        return_no,
                        reason,
                        user.username,
                        now,
                    ],
                )?;
                let mov_id = tx.last_insert_rowid();
                let _ = shop_outbox::enqueue_shop_product(tx, item.product_id, "upsert");
                let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);
            }

            tx.execute(
                "UPDATE shop_sales
                 SET returned_amount = ROUND(returned_amount + ?1, 2), version = version + 1, updated_at = ?2
                 WHERE id = ?3",
                params![total_refund, now, sale.id],
            )?;

            if input.refund_method == "credit_deduct" {
                if let Some(mid) = sale.member_id {
                    tx.execute(
                        "UPDATE shop_members
                         SET credit_balance = MAX(0, ROUND(credit_balance - ?1, 2)), version = version + 1, updated_at = ?2
                         WHERE id = ?3",
                        params![total_refund, now, mid],
                    )?;
                }
            }

            let dto = ShopSaleReturnDto {
                id: return_id,
                return_no,
                sale_id: sale.id,
                receipt_no_snapshot: sale.receipt_no,
                member_id: sale.member_id,
                return_date: today,
                reason,
                refund_method: input.refund_method,
                total_refund_amount: total_refund,
                recorded_by: user.username.clone(),
                created_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "PARTIAL_RETURN",
                "shop_sale_returns",
                &return_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_sale(tx, sale.id, "upsert");
            let _ = shop_outbox::enqueue_shop_sale_return(tx, return_id);
            if dto.refund_method == "credit_deduct" {
                if let Some(mid) = sale.member_id {
                    let _ = shop_outbox::enqueue_shop_member(tx, mid, "upsert");
                }
            }
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn list_shop_sale_returns(state: State<'_, AppState>) -> AppResult<Vec<ShopSaleReturnDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.sales.view")?;
    let mut stmt = conn.prepare(
        "SELECT id, return_no, sale_id, receipt_no_snapshot, member_id,
                return_date, reason, refund_method, total_refund_amount, recorded_by, created_at
         FROM shop_sale_returns ORDER BY id DESC LIMIT 300",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopSaleReturnDto {
                id: r.get(0)?,
                return_no: r.get(1)?,
                sale_id: r.get(2)?,
                receipt_no_snapshot: r.get(3)?,
                member_id: r.get(4)?,
                return_date: r.get(5)?,
                reason: r.get(6)?,
                refund_method: r.get(7)?,
                total_refund_amount: r.get(8)?,
                recorded_by: r.get(9)?,
                created_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn collect_shop_credit_payment(
    state: State<'_, AppState>,
    input: CollectCreditInput,
) -> AppResult<ShopCreditPaymentDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.credit.collect")?;

    if input.amount <= 0.0 {
        return Err(AppError::Validation("ยอดรับชำระหนี้ต้องมากกว่า 0 บาท".into()));
    }
    if input.payment_method != "cash" && input.payment_method != "transfer" {
        return Err(AppError::Validation("วิธีรับชำระต้องเป็น cash หรือ transfer".into()));
    }

    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "collect_shop_credit_payment",
        &user.username,
        |tx| {
            let (full_name, bal_before): (String, f64) = tx.query_row(
                "SELECT full_name, credit_balance FROM shop_members WHERE id = ?1",
                params![input.member_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let pay = round2(input.amount);
            if pay > bal_before {
                return Err(AppError::Validation(format!(
                    "ยอดรับชำระ ({pay:.2} บาท) เกินยอดหนี้คงค้าง ({bal_before:.2} บาท)"
                )));
            }
            let bal_after = round2((bal_before - pay).max(0.0));
            let payment_no = next_running_code(tx, "CRD", true, 4)?;
            let pay_uuid = Uuid::now_v7().to_string();
            let transfer_ref = input.transfer_ref.unwrap_or_default().trim().to_string();
            let note = input.note.unwrap_or_default().trim().to_string();

            tx.execute(
                "INSERT INTO shop_credit_payments (
                    uuid, payment_no, member_id, member_name_snapshot, payment_date,
                    payment_method, transfer_ref, amount, balance_before, balance_after,
                    note, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    pay_uuid,
                    payment_no,
                    input.member_id,
                    full_name,
                    today,
                    input.payment_method,
                    transfer_ref,
                    pay,
                    bal_before,
                    bal_after,
                    note,
                    user.username,
                    now,
                ],
            )?;
            let pay_id = tx.last_insert_rowid();

            tx.execute(
                "UPDATE shop_members SET credit_balance = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![bal_after, now, input.member_id],
            )?;

            // Mark member's oldest unpaid credit sales as partial/paid
            let new_status = if bal_after <= 0.0 { "paid" } else { "partial" };
            tx.execute(
                "UPDATE shop_sales
                 SET payment_status = ?1, version = version + 1, updated_at = ?2
                 WHERE member_id = ?3 AND payment_method = 'credit' AND status = 'completed' AND payment_status <> 'paid'",
                params![new_status, now, input.member_id],
            )?;

            let dto = ShopCreditPaymentDto {
                id: pay_id,
                payment_no,
                member_id: input.member_id,
                member_name_snapshot: full_name,
                payment_date: today,
                payment_method: input.payment_method,
                transfer_ref,
                amount: pay,
                balance_before: bal_before,
                balance_after: bal_after,
                note,
                recorded_by: user.username.clone(),
                created_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "CREDIT_PAYMENT",
                "shop_credit_payments",
                &pay_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_member(tx, input.member_id, "upsert");
            let _ = shop_outbox::enqueue_shop_credit_payment(tx, pay_id);
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn list_shop_credit_payments(
    state: State<'_, AppState>,
    member_id: Option<i64>,
) -> AppResult<Vec<ShopCreditPaymentDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.members.view")?;
    let sql = if member_id.is_some() {
        "SELECT id, payment_no, member_id, member_name_snapshot, payment_date,
                payment_method, transfer_ref, amount, balance_before, balance_after,
                note, recorded_by, created_at
         FROM shop_credit_payments WHERE member_id = ?1 ORDER BY id DESC LIMIT 300"
    } else {
        "SELECT id, payment_no, member_id, member_name_snapshot, payment_date,
                payment_method, transfer_ref, amount, balance_before, balance_after,
                note, recorded_by, created_at
         FROM shop_credit_payments ORDER BY id DESC LIMIT 300"
    };
    let mut stmt = conn.prepare(sql)?;
    let mapper = |r: &rusqlite::Row<'_>| {
        Ok(ShopCreditPaymentDto {
            id: r.get(0)?,
            payment_no: r.get(1)?,
            member_id: r.get(2)?,
            member_name_snapshot: r.get(3)?,
            payment_date: r.get(4)?,
            payment_method: r.get(5)?,
            transfer_ref: r.get(6)?,
            amount: r.get(7)?,
            balance_before: r.get(8)?,
            balance_after: r.get(9)?,
            note: r.get(10)?,
            recorded_by: r.get(11)?,
            created_at: r.get(12)?,
        })
    };
    let rows = match member_id {
        Some(mid) => stmt.query_map(params![mid], mapper)?.collect::<Result<Vec<_>, _>>()?,
        None => stmt.query_map([], mapper)?.collect::<Result<Vec<_>, _>>()?,
    };
    Ok(rows)
}
