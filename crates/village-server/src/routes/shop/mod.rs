pub mod coupons;
pub mod dividends;
pub mod members;
pub mod products;
pub mod reports;
pub mod sales;
pub mod settings;

use chrono::{Datelike, Local, Utc};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::error::ApiResult;

/// Generates sequential running codes for shop tables (`tenant_id` is stored as TEXT).
/// When `include_be_year` is true, format is `{prefix}-{year_be}-{seq:0pad_width$}`.
/// Otherwise format is `{prefix}-{seq:0pad_width$}`.
pub async fn next_shop_running_code(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    table: &str,
    column: &str,
    prefix: &str,
    include_be_year: bool,
    pad_width: usize,
) -> ApiResult<String> {
    let full_prefix = if include_be_year {
        let be_year = Local::now().year() + 543;
        format!("{prefix}-{be_year}-")
    } else {
        format!("{prefix}-")
    };
    let sql = format!(
        "SELECT {column} FROM {table} WHERE tenant_id = $1 AND {column} LIKE $2 ORDER BY {column} DESC LIMIT 1"
    );
    let last: Option<String> = sqlx::query_scalar(&sql)
        .bind(tenant_id_str)
        .bind(format!("{full_prefix}%"))
        .fetch_optional(&mut **tx)
        .await?;

    let next_num = last
        .as_deref()
        .and_then(|code| code.strip_prefix(&full_prefix))
        .and_then(|suffix| suffix.parse::<i64>().ok())
        .unwrap_or(0)
        + 1;

    Ok(format!("{full_prefix}{next_num:0pad_width$}"))
}

/// Ensures a default `shop_settings` row exists for the tenant and returns it.
pub async fn ensure_shop_settings_row(
    pool: &sqlx::PgPool,
    tenant_id_str: &str,
) -> ApiResult<settings::ShopSettingsDto> {
    let existing = settings::fetch_settings_pool(pool, tenant_id_str).await?;
    if let Some(s) = existing {
        return Ok(s);
    }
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
    .bind(Uuid::now_v7().to_string())
    .bind(tenant_id_str)
    .bind(now)
    .execute(pool)
    .await?;

    settings::fetch_settings_pool(pool, tenant_id_str)
        .await?
        .ok_or_else(|| crate::error::ApiError::internal("ไม่สามารถสร้างค่าเริ่มต้นร้านค้าได้"))
}
