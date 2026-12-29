import { invoke } from "@tauri-apps/api/core";
import { apiFetch } from "./transport/httpTransport";
import { isTauriRuntime } from "./transport/runtime";
import { registerUuid, requireUuid } from "./transport/uuidRegistry";
import type {
  AgingRefreshSummaryDto,
  EarlySettlementQuote,
  FundApprovalRequestDto,
  FundCashAccountDto,
  FundCashAccountInput,
  FundDepositAccountDto,
  FundDepositProductDto,
  FundDepositTxDto,
  FundEntityDto,
  FundEntityInput,
  FundFinancialSummaryDto,
  FundJournalEntryDto,
  FundLoanApplicationDto,
  FundLoanContractDto,
  FundLoanProductDto,
  FundLoanScheduleDto,
  FundMemberDto,
  FundPeriodDto,
  FundPeriodInput,
  FundResidentCandidateDto,
  InterestPreviewDto,
  InterestRunDto,
  LoanRepaymentDto,
  OperatingExpenseDto,
  ReconciliationDto,
  WithdrawOutcomeDto,
} from "../types/fund";

function ensureDesktop() {
  if (!isTauriRuntime()) {
    throw new Error("โมดูลกองทุนชุมชนบน Web View จะเปิดใช้งานใน Phase F9");
  }
}

export function formatSatang(satang: number | null | undefined): string {
  const baht = (satang ?? 0) / 100;
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(baht);
}

export function parseBahtToSatang(raw: string): number {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) return NaN;
  const whole = Number(match[1]);
  const frac = (match[2] ?? "").padEnd(2, "0");
  return whole * 100 + Number(frac);
}

export function newIdempotencyKey(prefix = "FUND"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

export const fundApi = {
  async listFundOptionsForRbac(): Promise<FundEntityDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundEntityDto[]>("/api/v1/fund/rbac-options");
    }
    return invoke<FundEntityDto[]>("list_fund_options_for_rbac");
  },
  async listFunds(): Promise<FundEntityDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundEntityDto[]>("/api/v1/fund/funds");
    }
    return invoke<FundEntityDto[]>("list_funds");
  },
  async createFund(input: FundEntityInput): Promise<number> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ id: number }>("/api/v1/fund/funds", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.id;
    }
    return invoke<number>("create_fund", { input });
  },
  async updateFund(fundId: number, input: FundEntityInput): Promise<void> {
    if (!isTauriRuntime()) {
      await apiFetch(`/api/v1/fund/funds/${fundId}`, {
        method: "PUT",
        body: JSON.stringify(input),
      });
      return;
    }
    return invoke<void>("update_fund", { fundId, input });
  },
  async listPeriods(fundId: number): Promise<FundPeriodDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundPeriodDto[]>(`/api/v1/fund/funds/${fundId}/periods`);
    }
    return invoke<FundPeriodDto[]>("list_fund_periods", { fundId });
  },
  async createPeriod(input: FundPeriodInput): Promise<number> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ id: number }>("/api/v1/fund/periods", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.id;
    }
    return invoke<number>("create_fund_period", { input });
  },
  async closePeriod(periodId: number): Promise<void> {
    if (!isTauriRuntime()) {
      await apiFetch(`/api/v1/fund/periods/${periodId}/close`, { method: "POST" });
      return;
    }
    return invoke<void>("close_fund_period", { periodId });
  },
  async listCashAccounts(fundId: number): Promise<FundCashAccountDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundCashAccountDto[]>(`/api/v1/fund/funds/${fundId}/cash-accounts`);
    }
    return invoke<FundCashAccountDto[]>("list_fund_cash_accounts", { fundId });
  },
  async createCashAccount(input: FundCashAccountInput): Promise<number> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ id: number }>("/api/v1/fund/cash-accounts", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.id;
    }
    return invoke<number>("create_fund_cash_account", { input });
  },
  async recordCapitalInjection(input: {
    fund_id: number;
    cash_account_id: number;
    amount_satang: number;
    is_donation: boolean;
    tx_date: string;
    description: string;
    idempotency_key: string;
  }): Promise<string> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ entry_no: string }>("/api/v1/fund/capital/inject", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.entry_no;
    }
    return invoke<string>("record_fund_capital_injection", { input });
  },
  async transferCash(input: {
    fund_id: number;
    from_cash_account_id: number;
    to_cash_account_id: number;
    amount_satang: number;
    tx_date: string;
    description: string;
    idempotency_key: string;
  }): Promise<string> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ entry_no: string }>("/api/v1/fund/capital/transfer", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.entry_no;
    }
    return invoke<string>("transfer_fund_cash", { input });
  },
  async requestCapitalWithdrawal(input: {
    fund_id: number;
    cash_account_id: number;
    amount_satang: number;
    tx_date: string;
    reason: string;
  }): Promise<string> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ request_no: string }>("/api/v1/fund/capital/withdraw-request", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.request_no;
    }
    return invoke<string>("request_fund_capital_withdrawal", { input });
  },
  async listApprovalRequests(fundId: number): Promise<FundApprovalRequestDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundApprovalRequestDto[]>(`/api/v1/fund/funds/${fundId}/approvals`);
    }
    return invoke<FundApprovalRequestDto[]>("list_fund_approval_requests", { fundId });
  },
  async decideApproval(input: {
    request_id: number;
    approve: boolean;
    note?: string;
    idempotency_key: string;
  }): Promise<string | null> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ reference_no: string | null }>("/api/v1/fund/approvals/decide", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.reference_no;
    }
    return invoke<string | null>("decide_fund_approval_request", { input });
  },
  async listJournalEntries(fundId: number): Promise<FundJournalEntryDto[]> {
    if (!isTauriRuntime()) {
      return apiFetch<FundJournalEntryDto[]>(`/api/v1/fund/funds/${fundId}/journals`);
    }
    return invoke<FundJournalEntryDto[]>("list_fund_journal_entries", { fundId });
  },
  async listResidentCandidates(fundId: number): Promise<FundResidentCandidateDto[]> {
    if (!isTauriRuntime()) {
      const rows = await apiFetch<Array<FundResidentCandidateDto & { resident_uuid?: string }>>(
        `/api/v1/fund/funds/${fundId}/resident-candidates`
      );
      return rows.map((r) => ({
        ...r,
        resident_id: r.resident_uuid ? registerUuid(r.resident_uuid) : r.resident_id,
      }));
    }
    return invoke<FundResidentCandidateDto[]>("list_fund_resident_candidates", { fundId });
  },
  async listMembers(fundId: number): Promise<FundMemberDto[]> {
    if (!isTauriRuntime()) {
      const rows = await apiFetch<Array<FundMemberDto & { resident_uuid?: string }>>(
        `/api/v1/fund/funds/${fundId}/members`
      );
      return rows.map((r) => ({
        ...r,
        resident_id: r.resident_uuid ? registerUuid(r.resident_uuid) : r.resident_id,
      }));
    }
    return invoke<FundMemberDto[]>("list_fund_members", { fundId });
  },
  async enrollMember(input: {
    fund_id: number;
    resident_id: number;
    joined_date: string;
    cash_account_id?: number | null;
    note?: string;
    idempotency_key?: string;
  }): Promise<string> {
    if (!isTauriRuntime()) {
      const res = await apiFetch<{ member_no: string }>("/api/v1/fund/members/enroll", {
        method: "POST",
        body: JSON.stringify({
          fund_id: input.fund_id,
          resident_uuid: requireUuid(input.resident_id, "ลูกบ้าน"),
          joined_date: input.joined_date,
          cash_account_id: input.cash_account_id ?? null,
          note: input.note ?? "",
          idempotency_key: input.idempotency_key,
        }),
      });
      return res.member_no;
    }
    return invoke<string>("enroll_fund_member", { input });
  },
  async updateMemberNote(memberId: number, note: string): Promise<void> {
    if (!isTauriRuntime()) {
      await apiFetch(`/api/v1/fund/members/${memberId}/note`, {
        method: "PUT",
        body: JSON.stringify({ note }),
      });
      return;
    }
    return invoke<void>("update_fund_member_note", { memberId, note });
  },
  async changeMemberStatus(input: {
    member_id: number;
    status: "active" | "suspended" | "resigned" | "deceased";
    exit_date?: string;
    reason?: string;
  }): Promise<void> {
    if (!isTauriRuntime()) {
      await apiFetch("/api/v1/fund/members/status", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return;
    }
    return invoke<void>("change_fund_member_status", { input });
  },
  async listDepositProducts(fundId: number): Promise<FundDepositProductDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundDepositProductDto[]>("list_fund_deposit_products", { fundId });
  },
  async createDepositProduct(input: {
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
    initial_rate_bps: number;
    rate_effective_date: string;
  }): Promise<number> {
    ensureDesktop();
    return invoke<number>("create_fund_deposit_product", { input });
  },
  async addDepositRate(input: {
    product_id: number;
    annual_rate_bps: number;
    effective_date: string;
    note?: string;
  }): Promise<void> {
    ensureDesktop();
    return invoke<void>("add_fund_deposit_rate", { input });
  },
  async listDepositAccounts(fundId: number): Promise<FundDepositAccountDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundDepositAccountDto[]>("list_fund_deposit_accounts", { fundId });
  },
  async listDepositTransactions(
    fundId: number,
    accountId?: number | null
  ): Promise<FundDepositTxDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundDepositTxDto[]>("list_fund_deposit_transactions", {
      fundId,
      accountId: accountId ?? null,
    });
  },
  async openDepositAccount(input: {
    fund_id: number;
    member_id: number;
    product_id: number;
    opened_date: string;
    opening_amount_satang: number;
    cash_account_id?: number | null;
    idempotency_key?: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("open_fund_deposit_account", { input });
  },
  async depositToAccount(input: {
    fund_id: number;
    account_id: number;
    cash_account_id: number;
    amount_satang: number;
    tx_date: string;
    note?: string;
    idempotency_key: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("deposit_to_fund_account", { input });
  },
  async withdrawFromAccount(input: {
    fund_id: number;
    account_id: number;
    cash_account_id: number;
    amount_satang: number;
    tx_date: string;
    is_closure: boolean;
    note?: string;
    idempotency_key: string;
  }): Promise<WithdrawOutcomeDto> {
    ensureDesktop();
    return invoke<WithdrawOutcomeDto>("withdraw_from_fund_account", { input });
  },
  async setDepositDormant(accountId: number, dormant: boolean): Promise<void> {
    ensureDesktop();
    return invoke<void>("set_fund_deposit_dormant", { accountId, dormant });
  },
  async previewDepositInterest(input: {
    fund_id: number;
    product_id: number;
    period_start: string;
    period_end: string;
  }): Promise<InterestPreviewDto> {
    ensureDesktop();
    return invoke<InterestPreviewDto>("preview_fund_deposit_interest", { input });
  },
  async listInterestRuns(fundId: number): Promise<InterestRunDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<InterestRunDto[]>("list_fund_deposit_interest_runs", { fundId });
  },
  async requestInterestRun(input: {
    fund_id: number;
    product_id: number;
    period_start: string;
    period_end: string;
    note?: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("request_fund_deposit_interest_run", { input });
  },
  async listLoanProducts(fundId: number): Promise<FundLoanProductDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundLoanProductDto[]>("list_fund_loan_products", { fundId });
  },
  async createLoanProduct(input: Record<string, unknown>): Promise<number> {
    ensureDesktop();
    return invoke<number>("create_fund_loan_product", { input });
  },
  async listLoanApplications(fundId: number): Promise<FundLoanApplicationDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundLoanApplicationDto[]>("list_fund_loan_applications", { fundId });
  },
  async submitLoanApplication(input: Record<string, unknown>): Promise<[string, string[]]> {
    ensureDesktop();
    return invoke<[string, string[]]>("submit_fund_loan_application", { input });
  },
  async decideLoanApplication(input: {
    application_id: number;
    decision: "approved" | "partially_approved" | "rejected";
    approved_amount_satang?: number | null;
    approved_term?: number | null;
    reason: string;
  }): Promise<void> {
    ensureDesktop();
    return invoke<void>("decide_fund_loan_application", { input });
  },
  async listLoanContracts(fundId: number): Promise<FundLoanContractDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundLoanContractDto[]>("list_fund_loan_contracts", { fundId });
  },
  async createLoanContract(applicationId: number, startDate: string): Promise<string> {
    ensureDesktop();
    return invoke<string>("create_fund_loan_contract", { applicationId, startDate });
  },
  async confirmContractSigned(contractId: number, signedDate: string): Promise<void> {
    ensureDesktop();
    return invoke<void>("confirm_fund_loan_contract_signed", { contractId, signedDate });
  },
  async disburseLoanContract(input: {
    contract_id: number;
    disbursed_date: string;
    channel: "cash" | "bank" | "deposit_account";
    cash_account_id?: number | null;
    deposit_account_id?: number | null;
    idempotency_key: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("disburse_fund_loan_contract", { input });
  },
  async getLoanSchedules(contractId: number): Promise<FundLoanScheduleDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundLoanScheduleDto[]>("get_fund_loan_schedules", { contractId });
  },
  async recordLoanRepayment(input: {
    contract_id: number;
    payment_date: string;
    channel: "cash" | "bank" | "deposit_account";
    cash_account_id?: number | null;
    source_deposit_account_id?: number | null;
    amount_satang: number;
    note?: string;
    idempotency_key: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("record_fund_loan_repayment", { input });
  },
  async quoteEarlySettlement(
    contractId: number,
    settlementDate: string
  ): Promise<EarlySettlementQuote> {
    ensureDesktop();
    return invoke<EarlySettlementQuote>("quote_fund_early_settlement", {
      contractId,
      settlementDate,
    });
  },
  async refreshLoanAging(fundId: number, asOfDate: string): Promise<AgingRefreshSummaryDto> {
    ensureDesktop();
    return invoke<AgingRefreshSummaryDto>("refresh_fund_loan_aging", { fundId, asOfDate });
  },
  async listLoanRepayments(contractId: number): Promise<LoanRepaymentDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<LoanRepaymentDto[]>("list_fund_loan_repayments", { contractId });
  },
  async requestRepaymentReversal(repaymentId: number, reason: string): Promise<string> {
    ensureDesktop();
    return invoke<string>("request_fund_loan_repayment_reversal", { repaymentId, reason });
  },
  async getFinancialSummary(fundId: number): Promise<FundFinancialSummaryDto> {
    ensureDesktop();
    return invoke<FundFinancialSummaryDto>("get_fund_financial_summary", { fundId });
  },
  async recordOperatingExpense(input: {
    fund_id: number;
    cash_account_id: number;
    expense_date: string;
    category: string;
    description: string;
    amount_satang: number;
    idempotency_key: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("record_fund_operating_expense", { input });
  },
  async listOperatingExpenses(fundId: number): Promise<OperatingExpenseDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<OperatingExpenseDto[]>("list_fund_operating_expenses", { fundId });
  },
  async recordReconciliation(input: {
    fund_id: number;
    cash_account_id: number;
    reconcile_date: string;
    counted_balance_satang: number;
    note?: string;
  }): Promise<number> {
    ensureDesktop();
    return invoke<number>("record_fund_reconciliation", { input });
  },
  async listReconciliations(fundId: number): Promise<ReconciliationDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<ReconciliationDto[]>("list_fund_reconciliations", { fundId });
  },
};
