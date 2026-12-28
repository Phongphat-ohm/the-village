use std::collections::HashSet;

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::{CoreError, CoreResult};
use super::models::{EligibilityCheckInput, EligibilityCheckResult};
use super::money::{
    bps_to_rate_decimal, checked_sub_satang, decimal_to_satang_half_up,
    require_non_negative_satang, require_positive_satang, satang_to_decimal,
    STATUTORY_LOAN_RATE_WARNING_BPS,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReservePolicyType {
    None,
    PercentOfDeposits,
    FixedAmount,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiquidityReserveResult {
    pub required_reserve_satang: i64,
    pub liquidity_after_satang: i64,
    pub is_sufficient: bool,
    pub shortfall_satang: i64,
}

/// Automated loan eligibility & guarantor validation (Confirmed Q15 & Section 1.2 Legal Guardrail).
pub fn check_loan_eligibility(input: &EligibilityCheckInput) -> CoreResult<EligibilityCheckResult> {
    require_positive_satang(input.requested_amount_satang, "วงเงินที่ขอกู้")?;
    require_non_negative_satang(input.member_total_deposit_satang, "ยอดเงินฝากรวม")?;

    let mut blocking_reasons = Vec::new();
    let mut warnings = Vec::new();

    if input.member_status != "active" {
        blocking_reasons.push(format!(
            "สถานะสมาชิกไม่ปกติ ({}) ไม่สามารถยื่นกู้ได้",
            input.member_status
        ));
    }

    if input.membership_days < input.min_membership_days {
        blocking_reasons.push(format!(
            "อายุการเป็นสมาชิก {} วัน น้อยกว่าเกณฑ์ขั้นต่ำ {} วัน",
            input.membership_days, input.min_membership_days
        ));
    }

    if input.requested_amount_satang < input.min_amount_satang
        || input.requested_amount_satang > input.max_amount_satang
    {
        blocking_reasons.push(format!(
            "วงเงินที่ขอกู้ ({:.2} บาท) ไม่อยู่ในช่วงที่กำหนด ({:.2} - {:.2} บาท)",
            satang_to_decimal(input.requested_amount_satang),
            satang_to_decimal(input.min_amount_satang),
            satang_to_decimal(input.max_amount_satang)
        ));
    }

    if let Some(mult_bps) = input.max_deposit_multiplier_bps {
        let mult = bps_to_rate_decimal(mult_bps)?;
        let max_by_deposit =
            decimal_to_satang_half_up(satang_to_decimal(input.member_total_deposit_satang) * mult)?;
        if input.requested_amount_satang > max_by_deposit {
            blocking_reasons.push(format!(
                "วงเงินที่ขอกู้เกินสิทธิ์ตามสัดส่วนเงินฝาก (สิทธิ์สูงสุด {:.2} บาท)",
                satang_to_decimal(max_by_deposit)
            ));
        }
    }

    if input.has_overdue_or_npl_loan {
        blocking_reasons.push("สมาชิกมีสัญญาเงินกู้ที่ค้างชำระเกินกำหนดหรือผิดนัดชำระ".into());
    }

    if input.max_active_contracts_for_product > 0
        && input.active_contracts_for_product >= input.max_active_contracts_for_product
    {
        blocking_reasons.push(format!(
            "สมาชิกมีสัญญาสินเชื่อประเภทนี้ครบโควตาสูงสุด {} สัญญาแล้ว",
            input.max_active_contracts_for_product
        ));
    }

    // Guarantor checks
    if (input.guarantors.len() as u32) < input.required_guarantors {
        blocking_reasons.push(format!(
            "จำนวนผู้ค้ำประกันไม่ครบตามเงื่อนไข (ต้องการอย่างน้อย {} คน)",
            input.required_guarantors
        ));
    }

    let mut seen_guarantors = HashSet::new();
    for g in &input.guarantors {
        if g.member_id == input.borrower_member_id {
            blocking_reasons.push("ผู้กู้ไม่สามารถค้ำประกันสัญญาให้ตนเองได้".into());
        }
        if !seen_guarantors.insert(g.member_id) {
            blocking_reasons.push("พบรายชื่อผู้ค้ำประกันซ้ำกันในคำขอเดียวกัน".into());
        }
        if g.member_status != "active" {
            blocking_reasons.push(format!(
                "ผู้ค้ำประกันรหัส #{} ไม่อยู่ในสถานะสมาชิกปกติ",
                g.member_id
            ));
        }
        if g.has_overdue_or_npl_loan {
            blocking_reasons.push(format!(
                "ผู้ค้ำประกันรหัส #{} มีหนี้ค้างชำระเกินกำหนด ไม่สามารถค้ำประกันได้",
                g.member_id
            ));
        }
        if input.max_guarantees_per_member > 0
            && g.active_guarantee_count >= input.max_guarantees_per_member
        {
            blocking_reasons.push(format!(
                "ผู้ค้ำประกันรหัส #{} ค้ำประกันครบโควตาสูงสุด {} สัญญาแล้ว",
                g.member_id, input.max_guarantees_per_member
            ));
        }
    }

    // Legal compliance warning (Civil & Commercial Code Section 654 — 15% p.a.)
    if input.annual_rate_bps > STATUTORY_LOAN_RATE_WARNING_BPS {
        warnings.push(format!(
            "คำเตือนทางกฎหมาย: อัตราดอกเบี้ย {:.2}% ต่อปี สูงกว่าเพดาน 15.00% ต่อปีตาม ป.พ.พ. มาตรา 654 กรุณาตรวจสอบข้อบังคับและกฎหมายที่เกี่ยวข้อง",
            Decimal::new(input.annual_rate_bps, 2)
        ));
    }

    Ok(EligibilityCheckResult {
        eligible: blocking_reasons.is_empty(),
        blocking_reasons,
        warnings,
    })
}

/// Evaluate per-fund Minimum Liquidity Reserve before loan disbursement or capital withdrawal (Confirmed Q9).
pub fn check_liquidity_reserve(
    total_cash_and_bank_satang: i64,
    outflow_satang: i64,
    total_member_deposits_satang: i64,
    reserve_policy: ReservePolicyType,
    reserve_value: i64,
) -> CoreResult<LiquidityReserveResult> {
    require_non_negative_satang(total_cash_and_bank_satang, "ยอดเงินสดและธนาคารรวม")?;
    require_positive_satang(outflow_satang, "ยอดเงินที่จะเบิกจ่าย")?;
    require_non_negative_satang(total_member_deposits_satang, "ยอดเงินฝากสมาชิกรวม")?;

    let liquidity_after_satang = checked_sub_satang(total_cash_and_bank_satang, outflow_satang)?;
    if liquidity_after_satang < 0 {
        return Err(CoreError::Validation(
            "ยอดเงินสด/บัญชีธนาคารของกองทุนไม่เพียงพอสำหรับการเบิกจ่าย".into(),
        ));
    }

    let required_reserve_satang = match reserve_policy {
        ReservePolicyType::None => 0,
        ReservePolicyType::FixedAmount => {
            require_non_negative_satang(reserve_value, "เงินสำรองขั้นต่ำ")?
        }
        ReservePolicyType::PercentOfDeposits => {
            let pct = bps_to_rate_decimal(reserve_value)?;
            decimal_to_satang_half_up(satang_to_decimal(total_member_deposits_satang) * pct)?
        }
    };

    let is_sufficient = liquidity_after_satang >= required_reserve_satang;
    let shortfall_satang = if is_sufficient {
        0
    } else {
        required_reserve_satang - liquidity_after_satang
    };

    Ok(LiquidityReserveResult {
        required_reserve_satang,
        liquidity_after_satang,
        is_sufficient,
        shortfall_satang,
    })
}

/// Enforce Maker-Checker separation (Confirmed Q3 & Q20).
pub fn require_distinct_checker(maker_user_id: i64, checker_user_id: i64) -> CoreResult<()> {
    if maker_user_id == checker_user_id {
        return Err(CoreError::Forbidden(
            "หลักการ Maker-Checker: ผู้อนุมัติต้องไม่ใช่บุคคลเดียวกับผู้สร้างรายการ".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fund::models::GuarantorCandidate;

    fn sample_input() -> EligibilityCheckInput {
        EligibilityCheckInput {
            member_status: "active".into(),
            membership_days: 120,
            min_membership_days: 90,
            member_total_deposit_satang: 1_000_000, // 10,000 THB
            requested_amount_satang: 2_000_000,     // 20,000 THB
            min_amount_satang: 100_000,
            max_amount_satang: 5_000_000,
            max_deposit_multiplier_bps: Some(20_000), // 2.0x deposit
            has_overdue_or_npl_loan: false,
            active_contracts_for_product: 0,
            max_active_contracts_for_product: 1,
            annual_rate_bps: 1200, // 12%
            borrower_member_id: 1,
            required_guarantors: 1,
            max_guarantees_per_member: 2,
            guarantors: vec![GuarantorCandidate {
                member_id: 2,
                member_status: "active".into(),
                has_overdue_or_npl_loan: false,
                active_guarantee_count: 1,
            }],
        }
    }

    #[test]
    fn test_eligibility_pass_and_15_percent_warning() {
        let mut inp = sample_input();
        let res = check_loan_eligibility(&inp).unwrap();
        assert!(res.eligible);
        assert!(res.warnings.is_empty());

        inp.annual_rate_bps = 1800; // 18% -> legal warning
        let res_warn = check_loan_eligibility(&inp).unwrap();
        assert!(res_warn.eligible);
        assert_eq!(res_warn.warnings.len(), 1);
    }

    #[test]
    fn test_eligibility_blocks_self_guarantee_and_overdue_and_quota() {
        let mut inp = sample_input();
        inp.has_overdue_or_npl_loan = true;
        inp.requested_amount_satang = 3_000_000; // exceeds 2x deposit
        inp.guarantors = vec![GuarantorCandidate {
            member_id: 1, // self-guarantee
            member_status: "active".into(),
            has_overdue_or_npl_loan: false,
            active_guarantee_count: 2, // at quota
        }];

        let res = check_loan_eligibility(&inp).unwrap();
        assert!(!res.eligible);
        assert!(res.blocking_reasons.len() >= 4);
    }

    #[test]
    fn test_liquidity_reserve_and_maker_checker() {
        // 100,000 THB cash, 200,000 THB deposits, 20% reserve (= 40,000 THB)
        let ok = check_liquidity_reserve(
            10_000_000,
            5_000_000,
            20_000_000,
            ReservePolicyType::PercentOfDeposits,
            2_000,
        )
        .unwrap();
        assert!(ok.is_sufficient);
        assert_eq!(ok.required_reserve_satang, 4_000_000);

        // Outflow 70,000 -> leaves 30,000 < 40,000 reserve -> shortfall 10,000
        let low = check_liquidity_reserve(
            10_000_000,
            7_000_000,
            20_000_000,
            ReservePolicyType::PercentOfDeposits,
            2_000,
        )
        .unwrap();
        assert!(!low.is_sufficient);
        assert_eq!(low.shortfall_satang, 1_000_000);

        assert!(require_distinct_checker(5, 5).is_err());
        assert!(require_distinct_checker(5, 6).is_ok());
    }
}
