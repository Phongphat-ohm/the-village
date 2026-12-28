export interface FundEntityDto {
  id: number;
  uuid: string;
  code: string;
  name: string;
  description: string;
  fiscal_start_month: number;
  fiscal_start_day: number;
  entry_fee_satang: number;
  reserve_policy_type: "none" | "percent_of_deposits" | "fixed_amount";
  reserve_policy_value: number;
  withdrawal_approval_threshold_satang: number;
  npl_days_threshold: number;
  status: "active" | "inactive";
  total_cash_bank_satang: number;
  total_deposits_satang: number;
  active_member_count: number;
  pending_approval_count: number;
  created_at: string;
  updated_at: string;
}

export interface FundEntityInput {
  code: string;
  name: string;
  description?: string;
  fiscal_start_month: number;
  fiscal_start_day: number;
  entry_fee_satang: number;
  reserve_policy_type: "none" | "percent_of_deposits" | "fixed_amount";
  reserve_policy_value: number;
  withdrawal_approval_threshold_satang: number;
  npl_days_threshold: number;
}

export interface FundPeriodDto {
  id: number;
  uuid: string;
  fund_id: number;
  period_label: string;
  start_date: string;
  end_date: string;
  status: "open" | "closed";
  closed_by: string | null;
  closed_at: string | null;
  created_at: string;
}

export interface FundPeriodInput {
  fund_id: number;
  period_label: string;
  start_date: string;
  end_date: string;
}

export interface FundCashAccountDto {
  id: number;
  uuid: string;
  fund_id: number;
  code: string;
  name: string;
  account_type: "cash" | "bank";
  bank_name: string;
  account_no: string;
  balance_satang: number;
  is_active: boolean;
  created_at: string;
}

export interface FundCashAccountInput {
  fund_id: number;
  code: string;
  name: string;
  account_type: "cash" | "bank";
  bank_name?: string;
  account_no?: string;
}

export interface FundApprovalRequestDto {
  id: number;
  uuid: string;
  fund_id: number;
  request_no: string;
  request_type: string;
  entity_type: string;
  entity_id: string;
  amount_satang: number;
  payload_json: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  maker_user_id: number;
  maker_username: string;
  checker_user_id: number | null;
  checker_username: string | null;
  checker_note: string;
  decided_at: string | null;
  created_at: string;
}

export interface FundJournalEntryDto {
  id: number;
  entry_no: string;
  entry_date: string;
  ref_type: string;
  ref_id: string;
  description: string;
  total_satang: number;
  created_by: string;
  created_at: string;
}

export interface FundResidentCandidateDto {
  resident_id: number;
  resident_code: string;
  full_name: string;
  house_no: string;
  national_id_masked: string;
  phone: string;
}

export interface FundMemberDto {
  id: number;
  uuid: string;
  fund_id: number;
  resident_id: number;
  resident_code: string;
  member_no: string;
  full_name: string;
  house_no: string;
  national_id_masked: string;
  phone: string;
  joined_date: string;
  status: "active" | "suspended" | "resigned" | "deceased";
  exit_date: string | null;
  exit_reason: string;
  note: string;
  deposit_account_count: number;
  total_deposit_satang: number;
  active_loan_count: number;
  active_guarantee_count: number;
  created_at: string;
}

export interface FundDepositProductDto {
  id: number;
  uuid: string;
  fund_id: number;
  code: string;
  name: string;
  archetype: "savings" | "special_commitment";
  min_opening_satang: number;
  min_balance_satang: number;
  max_withdrawals_per_month: number | null;
  lock_days: number;
  interest_basis: "actual_365" | "actual_actual";
  posting_cycle: "monthly" | "semi_annual" | "annual";
  wht_rate_bps: number;
  dormant_after_days: number;
  current_rate_bps: number;
  is_active: boolean;
  created_at: string;
}

export interface FundDepositAccountDto {
  id: number;
  uuid: string;
  fund_id: number;
  member_id: number;
  member_no: string;
  member_name: string;
  product_id: number;
  product_code: string;
  product_name: string;
  account_no: string;
  balance_satang: number;
  status: "open" | "dormant" | "closed";
  opened_date: string;
  last_activity_date: string;
  closed_date: string | null;
}

export interface FundDepositTxDto {
  id: number;
  account_id: number;
  account_no: string;
  member_name: string;
  tx_no: string;
  tx_date: string;
  tx_type: "deposit" | "withdrawal" | "interest" | "wht" | "reversal";
  channel: string;
  amount_satang: number;
  balance_after_satang: number;
  reference_note: string;
  created_by: string;
  approved_by: string | null;
  created_at: string;
}

export interface WithdrawOutcomeDto {
  posted: boolean;
  requires_approval: boolean;
  reference_no: string;
  balance_after_satang: number;
}

export interface InterestAccountBreakdown {
  account_id: number;
  account_no: string;
  member_name: string;
  gross_satang: number;
  wht_satang: number;
  net_satang: number;
  segments_count: number;
}

export interface InterestPreviewDto {
  product_id: number;
  product_name: string;
  period_start: string;
  period_end: string;
  accounts_count: number;
  total_gross_satang: number;
  total_wht_satang: number;
  total_net_satang: number;
  accounts: InterestAccountBreakdown[];
}

export interface InterestRunDto {
  id: number;
  fund_id: number;
  product_id: number;
  product_code: string;
  product_name: string;
  period_start: string;
  period_end: string;
  total_gross_satang: number;
  total_wht_satang: number;
  total_net_satang: number;
  accounts_count: number;
  status: "pending" | "posted" | "rejected";
  created_by: string;
  approved_by: string | null;
  created_at: string;
}

export interface FundLoanProductDto {
  id: number;
  fund_id: number;
  code: string;
  name: string;
  interest_method: "reducing_pmt" | "reducing_equal_principal" | "flat_rate";
  annual_rate_bps: number;
  interest_basis: "actual_365" | "actual_actual";
  min_amount_satang: number;
  max_amount_satang: number;
  min_term: number;
  max_term: number;
  min_membership_days: number;
  max_deposit_multiplier_bps: number | null;
  max_active_contracts_per_member: number;
  required_guarantors: number;
  max_guarantees_per_member: number;
  grace_period_days: number;
  penalty_type: "none" | "percent_per_annum" | "fixed_per_installment";
  penalty_value: number;
  early_rebate_bps: number;
  is_active: boolean;
}

export interface FundLoanApplicationDto {
  id: number;
  fund_id: number;
  app_no: string;
  member_id: number;
  member_no: string;
  member_name: string;
  product_id: number;
  product_name: string;
  requested_amount_satang: number;
  requested_term: number;
  repayment_frequency: string;
  purpose: string;
  eligibility_snapshot_json: string;
  status: "draft" | "submitted" | "approved" | "partially_approved" | "rejected";
  approved_amount_satang: number | null;
  approved_term: number | null;
  decision_reason: string;
  created_by: string;
  decided_by: string | null;
  has_contract: boolean;
  created_at: string;
}

export interface FundLoanContractDto {
  id: number;
  fund_id: number;
  contract_no: string;
  application_id: number;
  member_id: number;
  member_no: string;
  member_name: string;
  product_id: number;
  product_name: string;
  principal_satang: number;
  outstanding_principal_satang: number;
  advance_credit_satang: number;
  status: "pending_signature" | "signed" | "active" | "overdue" | "defaulted" | "closed";
  signed_date: string | null;
  disbursed_date: string | null;
  maturity_date: string | null;
  closed_date: string | null;
  created_at: string;
}

export interface FundLoanScheduleDto {
  id: number;
  installment_no: number;
  due_date: string;
  principal_due_satang: number;
  interest_due_satang: number;
  paid_principal_satang: number;
  paid_interest_satang: number;
  paid_penalty_satang: number;
  remaining_principal_after_satang: number;
  status: "upcoming" | "partial" | "paid" | "waived";
}

export interface LoanRepaymentDto {
  id: number;
  contract_id: number;
  receipt_no: string;
  payment_date: string;
  payment_type: "regular" | "early_settlement" | "reversal";
  channel: string;
  total_paid_satang: number;
  alloc_penalty_satang: number;
  alloc_interest_satang: number;
  alloc_principal_satang: number;
  alloc_advance_satang: number;
  is_reversed: boolean;
  created_by: string;
  approved_by: string | null;
  note: string;
  created_at: string;
}

export interface EarlySettlementQuote {
  principal_satang: number;
  accrued_interest_satang: number;
  flat_interest_rebate_satang: number;
  penalty_satang: number;
  advance_credit_applied_satang: number;
  net_payoff_satang: number;
}

export interface AgingRefreshSummaryDto {
  checked_count: number;
  active_count: number;
  overdue_count: number;
  defaulted_count: number;
}

export interface TrialBalanceRowDto {
  account_code: string;
  account_name: string;
  debit_satang: number;
  credit_satang: number;
}

export interface AgingSummaryDto {
  current_satang: number;
  days_1_30_satang: number;
  days_31_60_satang: number;
  days_61_90_satang: number;
  over_90_satang: number;
}

export interface FundFinancialSummaryDto {
  fund_id: number;
  active_members: number;
  total_cash_bank_satang: number;
  total_deposits_satang: number;
  total_loans_outstanding_satang: number;
  total_income_satang: number;
  total_expense_satang: number;
  net_surplus_satang: number;
  trial_balance_debit_satang: number;
  trial_balance_credit_satang: number;
  trial_balance: TrialBalanceRowDto[];
  aging: AgingSummaryDto;
}

export interface OperatingExpenseDto {
  id: number;
  expense_no: string;
  expense_date: string;
  category: string;
  description: string;
  cash_account_name: string;
  amount_satang: number;
  created_by: string;
}

export interface ReconciliationDto {
  id: number;
  cash_account_name: string;
  reconcile_date: string;
  ledger_balance_satang: number;
  counted_balance_satang: number;
  variance_satang: number;
  note: string;
  created_by: string;
}
