use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

pub const WATER_PRICING_MODES: &[&str] = &["flat_per_unit", "fixed_monthly", "tiered"];
pub const WATER_METER_STATUSES: &[&str] = &["active", "inactive", "suspended"];
pub const WATER_BILL_STATUSES: &[&str] = &["unpaid", "paid", "voided"];
pub const WATER_PAYMENT_METHODS: &[&str] = &["cash", "transfer"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WaterTierRule {
    pub from_unit: i64,
    pub to_unit: Option<i64>,
    pub rate_per_unit: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WaterTierBreakdown {
    pub label: String,
    pub units: i64,
    pub rate_per_unit: f64,
    pub amount: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WaterBillCalculation {
    pub units_used: i64,
    pub water_charge: f64,
    pub maintenance_fee: f64,
    pub total_amount: f64,
    pub breakdown: Vec<WaterTierBreakdown>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterMeterSizeDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub label: String,
    pub monthly_fee: f64,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterRatePlanDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub pricing_mode: String,
    pub flat_rate_per_unit: f64,
    pub fixed_monthly_amount: f64,
    pub min_charge: f64,
    pub tiers: Vec<WaterTierRule>,
    pub description: String,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterMeterDto {
    pub id: i64,
    pub uuid: String,
    pub meter_code: String,
    pub serial_no: String,
    pub household_id: i64,
    pub household_code: String,
    pub house_no: String,
    pub zone_id: i64,
    pub zone_code: String,
    pub zone_name: String,
    pub head_full_name: Option<String>,
    pub meter_size_id: i64,
    pub meter_size_code: String,
    pub meter_size_label: String,
    pub meter_monthly_fee: f64,
    pub rate_plan_id: i64,
    pub rate_plan_code: String,
    pub rate_plan_name: String,
    pub pricing_mode: String,
    pub last_reading: i64,
    pub status: String,
    pub installed_date: Option<String>,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterMeterReplacementDto {
    pub id: i64,
    pub uuid: String,
    pub meter_id: i64,
    pub meter_code: String,
    pub house_no: String,
    pub old_serial_no: String,
    pub old_final_reading: i64,
    pub new_serial_no: String,
    pub new_initial_reading: i64,
    pub replaced_date: String,
    pub reason: String,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterBillDto {
    pub id: i64,
    pub uuid: String,
    pub bill_no: String,
    pub meter_id: i64,
    pub meter_code: String,
    pub household_id: i64,
    pub house_no_snapshot: String,
    pub zone_name_snapshot: String,
    pub owner_name_snapshot: String,
    pub meter_size_snapshot: String,
    pub rate_plan_name_snapshot: String,
    pub billing_period: String,
    pub reading_date: String,
    pub prev_reading: i64,
    pub curr_reading: i64,
    pub is_rollover: bool,
    pub units_used: i64,
    pub water_charge: f64,
    pub maintenance_fee: f64,
    pub total_amount: f64,
    pub breakdown: Vec<WaterTierBreakdown>,
    pub status: String,
    pub payment_method: Option<String>,
    pub payment_ref: Option<String>,
    pub paid_date: Option<String>,
    pub paid_by: Option<String>,
    pub void_reason: Option<String>,
    pub voided_at: Option<String>,
    pub voided_by: Option<String>,
    pub note: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterZoneSummaryDto {
    pub zone_code: String,
    pub zone_name: String,
    pub bill_count: i64,
    pub total_units: i64,
    pub billed_amount: f64,
    pub paid_amount: f64,
    pub unpaid_amount: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaterMonthlyReportDto {
    pub billing_period: String,
    pub active_meters: i64,
    pub billed_meters: i64,
    pub paid_bills: i64,
    pub unpaid_bills: i64,
    pub voided_bills: i64,
    pub total_units: i64,
    pub total_billed: f64,
    pub total_paid: f64,
    pub total_unpaid: f64,
    pub by_zone: Vec<WaterZoneSummaryDto>,
}

/// Rounds a floating-point THB amount accurately to 2 decimal places (satang).
pub fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn validate_non_negative_finite(val: f64, label: &str) -> CoreResult<()> {
    if !val.is_finite() || val < 0.0 {
        return Err(CoreError::Validation(format!(
            "{label}ต้องเป็นตัวเลขที่ไม่ติดลบ"
        )));
    }
    Ok(())
}

pub fn validate_billing_period(period: &str) -> CoreResult<String> {
    let trimmed = period.trim();
    if trimmed.len() != 7 || &trimmed[4..5] != "-" {
        return Err(CoreError::Validation(
            "รอบบิลต้องอยู่ในรูปแบบ YYYY-MM เช่น 2026-12".into(),
        ));
    }
    let year: i32 = trimmed[0..4]
        .parse()
        .map_err(|_| CoreError::Validation("ปีในรอบบิลไม่ถูกต้อง".into()))?;
    let month: u32 = trimmed[5..7]
        .parse()
        .map_err(|_| CoreError::Validation("เดือนในรอบบิลไม่ถูกต้อง".into()))?;
    if !(2000..=2200).contains(&year) || !(1..=12).contains(&month) {
        return Err(CoreError::Validation(
            "รอบบิลไม่ถูกต้อง (เดือนต้องอยู่ระหว่าง 01–12)".into(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn validate_rate_plan(
    pricing_mode: &str,
    flat_rate_per_unit: f64,
    fixed_monthly_amount: f64,
    min_charge: f64,
    tiers: &[WaterTierRule],
) -> CoreResult<()> {
    if !WATER_PRICING_MODES.contains(&pricing_mode) {
        return Err(CoreError::Validation(format!(
            "รูปแบบการคำนวณค่าน้ำไม่ถูกต้อง ({pricing_mode})"
        )));
    }
    validate_non_negative_finite(flat_rate_per_unit, "อัตราต่อหน่วย")?;
    validate_non_negative_finite(fixed_monthly_amount, "ค่าบริการเหมาจ่ายรายเดือน")?;
    validate_non_negative_finite(min_charge, "ค่าบริการขั้นต่ำ")?;

    match pricing_mode {
        "flat_per_unit" => {
            if flat_rate_per_unit <= 0.0 {
                return Err(CoreError::Validation(
                    "กรุณาระบุอัตราค่าน้ำต่อหน่วยมากกว่า 0 บาท".into(),
                ));
            }
        }
        "fixed_monthly" => {
            if fixed_monthly_amount <= 0.0 {
                return Err(CoreError::Validation(
                    "กรุณาระบุค่าบริการเหมาจ่ายรายเดือนมากกว่า 0 บาท".into(),
                ));
            }
        }
        "tiered" => {
            if tiers.is_empty() {
                return Err(CoreError::Validation(
                    "อัตราแบบขั้นบันไดต้องมีอย่างน้อย 1 ช่วง".into(),
                ));
            }
            for (idx, t) in tiers.iter().enumerate() {
                validate_non_negative_finite(t.rate_per_unit, "อัตราต่อหน่วยในขั้นบันได")?;
                if t.from_unit < 0 {
                    return Err(CoreError::Validation(
                        "หน่วยเริ่มต้นของขั้นบันไดต้องไม่ติดลบ".into(),
                    ));
                }
                if idx == 0 {
                    if t.from_unit != 0 && t.from_unit != 1 {
                        return Err(CoreError::Validation(
                            "ขั้นบันไดแรกต้องเริ่มที่ 0 หรือ 1 หน่วย".into(),
                        ));
                    }
                } else {
                    let prev_to = tiers[idx - 1].to_unit.ok_or_else(|| {
                        CoreError::Validation(
                            "เฉพาะขั้นบันไดสุดท้ายเท่านั้นที่เว้นหน่วยสิ้นสุด (ไม่จำกัด) ได้".into(),
                        )
                    })?;
                    if t.from_unit != prev_to + 1 {
                        return Err(CoreError::Validation(format!(
                            "ขั้นบันไดช่วงที่ {} ต้องเริ่มที่ {} หน่วย (ต่อเนื่องจากช่วงก่อนหน้า)",
                            idx + 1,
                            prev_to + 1
                        )));
                    }
                }
                if let Some(to) = t.to_unit {
                    if to < t.from_unit {
                        return Err(CoreError::Validation(
                            "หน่วยสิ้นสุดต้องไม่น้อยกว่าหน่วยเริ่มต้น".into(),
                        ));
                    }
                } else if idx + 1 != tiers.len() {
                    return Err(CoreError::Validation(
                        "ขั้นบันไดที่ระบุไม่จำกัดหน่วยต้องอยู่เป็นช่วงสุดท้าย".into(),
                    ));
                }
            }
            if tiers.last().and_then(|t| t.to_unit).is_some() {
                return Err(CoreError::Validation(
                    "ขั้นบันไดช่วงสุดท้ายต้องเป็นแบบไม่จำกัดหน่วย (เว้นว่างช่องถึงหน่วย)".into(),
                ));
            }
        }
        _ => {}
    }

    Ok(())
}

pub fn calculate_units_used(
    prev_reading: i64,
    curr_reading: i64,
    is_rollover: bool,
    dial_max: Option<i64>,
) -> CoreResult<i64> {
    if prev_reading < 0 || curr_reading < 0 {
        return Err(CoreError::Validation("เลขมิเตอร์ต้องไม่ติดลบ".into()));
    }
    if curr_reading >= prev_reading {
        return Ok(curr_reading - prev_reading);
    }
    if !is_rollover {
        return Err(CoreError::Validation(format!(
            "เลขมิเตอร์ครั้งนี้ ({curr_reading}) น้อยกว่าครั้งก่อน ({prev_reading}) — กรุณาตรวจสอบหรือติ๊ก \"ครบรอบมิเตอร์\""
        )));
    }
    let max_val = dial_max.unwrap_or_else(|| {
        if prev_reading <= 9999 {
            9999
        } else {
            99999
        }
    });
    if max_val < prev_reading {
        return Err(CoreError::Validation(
            "ค่าสูงสุดของหน้าปัดมิเตอร์ต้องไม่น้อยกว่าเลขครั้งก่อน".into(),
        ));
    }
    Ok((max_val - prev_reading + 1) + curr_reading)
}

#[allow(clippy::too_many_arguments)]
pub fn calculate_water_bill(
    prev_reading: i64,
    curr_reading: i64,
    is_rollover: bool,
    dial_max: Option<i64>,
    pricing_mode: &str,
    flat_rate_per_unit: f64,
    fixed_monthly_amount: f64,
    min_charge: f64,
    tiers: &[WaterTierRule],
    maintenance_fee: f64,
) -> CoreResult<WaterBillCalculation> {
    validate_rate_plan(
        pricing_mode,
        flat_rate_per_unit,
        fixed_monthly_amount,
        min_charge,
        tiers,
    )?;
    validate_non_negative_finite(maintenance_fee, "ค่ารักษามิเตอร์")?;

    let units_used = calculate_units_used(prev_reading, curr_reading, is_rollover, dial_max)?;
    let mut breakdown = Vec::new();
    let mut water_charge = 0.0_f64;

    match pricing_mode {
        "flat_per_unit" => {
            let amt = round2(units_used as f64 * flat_rate_per_unit);
            breakdown.push(WaterTierBreakdown {
                label: format!("ค่าน้ำแบบอัตราคงที่ ({units_used} หน่วย)"),
                units: units_used,
                rate_per_unit: round2(flat_rate_per_unit),
                amount: amt,
            });
            water_charge = amt;
        }
        "fixed_monthly" => {
            let amt = round2(fixed_monthly_amount);
            breakdown.push(WaterTierBreakdown {
                label: "ค่าน้ำเหมาจ่ายรายเดือน".into(),
                units: units_used,
                rate_per_unit: amt,
                amount: amt,
            });
            water_charge = amt;
        }
        "tiered" => {
            let mut remaining = units_used;
            for (idx, t) in tiers.iter().enumerate() {
                if remaining <= 0 {
                    break;
                }
                let span_capacity = match t.to_unit {
                    Some(to) => {
                        if idx == 0 && t.from_unit == 0 {
                            to - t.from_unit
                        } else {
                            to - t.from_unit + 1
                        }
                    }
                    None => remaining,
                };
                let tier_units = remaining.min(span_capacity.max(0));
                if tier_units <= 0 {
                    continue;
                }
                let amt = round2(tier_units as f64 * t.rate_per_unit);
                let label = match t.to_unit {
                    Some(to) => format!("ขั้นที่ {} ({}-{} หน่วย)", idx + 1, t.from_unit, to),
                    None => format!("ขั้นที่ {} ({}+ หน่วย)", idx + 1, t.from_unit),
                };
                breakdown.push(WaterTierBreakdown {
                    label,
                    units: tier_units,
                    rate_per_unit: round2(t.rate_per_unit),
                    amount: amt,
                });
                water_charge = round2(water_charge + amt);
                remaining -= tier_units;
            }
            if units_used == 0 {
                breakdown.push(WaterTierBreakdown {
                    label: "ไม่มีการใช้น้ำในรอบบิลนี้ (0 หน่วย)".into(),
                    units: 0,
                    rate_per_unit: 0.0,
                    amount: 0.0,
                });
            }
        }
        _ => {}
    }

    if min_charge > 0.0 && water_charge < min_charge && pricing_mode != "fixed_monthly" {
        let diff = round2(min_charge - water_charge);
        breakdown.push(WaterTierBreakdown {
            label: format!("ปรับเพิ่มเป็นค่าบริการขั้นต่ำ ({min_charge:.2} บาท)"),
            units: 0,
            rate_per_unit: diff,
            amount: diff,
        });
        water_charge = round2(min_charge);
    }

    let maint = round2(maintenance_fee);
    let total_amount = round2(water_charge + maint);

    Ok(WaterBillCalculation {
        units_used,
        water_charge,
        maintenance_fee: maint,
        total_amount,
        breakdown,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn standard_tiers() -> Vec<WaterTierRule> {
        vec![
            WaterTierRule {
                from_unit: 0,
                to_unit: Some(10),
                rate_per_unit: 5.0,
            },
            WaterTierRule {
                from_unit: 11,
                to_unit: Some(30),
                rate_per_unit: 7.0,
            },
            WaterTierRule {
                from_unit: 31,
                to_unit: None,
                rate_per_unit: 10.0,
            },
        ]
    }

    #[test]
    fn flat_and_fixed_calculations_work() {
        let flat = calculate_water_bill(
            100, 115, false, None, "flat_per_unit", 6.5, 0.0, 30.0, &[], 15.0,
        )
        .unwrap();
        assert_eq!(flat.units_used, 15);
        assert_eq!(flat.water_charge, 97.5);
        assert_eq!(flat.maintenance_fee, 15.0);
        assert_eq!(flat.total_amount, 112.5);

        // Min charge kicks in
        let min_flat = calculate_water_bill(
            100, 102, false, None, "flat_per_unit", 5.0, 0.0, 30.0, &[], 10.0,
        )
        .unwrap();
        assert_eq!(min_flat.water_charge, 30.0);
        assert_eq!(min_flat.total_amount, 40.0);

        // Fixed monthly ignores unit multiplication
        let fixed = calculate_water_bill(
            10, 80, false, None, "fixed_monthly", 0.0, 120.0, 0.0, &[], 0.0,
        )
        .unwrap();
        assert_eq!(fixed.units_used, 70);
        assert_eq!(fixed.water_charge, 120.0);
        assert_eq!(fixed.total_amount, 120.0);
    }

    #[test]
    fn tiered_progressive_and_rollover_work() {
        let tiers = standard_tiers();
        // 35 units: 10@5 + 20@7 + 5@10 = 50 + 140 + 50 = 240 + 10 maint = 250
        let calc = calculate_water_bill(
            200, 235, false, None, "tiered", 0.0, 0.0, 20.0, &tiers, 10.0,
        )
        .unwrap();
        assert_eq!(calc.units_used, 35);
        assert_eq!(calc.water_charge, 240.0);
        assert_eq!(calc.total_amount, 250.0);
        assert_eq!(calc.breakdown.len(), 3);

        // Zero units uses min_charge
        let zero = calculate_water_bill(
            235, 235, false, None, "tiered", 0.0, 0.0, 20.0, &tiers, 10.0,
        )
        .unwrap();
        assert_eq!(zero.units_used, 0);
        assert_eq!(zero.water_charge, 20.0);
        assert_eq!(zero.total_amount, 30.0);

        // Reject decreasing reading without rollover flag
        assert!(calculate_water_bill(
            500, 10, false, None, "tiered", 0.0, 0.0, 0.0, &tiers, 10.0,
        )
        .is_err());

        // Rollover 4-digit dial: 9990 -> 15 = 25 units
        let roll = calculate_water_bill(
            9990, 15, true, Some(9999), "flat_per_unit", 5.0, 0.0, 0.0, &[], 0.0,
        )
        .unwrap();
        assert_eq!(roll.units_used, 25);
        assert_eq!(roll.total_amount, 125.0);
    }

    #[test]
    fn validates_tier_gaps_and_periods() {
        let bad_tiers = vec![
            WaterTierRule {
                from_unit: 0,
                to_unit: Some(10),
                rate_per_unit: 5.0,
            },
            WaterTierRule {
                from_unit: 15, // gap!
                to_unit: None,
                rate_per_unit: 8.0,
            },
        ];
        assert!(validate_rate_plan("tiered", 0.0, 0.0, 0.0, &bad_tiers).is_err());
        assert!(validate_billing_period("2026-12").is_ok());
        assert!(validate_billing_period("2026-13").is_err());
    }
}
