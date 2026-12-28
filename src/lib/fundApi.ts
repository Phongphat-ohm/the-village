import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./transport/runtime";
import type {
  FundApprovalRequestDto,
  FundCashAccountDto,
  FundCashAccountInput,
  FundEntityDto,
  FundEntityInput,
  FundJournalEntryDto,
  FundMemberDto,
  FundPeriodDto,
  FundPeriodInput,
  FundResidentCandidateDto,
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
  async listFunds(): Promise<FundEntityDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundEntityDto[]>("list_funds");
  },
  async createFund(input: FundEntityInput): Promise<number> {
    ensureDesktop();
    return invoke<number>("create_fund", { input });
  },
  async updateFund(fundId: number, input: FundEntityInput): Promise<void> {
    ensureDesktop();
    return invoke<void>("update_fund", { fundId, input });
  },
  async listPeriods(fundId: number): Promise<FundPeriodDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundPeriodDto[]>("list_fund_periods", { fundId });
  },
  async createPeriod(input: FundPeriodInput): Promise<number> {
    ensureDesktop();
    return invoke<number>("create_fund_period", { input });
  },
  async closePeriod(periodId: number): Promise<void> {
    ensureDesktop();
    return invoke<void>("close_fund_period", { periodId });
  },
  async listCashAccounts(fundId: number): Promise<FundCashAccountDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundCashAccountDto[]>("list_fund_cash_accounts", { fundId });
  },
  async createCashAccount(input: FundCashAccountInput): Promise<number> {
    ensureDesktop();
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
    ensureDesktop();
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
    ensureDesktop();
    return invoke<string>("transfer_fund_cash", { input });
  },
  async requestCapitalWithdrawal(input: {
    fund_id: number;
    cash_account_id: number;
    amount_satang: number;
    tx_date: string;
    reason: string;
  }): Promise<string> {
    ensureDesktop();
    return invoke<string>("request_fund_capital_withdrawal", { input });
  },
  async listApprovalRequests(fundId: number): Promise<FundApprovalRequestDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundApprovalRequestDto[]>("list_fund_approval_requests", { fundId });
  },
  async decideApproval(input: {
    request_id: number;
    approve: boolean;
    note?: string;
    idempotency_key: string;
  }): Promise<string | null> {
    ensureDesktop();
    return invoke<string | null>("decide_fund_approval_request", { input });
  },
  async listJournalEntries(fundId: number): Promise<FundJournalEntryDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundJournalEntryDto[]>("list_fund_journal_entries", { fundId });
  },
  async listResidentCandidates(fundId: number): Promise<FundResidentCandidateDto[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FundResidentCandidateDto[]>("list_fund_resident_candidates", { fundId });
  },
  async listMembers(fundId: number): Promise<FundMemberDto[]> {
    if (!isTauriRuntime()) return [];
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
    ensureDesktop();
    return invoke<string>("enroll_fund_member", { input });
  },
  async updateMemberNote(memberId: number, note: string): Promise<void> {
    ensureDesktop();
    return invoke<void>("update_fund_member_note", { memberId, note });
  },
  async changeMemberStatus(input: {
    member_id: number;
    status: "active" | "suspended" | "resigned" | "deceased";
    exit_date?: string;
    reason?: string;
  }): Promise<void> {
    ensureDesktop();
    return invoke<void>("change_fund_member_status", { input });
  },
};
