use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InterestBasis {
    Actual365,
    ActualActual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoanInterestMethod {
    ReducingPmt,
    ReducingEqualPrincipal,
    FlatRate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepaymentFrequency {
    Monthly,
    Quarterly,
    SemiAnnual,
    Annual,
    Bullet,
    Custom,
}

impl RepaymentFrequency {
    pub fn months_per_period(self) -> Option<u32> {
        match self {
            RepaymentFrequency::Monthly => Some(1),
            RepaymentFrequency::Quarterly => Some(3),
            RepaymentFrequency::SemiAnnual => Some(6),
            RepaymentFrequency::Annual => Some(12),
            RepaymentFrequency::Bullet | RepaymentFrequency::Custom => None,
        }
    }

    pub fn periods_per_year(self) -> Option<u32> {
        match self {
            RepaymentFrequency::Monthly => Some(12),
            RepaymentFrequency::Quarterly => Some(4),
            RepaymentFrequency::SemiAnnual => Some(2),
            RepaymentFrequency::Annual => Some(1),
            RepaymentFrequency::Bullet | RepaymentFrequency::Custom => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PenaltyType {
    None,
    PercentPerAnnum,
    FixedPerInstallment,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgingBucket {
    Current,
    Days1To30,
    Days31To60,
    Days61To90,
    Over90,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoanContractStatus {
    PendingSignature,
    Signed,
    Active,
    Overdue,
    Defaulted,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallmentStatus {
    Upcoming,
    Partial,
    Paid,
    Waived,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DepositBalanceChange {
    pub date: NaiveDate,
    pub balance_after_satang: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DepositRateEffective {
    pub effective_date: NaiveDate,
    pub annual_rate_bps: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepositInterestSegment {
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub days: u32,
    pub year_basis_days: u32,
    pub balance_satang: i64,
    pub annual_rate_bps: i64,
    #[serde(with = "rust_decimal::serde::str")]
    pub accrued_6dp: Decimal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepositInterestResult {
    pub period_start: NaiveDate,
    pub period_end: NaiveDate,
    #[serde(with = "rust_decimal::serde::str")]
    pub gross_accrued_6dp: Decimal,
    pub gross_satang: i64,
    pub wht_satang: i64,
    pub net_satang: i64,
    pub segments: Vec<DepositInterestSegment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WithdrawalCheckInput {
    pub account_status: String,
    pub current_balance_satang: i64,
    pub withdraw_amount_satang: i64,
    pub min_balance_satang: i64,
    pub is_closure: bool,
    pub opened_date: NaiveDate,
    pub transaction_date: NaiveDate,
    pub lock_days: u32,
    pub max_withdrawals_per_month: Option<u32>,
    pub withdrawals_this_month: u32,
    pub approval_threshold_satang: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WithdrawalCheckResult {
    pub balance_after_satang: i64,
    pub requires_maker_checker: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoanScheduleInput {
    pub principal_satang: i64,
    pub annual_rate_bps: i64,
    pub interest_method: LoanInterestMethod,
    pub frequency: RepaymentFrequency,
    pub term_count: u32,
    pub disbursement_date: NaiveDate,
    pub interest_basis: InterestBasis,
    /// Required when `frequency == Custom` or `Bullet` (length must equal `term_count`)
    pub custom_due_dates: Option<Vec<NaiveDate>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoanScheduleRow {
    pub installment_no: u32,
    pub due_date: NaiveDate,
    pub principal_due_satang: i64,
    pub interest_due_satang: i64,
    pub paid_principal_satang: i64,
    pub paid_interest_satang: i64,
    pub paid_penalty_satang: i64,
    pub remaining_principal_after_satang: i64,
    pub status: InstallmentStatus,
}

impl LoanScheduleRow {
    pub fn remaining_principal_due(&self) -> i64 {
        (self.principal_due_satang - self.paid_principal_satang).max(0)
    }

    pub fn remaining_interest_due(&self) -> i64 {
        (self.interest_due_satang - self.paid_interest_satang).max(0)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoanScheduleResult {
    pub total_principal_satang: i64,
    pub total_interest_satang: i64,
    pub total_payable_satang: i64,
    pub rows: Vec<LoanScheduleRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepaymentAllocationInput {
    pub payment_amount_satang: i64,
    pub pending_penalty_satang: i64,
    pub schedules: Vec<LoanScheduleRow>,
    pub existing_advance_credit_satang: i64,
    pub payment_date: NaiveDate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RepaymentAllocationResult {
    pub alloc_penalty_satang: i64,
    pub alloc_interest_satang: i64,
    pub alloc_principal_satang: i64,
    /// Any surplus beyond currently due installments is applied/held as Advance Installment (Q18)
    pub alloc_advance_satang: i64,
    pub new_advance_credit_satang: i64,
    pub updated_schedules: Vec<LoanScheduleRow>,
    pub remaining_principal_satang: i64,
    pub is_fully_closed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EarlySettlementInput {
    pub interest_method: LoanInterestMethod,
    pub outstanding_principal_satang: i64,
    pub annual_rate_bps: i64,
    pub last_interest_date: NaiveDate,
    pub settlement_date: NaiveDate,
    pub interest_basis: InterestBasis,
    pub unpaid_billed_interest_satang: i64,
    pub remaining_unearned_flat_interest_satang: i64,
    pub flat_rate_rebate_bps: i64,
    pub unpaid_penalty_satang: i64,
    pub existing_advance_credit_satang: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EarlySettlementQuote {
    pub principal_satang: i64,
    pub accrued_interest_satang: i64,
    pub flat_interest_rebate_satang: i64,
    pub penalty_satang: i64,
    pub advance_credit_applied_satang: i64,
    pub net_payoff_satang: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EligibilityCheckInput {
    pub member_status: String,
    pub membership_days: i64,
    pub min_membership_days: i64,
    pub member_total_deposit_satang: i64,
    pub requested_amount_satang: i64,
    pub min_amount_satang: i64,
    pub max_amount_satang: i64,
    /// Optional multiplier in bps (e.g. 20000 = 2.0x deposit). None = unlimited.
    pub max_deposit_multiplier_bps: Option<i64>,
    pub has_overdue_or_npl_loan: bool,
    pub active_contracts_for_product: u32,
    pub max_active_contracts_for_product: u32,
    pub annual_rate_bps: i64,
    pub borrower_member_id: i64,
    pub required_guarantors: u32,
    pub max_guarantees_per_member: u32,
    pub guarantors: Vec<GuarantorCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuarantorCandidate {
    pub member_id: i64,
    pub member_status: String,
    pub has_overdue_or_npl_loan: bool,
    pub active_guarantee_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EligibilityCheckResult {
    pub eligible: bool,
    pub blocking_reasons: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AccountCode {
    CashOnHand,              // 1010
    FundBank,                // 1020
    LoanPrincipalReceivable, // 1200
    AccruedLoanInterest,     // 1210
    MemberDeposits,          // 2010
    AccruedDepositInterest,  // 2020
    LoanAdvanceLiability,    // 2030
    FundCapital,             // 3010
    DonationsGrants,         // 3020
    EntryFeeIncome,          // 4010
    LoanInterestIncome,      // 4020
    LatePenaltyIncome,       // 4030
    DepositInterestExpense,  // 5010
    OperatingExpense,        // 5020
}

impl AccountCode {
    pub fn code(self) -> &'static str {
        match self {
            AccountCode::CashOnHand => "1010",
            AccountCode::FundBank => "1020",
            AccountCode::LoanPrincipalReceivable => "1200",
            AccountCode::AccruedLoanInterest => "1210",
            AccountCode::MemberDeposits => "2010",
            AccountCode::AccruedDepositInterest => "2020",
            AccountCode::LoanAdvanceLiability => "2030",
            AccountCode::FundCapital => "3010",
            AccountCode::DonationsGrants => "3020",
            AccountCode::EntryFeeIncome => "4010",
            AccountCode::LoanInterestIncome => "4020",
            AccountCode::LatePenaltyIncome => "4030",
            AccountCode::DepositInterestExpense => "5010",
            AccountCode::OperatingExpense => "5020",
        }
    }

    pub fn thai_name(self) -> &'static str {
        match self {
            AccountCode::CashOnHand => "เงินสดในมือ",
            AccountCode::FundBank => "เงินฝากธนาคารกองทุน",
            AccountCode::LoanPrincipalReceivable => "ลูกหนี้เงินกู้",
            AccountCode::AccruedLoanInterest => "ดอกเบี้ยเงินกู้ค้างรับ",
            AccountCode::MemberDeposits => "เงินรับฝากสมาชิก",
            AccountCode::AccruedDepositInterest => "ดอกเบี้ยเงินฝากค้างจ่าย",
            AccountCode::LoanAdvanceLiability => "เงินรับชำระหนี้ล่วงหน้า",
            AccountCode::FundCapital => "ทุนตั้งต้นและเงินสมทบกองทุน",
            AccountCode::DonationsGrants => "เงินบริจาค/เงินอุดหนุน",
            AccountCode::EntryFeeIncome => "รายได้ค่าธรรมเนียมแรกเข้า",
            AccountCode::LoanInterestIncome => "รายได้ดอกเบี้ยเงินกู้",
            AccountCode::LatePenaltyIncome => "รายได้ค่าปรับชำระล่าช้า",
            AccountCode::DepositInterestExpense => "ค่าใช้จ่ายดอกเบี้ยเงินฝาก",
            AccountCode::OperatingExpense => "ค่าใช้จ่ายดำเนินงาน",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalLineSpec {
    pub account_code: AccountCode,
    pub debit_satang: i64,
    pub credit_satang: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalEntrySpec {
    pub description: String,
    pub lines: Vec<JournalLineSpec>,
}
