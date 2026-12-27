use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
use village_core::shop::{calculate_sale_totals, round2, round3, CouponRuleInput, SaleLineInput};
use village_core::sync_rules::validate_shop_sale_transition;

use crate::error::{ApiError, ApiResult};
use crate::middleware::auth::AuthContext;
use crate::routes::shop::coupons::{count_member_coupon_uses_tx, load_coupon_by_code_tx};
use crate::routes::shop::next_shop_running_code;
use crate::routes::shop::settings::fetch_settings_tx;
use crate::services::cloud_write::{emit_sync_event, write_audit_log};
use crate::state::ServerState;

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

#[derive(Debug, Deserialize)]
pub struct ListSalesQuery {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct VoidSaleInput {
    pub reason: String,
}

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

#[derive(Debug, Deserialize)]
pub struct CreditPaymentsQuery {
    pub member_id: Option<i64>,
}

fn map_sale_row(r: &sqlx::postgres::PgRow) -> ShopSaleDto {
    let created_at: DateTime<Utc> = r.get("created_at");
    ShopSaleDto {
        id: r.get("id"),
        uuid: r.get("uuid"),
        receipt_no: r.get("receipt_no"),
        sale_date: r.get("sale_date"),
        member_id: r.get("member_id"),
        member_code_snapshot: r.get("member_code_snapshot"),
        member_name_snapshot: r.get("member_name_snapshot"),
        subtotal: r.get("subtotal"),
        item_discount_total: r.get("item_discount_total"),
        bill_discount_type: r.get("bill_discount_type"),
        bill_discount_value: r.get("bill_discount_value"),
        bill_discount_amount: r.get("bill_discount_amount"),
        coupon_id: r.get("coupon_id"),
        coupon_code_snapshot: r.get("coupon_code_snapshot"),
        coupon_discount_amount: r.get("coupon_discount_amount"),
        total_amount: r.get("total_amount"),
        total_cost: r.get("total_cost"),
        returned_amount: r.get("returned_amount"),
        payment_method: r.get("payment_method"),
        payment_status: r.get("payment_status"),
        paid_amount: r.get("paid_amount"),
        change_amount: r.get("change_amount"),
        transfer_ref: r.get("transfer_ref"),
        status: r.get("status"),
        void_reason: r.get("void_reason"),
        voided_at: r.get("voided_at"),
        voided_by: r.get("voided_by"),
        cashier_username: r.get("cashier_username"),
        note: r.get("note"),
        created_at: created_at.to_rfc3339(),
        items: vec![],
    }
}

fn map_sale_item_row(r: &sqlx::postgres::PgRow) -> ShopSaleItemDto {
    ShopSaleItemDto {
        id: r.get("id"),
        product_id: r.get("product_id"),
        product_sku_snapshot: r.get("product_sku_snapshot"),
        product_name_snapshot: r.get("product_name_snapshot"),
        sale_mode_snapshot: r.get("sale_mode_snapshot"),
        unit_name_snapshot: r.get("unit_name_snapshot"),
        qty: r.get("qty"),
        unit_price: r.get("unit_price"),
        unit_cost_snapshot: r.get("unit_cost_snapshot"),
        discount_type: r.get("discount_type"),
        discount_value: r.get("discount_value"),
        discount_amount: r.get("discount_amount"),
        line_total: r.get("line_total"),
        returned_qty: r.get("returned_qty"),
    }
}

async fn load_sale_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    tenant_id_str: &str,
    sale_id: i64,
) -> ApiResult<(ShopSaleDto, Option<String>, Option<String>)> {
    let row = sqlx::query(
        "SELECT s.id, s.uuid, s.receipt_no, s.sale_date,
                m.id AS member_id, s.member_uuid, s.member_code_snapshot, s.member_name_snapshot,
                s.subtotal, s.item_discount_total, s.bill_discount_type, s.bill_discount_value, s.bill_discount_amount,
                c.id AS coupon_id, s.coupon_uuid, s.coupon_code_snapshot, s.coupon_discount_amount,
                s.total_amount, s.total_cost, s.returned_amount,
                s.payment_method, s.payment_status, s.paid_amount, s.change_amount, s.transfer_ref,
                s.status, s.void_reason, s.voided_at, s.voided_by, s.cashier_username, s.note, s.created_at
         FROM shop_sales s
         LEFT JOIN shop_members m ON m.uuid = s.member_uuid AND m.tenant_id = s.tenant_id
         LEFT JOIN shop_coupons c ON c.uuid = s.coupon_uuid AND c.tenant_id = s.tenant_id
         WHERE s.id = $1 AND s.tenant_id = $2",
    )
    .bind(sale_id)
    .bind(tenant_id_str)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบบิลขายที่ระบุ"))?;

    let member_uuid: Option<String> = row.get("member_uuid");
    let coupon_uuid: Option<String> = row.get("coupon_uuid");
    let mut sale = map_sale_row(&row);

    let item_rows = sqlx::query(
        "SELECT si.id, COALESCE(p.id, 0) AS product_id, si.product_sku_snapshot, si.product_name_snapshot,
                si.sale_mode_snapshot, si.unit_name_snapshot, si.qty, si.unit_price, si.unit_cost_snapshot,
                si.discount_type, si.discount_value, si.discount_amount, si.line_total, si.returned_qty
         FROM shop_sale_items si
         LEFT JOIN shop_products p ON p.uuid = si.product_uuid AND p.tenant_id = si.tenant_id
         WHERE si.sale_uuid = $1 AND si.tenant_id = $2
         ORDER BY si.id ASC",
    )
    .bind(&sale.uuid)
    .bind(tenant_id_str)
    .fetch_all(&mut **tx)
    .await?;
    sale.items = item_rows.iter().map(map_sale_item_row).collect();

    Ok((sale, member_uuid, coupon_uuid))
}

pub async fn checkout_sale(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CheckoutSaleInput>,
) -> ApiResult<Json<ShopSaleDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.pos")?;

    if input.items.is_empty() {
        return Err(ApiError::bad_request("กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ"));
    }
    if !["cash", "transfer", "credit"].contains(&input.payment_method.as_str()) {
        return Err(ApiError::bad_request("ช่องทางชำระเงินไม่ถูกต้อง"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let mut tx = state.pool.begin().await?;
    let (_, settings) = fetch_settings_tx(&mut tx, &tid).await?;

    struct ProdSnap {
        id: i64,
        uuid: String,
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
        let row = sqlx::query(
            "SELECT id, uuid, sku, name, sale_mode, unit_name, sale_price, cost_price, stock_qty, is_active
             FROM shop_products WHERE id = $1 AND tenant_id = $2",
        )
        .bind(it.product_id)
        .bind(&tid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found(format!("ไม่พบสินค้ารหัส {}", it.product_id)))?;

        let is_active: bool = row.get("is_active");
        let snap = ProdSnap {
            id: row.get("id"),
            uuid: row.get("uuid"),
            sku: row.get("sku"),
            name: row.get("name"),
            sale_mode: row.get("sale_mode"),
            unit_name: row.get("unit_name"),
            sale_price: row.get("sale_price"),
            cost_price: row.get("cost_price"),
            stock_qty: row.get("stock_qty"),
        };
        if !is_active {
            return Err(ApiError::bad_request(format!(
                "สินค้า '{}' ถูกปิดใช้งานแล้ว",
                snap.name
            )));
        }
        if !settings.allow_negative_stock && round3(snap.stock_qty - it.qty) < 0.0 {
            return Err(ApiError::bad_request(format!(
                "สต็อกสินค้า '{}' ไม่เพียงพอ (คงเหลือ {} {})",
                snap.name, snap.stock_qty, snap.unit_name
            )));
        }
        core_lines.push(SaleLineInput {
            product_id: snap.id,
            qty: it.qty,
            unit_price: snap.sale_price,
            unit_cost: snap.cost_price,
            discount_type: it.discount_type.clone(),
            discount_value: it.discount_value,
        });
        snaps.push(snap);
    }

    // Member snapshot
    struct MemberSnap {
        id: i64,
        uuid: String,
        member_code: String,
        full_name: String,
        credit_limit: f64,
        credit_balance: f64,
        status: String,
    }
    let member_snap: Option<MemberSnap> = if let Some(mid) = input.member_id {
        let row = sqlx::query(
            "SELECT id, uuid, member_code, full_name, credit_limit, credit_balance, status
             FROM shop_members WHERE id = $1 AND tenant_id = $2",
        )
        .bind(mid)
        .bind(&tid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::not_found("ไม่พบสมาชิกร้านค้าที่เลือก"))?;
        Some(MemberSnap {
            id: row.get("id"),
            uuid: row.get("uuid"),
            member_code: row.get("member_code"),
            full_name: row.get("full_name"),
            credit_limit: row.get("credit_limit"),
            credit_balance: row.get("credit_balance"),
            status: row.get("status"),
        })
    } else {
        None
    };

    // Optional coupon lookup
    let coupon_opt = match input.coupon_code.as_deref().map(str::trim) {
        Some(code) if !code.is_empty() => Some(load_coupon_by_code_tx(&mut tx, &tid, code).await?),
        _ => None,
    };
    let coupon_rule = if let Some(ref c) = coupon_opt {
        let used_by_member = count_member_coupon_uses_tx(
            &mut tx,
            &tid,
            &c.uuid,
            member_snap.as_ref().map(|m| m.uuid.as_str()),
        )
        .await;
        Some(CouponRuleInput {
            discount_type: c.discount_type.clone(),
            discount_value: c.discount_value,
            max_discount_amount: c.max_discount_amount,
            min_purchase: c.min_purchase,
            start_date: c.start_date.clone(),
            end_date: c.end_date.clone(),
            max_uses: c.max_uses,
            used_count: c.used_count,
            max_uses_per_member: c.max_uses_per_member,
            member_used_count: used_by_member,
            stackable: c.stackable,
            is_active: c.is_active,
        })
    } else {
        None
    };

    let totals = calculate_sale_totals(
        &core_lines,
        &input.bill_discount_type,
        input.bill_discount_value,
        coupon_rule.as_ref(),
        &today,
        member_snap.is_some(),
    )?;

    let (payment_status, paid_amount, change_amount) = match input.payment_method.as_str() {
        "cash" => {
            let paid = round2(input.paid_amount);
            if paid < totals.total_amount {
                return Err(ApiError::bad_request(format!(
                    "รับเงินสดไม่ครบ (ยอดต้องชำระ {:.2} บาท)",
                    totals.total_amount
                )));
            }
            ("paid".to_string(), paid, round2(paid - totals.total_amount))
        }
        "transfer" => ("paid".to_string(), totals.total_amount, 0.0),
        "credit" => {
            let Some(ref m) = member_snap else {
                return Err(ApiError::bad_request(
                    "การขายเงินเชื่อต้องเลือกสมาชิกร้านค้าก่อนเสมอ",
                ));
            };
            if m.status != "active" {
                return Err(ApiError::bad_request(
                    "สมาชิกท่านนี้ไม่อยู่ในสถานะใช้งานปกติ ไม่สามารถซื้อเงินเชื่อได้",
                ));
            }
            if m.credit_limit > 0.0 && round2(m.credit_balance + totals.total_amount) > m.credit_limit
            {
                return Err(ApiError::bad_request(format!(
                    "เกินวงเงินเชื่อสมาชิก (คงค้าง {:.2} / วงเงิน {:.2} บาท)",
                    m.credit_balance, m.credit_limit
                )));
            }
            ("unpaid".to_string(), 0.0, 0.0)
        }
        _ => unreachable!(),
    };

    let receipt_no =
        next_shop_running_code(&mut tx, &tid, "shop_sales", "receipt_no", "POS", true, 4).await?;
    let sale_uuid = Uuid::now_v7();
    let sale_uuid_str = sale_uuid.to_string();
    let member_uuid = member_snap.as_ref().map(|m| m.uuid.clone());
    let member_code_snap = member_snap.as_ref().map(|m| m.member_code.clone());
    let member_name_snap = member_snap.as_ref().map(|m| m.full_name.clone());
    let coupon_id = coupon_opt.as_ref().map(|c| c.id);
    let coupon_uuid = coupon_opt.as_ref().map(|c| c.uuid.clone());
    let coupon_code_snap = coupon_opt.as_ref().map(|c| c.code.clone());
    let transfer_ref = input.transfer_ref.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();

    let sale_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_sales (
            uuid, tenant_id, origin_device_id, version, receipt_no, sale_date,
            member_uuid, member_code_snapshot, member_name_snapshot,
            subtotal, item_discount_total, bill_discount_type, bill_discount_value, bill_discount_amount,
            coupon_uuid, coupon_code_snapshot, coupon_discount_amount,
            total_amount, total_cost, returned_amount,
            payment_method, payment_status, paid_amount, change_amount, transfer_ref,
            status, cashier_username, note, created_at, updated_at
         ) VALUES (
            $1, $2, 'CLOUD', 1, $3, $4,
            $5, $6, $7,
            $8, $9, $10, $11, $12,
            $13, $14, $15,
            $16, $17, 0,
            $18, $19, $20, $21, $22,
            'completed', $23, $24, $25, $25
         ) RETURNING id",
    )
    .bind(&sale_uuid_str)
    .bind(&tid)
    .bind(&receipt_no)
    .bind(&today)
    .bind(&member_uuid)
    .bind(&member_code_snap)
    .bind(&member_name_snap)
    .bind(totals.subtotal)
    .bind(totals.item_discount_total)
    .bind(&input.bill_discount_type)
    .bind(input.bill_discount_value)
    .bind(totals.bill_discount_amount)
    .bind(&coupon_uuid)
    .bind(&coupon_code_snap)
    .bind(totals.coupon_discount_amount)
    .bind(totals.total_amount)
    .bind(totals.total_cost)
    .bind(&input.payment_method)
    .bind(&payment_status)
    .bind(paid_amount)
    .bind(change_amount)
    .bind(&transfer_ref)
    .bind(&ctx.username)
    .bind(&note)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    let mut item_dtos = Vec::with_capacity(totals.lines.len());
    for (line, snap) in totals.lines.iter().zip(snaps.iter()) {
        let item_uuid = Uuid::now_v7().to_string();
        let item_id: i64 = sqlx::query_scalar(
            "INSERT INTO shop_sale_items (
                uuid, tenant_id, sale_uuid, product_uuid, product_sku_snapshot, product_name_snapshot,
                sale_mode_snapshot, unit_name_snapshot, qty, unit_price, unit_cost_snapshot,
                discount_type, discount_value, discount_amount, line_total, returned_qty
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 0)
             RETURNING id",
        )
        .bind(&item_uuid)
        .bind(&tid)
        .bind(&sale_uuid_str)
        .bind(&snap.uuid)
        .bind(&snap.sku)
        .bind(&snap.name)
        .bind(&snap.sale_mode)
        .bind(&snap.unit_name)
        .bind(line.qty)
        .bind(line.unit_price)
        .bind(line.unit_cost)
        .bind(&line.discount_type)
        .bind(line.discount_value)
        .bind(line.discount_amount)
        .bind(line.line_total)
        .fetch_one(&mut *tx)
        .await?;

        let new_stock = round3(snap.stock_qty - line.qty);
        sqlx::query(
            "UPDATE shop_products
             SET stock_qty = $1, last_sold_at = $2, version = version + 1, updated_at = $3
             WHERE id = $4 AND tenant_id = $5",
        )
        .bind(new_stock)
        .bind(&today)
        .bind(now)
        .bind(snap.id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO shop_stock_movements (
                uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
                movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
                note, recorded_by, created_at
             ) VALUES ($1, $2, 'CLOUD', $3, $4, 'sale', $5, $6, $7, 'sale', $8, '', $9, $10)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tid)
        .bind(&snap.uuid)
        .bind(&snap.name)
        .bind(-line.qty)
        .bind(new_stock)
        .bind(line.unit_cost)
        .bind(&receipt_no)
        .bind(&ctx.username)
        .bind(now)
        .execute(&mut *tx)
        .await?;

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
        sqlx::query(
            "INSERT INTO shop_coupon_redemptions (
                uuid, tenant_id, coupon_uuid, sale_uuid, member_uuid, discount_amount, status, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, 'applied', $7)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tid)
        .bind(&c.uuid)
        .bind(&sale_uuid_str)
        .bind(&member_uuid)
        .bind(totals.coupon_discount_amount)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE shop_coupons SET used_count = used_count + 1, version = version + 1, updated_at = $1
             WHERE id = $2 AND tenant_id = $3",
        )
        .bind(now)
        .bind(c.id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    }

    if input.payment_method == "credit" {
        if let Some(ref m) = member_snap {
            let new_bal = round2(m.credit_balance + totals.total_amount);
            sqlx::query(
                "UPDATE shop_members SET credit_balance = $1, version = version + 1, updated_at = $2
                 WHERE id = $3 AND tenant_id = $4",
            )
            .bind(new_bal)
            .bind(now)
            .bind(m.id)
            .bind(&tid)
            .execute(&mut *tx)
            .await?;
        }
    }

    let dto = ShopSaleDto {
        id: sale_id,
        uuid: sale_uuid_str,
        receipt_no,
        sale_date: today,
        member_id: member_snap.as_ref().map(|m| m.id),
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
        cashier_username: ctx.username.clone(),
        note,
        created_at: now.to_rfc3339(),
        items: item_dtos,
    };

    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "POS_SALE",
        "shop_sales",
        &sale_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_sales", sale_uuid, "insert", &dto_val).await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn list_sales(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ListSalesQuery>,
) -> ApiResult<Json<Vec<ShopSaleDto>>> {
    ctx.require_permission("shop.sales.view")?;
    let tid = ctx.tenant_id.to_string();
    let sd = q
        .start_date
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "2000-01-01".into());
    let ed = q
        .end_date
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "2999-12-31".into());

    let sale_rows = sqlx::query(
        "SELECT s.id, s.uuid, s.receipt_no, s.sale_date,
                m.id AS member_id, s.member_code_snapshot, s.member_name_snapshot,
                s.subtotal, s.item_discount_total, s.bill_discount_type, s.bill_discount_value, s.bill_discount_amount,
                c.id AS coupon_id, s.coupon_code_snapshot, s.coupon_discount_amount,
                s.total_amount, s.total_cost, s.returned_amount,
                s.payment_method, s.payment_status, s.paid_amount, s.change_amount, s.transfer_ref,
                s.status, s.void_reason, s.voided_at, s.voided_by, s.cashier_username, s.note, s.created_at
         FROM shop_sales s
         LEFT JOIN shop_members m ON m.uuid = s.member_uuid AND m.tenant_id = s.tenant_id
         LEFT JOIN shop_coupons c ON c.uuid = s.coupon_uuid AND c.tenant_id = s.tenant_id
         WHERE s.tenant_id = $1 AND s.sale_date BETWEEN $2 AND $3
         ORDER BY s.id DESC LIMIT 500",
    )
    .bind(&tid)
    .bind(&sd)
    .bind(&ed)
    .fetch_all(&state.pool)
    .await?;

    let mut sales: Vec<ShopSaleDto> = sale_rows.iter().map(map_sale_row).collect();
    if !sales.is_empty() {
        let sale_uuids: Vec<String> = sales.iter().map(|s| s.uuid.clone()).collect();
        let item_rows = sqlx::query(
            "SELECT si.sale_uuid, si.id, COALESCE(p.id, 0) AS product_id,
                    si.product_sku_snapshot, si.product_name_snapshot,
                    si.sale_mode_snapshot, si.unit_name_snapshot, si.qty, si.unit_price, si.unit_cost_snapshot,
                    si.discount_type, si.discount_value, si.discount_amount, si.line_total, si.returned_qty
             FROM shop_sale_items si
             LEFT JOIN shop_products p ON p.uuid = si.product_uuid AND p.tenant_id = si.tenant_id
             WHERE si.tenant_id = $1 AND si.sale_uuid = ANY($2)
             ORDER BY si.id ASC",
        )
        .bind(&tid)
        .bind(&sale_uuids)
        .fetch_all(&state.pool)
        .await?;

        let mut items_map: HashMap<String, Vec<ShopSaleItemDto>> =
            HashMap::with_capacity(sales.len());
        for r in &item_rows {
            let su: String = r.get("sale_uuid");
            items_map.entry(su).or_default().push(map_sale_item_row(r));
        }
        for s in &mut sales {
            if let Some(list) = items_map.remove(&s.uuid) {
                s.items = list;
            }
        }
    }

    Ok(Json(sales))
}

pub async fn void_sale(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Path(sale_id): Path<i64>,
    Json(input): Json<VoidSaleInput>,
) -> ApiResult<Json<ShopSaleDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.sales.void")?;
    let clean_reason = input.reason.trim().to_string();
    if clean_reason.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุเหตุผลการยกเลิกบิลขาย"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let mut tx = state.pool.begin().await?;

    let (before, member_uuid, coupon_uuid) = load_sale_by_id_tx(&mut tx, &tid, sale_id).await?;
    validate_shop_sale_transition(&before.status, "voided")?;
    if before.returned_amount > 0.0 {
        return Err(ApiError::bad_request(
            "ไม่สามารถยกเลิกทั้งบิลได้เนื่องจากมีการคืนสินค้าบางส่วนไปแล้ว",
        ));
    }
    if before.payment_method == "credit" && before.payment_status != "unpaid" {
        return Err(ApiError::bad_request(
            "ไม่สามารถยกเลิกบิลเงินเชื่อที่รับชำระหนี้ไปแล้วได้",
        ));
    }

    for item in &before.items {
        let row = sqlx::query(
            "SELECT uuid, stock_qty FROM shop_products WHERE id = $1 AND tenant_id = $2",
        )
        .bind(item.product_id)
        .bind(&tid)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(r) = row {
            let prod_uuid: String = r.get("uuid");
            let cur_qty: f64 = r.get("stock_qty");
            let new_qty = round3(cur_qty + item.qty);
            sqlx::query(
                "UPDATE shop_products SET stock_qty = $1, version = version + 1, updated_at = $2
                 WHERE id = $3 AND tenant_id = $4",
            )
            .bind(new_qty)
            .bind(now)
            .bind(item.product_id)
            .bind(&tid)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO shop_stock_movements (
                    uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
                    movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
                    note, recorded_by, created_at
                 ) VALUES ($1, $2, 'CLOUD', $3, $4, 'void_reversal', $5, $6, $7, 'void', $8, $9, $10, $11)",
            )
            .bind(Uuid::now_v7().to_string())
            .bind(&tid)
            .bind(&prod_uuid)
            .bind(&item.product_name_snapshot)
            .bind(item.qty)
            .bind(new_qty)
            .bind(item.unit_cost_snapshot)
            .bind(&before.receipt_no)
            .bind(&clean_reason)
            .bind(&ctx.username)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
    }

    if let Some(ref cu) = coupon_uuid {
        sqlx::query(
            "UPDATE shop_coupon_redemptions SET status = 'reversed'
             WHERE tenant_id = $1 AND sale_uuid = $2 AND status = 'applied'",
        )
        .bind(&tid)
        .bind(&before.uuid)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE shop_coupons SET used_count = GREATEST(0, used_count - 1), version = version + 1, updated_at = $1
             WHERE uuid = $2 AND tenant_id = $3",
        )
        .bind(now)
        .bind(cu)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;
    }

    if before.payment_method == "credit" {
        if let Some(ref mu) = member_uuid {
            sqlx::query(
                "UPDATE shop_members
                 SET credit_balance = GREATEST(0, ROUND((credit_balance - $1)::numeric, 2)::double precision),
                     version = version + 1, updated_at = $2
                 WHERE uuid = $3 AND tenant_id = $4",
            )
            .bind(before.total_amount)
            .bind(now)
            .bind(mu)
            .bind(&tid)
            .execute(&mut *tx)
            .await?;
        }
    }

    sqlx::query(
        "UPDATE shop_sales
         SET status = 'voided', void_reason = $1, voided_at = $2, voided_by = $3,
             version = version + 1, updated_at = $4
         WHERE id = $5 AND tenant_id = $6",
    )
    .bind(&clean_reason)
    .bind(&now_iso)
    .bind(&ctx.username)
    .bind(now)
    .bind(sale_id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let (after, _, _) = load_sale_by_id_tx(&mut tx, &tid, sale_id).await?;
    let before_val = serde_json::to_value(&before).unwrap_or_default();
    let after_val = serde_json::to_value(&after).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "VOID",
        "shop_sales",
        &sale_id.to_string(),
        Some(&before_val),
        Some(&after_val),
    )
    .await?;
    if let Ok(u) = Uuid::parse_str(&after.uuid) {
        let seq = emit_sync_event(&mut tx, ctx.tenant_id, "shop_sales", u, "upsert", &after_val).await?;
        tx.commit().await?;
        state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());
    } else {
        tx.commit().await?;
    }

    Ok(Json(after))
}

pub async fn create_sale_return(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CreateSaleReturnInput>,
) -> ApiResult<Json<ShopSaleReturnDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.sales.void")?;

    let reason = input.reason.trim().to_string();
    if reason.is_empty() {
        return Err(ApiError::bad_request("กรุณาระบุเหตุผลการคืนสินค้า"));
    }
    if input.items.is_empty() {
        return Err(ApiError::bad_request("กรุณาเลือกรายการสินค้าที่ต้องการคืน"));
    }
    if !["cash", "transfer", "credit_deduct"].contains(&input.refund_method.as_str()) {
        return Err(ApiError::bad_request("วิธีคืนเงินไม่ถูกต้อง"));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut tx = state.pool.begin().await?;

    let (sale, member_uuid, _) = load_sale_by_id_tx(&mut tx, &tid, input.sale_id).await?;
    if sale.status == "voided" {
        return Err(ApiError::bad_request(
            "บิลนี้ถูกยกเลิกไปแล้ว ไม่สามารถคืนสินค้าได้",
        ));
    }
    if input.refund_method == "credit_deduct" && sale.member_id.is_none() {
        return Err(ApiError::bad_request(
            "การหักหนี้เงินเชื่อใช้ได้เฉพาะบิลของสมาชิกเท่านั้น",
        ));
    }

    let return_no = next_shop_running_code(
        &mut tx,
        &tid,
        "shop_sale_returns",
        "return_no",
        "RET",
        true,
        4,
    )
    .await?;
    let return_uuid = Uuid::now_v7();
    let return_uuid_str = return_uuid.to_string();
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
            .ok_or_else(|| ApiError::not_found("ไม่พบรายการสินค้าในบิลนี้"))?;
        let remaining = round3(item.qty - item.returned_qty);
        let qty = round3(req.qty);
        if qty > remaining {
            return Err(ApiError::bad_request(format!(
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
        return Err(ApiError::bad_request(
            "กรุณาระบุจำนวนสินค้าที่จะคืนอย่างน้อย 1 รายการ",
        ));
    }

    let return_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_sale_returns (
            uuid, tenant_id, origin_device_id, return_no, sale_uuid, receipt_no_snapshot,
            member_uuid, return_date, reason, refund_method, total_refund_amount, recorded_by, created_at
         ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id",
    )
    .bind(&return_uuid_str)
    .bind(&tid)
    .bind(&return_no)
    .bind(&sale.uuid)
    .bind(&sale.receipt_no)
    .bind(&member_uuid)
    .bind(&today)
    .bind(&reason)
    .bind(&input.refund_method)
    .bind(total_refund)
    .bind(&ctx.username)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    for (item, qty, unit_net, line_refund) in staged {
        let item_row = sqlx::query(
            "SELECT uuid, product_uuid FROM shop_sale_items WHERE id = $1 AND tenant_id = $2",
        )
        .bind(item.id)
        .bind(&tid)
        .fetch_one(&mut *tx)
        .await?;
        let sale_item_uuid: String = item_row.get("uuid");
        let prod_uuid: String = item_row.get("product_uuid");

        sqlx::query(
            "INSERT INTO shop_sale_return_items (
                uuid, tenant_id, return_uuid, sale_item_uuid, product_uuid, product_name_snapshot,
                qty_returned, unit_refund_amount, line_refund_total
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tid)
        .bind(&return_uuid_str)
        .bind(&sale_item_uuid)
        .bind(&prod_uuid)
        .bind(&item.product_name_snapshot)
        .bind(qty)
        .bind(unit_net)
        .bind(line_refund)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE shop_sale_items
             SET returned_qty = ROUND((returned_qty + $1)::numeric, 3)::double precision
             WHERE id = $2 AND tenant_id = $3",
        )
        .bind(qty)
        .bind(item.id)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;

        let cur_qty: f64 = sqlx::query_scalar(
            "SELECT stock_qty FROM shop_products WHERE uuid = $1 AND tenant_id = $2",
        )
        .bind(&prod_uuid)
        .bind(&tid)
        .fetch_one(&mut *tx)
        .await?;
        let new_qty = round3(cur_qty + qty);

        sqlx::query(
            "UPDATE shop_products SET stock_qty = $1, version = version + 1, updated_at = $2
             WHERE uuid = $3 AND tenant_id = $4",
        )
        .bind(new_qty)
        .bind(now)
        .bind(&prod_uuid)
        .bind(&tid)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO shop_stock_movements (
                uuid, tenant_id, origin_device_id, product_uuid, product_name_snapshot,
                movement_type, qty_change, qty_after, unit_cost, ref_type, ref_id,
                note, recorded_by, created_at
             ) VALUES ($1, $2, 'CLOUD', $3, $4, 'return_in', $5, $6, $7, 'return', $8, $9, $10, $11)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(&tid)
        .bind(&prod_uuid)
        .bind(&item.product_name_snapshot)
        .bind(qty)
        .bind(new_qty)
        .bind(item.unit_cost_snapshot)
        .bind(&return_no)
        .bind(&reason)
        .bind(&ctx.username)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "UPDATE shop_sales
         SET returned_amount = ROUND((returned_amount + $1)::numeric, 2)::double precision,
             version = version + 1, updated_at = $2
         WHERE id = $3 AND tenant_id = $4",
    )
    .bind(total_refund)
    .bind(now)
    .bind(sale.id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    if input.refund_method == "credit_deduct" {
        if let Some(ref mu) = member_uuid {
            sqlx::query(
                "UPDATE shop_members
                 SET credit_balance = GREATEST(0, ROUND((credit_balance - $1)::numeric, 2)::double precision),
                     version = version + 1, updated_at = $2
                 WHERE uuid = $3 AND tenant_id = $4",
            )
            .bind(total_refund)
            .bind(now)
            .bind(mu)
            .bind(&tid)
            .execute(&mut *tx)
            .await?;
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
        recorded_by: ctx.username.clone(),
        created_at: now.to_rfc3339(),
    };
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "PARTIAL_RETURN",
        "shop_sale_returns",
        &return_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "shop_sale_returns",
        return_uuid,
        "insert",
        &dto_val,
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn list_sale_returns(
    State(state): State<ServerState>,
    ctx: AuthContext,
) -> ApiResult<Json<Vec<ShopSaleReturnDto>>> {
    ctx.require_permission("shop.sales.view")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT sr.id, sr.return_no, COALESCE(s.id, 0) AS sale_id, sr.receipt_no_snapshot,
                m.id AS member_id, sr.return_date, sr.reason, sr.refund_method,
                sr.total_refund_amount, sr.recorded_by, sr.created_at
         FROM shop_sale_returns sr
         LEFT JOIN shop_sales s ON s.uuid = sr.sale_uuid AND s.tenant_id = sr.tenant_id
         LEFT JOIN shop_members m ON m.uuid = sr.member_uuid AND m.tenant_id = sr.tenant_id
         WHERE sr.tenant_id = $1
         ORDER BY sr.id DESC LIMIT 300",
    )
    .bind(&tid)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let c: DateTime<Utc> = r.get("created_at");
            ShopSaleReturnDto {
                id: r.get("id"),
                return_no: r.get("return_no"),
                sale_id: r.get("sale_id"),
                receipt_no_snapshot: r.get("receipt_no_snapshot"),
                member_id: r.get("member_id"),
                return_date: r.get("return_date"),
                reason: r.get("reason"),
                refund_method: r.get("refund_method"),
                total_refund_amount: r.get("total_refund_amount"),
                recorded_by: r.get("recorded_by"),
                created_at: c.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}

pub async fn collect_credit_payment(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Json(input): Json<CollectCreditInput>,
) -> ApiResult<Json<ShopCreditPaymentDto>> {
    ctx.ensure_web_write_allowed(state.config.web_write_enabled)?;
    ctx.require_permission("shop.credit.collect")?;

    if input.amount <= 0.0 {
        return Err(ApiError::bad_request("ยอดรับชำระหนี้ต้องมากกว่า 0 บาท"));
    }
    if input.payment_method != "cash" && input.payment_method != "transfer" {
        return Err(ApiError::bad_request(
            "วิธีรับชำระต้องเป็น cash หรือ transfer",
        ));
    }

    let tid = ctx.tenant_id.to_string();
    let now = Utc::now();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut tx = state.pool.begin().await?;

    let row = sqlx::query(
        "SELECT uuid, full_name, credit_balance FROM shop_members WHERE id = $1 AND tenant_id = $2",
    )
    .bind(input.member_id)
    .bind(&tid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("ไม่พบข้อมูลสมาชิกร้านค้า"))?;

    let member_uuid: String = row.get("uuid");
    let full_name: String = row.get("full_name");
    let bal_before: f64 = row.get("credit_balance");
    let pay = round2(input.amount);
    if pay > bal_before {
        return Err(ApiError::bad_request(format!(
            "ยอดรับชำระ ({pay:.2} บาท) เกินยอดหนี้คงค้าง ({bal_before:.2} บาท)"
        )));
    }
    let bal_after = round2((bal_before - pay).max(0.0));
    let payment_no = next_shop_running_code(
        &mut tx,
        &tid,
        "shop_credit_payments",
        "payment_no",
        "CRD",
        true,
        4,
    )
    .await?;
    let pay_uuid = Uuid::now_v7();
    let transfer_ref = input.transfer_ref.unwrap_or_default().trim().to_string();
    let note = input.note.unwrap_or_default().trim().to_string();

    let pay_id: i64 = sqlx::query_scalar(
        "INSERT INTO shop_credit_payments (
            uuid, tenant_id, origin_device_id, payment_no, member_uuid, member_name_snapshot,
            payment_date, payment_method, transfer_ref, amount, balance_before, balance_after,
            note, recorded_by, created_at
         ) VALUES ($1, $2, 'CLOUD', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id",
    )
    .bind(pay_uuid.to_string())
    .bind(&tid)
    .bind(&payment_no)
    .bind(&member_uuid)
    .bind(&full_name)
    .bind(&today)
    .bind(&input.payment_method)
    .bind(&transfer_ref)
    .bind(pay)
    .bind(bal_before)
    .bind(bal_after)
    .bind(&note)
    .bind(&ctx.username)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE shop_members SET credit_balance = $1, version = version + 1, updated_at = $2
         WHERE id = $3 AND tenant_id = $4",
    )
    .bind(bal_after)
    .bind(now)
    .bind(input.member_id)
    .bind(&tid)
    .execute(&mut *tx)
    .await?;

    let new_status = if bal_after <= 0.0 { "paid" } else { "partial" };
    sqlx::query(
        "UPDATE shop_sales
         SET payment_status = $1, version = version + 1, updated_at = $2
         WHERE tenant_id = $3 AND member_uuid = $4 AND payment_method = 'credit'
           AND status = 'completed' AND payment_status <> 'paid'",
    )
    .bind(new_status)
    .bind(now)
    .bind(&tid)
    .bind(&member_uuid)
    .execute(&mut *tx)
    .await?;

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
        recorded_by: ctx.username.clone(),
        created_at: now.to_rfc3339(),
    };
    let dto_val = serde_json::to_value(&dto).unwrap_or_default();
    write_audit_log(
        &mut tx,
        ctx.tenant_id,
        &ctx.username,
        "CREDIT_PAYMENT",
        "shop_credit_payments",
        &pay_id.to_string(),
        None,
        Some(&dto_val),
    )
    .await?;
    let seq = emit_sync_event(
        &mut tx,
        ctx.tenant_id,
        "shop_credit_payments",
        pay_uuid,
        "insert",
        &dto_val,
    )
    .await?;
    tx.commit().await?;
    state.broadcaster.notify(ctx.tenant_id, seq, "CLOUD".into());

    Ok(Json(dto))
}

pub async fn list_credit_payments(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<CreditPaymentsQuery>,
) -> ApiResult<Json<Vec<ShopCreditPaymentDto>>> {
    ctx.require_permission("shop.members.view")?;
    let tid = ctx.tenant_id.to_string();
    let rows = sqlx::query(
        "SELECT cp.id, cp.payment_no, COALESCE(m.id, 0) AS member_id, cp.member_name_snapshot,
                cp.payment_date, cp.payment_method, cp.transfer_ref, cp.amount,
                cp.balance_before, cp.balance_after, cp.note, cp.recorded_by, cp.created_at
         FROM shop_credit_payments cp
         LEFT JOIN shop_members m ON m.uuid = cp.member_uuid AND m.tenant_id = cp.tenant_id
         WHERE cp.tenant_id = $1
           AND ($2::bigint IS NULL OR m.id = $2)
         ORDER BY cp.id DESC LIMIT 300",
    )
    .bind(&tid)
    .bind(q.member_id)
    .fetch_all(&state.pool)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| {
            let c: DateTime<Utc> = r.get("created_at");
            ShopCreditPaymentDto {
                id: r.get("id"),
                payment_no: r.get("payment_no"),
                member_id: r.get("member_id"),
                member_name_snapshot: r.get("member_name_snapshot"),
                payment_date: r.get("payment_date"),
                payment_method: r.get("payment_method"),
                transfer_ref: r.get("transfer_ref"),
                amount: r.get("amount"),
                balance_before: r.get("balance_before"),
                balance_after: r.get("balance_after"),
                note: r.get("note"),
                recorded_by: r.get("recorded_by"),
                created_at: c.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(list))
}
