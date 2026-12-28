use chrono::{Datelike, NaiveDate};
use rust_decimal::Decimal;

use crate::{CoreError, CoreResult};
use super::models::{
    DepositBalanceChange, DepositInterestResult, DepositInterestSegment, DepositRateEffective,
    InterestBasis, WithdrawalCheckInput, WithdrawalCheckResult,
};
use super::money::{
    bps_to_rate_decimal, checked_sub_satang, days_in_year, decimal_to_satang_half_up,
    require_non_negative_satang, require_positive_satang, round_half_up, satang_to_decimal,
};

/// Calculate traceable Daily Balance deposit interest across `[period_start, period_end]` inclusive.
///
/// Rules (Confirmed Q12 & Q25):
/// - Uses end-of-day balance for each calendar day.
/// - Looks up the latest effective rate with `effective_date <= day`.
/// - Accrues at 6-decimal `Decimal` precision per day (Round Half Up), then sums and rounds
///   once to 2 decimal places (satang) on posting.
/// - Supports `Actual/365` and `Actual/Actual` (366 days in leap years).
/// - Supports optional withholding tax (`wht_rate_bps`, default 0).
pub fn calculate_daily_deposit_interest(
    period_start: NaiveDate,
    period_end: NaiveDate,
    opening_balance_satang: i64,
    daily_changes: &[DepositBalanceChange],
    rate_history: &[DepositRateEffective],
    basis: InterestBasis,
    wht_rate_bps: i64,
) -> CoreResult<DepositInterestResult> {
    if period_end < period_start {
        return Err(CoreError::Validation(
            "วันที่สิ้นสุดรอบคำนวณดอกเบี้ยต้องไม่น้อยกว่าวันที่เริ่มต้น".into(),
        ));
    }
    require_non_negative_satang(opening_balance_satang, "ยอดเงินฝากยกมา")?;
    let wht_rate = bps_to_rate_decimal(wht_rate_bps)?;
    if wht_rate > Decimal::ONE {
        return Err(CoreError::Validation(
            "อัตราภาษีหัก ณ ที่จ่ายต้องไม่เกิน 100%".into(),
        ));
    }
    if rate_history.is_empty() {
        return Err(CoreError::Validation(
            "ไม่พบประวัติอัตราดอกเบี้ยสำหรับผลิตภัณฑ์เงินฝากนี้".into(),
        ));
    }

    let mut sorted_changes = daily_changes.to_vec();
    sorted_changes.sort_by_key(|c| c.date);

    let mut sorted_rates = rate_history.to_vec();
    sorted_rates.sort_by_key(|r| r.effective_date);

    let mut current_balance = opening_balance_satang;
    let mut change_idx = 0usize;

    // Advance any balance changes strictly before period_start
    while change_idx < sorted_changes.len() && sorted_changes[change_idx].date < period_start {
        current_balance = require_non_negative_satang(
            sorted_changes[change_idx].balance_after_satang,
            "ยอดคงเหลือหลังทำรายการ",
        )?;
        change_idx += 1;
    }

    let mut gross_accrued_6dp = Decimal::ZERO;
    let mut segments: Vec<DepositInterestSegment> = Vec::new();

    let mut day = period_start;
    while day <= period_end {
        // Apply all balance changes occurring on `day` to obtain end-of-day balance
        while change_idx < sorted_changes.len() && sorted_changes[change_idx].date == day {
            current_balance = require_non_negative_satang(
                sorted_changes[change_idx].balance_after_satang,
                "ยอดคงเหลือสิ้นวัน",
            )?;
            change_idx += 1;
        }

        // Find latest effective rate <= day
        let active_rate = sorted_rates
            .iter()
            .rev()
            .find(|r| r.effective_date <= day)
            .ok_or_else(|| {
                CoreError::Validation(format!(
                    "ไม่พบอัตราดอกเบี้ยที่มีผลบังคับใช้ ณ วันที่ {}",
                    day
                ))
            })?;

        let rate_dec = bps_to_rate_decimal(active_rate.annual_rate_bps)?;
        let year_days = days_in_year(day.year(), basis);
        let daily_interest_6dp = if current_balance == 0 || active_rate.annual_rate_bps == 0 {
            Decimal::ZERO
        } else {
            let raw = satang_to_decimal(current_balance) * rate_dec / Decimal::from(year_days);
            round_half_up(raw, 6)
        };

        gross_accrued_6dp += daily_interest_6dp;

        if let Some(last) = segments.last_mut() {
            if last.balance_satang == current_balance
                && last.annual_rate_bps == active_rate.annual_rate_bps
                && last.year_basis_days == year_days
            {
                last.end_date = day;
                last.days += 1;
                last.accrued_6dp += daily_interest_6dp;
            } else {
                segments.push(DepositInterestSegment {
                    start_date: day,
                    end_date: day,
                    days: 1,
                    year_basis_days: year_days,
                    balance_satang: current_balance,
                    annual_rate_bps: active_rate.annual_rate_bps,
                    accrued_6dp: daily_interest_6dp,
                });
            }
        } else {
            segments.push(DepositInterestSegment {
                start_date: day,
                end_date: day,
                days: 1,
                year_basis_days: year_days,
                balance_satang: current_balance,
                annual_rate_bps: active_rate.annual_rate_bps,
                accrued_6dp: daily_interest_6dp,
            });
        }

        day = day
            .succ_opt()
            .ok_or_else(|| CoreError::Internal("วันที่เกินขอบเขตปฏิทิน".into()))?;
    }

    let gross_satang = decimal_to_satang_half_up(gross_accrued_6dp)?;
    let wht_satang = if wht_rate_bps == 0 {
        0
    } else {
        decimal_to_satang_half_up(satang_to_decimal(gross_satang) * wht_rate)?
    };
    let net_satang = checked_sub_satang(gross_satang, wht_satang)?;

    Ok(DepositInterestResult {
        period_start,
        period_end,
        gross_accrued_6dp,
        gross_satang,
        wht_satang,
        net_satang,
        segments,
    })
}

/// Validate a withdrawal or account closure request against deposit product rules
/// and determine whether Maker-Checker approval is required (Confirmed Q11 & Q13).
pub fn validate_withdrawal(input: &WithdrawalCheckInput) -> CoreResult<WithdrawalCheckResult> {
    if input.account_status != "open" {
        return Err(CoreError::Validation(format!(
            "ไม่สามารถถอนเงินได้ เนื่องจากบัญชีอยู่ในสถานะ '{}'",
            input.account_status
        )));
    }
    require_positive_satang(input.withdraw_amount_satang, "ยอดเงินที่ขอถอน")?;
    require_non_negative_satang(input.current_balance_satang, "ยอดเงินคงเหลือ")?;
    require_non_negative_satang(input.min_balance_satang, "ยอดคงเหลือขั้นต่ำ")?;

    if input.transaction_date < input.opened_date {
        return Err(CoreError::Validation(
            "วันที่ทำรายการต้องไม่น้อยกว่าวันที่เปิดบัญชี".into(),
        ));
    }

    if input.withdraw_amount_satang > input.current_balance_satang {
        return Err(CoreError::Validation(
            "ยอดเงินในบัญชีไม่เพียงพอสำหรับการถอน".into(),
        ));
    }

    let balance_after_satang =
        checked_sub_satang(input.current_balance_satang, input.withdraw_amount_satang)?;

    if input.is_closure {
        if balance_after_satang != 0 {
            return Err(CoreError::Validation(
                "การปิดบัญชีต้องถอนยอดคงเหลือทั้งหมดให้เป็น 0.00 บาท".into(),
            ));
        }
    } else {
        // Lock period check (Special / Monthly Commitment savings)
        if input.lock_days > 0 {
            let held_days = (input.transaction_date - input.opened_date).num_days();
            if held_days < i64::from(input.lock_days) {
                return Err(CoreError::Validation(format!(
                    "บัญชีนี้ติดเงื่อนไขล็อกการถอน {} วัน (ฝากมาแล้ว {} วัน)",
                    input.lock_days, held_days
                )));
            }
        }

        // Monthly withdrawal frequency cap
        if let Some(max_count) = input.max_withdrawals_per_month {
            if input.withdrawals_this_month >= max_count {
                return Err(CoreError::Validation(format!(
                    "ถอนเงินครบโควตาสูงสุด {} ครั้งต่อเดือนแล้ว",
                    max_count
                )));
            }
        }

        // Minimum balance check
        if balance_after_satang < input.min_balance_satang {
            return Err(CoreError::Validation(format!(
                "ยอดเงินคงเหลือหลังถอนต้องไม่ต่ำกว่า {:.2} บาท",
                satang_to_decimal(input.min_balance_satang)
            )));
        }
    }

    let requires_maker_checker = input.is_closure
        || (input.approval_threshold_satang >= 0
            && input.withdraw_amount_satang > input.approval_threshold_satang);

    Ok(WithdrawalCheckResult {
        balance_after_satang,
        requires_maker_checker,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn test_deposit_interest_full_non_leap_year_exact() {
        // 10,000.00 THB at 2.00% p.a. for full year 2025 (365 days) = 200.00 THB
        let res = calculate_daily_deposit_interest(
            d(2025, 1, 1),
            d(2025, 12, 31),
            1_000_000, // 10,000.00 THB
            &[],
            &[DepositRateEffective {
                effective_date: d(2025, 1, 1),
                annual_rate_bps: 200, // 2.00%
            }],
            InterestBasis::Actual365,
            0,
        )
        .unwrap();

        assert_eq!(res.segments.len(), 1);
        assert_eq!(res.segments[0].days, 365);
        assert_eq!(res.gross_satang, 20_000); // 200.00 THB
        assert_eq!(res.wht_satang, 0);
        assert_eq!(res.net_satang, 20_000);
    }

    #[test]
    fn test_deposit_interest_leap_year_actual_actual_vs_actual_365() {
        // Leap year 2024 has 366 days. 10,000.00 THB at 3.66% p.a.:
        // Actual/Actual: daily = 10,000 * 0.0366 / 366 = 1.000000 THB/day -> 366.00 THB
        let res_aa = calculate_daily_deposit_interest(
            d(2024, 1, 1),
            d(2024, 12, 31),
            1_000_000,
            &[],
            &[DepositRateEffective {
                effective_date: d(2024, 1, 1),
                annual_rate_bps: 366,
            }],
            InterestBasis::ActualActual,
            0,
        )
        .unwrap();
        assert_eq!(res_aa.gross_satang, 36_600);
        assert_eq!(res_aa.segments[0].year_basis_days, 366);

        // Actual/365 on 366 days: daily = 10,000 * 0.0365 / 365 = 1.000000 THB/day -> 366.00 THB
        let res_365 = calculate_daily_deposit_interest(
            d(2024, 1, 1),
            d(2024, 12, 31),
            1_000_000,
            &[],
            &[DepositRateEffective {
                effective_date: d(2024, 1, 1),
                annual_rate_bps: 365,
            }],
            InterestBasis::Actual365,
            0,
        )
        .unwrap();
        assert_eq!(res_365.gross_satang, 36_600);
    }

    #[test]
    fn test_deposit_interest_mid_period_rate_change_and_balance_change() {
        // Jan 1..Jan 10 (10 days): 10,000 THB @ 3.65% = 1.00/day -> 10.00 THB
        // Jan 11..Jan 20 (10 days): deposit +10,000 -> 20,000 THB @ 3.65% = 2.00/day -> 20.00 THB
        // Jan 21..Jan 31 (11 days): rate changes to 7.30% -> 20,000 THB @ 7.30% = 4.00/day -> 44.00 THB
        // Total = 74.00 THB = 7,400 satang
        let res = calculate_daily_deposit_interest(
            d(2025, 1, 1),
            d(2025, 1, 31),
            1_000_000,
            &[DepositBalanceChange {
                date: d(2025, 1, 11),
                balance_after_satang: 2_000_000,
            }],
            &[
                DepositRateEffective {
                    effective_date: d(2025, 1, 1),
                    annual_rate_bps: 365,
                },
                DepositRateEffective {
                    effective_date: d(2025, 1, 21),
                    annual_rate_bps: 730,
                },
            ],
            InterestBasis::Actual365,
            1500, // 15% WHT -> 11.10 THB -> net 62.90 THB
        )
        .unwrap();

        assert_eq!(res.segments.len(), 3);
        assert_eq!(res.gross_satang, 7_400);
        assert_eq!(res.wht_satang, 1_110);
        assert_eq!(res.net_satang, 6_290);
    }

    #[test]
    fn test_deposit_interest_missing_rate_history_rejected() {
        let err = calculate_daily_deposit_interest(
            d(2025, 1, 1),
            d(2025, 1, 10),
            100_000,
            &[],
            &[DepositRateEffective {
                effective_date: d(2025, 1, 5),
                annual_rate_bps: 200,
            }],
            InterestBasis::Actual365,
            0,
        );
        assert!(err.is_err());
    }

    #[test]
    fn test_withdrawal_rules_and_maker_checker_threshold() {
        let base = WithdrawalCheckInput {
            account_status: "open".into(),
            current_balance_satang: 500_000, // 5,000 THB
            withdraw_amount_satang: 100_000, // 1,000 THB
            min_balance_satang: 50_000,      // 500 THB
            is_closure: false,
            opened_date: d(2025, 1, 1),
            transaction_date: d(2025, 2, 1),
            lock_days: 30,
            max_withdrawals_per_month: Some(2),
            withdrawals_this_month: 1,
            approval_threshold_satang: 200_000, // 2,000 THB
        };

        // Within threshold -> immediate
        let ok = validate_withdrawal(&base).unwrap();
        assert_eq!(ok.balance_after_satang, 400_000);
        assert!(!ok.requires_maker_checker);

        // Above threshold -> requires Maker-Checker
        let mut big = base.clone();
        big.withdraw_amount_satang = 300_000;
        assert!(validate_withdrawal(&big).unwrap().requires_maker_checker);

        // Violates min balance
        let mut too_low = base.clone();
        too_low.withdraw_amount_satang = 460_000;
        assert!(validate_withdrawal(&too_low).is_err());

        // Insufficient balance
        let mut over = base.clone();
        over.withdraw_amount_satang = 600_000;
        assert!(validate_withdrawal(&over).is_err());

        // Lock days violation
        let mut locked = base.clone();
        locked.transaction_date = d(2025, 1, 20);
        assert!(validate_withdrawal(&locked).is_err());

        // Monthly count violation
        let mut capped = base.clone();
        capped.withdrawals_this_month = 2;
        assert!(validate_withdrawal(&capped).is_err());

        // Closure allows zeroing below min balance but requires Maker-Checker
        let mut close = base.clone();
        close.is_closure = true;
        close.withdraw_amount_satang = 500_000;
        let close_res = validate_withdrawal(&close).unwrap();
        assert_eq!(close_res.balance_after_satang, 0);
        assert!(close_res.requires_maker_checker);
    }
}
