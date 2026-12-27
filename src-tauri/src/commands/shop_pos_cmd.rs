use chrono::{Local, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{calculate_sale_totals, round2, round3, CouponRuleInput, SaleLineInput};

use crate::commands::shop_coupon_cmd::{count_member_coupon_uses, load_coupon_by_code};
use crate::commands::shop_settings_cmd::load_shop_settings;
use crate::db::{next_running_code, shop_outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Deserialize)]
pub struct CheckoutItemInput {
    pub product_id: i64,
    pub qty: f64,
    pub discount_type: String,
    pub discount_value: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CheckoutSaleInput {
    pub member_id: Option<i64>,
    pub items: Vec<CheckoutItemInput>,
    pub bill_discount_type: String,
    pub bill_discount_value: f64,
    pub coupon_code: Option<String>,
    pub payment_method: String,
    pub paid_amount: f64,
    pub transfer_ref: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopSaleItemDto {
    pub id: i64,
    pub product_id: i64,
    pub product_sku_snapshot: String,
    pub product_name_snapshot: String,
    pub sale_mode_snapshot: String,
    pub unit_name_snapshot: String,
    pub qty: f64,
    pub unit_price: f64,
    pub unit_cost_snapshot: f64,
    pub discount_type: String,
    pub discount_value: f64,
    pub discount_amount: f64,
    pub line_total: f64,
    pub returned_qty: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopSaleDto {
    pub id: i64,
    pub uuid: String,
    pub receipt_no: String,
    pub sale_date: String,
    pub member_id: Option<i64>,
    pub member_code_snapshot: Option<String>,
    pub member_name_snapshot: Option<String>,
    pub subtotal: f64,
    pub item_discount_total: f64,
    pub bill_discount_type: String,
    pub bill_discount_value: f64,
    pub bill_discount_amount: f64,
    pub coupon_id: Option<i64>,
    pub coupon_code_snapshot: Option<String>,
    pub coupon_discount_amount: f64,
    pub total_amount: f64,
    pub total_cost: f64,
    pub returned_amount: f64,
    pub payment_method: String,
    pub payment_status: String,
    pub paid_amount: f64,
    pub change_amount: f64,
    pub transfer_ref: String,
    pub status: String,
    pub void_reason: Option<String>,
    pub voided_at: Option<String>,
    pub voided_by: Option<String>,
    pub cashier_username: String,
    pub note: String,
    pub created_at: String,
    pub items: Vec<ShopSaleItemDto>,
}

#[tauri::command]
pub fn checkout_shop_sale(
    state: State<'_, AppState>,
    input: CheckoutSaleInput,
) -> AppResult<ShopSaleDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.pos")?;

    if input.items.is_empty() {
        return Err(AppError::Validation("กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ".into()));
    }
    if !["cash", "transfer", "credit"].contains(&input.payment_method.as_str()) {
        return Err(AppError::Validation("ช่องทางชำระเงินไม่ถูกต้อง".into()));
    }

    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "checkout_shop_sale",
        &user.username,
        |tx| {
            let settings = load_shop_settings(tx)?;

            // Load authoritative product snapshots & stock check
            struct ProdSnap {
                id: i64,
                sku: String,
                name: String,
                sale_mode: String,
                unit_name: String,
                sale_price: f64,
                cost_price: f64,
                stock_qty: f64,
            }
            let mut snaps = Vec::with_capacity(input.items.len());
            let mut core_lines = Vec::with_capacity(input.items.len());

            for it in &input.items {
                let p = tx
                    .query_row(
                        "SELECT id, sku, name, sale_mode, unit_name, sale_price, cost_price, stock_qty, is_active
                         FROM shop_products WHERE id = ?1",
                        params![it.product_id],
                        |r| {
                            Ok((
                                ProdSnap {
                                    id: r.get(0)?,
                                    sku: r.get(1)?,
                                    name: r.get(2)?,
                                    sale_mode: r.get(3)?,
                                    unit_name: r.get(4)?,
                                    sale_price: r.get(5)?,
                                    cost_price: r.get(6)?,
                                    stock_qty: r.get(7)?,
                                },
                                r.get::<_, i64>(8)? != 0,
                            ))
                        },
                    )
                    .map_err(|_| AppError::NotFound(format!("ไม่พบสินค้ารหัส {}", it.product_id)))?;
                if !p.1 {
                    return Err(AppError::InvalidOperation(format!(
                        "สินค้า '{}' ถูกปิดใช้งานแล้ว",
                        p.0.name
                    )));
                }
                if !settings.allow_negative_stock && round3(p.0.stock_qty - it.qty) < 0.0 {
                    return Err(AppError::InvalidOperation(format!(
                        "สต็อกสินค้า '{}' ไม่เพียงพอ (คงเหลือ {} {})",
                        p.0.name, p.0.stock_qty, p.0.unit_name
                    )));
                }
                core_lines.push(SaleLineInput {
                    product_id: p.0.id,
                    qty: it.qty,
                    unit_price: p.0.sale_price,
                    unit_cost: p.0.cost_price,
                    discount_type: it.discount_type.clone(),
                    discount_value: it.discount_value,
                });
                snaps.push(p.0);
            }

            // Optional coupon lookup
            let coupon_opt = match input.coupon_code.as_deref().map(str::trim) {
                Some(code) if !code.is_empty() => Some(load_coupon_by_code(tx, code)?),
                _ => None,
            };
            let coupon_rule = coupon_opt.as_ref().map(|c| CouponRuleInput {
                discount_type: c.discount_type.clone(),
                discount_value: c.discount_value,
                max_discount_amount: c.max_discount_amount,
                min_purchase: c.min_purchase,
                start_date: c.start_date.clone(),
                end_date: c.end_date.clone(),
                max_uses: c.max_uses,
                used_count: c.used_count,
                max_uses_per_member: c.max_uses_per_member,
                member_used_count: count_member_coupon_uses(tx, c.id, input.member_id),
                stackable: c.stackable,
                is_active: c.is_active,
            });

            let totals = calculate_sale_totals(
                &core_lines,
                &input.bill_discount_type,
                input.bill_discount_value,
                coupon_rule.as_ref(),
                &today,
                input.member_id.is_some(),
            )?;

            // Member snapshot & credit validation
            let member_snap: Option<(i64, String, String, f64, f64, String)> =
                if let Some(mid) = input.member_id {
                    let m = tx
                        .query_row(
                            "SELECT id, member_code, full_name, credit_limit, credit_balance, status
                             FROM shop_members WHERE id = ?1",
                            params![mid],
                            |r| {
                                Ok((
                                    r.get(0)?,
                                    r.get(1)?,
                                    r.get(2)?,
                                    r.get(3)?,
                                    r.get(4)?,
                                    r.get(5)?,
                                ))
                            },
                        )
                        .map_err(|_| AppError::NotFound("ไม่พบสมาชิกร้านค้าที่เลือก".into()))?;
                    Some(m)
                } else {
                    None
                };

            let (payment_status, paid_amount, change_amount) = match input.payment_method.as_str() {
                "cash" => {
                    let paid = round2(input.paid_amount);
                    if paid < totals.total_amount {
                        return Err(AppError::Validation(format!(
                            "รับเงินสดไม่ครบ (ยอดต้องชำระ {:.2} บาท)",
                            totals.total_amount
                        )));
                    }
                    ("paid".to_string(), paid, round2(paid - totals.total_amount))
                }
                "transfer" => ("paid".to_string(), totals.total_amount, 0.0),
                "credit" => {
                    let Some(ref m) = member_snap else {
                        return Err(AppError::Validation(
                            "การขายเงินเชื่อต้องเลือกสมาชิกร้านค้าก่อนเสมอ".into(),
                        ));
                    };
                    if m.5 != "active" {
                        return Err(AppError::InvalidOperation(
                            "สมาชิกท่านนี้ไม่อยู่ในสถานะใช้งานปกติ ไม่สามารถซื้อเงินเชื่อได้".into(),
                        ));
                    }
                    if m.3 > 0.0 && round2(m.4 + totals.total_amount) > m.3 {
                        return Err(AppError::InvalidOperation(format!(
                            "เกินวงเงินเชื่อสมาชิก (คงค้าง {:.2} / วงเงิน {:.2} บาท)",
                            m.4, m.3
                        )));
                    }
                    ("unpaid".to_string(), 0.0, 0.0)
                }
                _ => unreachable!(),
            };

            let receipt_no = next_running_code(tx, "POS", true, 4)?;
            let sale_uuid = Uuid::now_v7().to_string();
            let member_code_snap = member_snap.as_ref().map(|m| m.1.clone());
            let member_name_snap = member_snap.as_ref().map(|m| m.2.clone());
            let coupon_id = coupon_opt.as_ref().map(|c| c.id);
            let coupon_code_snap = coupon_opt.as_ref().map(|c| c.code.clone());
            let transfer_ref = input.transfer_ref.unwrap_or_default().trim().to_string();
            let note = input.note.unwrap_or_default().trim().to_string();

            tx.execute(
                "INSERT INTO shop_sales (
                    uuid, receipt_no, sale_date, member_id, member_code_snapshot, member_name_snapshot,
                    subtotal, item_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount,
                    coupon_id, coupon_code_snapshot, coupon_discount_amount,
                    total_amount, total_cost, returned_amount,
                    payment_method, payment_status, paid_amount, change_amount, transfer_ref,
                    status, cashier_username, note, created_at, updated_at
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11,
                    ?12, ?13, ?14,
                    ?15, ?16, 0,
                    ?17, ?18, ?19, ?20, ?21,
                    'completed', ?22, ?23, ?24, ?24
                 )",
                params![
                    sale_uuid,
                    receipt_no,
                    today,
                    input.member_id,
                    member_code_snap,
                    member_name_snap,
                    totals.subtotal,
                    totals.item_discount_total,
                    input.bill_discount_type,
                    input.bill_discount_value,
                    totals.bill_discount_amount,
                    coupon_id,
                    coupon_code_snap,
                    totals.coupon_discount_amount,
                    totals.total_amount,
                    totals.total_cost,
                    input.payment_method,
                    payment_status,
                    paid_amount,
                    change_amount,
                    transfer_ref,
                    user.username,
                    note,
                    now,
                ],
            )?;
            let sale_id = tx.last_insert_rowid();

            let mut item_dtos = Vec::with_capacity(totals.lines.len());
            for (line, snap) in totals.lines.iter().zip(snaps.iter()) {
                let item_uuid = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_sale_items (
                        uuid, sale_id, product_id, product_sku_snapshot, product_name_snapshot,
                        sale_mode_snapshot, unit_name_snapshot, qty, unit_price, unit_cost_snapshot,
                        discount_type, discount_value, discount_amount, line_total, returned_qty
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0)",
                    params![
                        item_uuid,
                        sale_id,
                        snap.id,
                        snap.sku,
                        snap.name,
                        snap.sale_mode,
                        snap.unit_name,
                        line.qty,
                        line.unit_price,
                        line.unit_cost,
                        line.discount_type,
                        line.discount_value,
                        line.discount_amount,
                        line.line_total,
                    ],
                )?;
                let item_id = tx.last_insert_rowid();

                // Deduct stock and record append-only stock movement
                let new_stock = round3(snap.stock_qty - line.qty);
                tx.execute(
                    "UPDATE shop_products
                     SET stock_qty = ?1, last_sold_at = ?2, version = version + 1, updated_at = ?3
                     WHERE id = ?4",
                    params![new_stock, today, now, snap.id],
                )?;
                tx.execute(
                    "INSERT INTO shop_stock_movements (
                        uuid, product_id, product_name_snapshot, movement_type,
                        qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                     ) VALUES (?1, ?2, ?3, 'sale', ?4, ?5, ?6, 'sale', ?7, '', ?8, ?9)",
                    params![
                        Uuid::now_v7().to_string(),
                        snap.id,
                        snap.name,
                        -line.qty,
                        new_stock,
                        line.unit_cost,
                        receipt_no,
                        user.username,
                        now,
                    ],
                )?;

                let mov_id = tx.last_insert_rowid();
                let _ = shop_outbox::enqueue_shop_product(tx, snap.id, "upsert");
                let _ = shop_outbox::enqueue_shop_stock_movement(tx, mov_id);

                item_dtos.push(ShopSaleItemDto {
                    id: item_id,
                    product_id: snap.id,
                    product_sku_snapshot: snap.sku.clone(),
                    product_name_snapshot: snap.name.clone(),
                    sale_mode_snapshot: snap.sale_mode.clone(),
                    unit_name_snapshot: snap.unit_name.clone(),
                    qty: line.qty,
                    unit_price: line.unit_price,
                    unit_cost_snapshot: line.unit_cost,
                    discount_type: line.discount_type.clone(),
                    discount_value: line.discount_value,
                    discount_amount: line.discount_amount,
                    line_total: line.line_total,
                    returned_qty: 0.0,
                });
            }

            if let Some(ref c) = coupon_opt {
                tx.execute(
                    "INSERT INTO shop_coupon_redemptions (
                        uuid, coupon_id, sale_id, member_id, discount_amount, status, created_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, 'applied', ?6)",
                    params![
                        Uuid::now_v7().to_string(),
                        c.id,
                        sale_id,
                        input.member_id,
                        totals.coupon_discount_amount,
                        now,
                    ],
                )?;
                tx.execute(
                    "UPDATE shop_coupons SET used_count = used_count + 1, version = version + 1, updated_at = ?1 WHERE id = ?2",
                    params![now, c.id],
                )?;
            }

            if input.payment_method == "credit" {
                if let Some(mid) = input.member_id {
                    tx.execute(
                        "UPDATE shop_members
                         SET credit_balance = ROUND(credit_balance + ?1, 2), version = version + 1, updated_at = ?2
                         WHERE id = ?3",
                        params![totals.total_amount, now, mid],
                    )?;
                }
            }

            let dto = ShopSaleDto {
                id: sale_id,
                uuid: sale_uuid.clone(),
                receipt_no,
                sale_date: today,
                member_id: input.member_id,
                member_code_snapshot: member_code_snap,
                member_name_snapshot: member_name_snap,
                subtotal: totals.subtotal,
                item_discount_total: totals.item_discount_total,
                bill_discount_type: input.bill_discount_type,
                bill_discount_value: input.bill_discount_value,
                bill_discount_amount: totals.bill_discount_amount,
                coupon_id,
                coupon_code_snapshot: coupon_code_snap,
                coupon_discount_amount: totals.coupon_discount_amount,
                total_amount: totals.total_amount,
                total_cost: totals.total_cost,
                returned_amount: 0.0,
                payment_method: input.payment_method,
                payment_status,
                paid_amount,
                change_amount,
                transfer_ref,
                status: "completed".into(),
                void_reason: None,
                voided_at: None,
                voided_by: None,
                cashier_username: user.username.clone(),
                note,
                created_at: now,
                items: item_dtos,
            };

            write_audit_log(
                tx,
                &user.username,
                "POS_SALE",
                "shop_sales",
                &sale_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = shop_outbox::enqueue_shop_sale(tx, sale_id, "upsert");
            if let Some(ref c) = coupon_opt {
                let _ = shop_outbox::enqueue_shop_coupon(tx, c.id, "upsert");
            }
            if dto.payment_method == "credit" {
                if let Some(mid) = input.member_id {
                    let _ = shop_outbox::enqueue_shop_member(tx, mid, "upsert");
                }
            }
            Ok(dto)
        },
    )
}
