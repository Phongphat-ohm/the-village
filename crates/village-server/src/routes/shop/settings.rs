use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::routes::shop::ensure_shop_settings_row;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopSettingsDto {
    pub shop_name: String,
    pub share_price: f64,
    pub registration_fee: f64,
    pub default_credit_limit: f64,
    pub allow_negative_stock: bool,
    pub stale_stock_days: i64,
    pub receipt_paper_width: String,
    pub auto_print_receipt: bool,
    pub silent_print_enabled: bool,
    pub printer_name: String,
    pub receipt_copies: i64,
    pub receipt_header: String,
    pub receipt_footer: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateShopSettingsInput {
    pub shop_name: String,
    pub share_price: f64,
    pub registration_fee: f64,
    pub default_credit_limit: f64,
    pub allow_negative_stock: bool,
    pub stale_stock_days: i64,
    pub receipt_paper_width: String,
    pub auto_print_receipt: bool,
    pub silent_print_enabled: bool,
    pub printer_name: String,
    pub receipt_copies: i64,
    pub receipt_header: String,
    pub receipt_footer: String,
}

fn map_settings_row(r: &sqlx::postgres::PgRow) -> ShopSettingsDto {
    let updated_at: DateTime<Utc> = r.get("updated_at");
    ShopSettingsDto {
        shop_name: r.get("shop_name"),
        share_price: r.get("share_price"),
        registration_fee: r.get("registration_fee"),
        default_credit_limit: r.get("default_credit_limit"),
        allow_negative_stock: r.get("allow_negative_stock"),
        stale_stock_days: r.get("stale_stock_days"),
        receipt_paper_width: r.get("receipt_paper_width"),
        auto_print_receipt: r.get("auto_print_receipt"),
        silent_print_enabled: r.get("silent_print_enabled"),
        printer_name: r.get("printer_name"),
        receipt_copies: r.get("receipt_copies"),
        receipt_header: r.get("receipt_header"),
        receipt_footer: r.get("receipt_footer"),
        updated_at: updated_at.to_rfc3339(),
    }
}

pub async fn fetch_settings_pool(
    pool: &PgPool,
    tenant_id_str: &str,
) -> ApiResult<Option<ShopSettingsDto>> {
    let row = sqlx::query(
        "SELECT shop_name, share_price, registration_fee, default_credit_limit,
                allow_negative_stock, stale_stock_days, receipt_paper_width,
                auto_print_receipt, silent_print_enabled, printer_name,
                receipt_copies, receipt_header, receipt_footer, updated_at
         FROM shop_settings WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1",
    )
    .bind(tenant_id_str)
    .fetch_optional(pool)
    .await?;
    Ok(row.as_ref().map(map_settings_row))
}

pub async fn fetch_settings_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
) -> ApiResult<(String, ShopSettingsDto)> {
    let row = sqlx::query(
        "SELECT uuid, shop_name, share_price, registration_fee, default_credit_limit,
                allow_negative_stock, stale_stock_days, receipt_paper_width,
                auto_print_receipt, silent_print_enabled, printer_name,
                receipt_copies, receipt_header, receipt_footer, updated_at
         FROM shop_settings WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1",
    )
    .bind(tenant_id_str)
    .fetch_optional(&mut **tx)
    .await?;

    if let Some(r) = row {
        let uuid: String = r.get("uuid");
        return Ok((uuid, map_settings_row(&r)));
    }

    let uuid = Uuid::now_v7().to_string();
    let now = Utc::now();
    sqlx::query(
        "INSERT INTO shop_settings (
            uuid, tenant_id, origin_device_id, version, shop_name, share_price,
            registration_fee, default_credit_limit, allow_negative_stock, stale_stock_days,
            receipt_paper_width, auto_print_receipt, silent_print_enabled, printer_name,
            receipt_copies, receipt_header, receipt_footer, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, 'ร้านค้ากองทุนหมู่บ้าน', 100,
            0, 0, FALSE, 60,
            '80mm', FALSE, FALSE, '',
            1, 'ขอบคุณที่อุดหนุนร้านค้าชุมชน', 'โปรดตรวจสอบสินค้าก่อนออกจากร้าน', $3
         )",
    )
    .bind(&uuid)
    .bind(tenant_id_str)
    .bind(now)
    .execute(&mut **tx)
    .await?;

    let r = sqlx::query(
        "SELECT uuid, shop_name, share_price, registration_fee, default_credit_limit,
                allow_negative_stock, stale_stock_days, receipt_paper_width,
                auto_print_receipt, silent_print_enabled, printer_name,
                receipt_copies, receipt_header, receipt_footer, updated_at
         FROM shop_settings WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1",
    )
    .bind(tenant_id_str)
    .fetch_one(&mut **tx)
    .await?;
    Ok((r.get("uuid"), map_settings_row(&r)))
}

pub async fn get_settings(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<ShopSettingsDto>> {
    let tid = ctx.tenant_id.to_string();
    let settings = ensure_shop_settings_row(&state.pool, &tid).await?;
    Ok(Json(settings))
}

pub async fn update_settings(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<UpdateShopSettingsInput>,
) -> ApiResult<Json<ShopSettingsDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.settings")?;

    if input.shop_name.trim().is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุชื่อร้านค้าหมู่บ้าน"));
    }
    if input.share_price <= 0.0 {
        return Err(ApiError::bad_request("ราคาต่อหุ้นต้องมากกว่า 0 บาท"));
    }
    if input.registration_fee < 0.0 || input.default_credit_limit < 0.0 {
        return Err(ApiError::bad_request(
            "ค่าธรรมเนียมและวงเงินเชื่อต้องไม่ติดลบ",
        ));
    }
    if input.stale_stock_days < 1 {
        return Err(ApiError::bad_request(
            "จำนวนวันสินค้าค้างนานต้องอย่างน้อย 1 วัน",
        ));
    }
    if input.receipt_paper_width != "58mm" && input.receipt_paper_width != "80mm" {
        return Err(ApiError::bad_request(
            "ขนาดกระดาษใบเสร็จต้องเป็น 58mm หรือ 80mm",
        ));
    }
    if !(1..=5).contains(&input.receipt_copies) {
        return Err(ApiError::bad_request(
            "จำนวนสำเนาใบเสร็จต้องอยู่ระหว่าง 1–5 ฉบับ",
        ));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    let (uuid, before) = fetch_settings_tx(&mut tx, &tid).await?;

    sqlx::query(
        "UPDATE shop_settings SET
            shop_name = $1, share_price = $2, registration_fee = $3,
            default_credit_limit = $4, allow_negative_stock = $5, stale_stock_days = $6,
            receipt_paper_width = $7, auto_print_receipt = $8, silent_print_enabled = $9,
            printer_name = $10, receipt_copies = $11, receipt_header = $12,
            receipt_footer = $13, version = version + 1, updated_at = $14
         WHERE tenant_id = $15 AND uuid = $16",
    )
    .bind(input.shop_name.trim())
    .bind(input.share_price)
    .bind(input.registration_fee)
    .bind(input.default_credit_limit)
    .bind(input.allow_negative_stock)
    .bind(input.stale_stock_days)
    .bind(&input.receipt_paper_width)
    .bind(input.auto_print_receipt)
    .bind(input.silent_print_enabled)
    .bind(input.printer_name.trim())
    .bind(input.receipt_copies)
    .bind(input.receipt_header.trim())
    .bind(input.receipt_footer.trim())
    .bind(now)
    .bind(&tid)
    .bind(&uuid)
    .execute(&mut *tx)
    .await?;

    let (_, after) = fetch_settings_tx(&mut tx, &tid).await?;
    let before_val = serde_json::to_value(&before).unwrap_or_default();
    let after_val = serde_json::to_value(&after).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "UPDATE",
        "shop_settings",
        &uuid,
        Some(&before_val),
        Some(&after_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_settings", u, "upsert", &after_val)
            .await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(after))
}
