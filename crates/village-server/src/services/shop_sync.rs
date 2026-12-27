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

/// Materializes `shop_*` sync events pushed from Desktop stations into PostgreSQL.
pub async fn apply_shop_event_to_pg(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id: Uuid,
    origin_device_id: &str,
    ev: &PushEventInput,
) -> ApiResult<bool> {
    let tid = tenant_id.to_string();
    let p = &ev.payload_json;
    let now = Utc::now();

    match ev.entity_type.as_str() {
        "shop_settings" => {
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_settings (
                    uuid, tenant_id, origin_device_id, version, shop_name, share_price,
                    registration_fee, default_credit_limit, allow_negative_stock, stale_stock_days,
                    receipt_paper_width, auto_print_receipt, silent_print_enabled, printer_name,
                    receipt_copies, receipt_header, receipt_footer, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                 ON CONFLICT (uuid) DO UPDATE SET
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
            .bind(str_field(p, "receipt_paper_width"))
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
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_categories (
                    uuid, tenant_id, origin_device_id, version, code, name, description,
                    is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$8)
                 ON CONFLICT (uuid) DO UPDATE SET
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
            .bind(str_field(p, "code"))
            .bind(str_field(p, "name"))
            .bind(str_field(p, "description"))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_products" => {
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_products (
                    uuid, tenant_id, origin_device_id, version, sku, barcode, name, description,
                    category_uuid, sale_mode, measure_group, base_unit, unit_name,
                    cost_price, sale_price, stock_qty, min_stock, stale_days_override,
                    last_sold_at, is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$20)
                 ON CONFLICT (uuid) DO UPDATE SET
                    barcode = EXCLUDED.barcode,
                    name = EXCLUDED.name,
                    description = EXCLUDED.description,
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
            .bind(str_field(p, "sku"))
            .bind(opt_str_field(p, "barcode"))
            .bind(str_field(p, "name"))
            .bind(str_field(p, "description"))
            .bind(opt_str_field(p, "category_uuid"))
            .bind(str_field(p, "sale_mode"))
            .bind(p.get("measure_group").and_then(|v| v.as_str()).unwrap_or("unit"))
            .bind(p.get("base_unit").and_then(|v| v.as_str()).unwrap_or("unit"))
            .bind(str_field(p, "unit_name"))
            .bind(p.get("cost_price").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("sale_price").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("stock_qty").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("min_stock").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .bind(p.get("stale_days_override").and_then(|v| v.as_i64()))
            .bind(opt_str_field(p, "last_sold_at"))
            .bind(p.get("is_active").and_then(|v| v.as_bool()).unwrap_or(true))
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_members" => {
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_members (
                    uuid, tenant_id, origin_device_id, version, member_code, resident_uuid,
                    full_name, phone, address_note, joined_date, registration_fee_paid,
                    share_units, share_capital, credit_limit, credit_balance, status, note,
                    created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
                 ON CONFLICT (uuid) DO UPDATE SET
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
            .bind(str_field(p, "member_code"))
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
        "shop_coupons" => {
            let ts = parse_ts(p, "updated_at");
            sqlx::query(
                "INSERT INTO shop_coupons (
                    uuid, tenant_id, origin_device_id, version, code, name, batch_name,
                    discount_type, discount_value, max_discount_amount, min_purchase,
                    start_date, end_date, max_uses, max_uses_per_member, used_count,
                    stackable, is_active, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18)
                 ON CONFLICT (uuid) DO UPDATE SET
                    name = EXCLUDED.name,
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
            .bind(str_field(p, "code"))
            .bind(str_field(p, "name"))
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
            .bind(ts)
            .execute(&mut **tx)
            .await?;
            Ok(true)
        }
        "shop_card_templates" | "shop_price_tag_templates" => {
            let table = ev.entity_type.as_str();
            let ts = parse_ts(p, "updated_at");
            let sql = format!(
                "INSERT INTO {table} (
                    uuid, tenant_id, origin_device_id, version, name, description,
                    template_json, print_config_json, is_default, created_at, updated_at
                 ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$9)
                 ON CONFLICT (uuid) DO UPDATE SET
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
                .bind(ts)
                .execute(&mut **tx)
                .await?;
            Ok(true)
        }
        _ => {
            let _ = now;
            Ok(true)
        }
    }
}
