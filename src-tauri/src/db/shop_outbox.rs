use rusqlite::{params, Transaction};
use serde_json::{json, Value};

use crate::db::outbox::{enqueue_event, is_online};
use crate::error::AppResult;

pub fn enqueue_shop_settings(tx: &Transaction<'_>) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let res: rusqlite::Result<(String, String)> = tx.query_row(
        "SELECT uuid, shop_name, share_price, registration_fee, default_credit_limit,
                allow_negative_stock, stale_stock_days, receipt_paper_width,
                auto_print_receipt, silent_print_enabled, printer_name,
                receipt_copies, receipt_header, receipt_footer, updated_at
         FROM shop_settings WHERE id = 1",
        [],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "shop_name": r.get::<_, String>(1)?,
                "share_price": r.get::<_, f64>(2)?,
                "registration_fee": r.get::<_, f64>(3)?,
                "default_credit_limit": r.get::<_, f64>(4)?,
                "allow_negative_stock": r.get::<_, i64>(5)? != 0,
                "stale_stock_days": r.get::<_, i64>(6)?,
                "receipt_paper_width": r.get::<_, String>(7)?,
                "auto_print_receipt": r.get::<_, i64>(8)? != 0,
                "silent_print_enabled": r.get::<_, i64>(9)? != 0,
                "printer_name": r.get::<_, String>(10)?,
                "receipt_copies": r.get::<_, i64>(11)?,
                "receipt_header": r.get::<_, String>(12)?,
                "receipt_footer": r.get::<_, String>(13)?,
                "updated_at": r.get::<_, String>(14)?,
            });
            Ok((uuid, val.to_string()))
        },
    );
    if let Ok((uuid, payload)) = res {
        enqueue_event(tx, "shop_settings", &uuid, "upsert", &payload)?;
    }
    Ok(())
}

pub fn enqueue_shop_category(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, code, name, description, is_active, created_at, updated_at
         FROM shop_categories WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "description": r.get::<_, String>(3)?,
                "is_active": r.get::<_, i64>(4)? != 0,
                "created_at": r.get::<_, String>(5)?,
                "updated_at": r.get::<_, String>(6)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_categories", &uuid, op, &payload)
}

pub fn enqueue_shop_product(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT p.uuid, p.sku, p.barcode, p.name, p.description, c.uuid,
                p.sale_mode, p.measure_group, p.base_unit, p.unit_name,
                p.cost_price, p.sale_price, p.stock_qty, p.min_stock,
                p.stale_days_override, p.last_sold_at, p.is_active, p.created_at, p.updated_at
         FROM shop_products p
         LEFT JOIN shop_categories c ON c.id = p.category_id
         WHERE p.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "sku": r.get::<_, String>(1)?,
                "barcode": r.get::<_, Option<String>>(2)?,
                "name": r.get::<_, String>(3)?,
                "description": r.get::<_, String>(4)?,
                "category_uuid": r.get::<_, Option<String>>(5)?,
                "sale_mode": r.get::<_, String>(6)?,
                "measure_group": r.get::<_, String>(7)?,
                "base_unit": r.get::<_, String>(8)?,
                "unit_name": r.get::<_, String>(9)?,
                "cost_price": r.get::<_, f64>(10)?,
                "sale_price": r.get::<_, f64>(11)?,
                "stock_qty": r.get::<_, f64>(12)?,
                "min_stock": r.get::<_, f64>(13)?,
                "stale_days_override": r.get::<_, Option<i64>>(14)?,
                "last_sold_at": r.get::<_, Option<String>>(15)?,
                "is_active": r.get::<_, i64>(16)? != 0,
                "created_at": r.get::<_, String>(17)?,
                "updated_at": r.get::<_, String>(18)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_products", &uuid, op, &payload)
}

pub fn enqueue_shop_member(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT m.uuid, m.member_code, r.uuid, m.full_name, m.phone, m.address_note,
                m.joined_date, m.registration_fee_paid, m.share_units, m.share_capital,
                m.credit_limit, m.credit_balance, m.status, m.note, m.created_at, m.updated_at
         FROM shop_members m
         LEFT JOIN residents r ON r.id = m.resident_id
         WHERE m.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "member_code": r.get::<_, String>(1)?,
                "resident_uuid": r.get::<_, Option<String>>(2)?,
                "full_name": r.get::<_, String>(3)?,
                "phone": r.get::<_, String>(4)?,
                "address_note": r.get::<_, String>(5)?,
                "joined_date": r.get::<_, String>(6)?,
                "registration_fee_paid": r.get::<_, f64>(7)?,
                "share_units": r.get::<_, i64>(8)?,
                "share_capital": r.get::<_, f64>(9)?,
                "credit_limit": r.get::<_, f64>(10)?,
                "credit_balance": r.get::<_, f64>(11)?,
                "status": r.get::<_, String>(12)?,
                "note": r.get::<_, String>(13)?,
                "created_at": r.get::<_, String>(14)?,
                "updated_at": r.get::<_, String>(15)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_members", &uuid, op, &payload)
}

pub fn enqueue_shop_share_tx(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT st.uuid, st.tx_no, m.uuid, st.member_name_snapshot, st.tx_type,
                st.units, st.price_per_unit, st.amount, st.tx_date, st.note,
                st.recorded_by, st.created_at
         FROM shop_share_transactions st
         JOIN shop_members m ON m.id = st.member_id
         WHERE st.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "tx_no": r.get::<_, String>(1)?,
                "member_uuid": r.get::<_, String>(2)?,
                "member_name_snapshot": r.get::<_, String>(3)?,
                "tx_type": r.get::<_, String>(4)?,
                "units": r.get::<_, i64>(5)?,
                "price_per_unit": r.get::<_, f64>(6)?,
                "amount": r.get::<_, f64>(7)?,
                "tx_date": r.get::<_, String>(8)?,
                "note": r.get::<_, String>(9)?,
                "recorded_by": r.get::<_, String>(10)?,
                "created_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_share_transactions", &uuid, "insert", &payload)
}

pub fn enqueue_shop_stock_movement(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT sm.uuid, p.uuid, sm.product_name_snapshot, sm.movement_type,
                sm.qty_change, sm.qty_after, sm.unit_cost, sm.ref_type, sm.ref_id,
                sm.note, sm.recorded_by, sm.created_at
         FROM shop_stock_movements sm
         JOIN shop_products p ON p.id = sm.product_id
         WHERE sm.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "product_uuid": r.get::<_, String>(1)?,
                "product_name_snapshot": r.get::<_, String>(2)?,
                "movement_type": r.get::<_, String>(3)?,
                "qty_change": r.get::<_, f64>(4)?,
                "qty_after": r.get::<_, f64>(5)?,
                "unit_cost": r.get::<_, f64>(6)?,
                "ref_type": r.get::<_, String>(7)?,
                "ref_id": r.get::<_, String>(8)?,
                "note": r.get::<_, String>(9)?,
                "recorded_by": r.get::<_, String>(10)?,
                "created_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_stock_movements", &uuid, "insert", &payload)
}

pub fn enqueue_shop_coupon_batch(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, batch_name, prefix, code_pattern, total_generated,
                discount_type, discount_value, min_purchase, start_date, end_date,
                created_by, created_at
         FROM shop_coupon_batches WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "batch_name": r.get::<_, String>(1)?,
                "prefix": r.get::<_, String>(2)?,
                "code_pattern": r.get::<_, String>(3)?,
                "total_generated": r.get::<_, i64>(4)?,
                "discount_type": r.get::<_, String>(5)?,
                "discount_value": r.get::<_, f64>(6)?,
                "min_purchase": r.get::<_, f64>(7)?,
                "start_date": r.get::<_, Option<String>>(8)?,
                "end_date": r.get::<_, Option<String>>(9)?,
                "created_by": r.get::<_, String>(10)?,
                "created_at": r.get::<_, String>(11)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_coupon_batches", &uuid, "insert", &payload)
}

pub fn enqueue_shop_coupon(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT c.uuid, c.code, c.name, b.uuid, c.batch_name,
                c.discount_type, c.discount_value, c.max_discount_amount, c.min_purchase,
                c.start_date, c.end_date, c.max_uses, c.max_uses_per_member,
                c.used_count, c.stackable, c.is_active, c.created_at, c.updated_at
         FROM shop_coupons c
         LEFT JOIN shop_coupon_batches b ON b.id = c.batch_id
         WHERE c.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "batch_uuid": r.get::<_, Option<String>>(3)?,
                "batch_name": r.get::<_, String>(4)?,
                "discount_type": r.get::<_, String>(5)?,
                "discount_value": r.get::<_, f64>(6)?,
                "max_discount_amount": r.get::<_, Option<f64>>(7)?,
                "min_purchase": r.get::<_, f64>(8)?,
                "start_date": r.get::<_, Option<String>>(9)?,
                "end_date": r.get::<_, Option<String>>(10)?,
                "max_uses": r.get::<_, Option<i64>>(11)?,
                "max_uses_per_member": r.get::<_, Option<i64>>(12)?,
                "used_count": r.get::<_, i64>(13)?,
                "stackable": r.get::<_, i64>(14)? != 0,
                "is_active": r.get::<_, i64>(15)? != 0,
                "created_at": r.get::<_, String>(16)?,
                "updated_at": r.get::<_, String>(17)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_coupons", &uuid, op, &payload)
}

pub fn enqueue_shop_template(
    tx: &Transaction<'_>,
    table: &str,
    id: i64,
    op: &str,
) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let sql = format!(
        "SELECT uuid, name, description, template_json, print_config_json, is_default, created_at, updated_at
         FROM {table} WHERE id = ?1"
    );
    let (uuid, payload): (String, String) = tx.query_row(&sql, params![id], |r| {
        let uuid: String = r.get(0)?;
        let val = json!({
            "name": r.get::<_, String>(1)?,
            "description": r.get::<_, String>(2)?,
            "template_json": r.get::<_, String>(3)?,
            "print_config_json": r.get::<_, String>(4)?,
            "is_default": r.get::<_, i64>(5)? != 0,
            "created_at": r.get::<_, String>(6)?,
            "updated_at": r.get::<_, String>(7)?,
        });
        Ok((uuid, val.to_string()))
    })?;
    enqueue_event(tx, table, &uuid, op, &payload)
}

pub fn enqueue_shop_sale(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let items: Vec<Value> = {
        let mut stmt = tx.prepare(
            "SELECT si.uuid, p.uuid, si.product_sku_snapshot, si.product_name_snapshot,
                    si.sale_mode_snapshot, si.unit_name_snapshot, si.qty, si.unit_price,
                    si.unit_cost_snapshot, si.discount_type, si.discount_value,
                    si.discount_amount, si.line_total, si.returned_qty
             FROM shop_sale_items si
             JOIN shop_products p ON p.id = si.product_id
             WHERE si.sale_id = ?1 ORDER BY si.id ASC",
        )?;
        let rows = stmt
            .query_map(params![id], |r| {
                Ok(json!({
                    "uuid": r.get::<_, String>(0)?,
                    "product_uuid": r.get::<_, String>(1)?,
                    "product_sku_snapshot": r.get::<_, String>(2)?,
                    "product_name_snapshot": r.get::<_, String>(3)?,
                    "sale_mode_snapshot": r.get::<_, String>(4)?,
                    "unit_name_snapshot": r.get::<_, String>(5)?,
                    "qty": r.get::<_, f64>(6)?,
                    "unit_price": r.get::<_, f64>(7)?,
                    "unit_cost_snapshot": r.get::<_, f64>(8)?,
                    "discount_type": r.get::<_, String>(9)?,
                    "discount_value": r.get::<_, f64>(10)?,
                    "discount_amount": r.get::<_, f64>(11)?,
                    "line_total": r.get::<_, f64>(12)?,
                    "returned_qty": r.get::<_, f64>(13)?,
                }))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT s.uuid, s.receipt_no, s.sale_date, m.uuid, s.member_code_snapshot, s.member_name_snapshot,
                s.subtotal, s.item_discount_total, s.bill_discount_type, s.bill_discount_value, s.bill_discount_amount,
                c.uuid, s.coupon_code_snapshot, s.coupon_discount_amount,
                s.total_amount, s.total_cost, s.returned_amount,
                s.payment_method, s.payment_status, s.paid_amount, s.change_amount, s.transfer_ref,
                s.status, s.void_reason, s.voided_at, s.voided_by, s.cashier_username, s.note,
                s.created_at, s.updated_at
         FROM shop_sales s
         LEFT JOIN shop_members m ON m.id = s.member_id
         LEFT JOIN shop_coupons c ON c.id = s.coupon_id
         WHERE s.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "receipt_no": r.get::<_, String>(1)?,
                "sale_date": r.get::<_, String>(2)?,
                "member_uuid": r.get::<_, Option<String>>(3)?,
                "member_code_snapshot": r.get::<_, Option<String>>(4)?,
                "member_name_snapshot": r.get::<_, Option<String>>(5)?,
                "subtotal": r.get::<_, f64>(6)?,
                "item_discount_total": r.get::<_, f64>(7)?,
                "bill_discount_type": r.get::<_, String>(8)?,
                "bill_discount_value": r.get::<_, f64>(9)?,
                "bill_discount_amount": r.get::<_, f64>(10)?,
                "coupon_uuid": r.get::<_, Option<String>>(11)?,
                "coupon_code_snapshot": r.get::<_, Option<String>>(12)?,
                "coupon_discount_amount": r.get::<_, f64>(13)?,
                "total_amount": r.get::<_, f64>(14)?,
                "total_cost": r.get::<_, f64>(15)?,
                "returned_amount": r.get::<_, f64>(16)?,
                "payment_method": r.get::<_, String>(17)?,
                "payment_status": r.get::<_, String>(18)?,
                "paid_amount": r.get::<_, f64>(19)?,
                "change_amount": r.get::<_, f64>(20)?,
                "transfer_ref": r.get::<_, String>(21)?,
                "status": r.get::<_, String>(22)?,
                "void_reason": r.get::<_, Option<String>>(23)?,
                "voided_at": r.get::<_, Option<String>>(24)?,
                "voided_by": r.get::<_, Option<String>>(25)?,
                "cashier_username": r.get::<_, String>(26)?,
                "note": r.get::<_, String>(27)?,
                "created_at": r.get::<_, String>(28)?,
                "updated_at": r.get::<_, String>(29)?,
                "items": items,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_sales", &uuid, op, &payload)
}

pub fn enqueue_shop_sale_return(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let items: Vec<Value> = {
        let mut stmt = tx.prepare(
            "SELECT ri.uuid, si.uuid, p.uuid, ri.product_name_snapshot,
                    ri.qty_returned, ri.unit_refund_amount, ri.line_refund_total
             FROM shop_sale_return_items ri
             JOIN shop_sale_items si ON si.id = ri.sale_item_id
             JOIN shop_products p ON p.id = ri.product_id
             WHERE ri.return_id = ?1 ORDER BY ri.id ASC",
        )?;
        let rows = stmt
            .query_map(params![id], |r| {
                Ok(json!({
                    "uuid": r.get::<_, String>(0)?,
                    "sale_item_uuid": r.get::<_, String>(1)?,
                    "product_uuid": r.get::<_, String>(2)?,
                    "product_name_snapshot": r.get::<_, String>(3)?,
                    "qty_returned": r.get::<_, f64>(4)?,
                    "unit_refund_amount": r.get::<_, f64>(5)?,
                    "line_refund_total": r.get::<_, f64>(6)?,
                }))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT sr.uuid, sr.return_no, s.uuid, sr.receipt_no_snapshot, m.uuid,
                sr.return_date, sr.reason, sr.refund_method, sr.total_refund_amount,
                sr.recorded_by, sr.created_at
         FROM shop_sale_returns sr
         JOIN shop_sales s ON s.id = sr.sale_id
         LEFT JOIN shop_members m ON m.id = sr.member_id
         WHERE sr.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "return_no": r.get::<_, String>(1)?,
                "sale_uuid": r.get::<_, String>(2)?,
                "receipt_no_snapshot": r.get::<_, String>(3)?,
                "member_uuid": r.get::<_, Option<String>>(4)?,
                "return_date": r.get::<_, String>(5)?,
                "reason": r.get::<_, String>(6)?,
                "refund_method": r.get::<_, String>(7)?,
                "total_refund_amount": r.get::<_, f64>(8)?,
                "recorded_by": r.get::<_, String>(9)?,
                "created_at": r.get::<_, String>(10)?,
                "items": items,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_sale_returns", &uuid, "insert", &payload)
}

pub fn enqueue_shop_credit_payment(tx: &Transaction<'_>, id: i64) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT cp.uuid, cp.payment_no, m.uuid, cp.member_name_snapshot, cp.payment_date,
                cp.payment_method, cp.transfer_ref, cp.amount, cp.balance_before, cp.balance_after,
                cp.note, cp.recorded_by, cp.created_at
         FROM shop_credit_payments cp
         JOIN shop_members m ON m.id = cp.member_id
         WHERE cp.id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "payment_no": r.get::<_, String>(1)?,
                "member_uuid": r.get::<_, String>(2)?,
                "member_name_snapshot": r.get::<_, String>(3)?,
                "payment_date": r.get::<_, String>(4)?,
                "payment_method": r.get::<_, String>(5)?,
                "transfer_ref": r.get::<_, String>(6)?,
                "amount": r.get::<_, f64>(7)?,
                "balance_before": r.get::<_, f64>(8)?,
                "balance_after": r.get::<_, f64>(9)?,
                "note": r.get::<_, String>(10)?,
                "recorded_by": r.get::<_, String>(11)?,
                "created_at": r.get::<_, String>(12)?,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_credit_payments", &uuid, "insert", &payload)
}

pub fn enqueue_shop_dividend_period(tx: &Transaction<'_>, id: i64, op: &str) -> AppResult<()> {
    if !is_online(tx) {
        return Ok(());
    }
    let payouts: Vec<Value> = {
        let mut stmt = tx.prepare(
            "SELECT dp.uuid, m.uuid, dp.member_code_snapshot, dp.member_name_snapshot,
                    dp.share_units_snapshot, dp.share_capital_snapshot, dp.eligible_purchase_amount,
                    dp.share_dividend_amount, dp.patronage_refund_amount, dp.total_payout,
                    dp.status, dp.paid_at, dp.paid_by, dp.payout_method, dp.updated_at
             FROM shop_dividend_payouts dp
             JOIN shop_members m ON m.id = dp.member_id
             WHERE dp.period_id = ?1 ORDER BY dp.id ASC",
        )?;
        let rows = stmt
            .query_map(params![id], |r| {
                Ok(json!({
                    "uuid": r.get::<_, String>(0)?,
                    "member_uuid": r.get::<_, String>(1)?,
                    "member_code_snapshot": r.get::<_, String>(2)?,
                    "member_name_snapshot": r.get::<_, String>(3)?,
                    "share_units_snapshot": r.get::<_, i64>(4)?,
                    "share_capital_snapshot": r.get::<_, f64>(5)?,
                    "eligible_purchase_amount": r.get::<_, f64>(6)?,
                    "share_dividend_amount": r.get::<_, f64>(7)?,
                    "patronage_refund_amount": r.get::<_, f64>(8)?,
                    "total_payout": r.get::<_, f64>(9)?,
                    "status": r.get::<_, String>(10)?,
                    "paid_at": r.get::<_, Option<String>>(11)?,
                    "paid_by": r.get::<_, Option<String>>(12)?,
                    "payout_method": r.get::<_, Option<String>>(13)?,
                    "updated_at": r.get::<_, String>(14)?,
                }))
            })?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    let (uuid, payload): (String, String) = tx.query_row(
        "SELECT uuid, period_code, fiscal_year_be, start_date, end_date,
                share_dividend_rate_pct, patronage_refund_rate_pct,
                total_share_capital, total_eligible_purchases,
                total_share_dividend, total_patronage_refund, grand_total_payout,
                status, approved_by, approved_at, note, created_by, created_at, updated_at
         FROM shop_dividend_periods WHERE id = ?1",
        params![id],
        |r| {
            let uuid: String = r.get(0)?;
            let val = json!({
                "period_code": r.get::<_, String>(1)?,
                "fiscal_year_be": r.get::<_, i64>(2)?,
                "start_date": r.get::<_, String>(3)?,
                "end_date": r.get::<_, String>(4)?,
                "share_dividend_rate_pct": r.get::<_, f64>(5)?,
                "patronage_refund_rate_pct": r.get::<_, f64>(6)?,
                "total_share_capital": r.get::<_, f64>(7)?,
                "total_eligible_purchases": r.get::<_, f64>(8)?,
                "total_share_dividend": r.get::<_, f64>(9)?,
                "total_patronage_refund": r.get::<_, f64>(10)?,
                "grand_total_payout": r.get::<_, f64>(11)?,
                "status": r.get::<_, String>(12)?,
                "approved_by": r.get::<_, Option<String>>(13)?,
                "approved_at": r.get::<_, Option<String>>(14)?,
                "note": r.get::<_, String>(15)?,
                "created_by": r.get::<_, String>(16)?,
                "created_at": r.get::<_, String>(17)?,
                "updated_at": r.get::<_, String>(18)?,
                "payouts": payouts,
            });
            Ok((uuid, val.to_string()))
        },
    )?;
    enqueue_event(tx, "shop_dividend_periods", &uuid, op, &payload)
}

fn collect_ids(tx: &Transaction<'_>, table: &str) -> AppResult<Vec<i64>> {
    let sql = format!("SELECT id FROM {table} ORDER BY id ASC");
    let mut stmt = tx.prepare(&sql)?;
    let rows = stmt
        .query_map([], |r| r.get(0))?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

/// Enqueues every local Village Shop Fund table in strict dependency order.
pub fn enqueue_all_shop_snapshot(tx: &Transaction<'_>) -> AppResult<usize> {
    if !is_online(tx) {
        return Ok(0);
    }
    let mut count = 0usize;

    enqueue_shop_settings(tx)?;
    count += 1;

    for id in collect_ids(tx, "shop_categories")? {
        enqueue_shop_category(tx, id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_products")? {
        enqueue_shop_product(tx, id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_members")? {
        enqueue_shop_member(tx, id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_share_transactions")? {
        enqueue_shop_share_tx(tx, id)?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_stock_movements")? {
        enqueue_shop_stock_movement(tx, id)?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_coupon_batches")? {
        enqueue_shop_coupon_batch(tx, id)?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_coupons")? {
        enqueue_shop_coupon(tx, id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_card_templates")? {
        enqueue_shop_template(tx, "shop_card_templates", id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_price_tag_templates")? {
        enqueue_shop_template(tx, "shop_price_tag_templates", id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_member_card_templates")? {
        enqueue_shop_template(tx, "shop_member_card_templates", id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_sales")? {
        enqueue_shop_sale(tx, id, "upsert")?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_sale_returns")? {
        enqueue_shop_sale_return(tx, id)?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_credit_payments")? {
        enqueue_shop_credit_payment(tx, id)?;
        count += 1;
    }
    for id in collect_ids(tx, "shop_dividend_periods")? {
        enqueue_shop_dividend_period(tx, id, "upsert")?;
        count += 1;
    }

    Ok(count)
}
