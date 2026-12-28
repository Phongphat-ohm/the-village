use chrono::Utc;
use rusqlite::{params, Transaction};
use serde_json::Value;
use uuid::Uuid;

use crate::error::AppResult;
use crate::sync::apply::RemoteSyncEvent;

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

fn opt_s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty())
        .map(ToString::to_string)
}

fn bool_i64(v: &Value, key: &str, default: bool) -> i64 {
    if v.get(key).and_then(|b| b.as_bool()).unwrap_or(default) {
        1
    } else {
        0
    }
}

fn lookup_id_by_uuid(tx: &Transaction<'_>, table: &str, uuid: &str) -> Option<i64> {
    if uuid.is_empty() {
        return None;
    }
    let sql = format!("SELECT id FROM {table} WHERE uuid = ?1");
    tx.query_row(&sql, params![uuid], |r| r.get(0)).ok()
}

fn reconcile_local_key(
    tx: &Transaction<'_>,
    table: &str,
    col: &str,
    key_val: &str,
    incoming_uuid: &str,
) -> AppResult<()> {
    if key_val.is_empty() {
        return Ok(());
    }
    let sql = format!("UPDATE {table} SET uuid = ?1 WHERE {col} = ?2 AND uuid <> ?1");
    tx.execute(&sql, params![incoming_uuid, key_val])?;
    Ok(())
}

/// Applies remote `shop_*` events pulled from Cloud Server into local SQLite idempotently.
pub fn apply_remote_shop_event(tx: &Transaction<'_>, ev: &RemoteSyncEvent) -> AppResult<bool> {
    let p = &ev.payload_json;
    let now = Utc::now().to_rfc3339();
    let incoming_ts = opt_s(p, "updated_at").unwrap_or_else(|| now.clone());
    let created_ts = opt_s(p, "created_at").unwrap_or_else(|| incoming_ts.clone());

    match ev.entity_type.as_str() {
        "shop_settings" => {
            tx.execute(
                "UPDATE shop_settings SET
                    uuid = ?1, origin_device_id = ?2, shop_name = ?3, share_price = ?4,
                    registration_fee = ?5, default_credit_limit = ?6, allow_negative_stock = ?7,
                    stale_stock_days = ?8, receipt_paper_width = ?9, auto_print_receipt = ?10,
                    silent_print_enabled = ?11, printer_name = ?12, receipt_copies = ?13,
                    receipt_header = ?14, receipt_footer = ?15, updated_at = ?16
                 WHERE id = 1",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "shop_name"),
                    p.get("share_price").and_then(|v| v.as_f64()).unwrap_or(100.0),
                    p.get("registration_fee").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("default_credit_limit").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    bool_i64(p, "allow_negative_stock", false),
                    p.get("stale_stock_days").and_then(|v| v.as_i64()).unwrap_or(60),
                    p.get("receipt_paper_width").and_then(|v| v.as_str()).unwrap_or("80mm"),
                    bool_i64(p, "auto_print_receipt", false),
                    bool_i64(p, "silent_print_enabled", false),
                    s(p, "printer_name"),
                    p.get("receipt_copies").and_then(|v| v.as_i64()).unwrap_or(1),
                    s(p, "receipt_header"),
                    s(p, "receipt_footer"),
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_categories" => {
            let code = s(p, "code");
            reconcile_local_key(tx, "shop_categories", "code", code, &ev.entity_uuid)?;
            tx.execute(
                "INSERT INTO shop_categories (
                    uuid, origin_device_id, code, name, description, is_active, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    code = excluded.code,
                    name = excluded.name,
                    description = excluded.description,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    code,
                    s(p, "name"),
                    s(p, "description"),
                    bool_i64(p, "is_active", true),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_products" => {
            let sku = s(p, "sku");
            reconcile_local_key(tx, "shop_products", "sku", sku, &ev.entity_uuid)?;
            let cat_id = opt_s(p, "category_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "shop_categories", &u))
                .or_else(|| {
                    tx.query_row("SELECT id FROM shop_categories ORDER BY id ASC LIMIT 1", [], |r| r.get(0)).ok()
                });
            let Some(category_id) = cat_id else {
                return Ok(false);
            };
            tx.execute(
                "INSERT INTO shop_products (
                    uuid, origin_device_id, sku, barcode, name, description, category_id,
                    sale_mode, measure_group, base_unit, unit_name, cost_price, sale_price,
                    stock_qty, min_stock, stale_days_override, last_sold_at, is_active,
                    created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    barcode = excluded.barcode,
                    name = excluded.name,
                    description = excluded.description,
                    category_id = excluded.category_id,
                    sale_mode = excluded.sale_mode,
                    measure_group = excluded.measure_group,
                    base_unit = excluded.base_unit,
                    unit_name = excluded.unit_name,
                    cost_price = excluded.cost_price,
                    sale_price = excluded.sale_price,
                    stock_qty = excluded.stock_qty,
                    min_stock = excluded.min_stock,
                    stale_days_override = excluded.stale_days_override,
                    last_sold_at = excluded.last_sold_at,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    sku,
                    opt_s(p, "barcode"),
                    s(p, "name"),
                    s(p, "description"),
                    category_id,
                    p.get("sale_mode").and_then(|v| v.as_str()).unwrap_or("unit"),
                    p.get("measure_group").and_then(|v| v.as_str()).unwrap_or("unit"),
                    p.get("base_unit").and_then(|v| v.as_str()).unwrap_or("unit"),
                    p.get("unit_name").and_then(|v| v.as_str()).unwrap_or("ชิ้น"),
                    p.get("cost_price").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("sale_price").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("stock_qty").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("min_stock").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("stale_days_override").and_then(|v| v.as_i64()),
                    opt_s(p, "last_sold_at"),
                    bool_i64(p, "is_active", true),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_members" => {
            let member_code = s(p, "member_code");
            reconcile_local_key(tx, "shop_members", "member_code", member_code, &ev.entity_uuid)?;
            let res_id = opt_s(p, "resident_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "residents", &u));
            tx.execute(
                "INSERT INTO shop_members (
                    uuid, origin_device_id, member_code, resident_id, full_name, phone, address_note,
                    joined_date, registration_fee_paid, share_units, share_capital, credit_limit,
                    credit_balance, status, note, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    resident_id = excluded.resident_id,
                    full_name = excluded.full_name,
                    phone = excluded.phone,
                    address_note = excluded.address_note,
                    share_units = excluded.share_units,
                    share_capital = excluded.share_capital,
                    credit_limit = excluded.credit_limit,
                    credit_balance = excluded.credit_balance,
                    status = excluded.status,
                    note = excluded.note,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    member_code,
                    res_id,
                    s(p, "full_name"),
                    s(p, "phone"),
                    s(p, "address_note"),
                    s(p, "joined_date"),
                    p.get("registration_fee_paid").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("share_units").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("share_capital").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("credit_limit").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("credit_balance").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("status").and_then(|v| v.as_str()).unwrap_or("active"),
                    s(p, "note"),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_share_transactions" => {
            let Some(member_id) = lookup_id_by_uuid(tx, "shop_members", s(p, "member_uuid")) else {
                return Ok(false);
            };
            tx.execute(
                "INSERT OR IGNORE INTO shop_share_transactions (
                    uuid, origin_device_id, tx_no, member_id, member_name_snapshot, tx_type,
                    units, price_per_unit, amount, tx_date, note, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "tx_no"),
                    member_id,
                    s(p, "member_name_snapshot"),
                    s(p, "tx_type"),
                    p.get("units").and_then(|v| v.as_i64()).unwrap_or(0),
                    p.get("price_per_unit").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    s(p, "tx_date"),
                    s(p, "note"),
                    s(p, "recorded_by"),
                    created_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_stock_movements" => {
            let Some(product_id) = lookup_id_by_uuid(tx, "shop_products", s(p, "product_uuid")) else {
                return Ok(false);
            };
            tx.execute(
                "INSERT OR IGNORE INTO shop_stock_movements (
                    uuid, origin_device_id, product_id, product_name_snapshot, movement_type,
                    qty_change, qty_after, unit_cost, ref_type, ref_id, note, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    product_id,
                    s(p, "product_name_snapshot"),
                    s(p, "movement_type"),
                    p.get("qty_change").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("qty_after").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("unit_cost").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    s(p, "ref_type"),
                    s(p, "ref_id"),
                    s(p, "note"),
                    s(p, "recorded_by"),
                    created_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_coupon_batches" => {
            tx.execute(
                "INSERT OR IGNORE INTO shop_coupon_batches (
                    uuid, origin_device_id, batch_name, prefix, code_pattern, total_generated,
                    discount_type, discount_value, min_purchase, start_date, end_date,
                    created_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "batch_name"),
                    s(p, "prefix"),
                    s(p, "code_pattern"),
                    p.get("total_generated").and_then(|v| v.as_i64()).unwrap_or(0),
                    s(p, "discount_type"),
                    p.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("min_purchase").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    opt_s(p, "start_date"),
                    opt_s(p, "end_date"),
                    s(p, "created_by"),
                    created_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_coupons" => {
            let code = s(p, "code");
            reconcile_local_key(tx, "shop_coupons", "code", code, &ev.entity_uuid)?;
            let batch_id = opt_s(p, "batch_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "shop_coupon_batches", &u));
            tx.execute(
                "INSERT INTO shop_coupons (
                    uuid, origin_device_id, code, name, batch_id, batch_name,
                    discount_type, discount_value, max_discount_amount, min_purchase,
                    start_date, end_date, max_uses, max_uses_per_member, used_count,
                    stackable, is_active, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    name = excluded.name,
                    discount_type = excluded.discount_type,
                    discount_value = excluded.discount_value,
                    max_discount_amount = excluded.max_discount_amount,
                    min_purchase = excluded.min_purchase,
                    start_date = excluded.start_date,
                    end_date = excluded.end_date,
                    max_uses = excluded.max_uses,
                    max_uses_per_member = excluded.max_uses_per_member,
                    used_count = excluded.used_count,
                    stackable = excluded.stackable,
                    is_active = excluded.is_active,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    code,
                    s(p, "name"),
                    batch_id,
                    s(p, "batch_name"),
                    s(p, "discount_type"),
                    p.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("max_discount_amount").and_then(|v| v.as_f64()),
                    p.get("min_purchase").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    opt_s(p, "start_date"),
                    opt_s(p, "end_date"),
                    p.get("max_uses").and_then(|v| v.as_i64()),
                    p.get("max_uses_per_member").and_then(|v| v.as_i64()),
                    p.get("used_count").and_then(|v| v.as_i64()).unwrap_or(0),
                    bool_i64(p, "stackable", false),
                    bool_i64(p, "is_active", true),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_card_templates" | "shop_price_tag_templates" | "shop_member_card_templates" => {
            let table = ev.entity_type.as_str();
            if ev.operation == "delete" {
                let sql = format!("DELETE FROM {table} WHERE uuid = ?1");
                tx.execute(&sql, params![ev.entity_uuid])?;
                return Ok(true);
            }
            let sql = format!(
                "INSERT INTO {table} (
                    uuid, origin_device_id, name, description, template_json,
                    print_config_json, is_default, created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(uuid) DO UPDATE SET
                    origin_device_id = excluded.origin_device_id,
                    name = excluded.name,
                    description = excluded.description,
                    template_json = excluded.template_json,
                    print_config_json = excluded.print_config_json,
                    is_default = excluded.is_default,
                    updated_at = excluded.updated_at"
            );
            tx.execute(
                &sql,
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "name"),
                    s(p, "description"),
                    s(p, "template_json"),
                    s(p, "print_config_json"),
                    bool_i64(p, "is_default", false),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_sales" => {
            let receipt_no = s(p, "receipt_no");
            reconcile_local_key(tx, "shop_sales", "receipt_no", receipt_no, &ev.entity_uuid)?;
            let member_id = opt_s(p, "member_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "shop_members", &u));
            let coupon_id = opt_s(p, "coupon_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "shop_coupons", &u));
            tx.execute(
                "INSERT INTO shop_sales (
                    uuid, origin_device_id, receipt_no, sale_date, member_id,
                    member_code_snapshot, member_name_snapshot, subtotal, item_discount_total,
                    bill_discount_type, bill_discount_value, bill_discount_amount,
                    coupon_id, coupon_code_snapshot, coupon_discount_amount,
                    total_amount, total_cost, returned_amount, payment_method, payment_status,
                    paid_amount, change_amount, transfer_ref, status, void_reason, voided_at,
                    voided_by, cashier_username, note, created_at, updated_at
                 ) VALUES (
                    ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,
                    ?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31
                 )
                 ON CONFLICT(uuid) DO UPDATE SET
                    returned_amount = excluded.returned_amount,
                    payment_status = excluded.payment_status,
                    status = excluded.status,
                    void_reason = excluded.void_reason,
                    voided_at = excluded.voided_at,
                    voided_by = excluded.voided_by,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    receipt_no,
                    s(p, "sale_date"),
                    member_id,
                    opt_s(p, "member_code_snapshot"),
                    opt_s(p, "member_name_snapshot"),
                    p.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("item_discount_total").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("bill_discount_type").and_then(|v| v.as_str()).unwrap_or("none"),
                    p.get("bill_discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("bill_discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    coupon_id,
                    opt_s(p, "coupon_code_snapshot"),
                    p.get("coupon_discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_cost").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("returned_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("payment_method").and_then(|v| v.as_str()).unwrap_or("cash"),
                    p.get("payment_status").and_then(|v| v.as_str()).unwrap_or("paid"),
                    p.get("paid_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("change_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    s(p, "transfer_ref"),
                    p.get("status").and_then(|v| v.as_str()).unwrap_or("completed"),
                    opt_s(p, "void_reason"),
                    opt_s(p, "voided_at"),
                    opt_s(p, "voided_by"),
                    s(p, "cashier_username"),
                    s(p, "note"),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            if let (Some(sale_id), Some(items)) = (
                lookup_id_by_uuid(tx, "shop_sales", &ev.entity_uuid),
                p.get("items").and_then(|v| v.as_array()),
            ) {
                for it in items {
                    let Some(prod_id) = lookup_id_by_uuid(tx, "shop_products", s(it, "product_uuid")) else {
                        continue;
                    };
                    let item_uuid = opt_s(it, "uuid").unwrap_or_else(|| Uuid::now_v7().to_string());
                    tx.execute(
                        "INSERT INTO shop_sale_items (
                            uuid, sale_id, product_id, product_sku_snapshot, product_name_snapshot,
                            sale_mode_snapshot, unit_name_snapshot, qty, unit_price, unit_cost_snapshot,
                            discount_type, discount_value, discount_amount, line_total, returned_qty
                         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
                         ON CONFLICT(uuid) DO UPDATE SET returned_qty = excluded.returned_qty",
                        params![
                            item_uuid,
                            sale_id,
                            prod_id,
                            s(it, "product_sku_snapshot"),
                            s(it, "product_name_snapshot"),
                            it.get("sale_mode_snapshot").and_then(|v| v.as_str()).unwrap_or("unit"),
                            it.get("unit_name_snapshot").and_then(|v| v.as_str()).unwrap_or("ชิ้น"),
                            it.get("qty").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("unit_price").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("unit_cost_snapshot").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("discount_type").and_then(|v| v.as_str()).unwrap_or("none"),
                            it.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("line_total").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            it.get("returned_qty").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        ],
                    )?;
                }
            }
            Ok(true)
        }
        "shop_sale_returns" => {
            let Some(sale_id) = lookup_id_by_uuid(tx, "shop_sales", s(p, "sale_uuid")) else {
                return Ok(false);
            };
            let member_id = opt_s(p, "member_uuid")
                .and_then(|u| lookup_id_by_uuid(tx, "shop_members", &u));
            tx.execute(
                "INSERT OR IGNORE INTO shop_sale_returns (
                    uuid, origin_device_id, return_no, sale_id, receipt_no_snapshot, member_id,
                    return_date, reason, refund_method, total_refund_amount, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "return_no"),
                    sale_id,
                    s(p, "receipt_no_snapshot"),
                    member_id,
                    s(p, "return_date"),
                    s(p, "reason"),
                    s(p, "refund_method"),
                    p.get("total_refund_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    s(p, "recorded_by"),
                    created_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_credit_payments" => {
            let Some(member_id) = lookup_id_by_uuid(tx, "shop_members", s(p, "member_uuid")) else {
                return Ok(false);
            };
            tx.execute(
                "INSERT OR IGNORE INTO shop_credit_payments (
                    uuid, origin_device_id, payment_no, member_id, member_name_snapshot,
                    payment_date, payment_method, transfer_ref, amount, balance_before,
                    balance_after, note, recorded_by, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    s(p, "payment_no"),
                    member_id,
                    s(p, "member_name_snapshot"),
                    s(p, "payment_date"),
                    s(p, "payment_method"),
                    s(p, "transfer_ref"),
                    p.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("balance_before").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("balance_after").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    s(p, "note"),
                    s(p, "recorded_by"),
                    created_ts,
                ],
            )?;
            Ok(true)
        }
        "shop_dividend_periods" => {
            let period_code = s(p, "period_code");
            reconcile_local_key(tx, "shop_dividend_periods", "period_code", period_code, &ev.entity_uuid)?;
            tx.execute(
                "INSERT INTO shop_dividend_periods (
                    uuid, origin_device_id, period_code, fiscal_year_be, start_date, end_date,
                    share_dividend_rate_pct, patronage_refund_rate_pct, total_share_capital,
                    total_eligible_purchases, total_share_dividend, total_patronage_refund,
                    grand_total_payout, status, approved_by, approved_at, note, created_by,
                    created_at, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
                 ON CONFLICT(uuid) DO UPDATE SET
                    start_date = excluded.start_date,
                    end_date = excluded.end_date,
                    share_dividend_rate_pct = excluded.share_dividend_rate_pct,
                    patronage_refund_rate_pct = excluded.patronage_refund_rate_pct,
                    total_share_capital = excluded.total_share_capital,
                    total_eligible_purchases = excluded.total_eligible_purchases,
                    total_share_dividend = excluded.total_share_dividend,
                    total_patronage_refund = excluded.total_patronage_refund,
                    grand_total_payout = excluded.grand_total_payout,
                    status = excluded.status,
                    approved_by = excluded.approved_by,
                    approved_at = excluded.approved_at,
                    note = excluded.note,
                    updated_at = excluded.updated_at",
                params![
                    ev.entity_uuid,
                    ev.origin_device_id,
                    period_code,
                    p.get("fiscal_year_be").and_then(|v| v.as_i64()).unwrap_or(0),
                    s(p, "start_date"),
                    s(p, "end_date"),
                    p.get("share_dividend_rate_pct").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("patronage_refund_rate_pct").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_share_capital").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_eligible_purchases").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_share_dividend").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("total_patronage_refund").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("grand_total_payout").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    p.get("status").and_then(|v| v.as_str()).unwrap_or("draft"),
                    opt_s(p, "approved_by"),
                    opt_s(p, "approved_at"),
                    s(p, "note"),
                    s(p, "created_by"),
                    created_ts,
                    incoming_ts,
                ],
            )?;
            if let (Some(period_id), Some(payouts)) = (
                lookup_id_by_uuid(tx, "shop_dividend_periods", &ev.entity_uuid),
                p.get("payouts").and_then(|v| v.as_array()),
            ) {
                for po in payouts {
                    let Some(member_id) = lookup_id_by_uuid(tx, "shop_members", s(po, "member_uuid")) else {
                        continue;
                    };
                    let po_uuid = opt_s(po, "uuid").unwrap_or_else(|| Uuid::now_v7().to_string());
                    tx.execute(
                        "INSERT INTO shop_dividend_payouts (
                            uuid, period_id, member_id, member_code_snapshot, member_name_snapshot,
                            share_units_snapshot, share_capital_snapshot, eligible_purchase_amount,
                            share_dividend_amount, patronage_refund_amount, total_payout, status,
                            paid_at, paid_by, payout_method, updated_at
                         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
                         ON CONFLICT(uuid) DO UPDATE SET
                            status = excluded.status,
                            paid_at = excluded.paid_at,
                            paid_by = excluded.paid_by,
                            payout_method = excluded.payout_method,
                            updated_at = excluded.updated_at",
                        params![
                            po_uuid,
                            period_id,
                            member_id,
                            s(po, "member_code_snapshot"),
                            s(po, "member_name_snapshot"),
                            po.get("share_units_snapshot").and_then(|v| v.as_i64()).unwrap_or(0),
                            po.get("share_capital_snapshot").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            po.get("eligible_purchase_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            po.get("share_dividend_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            po.get("patronage_refund_amount").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            po.get("total_payout").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            po.get("status").and_then(|v| v.as_str()).unwrap_or("unpaid"),
                            opt_s(po, "paid_at"),
                            opt_s(po, "paid_by"),
                            opt_s(po, "payout_method"),
                            opt_s(po, "updated_at").unwrap_or_else(|| incoming_ts.clone()),
                        ],
                    )?;
                }
            }
            Ok(true)
        }
        _ => Ok(false),
    }
}
