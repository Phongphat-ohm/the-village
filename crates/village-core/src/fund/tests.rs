use chrono::NaiveDate;
use rust_decimal::Decimal;
use std::str::FromStr;

use super::*;

fn d(y: i32, m: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, day).unwrap()
}

#[test]
fn golden_01_deposit_interest_crosses_leap_to_non_leap_year_boundary() {
    // 2024-12-22 .. 2024-12-31 = 10 days in 2024 (366 days) @ 3.66% on 10,000 THB = 10.00 THB
    // 2025-01-01 .. 2025-01-10 = 10 days in 2025 (365 days) @ 3.65% on 10,000 THB = 10.00 THB
    let res = calculate_daily_deposit_interest(
        d(2024, 12, 22),
        d(2025, 1, 10),
        1_000_000,
        &[],
        &[
            DepositRateEffective {
                effective_date: d(2024, 1, 1),
                annual_rate_bps: 366,
            },
            DepositRateEffective {
                effective_date: d(2025, 1, 1),
                annual_rate_bps: 365,
            },
        ],
        InterestBasis::ActualActual,
        0,
    )
    .unwrap();

    assert_eq!(res.segments.len(), 2);
    assert_eq!(res.segments[0].year_basis_days, 366);
    assert_eq!(res.segments[1].year_basis_days, 365);
    assert_eq!(res.gross_satang, 2_000); // 20.00 THB exact
}

#[test]
fn golden_02_deposit_interest_multiple_same_day_changes_uses_end_of_day_balance() {
    // Same day Jan 1: deposit 10,000 then withdraw 4,000 -> EOD balance = 6,000
    // 10 days @ 3.65% -> 6,000 * 0.0365 / 365 * 10 = 6.00 THB (600 satang)
    let res = calculate_daily_deposit_interest(
        d(2025, 1, 1),
        d(2025, 1, 10),
        0,
        &[
            DepositBalanceChange {
                date: d(2025, 1, 1),
                balance_after_satang: 1_000_000,
            },
            DepositBalanceChange {
                date: d(2025, 1, 1),
                balance_after_satang: 600_000,
            },
        ],
        &[DepositRateEffective {
            effective_date: d(2024, 1, 1),
            annual_rate_bps: 365,
        }],
        InterestBasis::Actual365,
        0,
    )
    .unwrap();

    assert_eq!(res.gross_satang, 600);
}

#[test]
fn golden_03_deposit_interest_zero_balance_and_invalid_period() {
    let zero = calculate_daily_deposit_interest(
        d(2025, 1, 1),
        d(2025, 1, 31),
        0,
        &[],
        &[DepositRateEffective {
            effective_date: d(2025, 1, 1),
            annual_rate_bps: 250,
        }],
        InterestBasis::Actual365,
        0,
    )
    .unwrap();
    assert_eq!(zero.gross_satang, 0);
    assert_eq!(zero.net_satang, 0);

    assert!(calculate_daily_deposit_interest(
        d(2025, 2, 1),
        d(2025, 1, 31),
        100_000,
        &[],
        &[DepositRateEffective {
            effective_date: d(2025, 1, 1),
            annual_rate_bps: 250,
        }],
        InterestBasis::Actual365,
        0,
    )
    .is_err());
}

#[test]
fn golden_04_withdrawal_rejects_dormant_and_closed_accounts() {
    for st in ["dormant", "closed"] {
        let res = validate_withdrawal(&WithdrawalCheckInput {
            account_status: st.into(),
            current_balance_satang: 100_000,
            withdraw_amount_satang: 10_000,
            min_balance_satang: 0,
            is_closure: false,
            opened_date: d(2025, 1, 1),
            transaction_date: d(2025, 3, 1),
            lock_days: 0,
            max_withdrawals_per_month: None,
            withdrawals_this_month: 0,
            approval_threshold_satang: 50_000,
        });
        assert!(res.is_err());
    }
}

#[test]
fn golden_05_loan_pmt_zero_percent_interest() {
    let sched = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: 1_000_000, // 10,000 THB
        annual_rate_bps: 0,
        interest_method: LoanInterestMethod::ReducingPmt,
        frequency: RepaymentFrequency::Monthly,
        term_count: 3,
        disbursement_date: d(2025, 1, 1),
        interest_basis: InterestBasis::Actual365,
        custom_due_dates: None,
    })
    .unwrap();
    assert_eq!(sched.total_interest_satang, 0);
    assert_eq!(sched.rows[0].principal_due_satang, 333_333);
    assert_eq!(sched.rows[1].principal_due_satang, 333_333);
    assert_eq!(sched.rows[2].principal_due_satang, 333_334);
    assert_eq!(sched.rows[2].remaining_principal_after_satang, 0);
}

#[test]
fn golden_06_loan_annual_and_custom_schedule_validation() {
    let annual = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: 5_000_000, // 50,000 THB
        annual_rate_bps: 600,        // 6% p.a.
        interest_method: LoanInterestMethod::FlatRate,
        frequency: RepaymentFrequency::Annual,
        term_count: 2,
        disbursement_date: d(2024, 2, 29), // leap day -> clamps to 2025-02-28 & 2026-02-28
        interest_basis: InterestBasis::ActualActual,
        custom_due_dates: None,
    })
    .unwrap();
    assert_eq!(annual.rows[0].due_date, d(2025, 2, 28));
    assert_eq!(annual.rows[1].due_date, d(2026, 2, 28));
    assert_eq!(annual.total_interest_satang, 600_000); // 6,000 THB

    // Unsorted custom dates must be rejected
    let bad_custom = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: 1_000_000,
        annual_rate_bps: 600,
        interest_method: LoanInterestMethod::ReducingEqualPrincipal,
        frequency: RepaymentFrequency::Custom,
        term_count: 2,
        disbursement_date: d(2025, 1, 1),
        interest_basis: InterestBasis::Actual365,
        custom_due_dates: Some(vec![d(2025, 3, 1), d(2025, 2, 1)]),
    });
    assert!(bad_custom.is_err());
}

#[test]
fn golden_07_late_penalty_percent_per_annum() {
    // 10,000 THB overdue by 36.5? No: 30 days @ 18.25% p.a. (1825 bps) on Actual/365
    // = 10,000 * 0.1825 * 30 / 365 = 150.00 THB (15,000 satang)
    let pen = calculate_late_penalty(
        1_000_000,
        d(2025, 1, 1),
        d(2025, 1, 31),
        5,
        PenaltyType::PercentPerAnnum,
        1_825,
        InterestBasis::Actual365,
    )
    .unwrap();
    assert_eq!(pen, 15_000);
}

#[test]
fn golden_08_aging_all_buckets() {
    assert_eq!(
        classify_aging(None, d(2025, 5, 1), 5, 90),
        (0, AgingBucket::Current, LoanContractStatus::Closed)
    );
    assert_eq!(
        classify_aging(Some(d(2025, 5, 10)), d(2025, 5, 1), 5, 90),
        (0, AgingBucket::Current, LoanContractStatus::Active)
    );
    assert_eq!(
        classify_aging(Some(d(2025, 4, 1)), d(2025, 4, 20), 5, 90),
        (19, AgingBucket::Days1To30, LoanContractStatus::Overdue)
    );
    assert_eq!(
        classify_aging(Some(d(2025, 4, 1)), d(2025, 6, 15), 5, 90),
        (75, AgingBucket::Days61To90, LoanContractStatus::Overdue)
    );
    assert_eq!(
        classify_aging(Some(d(2025, 1, 1)), d(2025, 4, 2), 5, 90),
        (91, AgingBucket::Over90, LoanContractStatus::Defaulted)
    );
}

#[test]
fn golden_09_repayment_early_before_due_date_pays_next_installment_and_holds_surplus() {
    let sched = generate_loan_schedule(&LoanScheduleInput {
        principal_satang: 1_000_000,
        annual_rate_bps: 0,
        interest_method: LoanInterestMethod::FlatRate,
        frequency: RepaymentFrequency::Monthly,
        term_count: 2, // 5,000 + 5,000
        disbursement_date: d(2025, 1, 1),
        interest_basis: InterestBasis::Actual365,
        custom_due_dates: None,
    })
    .unwrap();

    // Paid on Jan 25 (before Feb 1 due date): pay 6,500 THB -> pays inst 1 (5,000) + holds 1,500 advance
    let res = allocate_repayment(&RepaymentAllocationInput {
        payment_amount_satang: 650_000,
        pending_penalty_satang: 0,
        schedules: sched.rows,
        existing_advance_credit_satang: 0,
        payment_date: d(2025, 1, 25),
    })
    .unwrap();

    assert_eq!(res.alloc_principal_satang, 500_000);
    assert_eq!(res.alloc_advance_satang, 150_000);
    assert_eq!(res.updated_schedules[0].status, InstallmentStatus::Paid);
    assert_eq!(res.updated_schedules[1].status, InstallmentStatus::Upcoming);
}

#[test]
fn golden_10_ledger_builders_all_balanced() {
    assert_eq!(
        validate_journal_entry(&build_capital_injection_journal(false, false, 1_000_000, "ทุนตั้งต้น").unwrap()).unwrap(),
        1_000_000
    );
    assert_eq!(
        validate_journal_entry(&build_capital_injection_journal(true, true, 500_000, "เงินบริจาค").unwrap()).unwrap(),
        500_000
    );
    assert_eq!(
        validate_journal_entry(&build_capital_withdrawal_journal(true, 200_000, "ลดทุน").unwrap()).unwrap(),
        200_000
    );
    assert_eq!(
        validate_journal_entry(&build_withdrawal_journal(false, 50_000, "ถอนเงินสด").unwrap()).unwrap(),
        50_000
    );
    assert_eq!(
        validate_journal_entry(&build_deposit_interest_journal(12_345, "จ่ายดอกเบี้ยเงินฝาก").unwrap()).unwrap(),
        12_345
    );
    assert_eq!(
        validate_journal_entry(&build_entry_fee_journal(false, 10_000, "ค่าแรกเข้า").unwrap()).unwrap(),
        10_000
    );
    assert_eq!(
        validate_journal_entry(&build_operating_expense_journal(false, 25_000, "ค่าเอกสาร").unwrap()).unwrap(),
        25_000
    );
    assert_eq!(
        validate_journal_entry(&build_cash_transfer_journal(false, true, 300_000, "นำฝากธนาคาร").unwrap()).unwrap(),
        300_000
    );
    // Reject invalid disbursement credit account
    assert!(build_loan_disbursement_journal(AccountCode::OperatingExpense, 100_000, "ผิด").is_err());
}

#[test]
fn golden_11_eligibility_duplicate_and_inactive_guarantor_and_contract_quota() {
    let res = check_loan_eligibility(&EligibilityCheckInput {
        member_status: "suspended".into(),
        membership_days: 10,
        min_membership_days: 30,
        member_total_deposit_satang: 100_000,
        requested_amount_satang: 50_000, // below min
        min_amount_satang: 100_000,
        max_amount_satang: 500_000,
        max_deposit_multiplier_bps: None,
        has_overdue_or_npl_loan: false,
        active_contracts_for_product: 1,
        max_active_contracts_for_product: 1,
        annual_rate_bps: 1500, // exactly 15% -> no warning
        borrower_member_id: 10,
        required_guarantors: 2,
        max_guarantees_per_member: 2,
        guarantors: vec![
            GuarantorCandidate {
                member_id: 20,
                member_status: "resigned".into(),
                has_overdue_or_npl_loan: true,
                active_guarantee_count: 0,
            },
            GuarantorCandidate {
                member_id: 20, // duplicate
                member_status: "active".into(),
                has_overdue_or_npl_loan: false,
                active_guarantee_count: 0,
            },
        ],
    })
    .unwrap();

    assert!(!res.eligible);
    assert!(res.warnings.is_empty());
    assert!(res.blocking_reasons.len() >= 6);
}

#[test]
fn golden_12_liquidity_reserve_fixed_and_insufficient_cash() {
    let fixed = check_liquidity_reserve(
        500_000,
        200_000,
        1_000_000,
        ReservePolicyType::FixedAmount,
        300_000,
    )
    .unwrap();
    assert!(fixed.is_sufficient);
    assert_eq!(fixed.liquidity_after_satang, 300_000);

    // Outflow > total cash -> hard error
    assert!(check_liquidity_reserve(
        100_000,
        150_000,
        0,
        ReservePolicyType::None,
        0,
    )
    .is_err());
}

#[test]
fn golden_13_account_code_labels_and_decimal_roundtrip() {
    assert_eq!(AccountCode::CashOnHand.code(), "1010");
    assert_eq!(AccountCode::LoanAdvanceLiability.code(), "2030");
    assert_eq!(AccountCode::OperatingExpense.code(), "5020");
    assert_eq!(
        satang_to_decimal(123_456),
        Decimal::from_str("1234.56").unwrap()
    );
}
