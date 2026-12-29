use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::routes::sync::PushEventInput;

fn parse_ts(v: &Value, key: &str) -> DateTime<Utc> {
    v.get(key)
        .and_then(|s| s.as_str())
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or_else(Utc::now)
}

fn str_field<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|s| s.as_str()).unwrap_or("")
}

fn opt_str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

/// Reconciles natural key `(tenant_id, key_col)` so `ON CONFLICT (uuid)` never fails with `23505`.
async fn reconcile_natural_key(
    tx: &mut Transaction<'_, Postgres>,
    table: &str,
    key_col: &str,
    tenant_id_str: &str,
    key_val: &str,
    incoming_uuid: &str,
) -> ApiResult<()> {
    if key_val.is_empty() {
        return Ok(());
    }
    let sql = format!(
        "UPDATE {table} SET uuid = $1 WHERE tenant_id = $2 AND {key_col} = $3 AND uuid <> $1"
    );
    sqlx::query(&sql)
        .bind(incoming_uuid)
        .bind(tenant_id_str)
        .bind(key_val)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Materializes all `shop_*` sync events pushed from Desktop stations into PostgreSQL.
pub async fn apply_shop_event_to_pg(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    origin_device_id: &str,
    ev: &PushEventInput,
) -> ApiResult<bool> {
    let tid = tenant_id.to_string();
    let p = &ev.payload_json;

    match ev.entity_type.as_str() {
        "shop_settings" => {
            let ts = parse_ts(p, "updated_at");
            // Remove any stale singleton row with a different UUID for this tenant so ON CONFLICT (uuid) never collides
            sqlx::query(
                "DELETE FROM shop_settings WHERE tenant_id = $2 AND uuid <> $1",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .execute(&mut **tx)
            .await?;

            sqlx::query(
                "INSERT INTO shop_settings (
                    uuid, tenant_id, origin_device_id, version, shop_name, share_price,
                    registration_fee, default_credit_limit, allow_negative_stock, stale_stock_days,
                    receipt_paper_width, auto_print_receipt, silent_print_enabled, printer_name,
                    receipt_copies, receipt_header, receipt_footer, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    shop_name = EXCLUDED.shop_name,
                    share_price = EXCLUDED.share_price,
                    registration_fee = EXCLUDED.registration_fee,
                    default_credit_limit = EXCLUDED.default_credit_limit,
                    allow_negative_stock = EXCLUDED.allow_negative_stock,
                    stale_stock_days = EXCLUDED.stale_stock_days,
                    receipt_paper_width = EXCLUDED.receipt_paper_width,
                    auto_print_receipt = EXCLUDED.auto_print_receipt,
                    silent_print_enabled = EXCLUDED.silent_print_enabled,
                    printer_name = EXCLUDED.printer_name,
                    receipt_copies = EXCLUDED.receipt_copies,
                    receipt_header = EXCLUDED.receipt_header,
                    receipt_footer = EXCLUDED.receipt_footer,
                    version = shop_settings.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(str_field(p, "shop_name"))
            .bind(p.get("share_price").and_then(|v| v.as_f64()).unwrap_or(100.0))
            .bind(p.get("registration_fee").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("default_credit_limit").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("allow_negative_stock").and_then(|v| v.as_bool()).unwrap_or(false))
            .bind(p.get("stale_stock_days").and_then(|v| v.as_i64()).unwrap_or(60))
            .bind(p.get("receipt_paper_width").and_then(|v| v.as_str()).unwrap_or("80mm"))
            .bind(p.get("auto_print_receipt").and_then(|v| v.as_bool()).unwrap_or(false))
            .bind(p.get("silent_print_enabled").and_then(|v| v.as_bool()).unwrap_or(false))
            .bind(str_field(p, "printer_name"))
            .bind(p.get("receipt_copies").and_then(|v| v.as_i64()).unwrap_or(1))
            .bind(str_field(p, "receipt_header"))
            .bind(str_field(p, "receipt_footer"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_categories" => {
            let code = str_field(p, "code");
            reconcile_natural_key(tx, "shop_categories", "code", &tid, code, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_categories (
                    uuid, tenant_id, origin_device_id, version, code, name, description,
                    is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    code = EXCLUDED.code,
                    name = EXCLUDED.name,
                    description = EXCLUDED.description,
                    is_active = EXCLUDED.is_active,
                    version = shop_categories.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(code)
            .bind(str_field(p, "name"))
            .bind(str_field(p, "description"))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_products" => {
            let sku = str_field(p, "sku");
            reconcile_natural_key(tx, "shop_products", "sku", &tid, sku, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_products (
                    uuid, tenant_id, origin_device_id, version, sku, barcode, name, description,
                    category_uuid, sale_mode, measure_group, base_unit, unit_name,
                    cost_price, sale_price, stock_qty, min_stock, stale_days_override,
                    last_sold_at, is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    barcode = EXCLUDED.barcode,
                    name = EXCLUDED.name,
                    description = EXCLUDED.description,
                    category_uuid = COALESCE(EXCLUDED.category_uuid, shop_products.category_uuid),
                    sale_mode = EXCLUDED.sale_mode,
                    measure_group = EXCLUDED.measure_group,
                    base_unit = EXCLUDED.base_unit,
                    unit_name = EXCLUDED.unit_name,
                    cost_price = EXCLUDED.cost_price,
                    sale_price = EXCLUDED.sale_price,
                    stock_qty = EXCLUDED.stock_qty,
                    min_stock = EXCLUDED.min_stock,
                    stale_days_override = EXCLUDED.stale_days_override,
                    last_sold_at = EXCLUDED.last_sold_at,
                    is_active = EXCLUDED.is_active,
                    version = shop_products.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(sku)
            .bind(opt_str_field(p, "barcode"))
            .bind(str_field(p, "name"))
            .bind(str_field(p, "description"))
            .bind(opt_str_field(p, "category_uuid"))
            .bind(p.get("sale_mode").and_then(|v| v.as_str()).unwrap_or("unit"))
            .bind(p.get("measure_group").and_then(|v| v.as_str()).unwrap_or("unit"))
            .bind(p.get("base_unit").and_then(|v| v.as_str()).unwrap_or("unit"))
            .bind(p.get("unit_name").and_then(|v| v.as_str()).unwrap_or("ชิ้น"))
            .bind(p.get("cost_price").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("sale_price").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("stock_qty").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("min_stock").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("stale_days_override").and_then(|v| v.as_i64()))
            .bind(opt_str_field(p, "last_sold_at"))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_members" => {
            let member_code = str_field(p, "member_code");
            reconcile_natural_key(tx, "shop_members", "member_code", &tid, member_code, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_members (
                    uuid, tenant_id, origin_device_id, version, member_code, resident_uuid,
                    full_name, phone, address_note, joined_date, registration_fee_paid,
                    share_units, share_capital, credit_limit, credit_balance, status, note,
                    created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    resident_uuid = EXCLUDED.resident_uuid,
                    full_name = EXCLUDED.full_name,
                    phone = EXCLUDED.phone,
                    address_note = EXCLUDED.address_note,
                    share_units = EXCLUDED.share_units,
                    share_capital = EXCLUDED.share_capital,
                    credit_limit = EXCLUDED.credit_limit,
                    credit_balance = EXCLUDED.credit_balance,
                    status = EXCLUDED.status,
                    note = EXCLUDED.note,
                    version = shop_members.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(member_code)
            .bind(opt_str_field(p, "resident_uuid"))
            .bind(str_field(p, "full_name"))
            .bind(str_field(p, "phone"))
            .bind(str_field(p, "address_note"))
            .bind(str_field(p, "joined_date"))
            .bind(p.get("registration_fee_paid").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("share_units").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("share_capital").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("credit_limit").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("credit_balance").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("status").and_then(|v| v.as_str()).unwrap_or("active"))
            .bind(str_field(p, "note"))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_share_transactions" => {
            let tx_no = str_field(p, "tx_no");
            reconcile_natural_key(tx, "shop_share_transactions", "tx_no", &tid, tx_no, &ev.entity_uuid).await?;
            sqlx::query(
                "INSERT INTO shop_share_transactions (
                    uuid, tenant_id, origin_device_id, tx_no, member_uuid, member_name_snapshot,
                    tx_type, units, price_per_unit, amount, tx_date, note, recorded_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(tx_no)
            .bind(str_field(p, "member_uuid"))
            .bind(str_field(p, "member_name_snapshot"))
            .bind(str_field(p, "tx_type"))
            .bind(p.get("units").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("price_per_unit").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(str_field(p, "tx_date"))
            .bind(str_field(p, "note"))
            .bind(str_field(p, "recorded_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_stock_movements" => {
            sqlx::query(
                "INSERT INTO shop_stock_movements (
                    uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
                    movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
                    note, recorded_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(str_field(p, "product_uuid"))
            .bind(str_field(p, "product_name_snapshot"))
            .bind(str_field(p, "movement_type"))
            .bind(p.get("qty_change").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("qty_after").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("unit_cost").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(str_field(p, "ref_type"))
            .bind(str_field(p, "ref_id"))
            .bind(str_field(p, "note"))
            .bind(str_field(p, "recorded_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_coupon_batches" => {
            sqlx::query(
                "INSERT INTO shop_coupon_batches (
                    uuid, tenant_id, origin_device_id, batch_name, prefix, code_pattern,
                    total_generated, discount_type, discount_value, min_purchase,
                    start_date, end_date, created_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(str_field(p, "batch_name"))
            .bind(str_field(p, "prefix"))
            .bind(str_field(p, "code_pattern"))
            .bind(p.get("total_generated").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(str_field(p, "discount_type"))
            .bind(p.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("min_purchase").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(opt_str_field(p, "start_date"))
            .bind(opt_str_field(p, "end_date"))
            .bind(str_field(p, "created_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_coupons" => {
            let code = str_field(p, "code");
            reconcile_natural_key(tx, "shop_coupons", "code", &tid, code, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_coupons (
                    uuid, tenant_id, origin_device_id, version, code, name, batch_uuid, batch_name,
                    discount_type, discount_value, max_discount_amount, min_purchase,
                    start_date, end_date, max_uses, max_uses_per_member, used_count,
                    stackable, is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    name = EXCLUDED.name,
                    batch_uuid = COALESCE(EXCLUDED.batch_uuid, shop_coupons.batch_uuid),
                    batch_name = EXCLUDED.batch_name,
                    discount_type = EXCLUDED.discount_type,
                    discount_value = EXCLUDED.discount_value,
                    max_discount_amount = EXCLUDED.max_discount_amount,
                    min_purchase = EXCLUDED.min_purchase,
                    start_date = EXCLUDED.start_date,
                    end_date = EXCLUDED.end_date,
                    max_uses = EXCLUDED.max_uses,
                    max_uses_per_member = EXCLUDED.max_uses_per_member,
                    used_count = EXCLUDED.used_count,
                    stackable = EXCLUDED.stackable,
                    is_active = EXCLUDED.is_active,
                    version = shop_coupons.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(code)
            .bind(str_field(p, "name"))
            .bind(opt_str_field(p, "batch_uuid"))
            .bind(str_field(p, "batch_name"))
            .bind(str_field(p, "discount_type"))
            .bind(p.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("max_discount_amount").and_then(|v| v.as_f64()))
            .bind(p.get("min_purchase").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(opt_str_field(p, "start_date"))
            .bind(opt_str_field(p, "end_date"))
            .bind(p.get("max_uses").and_then(|v| v.as_i64()))
            .bind(p.get("max_uses_per_member").and_then(|v| v.as_i64()))
            .bind(p.get("used_count").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(p.get("stackable").and_then(|v| v.as_bool()).unwrap_or(false))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_card_templates" | "shop_price_tag_templates" | "shop_member_card_templates" => {
            let table = ev.entity_type.as_str();
            if ev.operation == "delete" {
                let sql = format!("DELETE FROM {table} WHERE uuid = $1 AND tenant_id = $2");
                sqlx::query(&sql)
                    .bind(&ev.entity_uuid)
                    .bind(&tid)
                    .execute(&mut **tx)
                    .await?;
                return Ok(true);
            }
            let ts = parse_ts(p, "updated_at");
            let sql = format!(
                "INSERT INTO {table} (
                    uuid, tenant_id, origin_device_id, version, name, description,
                    template_json, print_config_json, is_default, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)
                 ON CONFLICT (uuid) DO UPDATE SET
                    origin_device_id = EXCLUDED.origin_device_id,
                    name = EXCLUDED.name,
                    description = EXCLUDED.description,
                    template_json = EXCLUDED.template_json,
                    print_config_json = EXCLUDED.print_config_json,
                    is_default = EXCLUDED.is_default,
                    version = {table}.version + 1,
                    updated_at = EXCLUDED.updated_at"
            );
            sqlx::query(&sql)
                .bind(&ev.entity_uuid)
                .bind(&tid)
                .bind(origin_device_id)
                .bind(str_field(p, "name"))
                .bind(str_field(p, "description"))
                .bind(str_field(p, "template_json"))
                .bind(str_field(p, "print_config_json"))
                .bind(p.get("is_default").and_then(|v| v.as_bool()).unwrap_or(false))
                .bind(parse_ts(p, "created_at"))
                .bind(ts)
                .execute(&mut **tx)
                .await?;
            Ok(true)
        }
        "shop_sales" => {
            let receipt_no = str_field(p, "receipt_no");
            reconcile_natural_key(tx, "shop_sales", "receipt_no", &tid, receipt_no, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_sales (
                    uuid, tenant_id, origin_device_id, version, receipt_no, sale_date,
                    member_uuid, member_code_snapshot, member_name_snapshot,
                    subtotal, item_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount,
                    coupon_uuid, coupon_code_snapshot, coupon_discount_amount,
                    total_amount, total_cost, returned_amount,
                    payment_method, payment_status, paid_amount, change_amount, transfer_ref,
                    status, void_reason, voided_at, voided_by, cashier_username, note,
                    created_at, updated_at
                 ) VALUES (
                    $1,$2,$3,1,$4,$5,
                    $6,$7,$8,
                    $9,$10,$11,$12,$13,
                    $14,$15,$16,
                    $17,$18,$19,
                    $20,$21,$22,$23,$24,
                    $25,$26,$27,$28,$29,$30,
                    $31,$32
                 )
                 ON CONFLICT (uuid) DO UPDATE SET
                    returned_amount = EXCLUDED.returned_amount,
                    payment_status = EXCLUDED.payment_status,
                    status = EXCLUDED.status,
                    void_reason = EXCLUDED.void_reason,
                    voided_at = EXCLUDED.voided_at,
                    voided_by = EXCLUDED.voided_by,
                    version = shop_sales.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(receipt_no)
            .bind(str_field(p, "sale_date"))
            .bind(opt_str_field(p, "member_uuid"))
            .bind(opt_str_field(p, "member_code_snapshot"))
            .bind(opt_str_field(p, "member_name_snapshot"))
            .bind(p.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("item_discount_total").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("bill_discount_type").and_then(|v| v.as_str()).unwrap_or("none"))
            .bind(p.get("bill_discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("bill_discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(opt_str_field(p, "coupon_uuid"))
            .bind(opt_str_field(p, "coupon_code_snapshot"))
            .bind(p.get("coupon_discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_cost").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("returned_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("payment_method").and_then(|v| v.as_str()).unwrap_or("cash"))
            .bind(p.get("payment_status").and_then(|v| v.as_str()).unwrap_or("paid"))
            .bind(p.get("paid_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("change_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(str_field(p, "transfer_ref"))
            .bind(p.get("status").and_then(|v| v.as_str()).unwrap_or("completed"))
            .bind(opt_str_field(p, "void_reason"))
            .bind(opt_str_field(p, "voided_at"))
            .bind(opt_str_field(p, "voided_by"))
            .bind(str_field(p, "cashier_username"))
            .bind(str_field(p, "note"))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;

            if let Some(items) = p.get("items").and_then(|v| v.as_array()) {
                for it in items {
                    let item_uuid = it
                        .get("uuid")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string)
                        .unwrap_or_else(|| Uuid::now_v7().to_string());
                    sqlx::query(
                        "INSERT INTO shop_sale_items (
                            uuid, tenant_id, sale_uuid, product_uuid, product_sku_snapshot,
                            product_name_snapshot, sale_mode_snapshot, unit_name_snapshot,
                            qty, unit_price, unit_cost_snapshot, discount_type, discount_value,
                            discount_amount, line_total, returned_qty
                         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
                         ON CONFLICT (uuid) DO UPDATE SET
                            returned_qty = EXCLUDED.returned_qty",
                    )
                    .bind(&item_uuid)
                    .bind(&tid)
                    .bind(&ev.entity_uuid)
                    .bind(str_field(it, "product_uuid"))
                    .bind(str_field(it, "product_sku_snapshot"))
                    .bind(str_field(it, "product_name_snapshot"))
                    .bind(it.get("sale_mode_snapshot").and_then(|v| v.as_str()).unwrap_or("unit"))
                    .bind(it.get("unit_name_snapshot").and_then(|v| v.as_str()).unwrap_or("ชิ้น"))
                    .bind(it.get("qty").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("unit_price").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("unit_cost_snapshot").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("discount_type").and_then(|v| v.as_str()).unwrap_or("none"))
                    .bind(it.get("discount_value").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("discount_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("line_total").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("returned_qty").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .execute(&mut **tx)
                    .await?;
                }
            }
            Ok(true)
        }
        "shop_sale_returns" => {
            let return_no = str_field(p, "return_no");
            reconcile_natural_key(tx, "shop_sale_returns", "return_no", &tid, return_no, &ev.entity_uuid).await?;
            sqlx::query(
                "INSERT INTO shop_sale_returns (
                    uuid, tenant_id, origin_device_id, return_no, sale_uuid, receipt_no_snapshot,
                    member_uuid, return_date, reason, refund_method, total_refund_amount,
                    recorded_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(return_no)
            .bind(str_field(p, "sale_uuid"))
            .bind(str_field(p, "receipt_no_snapshot"))
            .bind(opt_str_field(p, "member_uuid"))
            .bind(str_field(p, "return_date"))
            .bind(str_field(p, "reason"))
            .bind(str_field(p, "refund_method"))
            .bind(p.get("total_refund_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(str_field(p, "recorded_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;

            if let Some(items) = p.get("items").and_then(|v| v.as_array()) {
                for it in items {
                    let item_uuid = it
                        .get("uuid")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string)
                        .unwrap_or_else(|| Uuid::now_v7().to_string());
                    sqlx::query(
                        "INSERT INTO shop_sale_return_items (
                            uuid, tenant_id, return_uuid, sale_item_uuid, product_uuid,
                            product_name_snapshot, qty_returned, unit_refund_amount, line_refund_total
                         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                         ON CONFLICT (uuid) DO NOTHING",
                    )
                    .bind(&item_uuid)
                    .bind(&tid)
                    .bind(&ev.entity_uuid)
                    .bind(str_field(it, "sale_item_uuid"))
                    .bind(str_field(it, "product_uuid"))
                    .bind(str_field(it, "product_name_snapshot"))
                    .bind(it.get("qty_returned").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("unit_refund_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(it.get("line_refund_total").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .execute(&mut **tx)
                    .await?;
                }
            }
            Ok(true)
        }
        "shop_credit_payments" => {
            let payment_no = str_field(p, "payment_no");
            reconcile_natural_key(tx, "shop_credit_payments", "payment_no", &tid, payment_no, &ev.entity_uuid).await?;
            sqlx::query(
                "INSERT INTO shop_credit_payments (
                    uuid, tenant_id, origin_device_id, payment_no, member_uuid, member_name_snapshot,
                    payment_date, payment_method, transfer_ref, amount, balance_before, balance_after,
                    note, recorded_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (uuid) DO NOTHING",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(payment_no)
            .bind(str_field(p, "member_uuid"))
            .bind(str_field(p, "member_name_snapshot"))
            .bind(str_field(p, "payment_date"))
            .bind(str_field(p, "payment_method"))
            .bind(str_field(p, "transfer_ref"))
            .bind(p.get("amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("balance_before").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("balance_after").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(str_field(p, "note"))
            .bind(str_field(p, "recorded_by"))
            .bind(parse_ts(p, "created_at"))
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_dividend_periods" => {
            let period_code = str_field(p, "period_code");
            reconcile_natural_key(tx, "shop_dividend_periods", "period_code", &tid, period_code, &ev.entity_uuid).await?;
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_dividend_periods (
                    uuid, tenant_id, origin_device_id, version, period_code, fiscal_year_be,
                    start_date, end_date, share_dividend_rate_pct, patronage_refund_rate_pct,
                    total_share_capital, total_eligible_purchases, total_share_dividend,
                    total_patronage_refund, grand_total_payout, status, approved_by, approved_at,
                    note, created_by, created_at, updated_at
                 ) VALUES (
                    $1,$2,$3,1,$4,$5,
                    $6,$7,$8,$9,
                    $10,$11,$12,
                    $13,$14,$15,$16,$17,
                    $18,$19,$20,$21
                 )
                 ON CONFLICT (uuid) DO UPDATE SET
                    start_date = EXCLUDED.start_date,
                    end_date = EXCLUDED.end_date,
                    share_dividend_rate_pct = EXCLUDED.share_dividend_rate_pct,
                    patronage_refund_rate_pct = EXCLUDED.patronage_refund_rate_pct,
                    total_share_capital = EXCLUDED.total_share_capital,
                    total_eligible_purchases = EXCLUDED.total_eligible_purchases,
                    total_share_dividend = EXCLUDED.total_share_dividend,
                    total_patronage_refund = EXCLUDED.total_patronage_refund,
                    grand_total_payout = EXCLUDED.grand_total_payout,
                    status = EXCLUDED.status,
                    approved_by = EXCLUDED.approved_by,
                    approved_at = EXCLUDED.approved_at,
                    note = EXCLUDED.note,
                    version = shop_dividend_periods.version + 1,
                    updated_at = EXCLUDED.updated_at",
            )
            .bind(&ev.entity_uuid)
            .bind(&tid)
            .bind(origin_device_id)
            .bind(period_code)
            .bind(p.get("fiscal_year_be").and_then(|v| v.as_i64()).unwrap_or(0))
            .bind(str_field(p, "start_date"))
            .bind(str_field(p, "end_date"))
            .bind(p.get("share_dividend_rate_pct").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("patronage_refund_rate_pct").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_share_capital").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_eligible_purchases").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_share_dividend").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("total_patronage_refund").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("grand_total_payout").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("status").and_then(|v| v.as_str()).unwrap_or("draft"))
            .bind(opt_str_field(p, "approved_by"))
            .bind(opt_str_field(p, "approved_at"))
            .bind(str_field(p, "note"))
            .bind(str_field(p, "created_by"))
            .bind(parse_ts(p, "created_at"))
            .bind(ts)
            .execute(&mut **tx)
            .await?;

            if let Some(payouts) = p.get("payouts").and_then(|v| v.as_array()) {
                for po in payouts {
                    let po_uuid = po
                        .get("uuid")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string)
                        .unwrap_or_else(|| Uuid::now_v7().to_string());
                    sqlx::query(
                        "INSERT INTO shop_dividend_payouts (
                            uuid, tenant_id, version, period_uuid, member_uuid,
                            member_code_snapshot, member_name_snapshot, share_units_snapshot,
                            share_capital_snapshot, eligible_purchase_amount, share_dividend_amount,
                            patronage_refund_amount, total_payout, status, paid_at, paid_by,
                            payout_method, updated_at
                         ) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                         ON CONFLICT (uuid) DO UPDATE SET
                            share_units_snapshot = EXCLUDED.share_units_snapshot,
                            share_capital_snapshot = EXCLUDED.share_capital_snapshot,
                            eligible_purchase_amount = EXCLUDED.eligible_purchase_amount,
                            share_dividend_amount = EXCLUDED.share_dividend_amount,
                            patronage_refund_amount = EXCLUDED.patronage_refund_amount,
                            total_payout = EXCLUDED.total_payout,
                            status = EXCLUDED.status,
                            paid_at = EXCLUDED.paid_at,
                            paid_by = EXCLUDED.paid_by,
                            payout_method = EXCLUDED.payout_method,
                            version = shop_dividend_payouts.version + 1,
                            updated_at = EXCLUDED.updated_at",
                    )
                    .bind(&po_uuid)
                    .bind(&tid)
                    .bind(&ev.entity_uuid)
                    .bind(str_field(po, "member_uuid"))
                    .bind(str_field(po, "member_code_snapshot"))
                    .bind(str_field(po, "member_name_snapshot"))
                    .bind(po.get("share_units_snapshot").and_then(|v| v.as_i64()).unwrap_or(0))
                    .bind(po.get("share_capital_snapshot").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(po.get("eligible_purchase_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(po.get("share_dividend_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(po.get("patronage_refund_amount").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(po.get("total_payout").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .bind(po.get("status").and_then(|v| v.as_str()).unwrap_or("unpaid"))
                    .bind(opt_str_field(po, "paid_at"))
                    .bind(opt_str_field(po, "paid_by"))
                    .bind(opt_str_field(po, "payout_method"))
                    .bind(parse_ts(po, "updated_at"))
                    .execute(&mut **tx)
                    .await?;
                }
            }
            Ok(true)
        }
        _ => Ok(true),
    }
}
