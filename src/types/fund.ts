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
