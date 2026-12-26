use std::collections::HashSet;

use chrono::NaiveDate;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

pub fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

pub fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// คำนวณน้ำหนัก (กก.) จากจำนวนเงินที่ลูกค้าต้องการซื้อ และราคาต่อกิโลกรัม
pub fn calculate_weight_from_amount(amount_baht: f64, price_per_kg: f64) -> CoreResult<f64> {
    if amount_baht <= 0.0 {
        return Err(CoreError::Validation("จำนวนเงินต้องมากกว่า 0 บาท".into()));
    }
    if price_per_kg <= 0.0 {
        return Err(CoreError::Validation("ราคาต่อกิโลกรัมต้องมากกว่า 0 บาท".into()));
    }
    Ok(round3(amount_baht / price_per_kg))
}

/// คืนค่า (กลุ่มหน่วยวัด, ตัวคูณเทียบหน่วยย่อยสุดในกลุ่ม)
pub fn measure_unit_factor(unit: &str) -> CoreResult<(&'static str, f64)> {
    match unit {
        "unit" => Ok(("unit", 1.0)),
        "g" => Ok(("weight", 1.0)),
        "kheed" => Ok(("weight", 100.0)),
        "kg" => Ok(("weight", 1000.0)),
        "ml" => Ok(("volume", 1.0)),
        "l" => Ok(("volume", 1000.0)),
        "cm" => Ok(("length", 1.0)),
        "m" => Ok(("length", 100.0)),
        other => Err(CoreError::Validation(format!(
            "ไม่รองรับหน่วยวัดที่ระบุ: {other}"
        ))),
    }
}

/// แปลงปริมาณจากหน่วยที่กรอก (เช่น กรัม/ขีด/มล./ซม.) เป็นหน่วยหลักของสต็อก (เช่น กก./ลิตร/เมตร)
pub fn convert_measure_qty(qty: f64, from_unit: &str, to_base_unit: &str) -> CoreResult<f64> {
    if qty <= 0.0 {
        return Err(CoreError::Validation("ปริมาณสินค้าต้องมากกว่า 0".into()));
    }
    let (g1, f1) = measure_unit_factor(from_unit)?;
    let (g2, f2) = measure_unit_factor(to_base_unit)?;
    if g1 != g2 {
        return Err(CoreError::Validation(format!(
            "ไม่สามารถแปลงหน่วยข้ามกลุ่มได้ ({from_unit} → {to_base_unit})"
        )));
    }
    Ok(round3((qty * f1) / f2))
}

/// หักน้ำหนักภาชนะ (Tare Weight): น้ำหนักสุทธิ = น้ำหนักรวม - น้ำหนักภาชนะ
pub fn apply_tare_weight(gross_qty: f64, tare_qty: f64) -> CoreResult<f64> {
    if tare_qty < 0.0 {
        return Err(CoreError::Validation("น้ำหนักภาชนะต้องไม่ติดลบ".into()));
    }
    let net = round3(gross_qty - tare_qty);
    if net <= 0.0 {
        return Err(CoreError::Validation(
            "น้ำหนักสุทธิหลังหักภาชนะต้องมากกว่า 0".into(),
        ));
    }
    Ok(net)
}

/// คำนวณปริมาณในหน่วยหลัก (base_unit) จากจำนวนเงินที่ลูกค้าต้องการซื้อ
pub fn calculate_measure_from_amount(
    amount_baht: f64,
    price_per_base_unit: f64,
) -> CoreResult<f64> {
    if amount_baht <= 0.0 {
        return Err(CoreError::Validation("จำนวนเงินต้องมากกว่า 0 บาท".into()));
    }
    if price_per_base_unit <= 0.0 {
        return Err(CoreError::Validation("ราคาต่อหน่วยหลักต้องมากกว่า 0 บาท".into()));
    }
    Ok(round3(amount_baht / price_per_base_unit))
}

const UNAMBIGUOUS_ALNUM: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DIGITS_ONLY: &[u8] = b"0123456789";

fn random_chars_from(charset: &[u8], len: usize) -> String {
    let mut buf = vec![0u8; len];
    OsRng.fill_bytes(&mut buf);
    buf.into_iter()
        .map(|b| charset[(b as usize) % charset.len()] as char)
        .collect()
}

/// สร้างชุดรหัสคูปองส่วนลดแบบ Batch หลายใบโดยรับประกันไม่ซ้ำกับรหัสเดิมและภายในชุดเดียวกัน
/// รองรับ pattern: 'sequential' | 'random_alnum' | 'grouped' | 'numeric_random'
pub fn generate_coupon_batch_codes(
    prefix: &str,
    pattern: &str,
    count: usize,
    seq_start: usize,
    existing_upper: &HashSet<String>,
) -> CoreResult<Vec<String>> {
    if count == 0 || count > 500 {
        return Err(CoreError::Validation(
            "จำนวนคูปองต่อครั้งต้องอยู่ระหว่าง 1–500 ใบ".into(),
        ));
    }
    let clean_prefix: String = prefix
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect::<String>()
        .trim_matches('-')
        .to_string();

    if clean_prefix.len() > 16 {
        return Err(CoreError::Validation(
            "Prefix รหัสคูปองต้องยาวไม่เกิน 16 ตัวอักษร (A-Z, 0-9)".into(),
        ));
    }

    let format_with_prefix = |body: String| -> String {
        if clean_prefix.is_empty() {
            body
        } else {
            format!("{clean_prefix}-{body}")
        }
    };

    let mut used: HashSet<String> = existing_upper.clone();
    let mut out = Vec::with_capacity(count);

    match pattern {
        "sequential" => {
            if clean_prefix.is_empty() {
                return Err(CoreError::Validation(
                    "โหมดรันเลขลำดับต้องระบุ Prefix (เช่น VIP หรือ SALE)".into(),
                ));
            }
            let pad_width = count.max(seq_start + count).to_string().len().max(3);
            let mut n = seq_start.max(1);
            while out.len() < count {
                let candidate = format_with_prefix(format!("{n:0width$}", width = pad_width));
                n += 1;
                if used.insert(candidate.clone()) {
                    out.push(candidate);
                }
            }
        }
        "random_alnum" => {
            let mut attempts = 0usize;
            while out.len() < count {
                attempts += 1;
                if attempts > count * 50 {
                    return Err(CoreError::Internal("ไม่สามารถสุ่มรหัสคูปองที่ไม่ซ้ำได้".into()));
                }
                let candidate = format_with_prefix(random_chars_from(UNAMBIGUOUS_ALNUM, 6));
                if used.insert(candidate.clone()) {
                    out.push(candidate);
                }
            }
        }
        "grouped" => {
            let mut attempts = 0usize;
            while out.len() < count {
                attempts += 1;
                if attempts > count * 50 {
                    return Err(CoreError::Internal("ไม่สามารถสุ่มรหัสคูปองที่ไม่ซ้ำได้".into()));
                }
                let g1 = random_chars_from(UNAMBIGUOUS_ALNUM, 4);
                let g2 = random_chars_from(UNAMBIGUOUS_ALNUM, 4);
                let candidate = format_with_prefix(format!("{g1}-{g2}"));
                if used.insert(candidate.clone()) {
                    out.push(candidate);
                }
            }
        }
        "numeric_random" => {
            let mut attempts = 0usize;
            while out.len() < count {
                attempts += 1;
                if attempts > count * 50 {
                    return Err(CoreError::Internal("ไม่สามารถสุ่มรหัสตัวเลขที่ไม่ซ้ำได้".into()));
                }
                let candidate = format_with_prefix(random_chars_from(DIGITS_ONLY, 8));
                if used.insert(candidate.clone()) {
                    out.push(candidate);
                }
            }
        }
        other => {
            return Err(CoreError::Validation(format!(
                "รูปแบบการสร้างรหัสคูปองไม่ถูกต้อง: {other}"
            )))
        }
    }

    Ok(out)
}

/// คำนวณต้นทุนเฉลี่ยถ่วงน้ำหนัก (Moving Weighted Average Cost) เมื่อรับสินค้าเข้าสต็อก
pub fn calculate_weighted_average_cost(
    current_qty: f64,
    current_cost: f64,
    incoming_qty: f64,
    incoming_cost: f64,
) -> CoreResult<f64> {
    if incoming_qty <= 0.0 {
        return Err(CoreError::Validation("จำนวนรับเข้าต้องมากกว่า 0".into()));
    }
    if incoming_cost < 0.0 {
        return Err(CoreError::Validation("ราคาทุนต้องไม่ติดลบ".into()));
    }
    if current_qty <= 0.0 {
        return Ok(round2(incoming_cost));
    }
    let total_qty = current_qty + incoming_qty;
    let total_val = (current_qty * current_cost.max(0.0)) + (incoming_qty * incoming_cost);
    Ok(round2(total_val / total_qty))
}

/// คำนวณส่วนลดจากประเภท ('none' | 'fixed' | 'percent') และมูลค่าส่วนลด
pub fn calculate_discount_amount(
    base_amount: f64,
    discount_type: &str,
    discount_value: f64,
    max_discount: Option<f64>,
) -> CoreResult<f64> {
    if base_amount <= 0.0 || discount_type == "none" || discount_value <= 0.0 {
        return Ok(0.0);
    }
    let raw = match discount_type {
        "fixed" => discount_value,
        "percent" => {
            if discount_value > 100.0 {
                return Err(CoreError::Validation("ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%".into()));
            }
            base_amount * (discount_value / 100.0)
        }
        other => {
            return Err(CoreError::Validation(format!(
                "ประเภทส่วนลดไม่ถูกต้อง: {other}"
            )))
        }
    };
    let capped = match max_discount {
        Some(m) if m >= 0.0 => raw.min(m),
        _ => raw,
    };
    Ok(round2(capped.max(0.0).min(base_amount)))
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaleLineInput {
    pub product_id: i64,
    pub qty: f64,
    pub unit_price: f64,
    pub unit_cost: f64,
    pub discount_type: String,
    pub discount_value: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SaleLineComputed {
    pub product_id: i64,
    pub qty: f64,
    pub unit_price: f64,
    pub unit_cost: f64,
    pub gross_amount: f64,
    pub discount_type: String,
    pub discount_value: f64,
    pub discount_amount: f64,
    pub line_total: f64,
    pub line_cost: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CouponRuleInput {
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses: Option<i64>,
    pub used_count: i64,
    pub max_uses_per_member: Option<i64>,
    pub member_used_count: i64,
    pub stackable: bool,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SaleTotalsComputed {
    pub lines: Vec<SaleLineComputed>,
    pub subtotal: f64,
    pub item_discount_total: f64,
    pub bill_discount_amount: f64,
    pub coupon_discount_amount: f64,
    pub total_amount: f64,
    pub total_cost: f64,
}

/// ตรวจสอบเงื่อนไขคูปองลดราคาและคืนยอดส่วนลดที่ได้รับ
pub fn validate_coupon_rules(
    coupon: &CouponRuleInput,
    eligible_amount: f64,
    sale_date_iso: &str,
    has_other_discount: bool,
    has_member: bool,
) -> CoreResult<f64> {
    if !coupon.is_active {
        return Err(CoreError::Validation("คูปองนี้ถูกปิดใช้งานแล้ว".into()));
    }
    if let Some(ref start) = coupon.start_date {
        if !start.is_empty() && sale_date_iso < start.as_str() {
            return Err(CoreError::Validation(format!(
                "คูปองนี้เริ่มใช้ได้ตั้งแต่วันที่ {start}"
            )));
        }
    }
    if let Some(ref end) = coupon.end_date {
        if !end.is_empty() && sale_date_iso > end.as_str() {
            return Err(CoreError::Validation("คูปองนี้หมดอายุแล้ว".into()));
        }
    }
    if let Some(max_u) = coupon.max_uses {
        if coupon.used_count >= max_u {
            return Err(CoreError::Validation("คูปองนี้ถูกใช้ครบจำนวนสิทธิ์แล้ว".into()));
        }
    }
    if let Some(max_pm) = coupon.max_uses_per_member {
        if !has_member {
            return Err(CoreError::Validation(
                "คูปองนี้จำกัดสิทธิ์ต่อสมาชิก กรุณาเลือกสมาชิกก่อนใช้งาน".into(),
            ));
        }
        if coupon.member_used_count >= max_pm {
            return Err(CoreError::Validation(
                "สมาชิกท่านนี้ใช้คูปองนี้ครบจำนวนสิทธิ์แล้ว".into(),
            ));
        }
    }
    if !coupon.stackable && has_other_discount {
        return Err(CoreError::Validation(
            "คูปองนี้ไม่สามารถใช้ร่วมกับส่วนลดอื่นได้".into(),
        ));
    }
    if eligible_amount < coupon.min_purchase {
        return Err(CoreError::Validation(format!(
            "ยอดซื้อยังไม่ถึงขั้นต่ำ {:.2} บาทสำหรับคูปองนี้",
            coupon.min_purchase
        )));
    }
    calculate_discount_amount(
        eligible_amount,
        &coupon.discount_type,
        coupon.discount_value,
        coupon.max_discount_amount,
    )
}

/// คำนวณยอดบิลขายสุทธิ (authoritative) พร้อมส่วนลดรายสินค้า ส่วนลดท้ายบิล และคูปอง
pub fn calculate_sale_totals(
    items: &[SaleLineInput],
    bill_discount_type: &str,
    bill_discount_value: f64,
    coupon: Option<&CouponRuleInput>,
    sale_date_iso: &str,
    has_member: bool,
) -> CoreResult<SaleTotalsComputed> {
    if items.is_empty() {
        return Err(CoreError::Validation("กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ".into()));
    }
    let mut lines = Vec::with_capacity(items.len());
    let mut subtotal = 0.0;
    let mut item_discount_total = 0.0;
    let mut total_cost = 0.0;

    for it in items {
        if it.qty <= 0.0 {
            return Err(CoreError::Validation("จำนวนสินค้าต้องมากกว่า 0".into()));
        }
        if it.unit_price < 0.0 {
            return Err(CoreError::Validation("ราคาสินค้าต้องไม่ติดลบ".into()));
        }
        let qty = round3(it.qty);
        let gross = round2(qty * it.unit_price);
        let disc = calculate_discount_amount(gross, &it.discount_type, it.discount_value, None)?;
        let line_total = round2((gross - disc).max(0.0));
        let line_cost = round2(qty * it.unit_cost.max(0.0));

        subtotal += gross;
        item_discount_total += disc;
        total_cost += line_cost;

        lines.push(SaleLineComputed {
            product_id: it.product_id,
            qty,
            unit_price: round2(it.unit_price),
            unit_cost: round2(it.unit_cost.max(0.0)),
            gross_amount: gross,
            discount_type: it.discount_type.clone(),
            discount_value: it.discount_value,
            discount_amount: disc,
            line_total,
            line_cost,
        });
    }

    subtotal = round2(subtotal);
    item_discount_total = round2(item_discount_total);
    let after_item_disc = round2((subtotal - item_discount_total).max(0.0));

    let bill_discount_amount =
        calculate_discount_amount(after_item_disc, bill_discount_type, bill_discount_value, None)?;
    let after_bill_disc = round2((after_item_disc - bill_discount_amount).max(0.0));
    let has_other_discount = item_discount_total > 0.0 || bill_discount_amount > 0.0;

    let coupon_discount_amount = match coupon {
        Some(c) => validate_coupon_rules(c, after_bill_disc, sale_date_iso, has_other_discount, has_member)?,
        None => 0.0,
    };

    let total_amount = round2((after_bill_disc - coupon_discount_amount).max(0.0));
    total_cost = round2(total_cost);

    Ok(SaleTotalsComputed {
        lines,
        subtotal,
        item_discount_total,
        bill_discount_amount,
        coupon_discount_amount,
        total_amount,
        total_cost,
    })
}

/// จัดประเภทแจ้งเตือนสินค้า: out_of_stock | low_stock | stale_stock | normal
pub fn classify_stock_alert(
    stock_qty: f64,
    min_stock: f64,
    last_sold_date_iso: Option<&str>,
    reference_date_iso: &str,
    stale_days_threshold: i64,
) -> (&'static str, Option<i64>) {
    if stock_qty <= 0.0 {
        return ("out_of_stock", None);
    }
    if min_stock > 0.0 && stock_qty <= min_stock {
        return ("low_stock", None);
    }
    if stale_days_threshold > 0 {
        if let (Some(last_s), Ok(today)) = (
            last_sold_date_iso,
            NaiveDate::parse_from_str(reference_date_iso, "%Y-%m-%d"),
        ) {
            let trimmed = last_s.get(0..10).unwrap_or(last_s);
            if let Ok(last_d) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") {
                let diff = (today - last_d).num_days();
                if diff >= stale_days_threshold {
                    return ("stale_stock", Some(diff));
                }
            }
        }
    }
    ("normal", None)
}

#[derive(Debug, Clone, Deserialize)]
pub struct DividendMemberInput {
    pub member_id: i64,
    pub share_capital: f64,
    pub eligible_purchase_amount: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DividendMemberComputed {
    pub member_id: i64,
    pub share_dividend_amount: f64,
    pub patronage_refund_amount: f64,
    pub total_payout: f64,
}

/// คำนวณเงินปันผลตามหุ้น (%) และเงินเฉลี่ยคืนตามยอดซื้อ (%) ต่อสมาชิก
pub fn calculate_dividend_payouts(
    members: &[DividendMemberInput],
    share_dividend_rate_pct: f64,
    patronage_refund_rate_pct: f64,
) -> CoreResult<Vec<DividendMemberComputed>> {
    if !(0.0..=100.0).contains(&share_dividend_rate_pct) {
        return Err(CoreError::Validation(
            "อัตราปันผลตามหุ้นต้องอยู่ระหว่าง 0–100%".into(),
        ));
    }
    if !(0.0..=100.0).contains(&patronage_refund_rate_pct) {
        return Err(CoreError::Validation(
            "อัตราเฉลี่ยคืนตามยอดซื้อต้องอยู่ระหว่าง 0–100%".into(),
        ));
    }
    Ok(members
        .iter()
        .map(|m| {
            let share_div = round2(m.share_capital.max(0.0) * (share_dividend_rate_pct / 100.0));
            let patronage =
                round2(m.eligible_purchase_amount.max(0.0) * (patronage_refund_rate_pct / 100.0));
            DividendMemberComputed {
                member_id: m.member_id,
                share_dividend_amount: share_div,
                patronage_refund_amount: patronage,
                total_payout: round2(share_div + patronage),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weight_from_amount_rounds_to_grams() {
        assert_eq!(calculate_weight_from_amount(50.0, 40.0).unwrap(), 1.25);
        assert_eq!(calculate_weight_from_amount(100.0, 35.0).unwrap(), 2.857);
        assert!(calculate_weight_from_amount(0.0, 35.0).is_err());
    }

    #[test]
    fn multi_unit_conversions_and_tare_work() {
        assert_eq!(convert_measure_qty(500.0, "g", "kg").unwrap(), 0.5);
        assert_eq!(convert_measure_qty(3.0, "kheed", "kg").unwrap(), 0.3);
        assert_eq!(convert_measure_qty(1.5, "kg", "g").unwrap(), 1500.0);
        assert_eq!(convert_measure_qty(250.0, "ml", "l").unwrap(), 0.25);
        assert_eq!(convert_measure_qty(50.0, "cm", "m").unwrap(), 0.5);
        assert!(convert_measure_qty(500.0, "g", "l").is_err());
        assert_eq!(apply_tare_weight(1.25, 0.15).unwrap(), 1.1);
        assert!(apply_tare_weight(0.5, 0.5).is_err());
        assert_eq!(calculate_measure_from_amount(50.0, 40.0).unwrap(), 1.25);
    }

    #[test]
    fn weighted_average_cost_updates_accurately() {
        assert_eq!(
            calculate_weighted_average_cost(10.0, 20.0, 10.0, 30.0).unwrap(),
            25.0
        );
        assert_eq!(
            calculate_weighted_average_cost(0.0, 20.0, 5.0, 32.0).unwrap(),
            32.0
        );
    }

    #[test]
    fn sale_totals_and_coupon_rules() {
        let items = vec![SaleLineInput {
            product_id: 1,
            qty: 2.0,
            unit_price: 100.0,
            unit_cost: 70.0,
            discount_type: "fixed".into(),
            discount_value: 20.0,
        }];
        let coupon_non_stack = CouponRuleInput {
            discount_type: "fixed".into(),
            discount_value: 15.0,
            max_discount_amount: None,
            min_purchase: 100.0,
            start_date: Some("2026-01-01".into()),
            end_date: Some("2026-12-31".into()),
            max_uses: Some(10),
            used_count: 2,
            max_uses_per_member: Some(1),
            member_used_count: 0,
            stackable: false,
            is_active: true,
        };
        assert!(calculate_sale_totals(&items, "none", 0.0, Some(&coupon_non_stack), "2026-12-26", true).is_err());

        let coupon_stack = CouponRuleInput {
            stackable: true,
            ..coupon_non_stack
        };
        let res = calculate_sale_totals(&items, "percent", 10.0, Some(&coupon_stack), "2026-12-26", true).unwrap();
        assert_eq!(res.subtotal, 200.0);
        assert_eq!(res.item_discount_total, 20.0);
        assert_eq!(res.bill_discount_amount, 18.0);
        assert_eq!(res.coupon_discount_amount, 15.0);
        assert_eq!(res.total_amount, 147.0);
        assert_eq!(res.total_cost, 140.0);
    }

    #[test]
    fn stock_alert_classification() {
        assert_eq!(classify_stock_alert(0.0, 5.0, Some("2026-12-01"), "2026-12-26", 60).0, "out_of_stock");
        assert_eq!(classify_stock_alert(3.0, 5.0, Some("2026-12-20"), "2026-12-26", 60).0, "low_stock");
        assert_eq!(classify_stock_alert(20.0, 5.0, Some("2026-09-01"), "2026-12-26", 60), ("stale_stock", Some(116)));
        assert_eq!(classify_stock_alert(20.0, 5.0, Some("2026-12-20"), "2026-12-26", 60).0, "normal");
    }

    #[test]
    fn dividend_calculation() {
        let rows = calculate_dividend_payouts(
            &[DividendMemberInput {
                member_id: 1,
                share_capital: 1000.0,
                eligible_purchase_amount: 5000.0,
            }],
            5.0,
            3.0,
        )
        .unwrap();
        assert_eq!(rows[0].share_dividend_amount, 50.0);
        assert_eq!(rows[0].patronage_refund_amount, 150.0);
        assert_eq!(rows[0].total_payout, 200.0);
    }

    #[test]
    fn coupon_batch_code_generator_modes_work() {
        let mut existing = HashSet::new();
        existing.insert("VIP-001".to_string());
        let seq = generate_coupon_batch_codes("vip", "sequential", 3, 1, &existing).unwrap();
        assert_eq!(seq, vec!["VIP-002", "VIP-003", "VIP-004"]);

        let rnd = generate_coupon_batch_codes("SALE", "random_alnum", 10, 1, &existing).unwrap();
        assert_eq!(rnd.len(), 10);
        assert!(rnd.iter().all(|c| c.starts_with("SALE-") && c.len() == 11));

        let grp = generate_coupon_batch_codes("NY", "grouped", 5, 1, &existing).unwrap();
        assert_eq!(grp.len(), 5);
        assert!(grp.iter().all(|c| c.starts_with("NY-") && c.len() == 12));

        let num = generate_coupon_batch_codes("", "numeric_random", 5, 1, &existing).unwrap();
        assert_eq!(num.len(), 5);
        assert!(num.iter().all(|c| c.len() == 8 && c.chars().all(|ch| ch.is_ascii_digit())));
    }
}
