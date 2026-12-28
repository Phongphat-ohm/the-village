use rust_decimal::prelude::*;
use rust_decimal::Decimal;

use crate::{CoreError, CoreResult};
use super::models::InterestBasis;

/// 100 satang = 1.00 THB
pub const SATANG_PER_BAHT: i64 = 100;

/// 10,000 basis points = 100.00%
pub const BPS_SCALE: i64 = 10_000;

/// Statutory Civil & Commercial Code interest cap warning threshold (15.00% p.a. = 1,500 bps)
pub const STATUTORY_LOAN_RATE_WARNING_BPS: i64 = 1_500;

/// Convert integer satang to exact `Decimal` in THB (scale 2).
pub fn satang_to_decimal(satang: i64) -> Decimal {
    Decimal::new(satang, 2)
}

/// Round a `Decimal` using standard financial Round Half Up (`MidpointAwayFromZero`).
pub fn round_half_up(value: Decimal, dp: u32) -> Decimal {
    value.round_dp_with_strategy(dp, RoundingStrategy::MidpointAwayFromZero)
}

/// Convert a THB `Decimal` amount to integer satang using Round Half Up.
pub fn decimal_to_satang_half_up(value: Decimal) -> CoreResult<i64> {
    let scaled = value
        .checked_mul(Decimal::from(SATANG_PER_BAHT))
        .ok_or_else(|| CoreError::Validation("ยอดเงินเกินขอบเขตที่ระบบรองรับ".into()))?;
    let rounded = round_half_up(scaled, 0);
    rounded
        .to_i64()
        .ok_or_else(|| CoreError::Validation("ยอดเงินสตางค์เกินขอบเขตจำนวนเต็ม 64 บิต".into()))
}

/// Convert basis points (e.g. 1250 = 12.50%) to fractional rate `Decimal` (0.1250).
pub fn bps_to_rate_decimal(bps: i64) -> CoreResult<Decimal> {
    if bps < 0 {
        return Err(CoreError::Validation("อัตราดอกเบี้ยหรืออัตราส่วนต้องไม่ติดลบ".into()));
    }
    Ok(Decimal::new(bps, 4))
}

/// Validate strictly positive satang amount (> 0).
pub fn require_positive_satang(amount: i64, field_label: &str) -> CoreResult<i64> {
    if amount <= 0 {
        return Err(CoreError::Validation(format!(
            "{} ต้องมากกว่า 0.00 บาท",
            field_label
        )));
    }
    Ok(amount)
}

/// Validate non-negative satang amount (>= 0).
pub fn require_non_negative_satang(amount: i64, field_label: &str) -> CoreResult<i64> {
    if amount < 0 {
        return Err(CoreError::Validation(format!(
            "{} ต้องไม่ติดลบ",
            field_label
        )));
    }
    Ok(amount)
}

pub fn checked_add_satang(a: i64, b: i64) -> CoreResult<i64> {
    a.checked_add(b)
        .ok_or_else(|| CoreError::Validation("ผลรวมยอดเงินเกินขอบเขตที่รองรับ".into()))
}

pub fn checked_sub_satang(a: i64, b: i64) -> CoreResult<i64> {
    a.checked_sub(b)
        .ok_or_else(|| CoreError::Validation("ผลต่างยอดเงินเกินขอบเขตที่รองรับ".into()))
}

pub fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

pub fn days_in_year(year: i32, basis: InterestBasis) -> u32 {
    match basis {
        InterestBasis::Actual365 => 365,
        InterestBasis::ActualActual => {
            if is_leap_year(year) {
                366
            } else {
                365
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn test_satang_round_half_up_exact() {
        assert_eq!(
            decimal_to_satang_half_up(Decimal::from_str("123.455").unwrap()).unwrap(),
            12_346
        );
        assert_eq!(
            decimal_to_satang_half_up(Decimal::from_str("123.454").unwrap()).unwrap(),
            12_345
        );
        assert_eq!(
            decimal_to_satang_half_up(Decimal::from_str("0.005").unwrap()).unwrap(),
            1
        );
        assert_eq!(
            decimal_to_satang_half_up(Decimal::from_str("0.004999").unwrap()).unwrap(),
            0
        );
    }

    #[test]
    fn test_bps_and_validations() {
        assert_eq!(
            bps_to_rate_decimal(1250).unwrap(),
            Decimal::from_str("0.1250").unwrap()
        );
        assert!(bps_to_rate_decimal(-1).is_err());
        assert!(require_positive_satang(0, "จำนวนเงิน").is_err());
        assert!(require_positive_satang(1, "จำนวนเงิน").is_ok());
        assert!(require_non_negative_satang(0, "ยอดคงเหลือ").is_ok());
        assert!(require_non_negative_satang(-1, "ยอดคงเหลือ").is_err());
    }

    #[test]
    fn test_leap_year_and_day_basis() {
        assert!(is_leap_year(2024));
        assert!(is_leap_year(2028));
        assert!(is_leap_year(2000));
        assert!(!is_leap_year(2025));
        assert!(!is_leap_year(2100));

        assert_eq!(days_in_year(2024, InterestBasis::Actual365), 365);
        assert_eq!(days_in_year(2024, InterestBasis::ActualActual), 366);
        assert_eq!(days_in_year(2025, InterestBasis::ActualActual), 365);
    }
}
