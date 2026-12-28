use chrono::{Datelike, NaiveDate};
use rust_decimal::{Decimal, MathematicalOps};

use crate::{CoreError, CoreResult};
use super::models::{
    AgingBucket, EarlySettlementInput, EarlySettlementQuote, InstallmentStatus, InterestBasis,
    LoanContractStatus, LoanInterestMethod, LoanScheduleInput, LoanScheduleResult, LoanScheduleRow,
    PenaltyType, RepaymentAllocationInput, RepaymentAllocationResult, RepaymentFrequency,
};
use super::money::{
    bps_to_rate_decimal, checked_add_satang, checked_sub_satang, days_in_year,
    decimal_to_satang_half_up, is_leap_year, require_non_negative_satang, require_positive_satang,
    satang_to_decimal,
};

/// Add `months` to a `NaiveDate`, clamping day-of-month to the target month's last day
/// (e.g. Jan 31 + 1 month -> Feb 28 or Feb 29 in a leap year).
pub fn add_months_clamped(date: NaiveDate, months: u32) -> CoreResult<NaiveDate> {
    let total_months = (date.year() as i64) * 12 + (date.month() as i64 - 1) + (months as i64);
    let target_year = (total_months.div_euclid(12)) as i32;
    let target_month = (total_months.rem_euclid(12) + 1) as u32;
    let max_day = days_in_month(target_year, target_month);
    let target_day = date.day().min(max_day);
    NaiveDate::from_ymd_opt(target_year, target_month, target_day)
        .ok_or_else(|| CoreError::Internal("ไม่สามารถคำนวณวันครบกำหนดงวดได้".into()))
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

/// Compute exact actual-day interest between `(from_date, to_date]` splitting across
/// leap-year / non-leap-year boundaries when `ActualActual` is selected.
pub fn calculate_actual_day_interest_satang(
    principal_satang: i64,
    annual_rate_bps: i64,
    from_date: NaiveDate,
    to_date: NaiveDate,
    basis: InterestBasis,
) -> CoreResult<i64> {
    require_non_negative_satang(principal_satang, "เงินต้น")?;
    let rate = bps_to_rate_decimal(annual_rate_bps)?;
    if to_date <= from_date || principal_satang == 0 || annual_rate_bps == 0 {
        return Ok(0);
    }

    let principal_dec = satang_to_decimal(principal_satang);
    let mut total_interest = Decimal::ZERO;

    match basis {
        InterestBasis::Actual365 => {
            let days = (to_date - from_date).num_days();
            total_interest = principal_dec * rate * Decimal::from(days) / Decimal::from(365u32);
        }
        InterestBasis::ActualActual => {
            let mut cursor = from_date;
            while cursor < to_date {
                let next_day = cursor
                    .succ_opt()
                    .ok_or_else(|| CoreError::Internal("วันที่เกินขอบเขตปฏิทิน".into()))?;
                let year_days = days_in_year(next_day.year(), InterestBasis::ActualActual);
                total_interest += principal_dec * rate / Decimal::from(year_days);
                cursor = next_day;
            }
        }
    }

    decimal_to_satang_half_up(total_interest)
}

fn resolve_due_dates(input: &LoanScheduleInput) -> CoreResult<Vec<NaiveDate>> {
    if input.term_count == 0 {
        return Err(CoreError::Validation("จำนวนงวดต้องมากกว่า 0".into()));
    }
    match input.frequency {
        RepaymentFrequency::Custom | RepaymentFrequency::Bullet => {
            let dates = input.custom_due_dates.as_ref().ok_or_else(|| {
                CoreError::Validation("กรุณาระบุวันครบกำหนดชำระสำหรับรูปแบบงวดที่เลือก".into())
            })?;
            if dates.len() != input.term_count as usize {
                return Err(CoreError::Validation(format!(
                    "จำนวนวันครบกำหนด ({}) ต้องตรงกับจำนวนงวด ({})",
                    dates.len(),
                    input.term_count
                )));
            }
            let mut prev = input.disbursement_date;
            for &dt in dates {
                if dt <= prev {
                    return Err(CoreError::Validation(
                        "วันครบกำหนดแต่ละงวดต้องเรียงลำดับเพิ่มขึ้นและมากกว่าวันเบิกจ่าย".into(),
                    ));
                }
                prev = dt;
            }
            Ok(dates.clone())
        }
        freq => {
            let step = freq.months_per_period().unwrap_or(1);
            let mut dates = Vec::with_capacity(input.term_count as usize);
            for i in 1..=input.term_count {
                dates.push(add_months_clamped(input.disbursement_date, step * i)?);
            }
            Ok(dates)
        }
    }
}

/// Generate a complete Decimal-safe amortization schedule (Confirmed Q14 & Q25).
///
/// Guarantees:
/// - Zero floating-point arithmetic.
/// - Round Half Up to 2 decimal places (satang).
/// - Residual principal satang adjusted on the final installment so `SUM(principal_due) == principal_satang`.
pub fn generate_loan_schedule(input: &LoanScheduleInput) -> CoreResult<LoanScheduleResult> {
    require_positive_satang(input.principal_satang, "ยอดเงินกู้")?;
    let annual_rate = bps_to_rate_decimal(input.annual_rate_bps)?;
    let due_dates = resolve_due_dates(input)?;
    let n = input.term_count;

    let mut rows = Vec::with_capacity(n as usize);
    let mut total_interest_satang: i64 = 0;

    match input.interest_method {
        LoanInterestMethod::ReducingPmt => {
            let periods_per_year = input.frequency.periods_per_year().ok_or_else(|| {
                CoreError::Validation(
                    "วิธีลดต้นลดดอกค่างวดเท่ากัน (PMT) ใช้ได้กับงวดปกติ (รายเดือน/ไตรมาส/6 เดือน/รายปี) เท่านั้น"
                        .into(),
                )
            })?;
            let periodic_rate = annual_rate / Decimal::from(periods_per_year);
            let p_dec = satang_to_decimal(input.principal_satang);

            let pmt_satang = if periodic_rate.is_zero() {
                decimal_to_satang_half_up(p_dec / Decimal::from(n))?
            } else {
                let one_plus_r_pow_n = (Decimal::ONE + periodic_rate).powu(u64::from(n));
                let denom = one_plus_r_pow_n - Decimal::ONE;
                let pmt_dec = p_dec * (periodic_rate * one_plus_r_pow_n) / denom;
                decimal_to_satang_half_up(pmt_dec)?
            };

            let mut remaining = input.principal_satang;
            for (idx, &due_date) in due_dates.iter().enumerate() {
                let inst_no = (idx as u32) + 1;
                let interest_satang = if periodic_rate.is_zero() {
                    0
                } else {
                    decimal_to_satang_half_up(satang_to_decimal(remaining) * periodic_rate)?
                };
                let principal_satang = if inst_no == n {
                    remaining
                } else {
                    let computed = pmt_satang.saturating_sub(interest_satang).max(0);
                    computed.min(remaining)
                };
                remaining = checked_sub_satang(remaining, principal_satang)?;
                total_interest_satang = checked_add_satang(total_interest_satang, interest_satang)?;

                rows.push(LoanScheduleRow {
                    installment_no: inst_no,
                    due_date,
                    principal_due_satang: principal_satang,
                    interest_due_satang: interest_satang,
                    paid_principal_satang: 0,
                    paid_interest_satang: 0,
                    paid_penalty_satang: 0,
                    remaining_principal_after_satang: remaining,
                    status: InstallmentStatus::Upcoming,
                });
            }
        }
        LoanInterestMethod::ReducingEqualPrincipal => {
            let base_principal = input.principal_satang / i64::from(n);
            let mut remaining = input.principal_satang;
            let mut prev_date = input.disbursement_date;

            for (idx, &due_date) in due_dates.iter().enumerate() {
                let inst_no = (idx as u32) + 1;
                let interest_satang = calculate_actual_day_interest_satang(
                    remaining,
                    input.annual_rate_bps,
                    prev_date,
                    due_date,
                    input.interest_basis,
                )?;
                let principal_satang = if inst_no == n {
                    remaining
                } else {
                    base_principal.min(remaining)
                };
                remaining = checked_sub_satang(remaining, principal_satang)?;
                total_interest_satang = checked_add_satang(total_interest_satang, interest_satang)?;
                prev_date = due_date;

                rows.push(LoanScheduleRow {
                    installment_no: inst_no,
                    due_date,
                    principal_due_satang: principal_satang,
                    interest_due_satang: interest_satang,
                    paid_principal_satang: 0,
                    paid_interest_satang: 0,
                    paid_penalty_satang: 0,
                    remaining_principal_after_satang: remaining,
                    status: InstallmentStatus::Upcoming,
                });
            }
        }
        LoanInterestMethod::FlatRate => {
            let total_flat_interest_satang = match input.frequency.periods_per_year() {
                Some(ppy) => {
                    let years = Decimal::from(n) / Decimal::from(ppy);
                    decimal_to_satang_half_up(
                        satang_to_decimal(input.principal_satang) * annual_rate * years,
                    )?
                }
                None => {
                    let last_due = *due_dates.last().unwrap();
                    calculate_actual_day_interest_satang(
                        input.principal_satang,
                        input.annual_rate_bps,
                        input.disbursement_date,
                        last_due,
                        input.interest_basis,
                    )?
                }
            };

            let base_principal = input.principal_satang / i64::from(n);
            let base_interest = total_flat_interest_satang / i64::from(n);
            let mut remaining_principal = input.principal_satang;
            let mut remaining_interest = total_flat_interest_satang;

            for (idx, &due_date) in due_dates.iter().enumerate() {
                let inst_no = (idx as u32) + 1;
                let principal_satang = if inst_no == n {
                    remaining_principal
                } else {
                    base_principal
                };
                let interest_satang = if inst_no == n {
                    remaining_interest
                } else {
                    base_interest
                };
                remaining_principal = checked_sub_satang(remaining_principal, principal_satang)?;
                remaining_interest = checked_sub_satang(remaining_interest, interest_satang)?;
                total_interest_satang = checked_add_satang(total_interest_satang, interest_satang)?;

                rows.push(LoanScheduleRow {
                    installment_no: inst_no,
                    due_date,
                    principal_due_satang: principal_satang,
                    interest_due_satang: interest_satang,
                    paid_principal_satang: 0,
                    paid_interest_satang: 0,
                    paid_penalty_satang: 0,
                    remaining_principal_after_satang: remaining_principal,
                    status: InstallmentStatus::Upcoming,
                });
            }
        }
    }

    let total_payable_satang = checked_add_satang(input.principal_satang, total_interest_satang)?;

    Ok(LoanScheduleResult {
        total_principal_satang: input.principal_satang,
        total_interest_satang,
        total_payable_satang,
        rows,
    })
}

/// Calculate late payment penalty for an overdue installment (Confirmed Q16).
pub fn calculate_late_penalty(
    overdue_base_satang: i64,
    due_date: NaiveDate,
    as_of_date: NaiveDate,
    grace_period_days: u32,
    penalty_type: PenaltyType,
    penalty_value: i64,
    basis: InterestBasis,
) -> CoreResult<i64> {
    require_non_negative_satang(overdue_base_satang, "ยอดค้างชำระ")?;
    if overdue_base_satang == 0 || as_of_date <= due_date {
        return Ok(0);
    }
    let dpd = (as_of_date - due_date).num_days();
    if dpd <= i64::from(grace_period_days) {
        return Ok(0);
    }

    match penalty_type {
        PenaltyType::None => Ok(0),
        PenaltyType::FixedPerInstallment => require_non_negative_satang(penalty_value, "ค่าปรับคงที่"),
        PenaltyType::PercentPerAnnum => {
            calculate_actual_day_interest_satang(
                overdue_base_satang,
                penalty_value,
                due_date,
                as_of_date,
                basis,
            )
        }
    }
}

/// Classify loan overdue aging bucket & contract status (Confirmed Q26).
pub fn classify_aging(
    earliest_unpaid_due_date: Option<NaiveDate>,
    as_of_date: NaiveDate,
    grace_period_days: u32,
    npl_days_threshold: u32,
) -> (i64, AgingBucket, LoanContractStatus) {
    let Some(due) = earliest_unpaid_due_date else {
        return (0, AgingBucket::Current, LoanContractStatus::Closed);
    };
    let dpd = (as_of_date - due).num_days().max(0);
    let bucket = match dpd {
        0 => AgingBucket::Current,
        1..=30 => AgingBucket::Days1To30,
        31..=60 => AgingBucket::Days31To60,
        61..=90 => AgingBucket::Days61To90,
        _ => AgingBucket::Over90,
    };
    let status = if dpd > i64::from(npl_days_threshold) {
        LoanContractStatus::Defaulted
    } else if dpd > i64::from(grace_period_days) {
        LoanContractStatus::Overdue
    } else {
        LoanContractStatus::Active
    };
    (dpd, bucket, status)
}

/// Allocate a regular loan repayment following Confirmed Q18:
/// 1. Waterfall strictly: Penalty -> Interest -> Principal.
/// 2. Partial payments supported (`InstallmentStatus::Partial`).
/// 3. Overpayment beyond currently due installments is held as **Advance Installment**
///    (`alloc_advance_satang` / `new_advance_credit_satang`) — NEVER auto-curtails principal.
/// 4. If all installments become paid, marks `is_fully_closed = true`.
pub fn allocate_repayment(input: &RepaymentAllocationInput) -> CoreResult<RepaymentAllocationResult> {
    require_positive_satang(input.payment_amount_satang, "ยอดเงินรับชำระ")?;
    require_non_negative_satang(input.pending_penalty_satang, "ค่าปรับค้างชำระ")?;
    require_non_negative_satang(input.existing_advance_credit_satang, "ยอดชำระล่วงหน้ายกมา")?;

    let mut schedules = input.schedules.clone();
    let mut pool = checked_add_satang(
        input.payment_amount_satang,
        input.existing_advance_credit_satang,
    )?;

    // 1. Penalty first
    let alloc_penalty_satang = pool.min(input.pending_penalty_satang);
    pool = checked_sub_satang(pool, alloc_penalty_satang)?;

    // Determine which installments are eligible to receive payment now:
    // - All unpaid installments with due_date <= payment_date
    // - If none are due yet (paying on-time/slightly early for next installment), allow paying
    //   the single earliest unpaid installment so regular pre-due-date counter payments work smoothly.
    let has_due_unpaid = schedules.iter().any(|row| {
        row.status != InstallmentStatus::Paid
            && row.status != InstallmentStatus::Waived
            && row.due_date <= input.payment_date
    });
    let first_unpaid_no = schedules
        .iter()
        .find(|row| {
            row.status != InstallmentStatus::Paid && row.status != InstallmentStatus::Waived
        })
        .map(|r| r.installment_no);

    let mut alloc_interest_satang: i64 = 0;
    let mut alloc_principal_satang: i64 = 0;

    for row in schedules.iter_mut() {
        if pool == 0 {
            break;
        }
        if row.status == InstallmentStatus::Paid || row.status == InstallmentStatus::Waived {
            continue;
        }
        let eligible = if has_due_unpaid {
            row.due_date <= input.payment_date
        } else {
            Some(row.installment_no) == first_unpaid_no
        };
        if !eligible {
            continue;
        }

        // Attach penalty credit proportionally to first due unpaid row for traceability
        if alloc_penalty_satang > 0 && row.paid_penalty_satang == 0 && Some(row.installment_no) == first_unpaid_no {
            row.paid_penalty_satang = checked_add_satang(row.paid_penalty_satang, alloc_penalty_satang)?;
        }

        // 2. Interest next
        let rem_int = row.remaining_interest_due();
        if rem_int > 0 && pool > 0 {
            let pay_int = pool.min(rem_int);
            row.paid_interest_satang = checked_add_satang(row.paid_interest_satang, pay_int)?;
            alloc_interest_satang = checked_add_satang(alloc_interest_satang, pay_int)?;
            pool = checked_sub_satang(pool, pay_int)?;
        }

        // 3. Principal last
        let rem_prin = row.remaining_principal_due();
        if rem_prin > 0 && pool > 0 {
            let pay_prin = pool.min(rem_prin);
            row.paid_principal_satang = checked_add_satang(row.paid_principal_satang, pay_prin)?;
            alloc_principal_satang = checked_add_satang(alloc_principal_satang, pay_prin)?;
            pool = checked_sub_satang(pool, pay_prin)?;
        }

        if row.remaining_interest_due() == 0 && row.remaining_principal_due() == 0 {
            row.status = InstallmentStatus::Paid;
        } else if row.paid_interest_satang > 0 || row.paid_principal_satang > 0 {
            row.status = InstallmentStatus::Partial;
        }
    }

    // Any remaining pool is held as Advance Installment (Confirmed Q18)
    let new_advance_credit_satang = pool;
    let alloc_advance_satang = new_advance_credit_satang
        .saturating_sub(input.existing_advance_credit_satang)
        .max(0);

    let remaining_principal_satang: i64 = schedules
        .iter()
        .filter(|r| r.status != InstallmentStatus::Waived)
        .map(|r| r.remaining_principal_due())
        .sum();
    let remaining_interest_satang: i64 = schedules
        .iter()
        .filter(|r| r.status != InstallmentStatus::Waived)
        .map(|r| r.remaining_interest_due())
        .sum();
    let unpaid_penalty_after = input.pending_penalty_satang - alloc_penalty_satang;

    let is_fully_closed =
        remaining_principal_satang == 0 && remaining_interest_satang == 0 && unpaid_penalty_after == 0;

    Ok(RepaymentAllocationResult {
        alloc_penalty_satang,
        alloc_interest_satang,
        alloc_principal_satang,
        alloc_advance_satang,
        new_advance_credit_satang,
        updated_schedules: schedules,
        remaining_principal_satang,
        is_fully_closed,
    })
}

/// Calculate Early Settlement payoff quote (Confirmed Q16).
pub fn calculate_early_settlement(input: &EarlySettlementInput) -> CoreResult<EarlySettlementQuote> {
    require_positive_satang(input.outstanding_principal_satang, "เงินต้นคงเหลือ")?;
    require_non_negative_satang(input.unpaid_billed_interest_satang, "ดอกเบี้ยค้างชำระ")?;
    require_non_negative_satang(
        input.remaining_unearned_flat_interest_satang,
        "ดอกเบี้ยคงที่ที่ยังไม่ถึงกำหนด",
    )?;
    require_non_negative_satang(input.unpaid_penalty_satang, "ค่าปรับค้างชำระ")?;
    require_non_negative_satang(input.existing_advance_credit_satang, "ยอดชำระล่วงหน้าคงเหลือ")?;

    let (accrued_interest_satang, flat_interest_rebate_satang) = match input.interest_method {
        LoanInterestMethod::ReducingPmt | LoanInterestMethod::ReducingEqualPrincipal => {
            let daily_accrued = calculate_actual_day_interest_satang(
                input.outstanding_principal_satang,
                input.annual_rate_bps,
                input.last_interest_date,
                input.settlement_date,
                input.interest_basis,
            )?;
            (
                checked_add_satang(input.unpaid_billed_interest_satang, daily_accrued)?,
                0,
            )
        }
        LoanInterestMethod::FlatRate => {
            let rebate_rate = bps_to_rate_decimal(input.flat_rate_rebate_bps)?;
            if rebate_rate > Decimal::ONE {
                return Err(CoreError::Validation(
                    "อัตราส่วนลดดอกเบี้ยปิดบัญชีก่อนกำหนดต้องไม่เกิน 100%".into(),
                ));
            }
            let rebate = decimal_to_satang_half_up(
                satang_to_decimal(input.remaining_unearned_flat_interest_satang) * rebate_rate,
            )?;
            let net_unearned =
                checked_sub_satang(input.remaining_unearned_flat_interest_satang, rebate)?;
            (
                checked_add_satang(input.unpaid_billed_interest_satang, net_unearned)?,
                rebate,
            )
        }
    };

    let gross = checked_add_satang(
        checked_add_satang(input.outstanding_principal_satang, accrued_interest_satang)?,
        input.unpaid_penalty_satang,
    )?;
    let advance_credit_applied_satang = input.existing_advance_credit_satang.min(gross);
    let net_payoff_satang = checked_sub_satang(gross, advance_credit_applied_satang)?;

    Ok(EarlySettlementQuote {
        principal_satang: input.outstanding_principal_satang,
        accrued_interest_satang,
        flat_interest_rebate_satang,
        penalty_satang: input.unpaid_penalty_satang,
        advance_credit_applied_satang,
        net_payoff_satang,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn test_reducing_pmt_12_months_exact_principal_sum() {
        // 12,000.00 THB @ 12.00% p.a. (1% / month), 12 monthly installments
        let sched = generate_loan_schedule(&LoanScheduleInput {
            principal_satang: 1_200_000,
            annual_rate_bps: 1200,
            interest_method: LoanInterestMethod::ReducingPmt,
            frequency: RepaymentFrequency::Monthly,
            term_count: 12,
            disbursement_date: d(2025, 1, 31),
            interest_basis: InterestBasis::Actual365,
            custom_due_dates: None,
        })
        .unwrap();

        assert_eq!(sched.rows.len(), 12);
        // Jan 31 + 1 month -> Feb 28, 2025 (clamped)
        assert_eq!(sched.rows[0].due_date, d(2025, 2, 28));
        // Standard PMT for 12,000 @ 1%/mo x 12 = 1,066.19 THB (106,619 satang)
        assert_eq!(
            sched.rows[0].principal_due_satang + sched.rows[0].interest_due_satang,
            106_619
        );
        assert_eq!(sched.rows[0].interest_due_satang, 12_000); // 120.00 THB
        assert_eq!(sched.rows.last().unwrap().remaining_principal_after_satang, 0);
        let sum_prin: i64 = sched.rows.iter().map(|r| r.principal_due_satang).sum();
        assert_eq!(sum_prin, 1_200_000);
    }

    #[test]
    fn test_reducing_equal_principal_actual_days_and_leap_year() {
        // 10,000.00 THB @ 3.66% p.a. across 2024 leap year (2 installments: Jul 1, Jan 1 2025)
        let sched = generate_loan_schedule(&LoanScheduleInput {
            principal_satang: 1_000_000,
            annual_rate_bps: 366,
            interest_method: LoanInterestMethod::ReducingEqualPrincipal,
            frequency: RepaymentFrequency::SemiAnnual,
            term_count: 2,
            disbursement_date: d(2024, 1, 1),
            interest_basis: InterestBasis::ActualActual,
            custom_due_dates: None,
        })
        .unwrap();

        assert_eq!(sched.rows.len(), 2);
        assert_eq!(sched.rows[0].principal_due_satang, 500_000);
        assert_eq!(sched.rows[1].principal_due_satang, 500_000);
        // 2024-01-01 to 2024-07-01 = 182 days in 366-day year -> 10,000 * 0.0366 * 182 / 366 = 182.00 THB
        assert_eq!(sched.rows[0].interest_due_satang, 18_200);
        assert_eq!(sched.rows[1].remaining_principal_after_satang, 0);
    }

    #[test]
    fn test_flat_rate_quarterly_and_residual_adjustment() {
        // 10,000.00 THB @ 10.00% p.a., 3 quarterly installments (0.75 year -> 750.00 THB total interest)
        let sched = generate_loan_schedule(&LoanScheduleInput {
            principal_satang: 1_000_000,
            annual_rate_bps: 1000,
            interest_method: LoanInterestMethod::FlatRate,
            frequency: RepaymentFrequency::Quarterly,
            term_count: 3,
            disbursement_date: d(2025, 1, 1),
            interest_basis: InterestBasis::Actual365,
            custom_due_dates: None,
        })
        .unwrap();

        assert_eq!(sched.total_principal_satang, 1_000_000);
        assert_eq!(sched.total_interest_satang, 75_000); // 750.00 THB
        let sum_prin: i64 = sched.rows.iter().map(|r| r.principal_due_satang).sum();
        assert_eq!(sum_prin, 1_000_000);
        // 1,000,000 / 3 = 333,333 + 333,333 + 333,334 (residual on last)
        assert_eq!(sched.rows[2].principal_due_satang, 333_334);
    }

    #[test]
    fn test_bullet_and_custom_schedule() {
        let bullet = generate_loan_schedule(&LoanScheduleInput {
            principal_satang: 1_000_000,
            annual_rate_bps: 365,
            interest_method: LoanInterestMethod::FlatRate,
            frequency: RepaymentFrequency::Bullet,
            term_count: 1,
            disbursement_date: d(2025, 1, 1),
            interest_basis: InterestBasis::Actual365,
            custom_due_dates: Some(vec![d(2025, 4, 11)]), // 100 days -> 100.00 THB
        })
        .unwrap();
        assert_eq!(bullet.rows.len(), 1);
        assert_eq!(bullet.total_interest_satang, 10_000);
    }

    #[test]
    fn test_repayment_waterfall_partial_and_overpayment_advance_installment() {
        let sched = generate_loan_schedule(&LoanScheduleInput {
            principal_satang: 1_000_000, // 10,000 THB
            annual_rate_bps: 1200,       // 12% flat -> 100/mo
            interest_method: LoanInterestMethod::FlatRate,
            frequency: RepaymentFrequency::Monthly,
            term_count: 2, // 2 months: total interest = 200 THB (100/mo), principal = 5,000/mo
            disbursement_date: d(2025, 1, 1),
            interest_basis: InterestBasis::Actual365,
            custom_due_dates: None,
        })
        .unwrap();

        // 1) Partial payment on Feb 1 with 50 THB penalty: pay 120 THB -> 50 penalty, 70 interest, 0 principal
        let partial = allocate_repayment(&RepaymentAllocationInput {
            payment_amount_satang: 12_000,
            pending_penalty_satang: 5_000,
            schedules: sched.rows.clone(),
            existing_advance_credit_satang: 0,
            payment_date: d(2025, 2, 1),
        })
        .unwrap();
        assert_eq!(partial.alloc_penalty_satang, 5_000);
        assert_eq!(partial.alloc_interest_satang, 7_000);
        assert_eq!(partial.alloc_principal_satang, 0);
        assert_eq!(partial.updated_schedules[0].status, InstallmentStatus::Partial);
        assert!(!partial.is_fully_closed);

        // 2) Overpayment on Feb 1: remaining due on installment 1 is 30 int + 5,000 prin = 5,030 THB.
        // Pay 6,000 THB -> 30 int, 5,000 prin, 970 THB held as Advance Installment (NOT cutting inst 2 principal!)
        let over = allocate_repayment(&RepaymentAllocationInput {
            payment_amount_satang: 600_000,
            pending_penalty_satang: 0,
            schedules: partial.updated_schedules,
            existing_advance_credit_satang: 0,
            payment_date: d(2025, 2, 1),
        })
        .unwrap();
        assert_eq!(over.alloc_interest_satang, 3_000);
        assert_eq!(over.alloc_principal_satang, 500_000);
        assert_eq!(over.alloc_advance_satang, 97_000);
        assert_eq!(over.new_advance_credit_satang, 97_000);
        assert_eq!(over.updated_schedules[0].status, InstallmentStatus::Paid);
        assert_eq!(over.updated_schedules[1].status, InstallmentStatus::Upcoming);
        assert_eq!(over.updated_schedules[1].paid_principal_satang, 0);

        // 3) Final installment on Mar 1: due 100 int + 5,000 prin = 5,100 THB.
        // Existing advance credit = 970 THB -> pay remaining 4,130 THB -> loan closes!
        let close = allocate_repayment(&RepaymentAllocationInput {
            payment_amount_satang: 413_000,
            pending_penalty_satang: 0,
            schedules: over.updated_schedules,
            existing_advance_credit_satang: over.new_advance_credit_satang,
            payment_date: d(2025, 3, 1),
        })
        .unwrap();
        assert!(close.is_fully_closed);
        assert_eq!(close.remaining_principal_satang, 0);
        assert_eq!(close.new_advance_credit_satang, 0);
    }

    #[test]
    fn test_late_penalty_and_aging_npl_classification() {
        // Within grace period (5 days): penalty = 0, status = Active
        let p_grace = calculate_late_penalty(
            500_000,
            d(2025, 1, 1),
            d(2025, 1, 6),
            5,
            PenaltyType::FixedPerInstallment,
            10_000,
            InterestBasis::Actual365,
        )
        .unwrap();
        assert_eq!(p_grace, 0);
        let (dpd, bucket, status) = classify_aging(Some(d(2025, 1, 1)), d(2025, 1, 6), 5, 90);
        assert_eq!(dpd, 5);
        assert_eq!(bucket, AgingBucket::Days1To30);
        assert_eq!(status, LoanContractStatus::Active);

        // 45 days overdue -> Days31To60, Overdue
        let (dpd45, b45, s45) = classify_aging(Some(d(2025, 1, 1)), d(2025, 2, 15), 5, 90);
        assert_eq!(dpd45, 45);
        assert_eq!(b45, AgingBucket::Days31To60);
        assert_eq!(s45, LoanContractStatus::Overdue);

        // 95 days overdue -> Over90, Defaulted (NPL)
        let (dpd95, b95, s95) = classify_aging(Some(d(2025, 1, 1)), d(2025, 4, 6), 5, 90);
        assert_eq!(dpd95, 95);
        assert_eq!(b95, AgingBucket::Over90);
        assert_eq!(s95, LoanContractStatus::Defaulted);
    }

    #[test]
    fn test_early_settlement_reducing_and_flat_rebate() {
        // Reducing: 10,000 THB @ 3.65% for 20 days -> 20.00 THB accrued, minus 50 THB advance credit
        let q_red = calculate_early_settlement(&EarlySettlementInput {
            interest_method: LoanInterestMethod::ReducingPmt,
            outstanding_principal_satang: 1_000_000,
            annual_rate_bps: 365,
            last_interest_date: d(2025, 1, 1),
            settlement_date: d(2025, 1, 21),
            interest_basis: InterestBasis::Actual365,
            unpaid_billed_interest_satang: 0,
            remaining_unearned_flat_interest_satang: 0,
            flat_rate_rebate_bps: 0,
            unpaid_penalty_satang: 0,
            existing_advance_credit_satang: 5_000,
        })
        .unwrap();
        assert_eq!(q_red.accrued_interest_satang, 2_000);
        assert_eq!(q_red.net_payoff_satang, 997_000);

        // Flat rate with 50% unearned interest rebate
        let q_flat = calculate_early_settlement(&EarlySettlementInput {
            interest_method: LoanInterestMethod::FlatRate,
            outstanding_principal_satang: 1_000_000,
            annual_rate_bps: 1200,
            last_interest_date: d(2025, 1, 1),
            settlement_date: d(2025, 1, 15),
            interest_basis: InterestBasis::Actual365,
            unpaid_billed_interest_satang: 0,
            remaining_unearned_flat_interest_satang: 60_000,
            flat_rate_rebate_bps: 5_000, // 50% rebate -> 300 THB off
            unpaid_penalty_satang: 1_000,
            existing_advance_credit_satang: 0,
        })
        .unwrap();
        assert_eq!(q_flat.flat_interest_rebate_satang, 30_000);
        assert_eq!(q_flat.accrued_interest_satang, 30_000);
        assert_eq!(q_flat.net_payoff_satang, 1_031_000);
    }
}
