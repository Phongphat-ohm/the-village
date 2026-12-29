import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Banknote,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Clock,
  Landmark,
  Search,
  Sparkles,
} from "lucide-react";
import { Autocomplete } from "../../components/Autocomplete";
import { CurrencyInput, satangToBahtInput } from "../../components/CurrencyInput";
import { FundBreadcrumbBar } from "../../components/fund/FundBreadcrumbBar";
import { TableSkeleton } from "../../components/Loading";
import { ThaiDateInput } from "../../components/ThaiDateInput";
import { formatThaiDate, todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type {
  EarlySettlementQuote,
  FundCashAccountDto,
  FundDepositAccountDto,
  FundEntityDto,
  FundLoanContractDto,
  FundLoanScheduleDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundQuickRepaymentPageProps {
  user: SessionUser;
  lockedFundId?: number;
  onBack?: () => void;
}

interface CounterReceiptItem {
  receiptNo: string;
  timeLabel: string;
  memberName: string;
  contractNo: string;
  fundCode: string;
  channel: "cash" | "bank" | "deposit_account";
  amountSatang: number;
}

const CHANNEL_LABELS: Record<"cash" | "bank" | "deposit_account", string> = {
  cash: "เงินสด",
  bank: "โอนธนาคาร",
  deposit_account: "หักบัญชีเงินฝาก",
};

const CONTRACT_STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  active: { label: "ปกติ", cls: "bg-emerald-100 text-emerald-800" },
  overdue: { label: "ค้างชำระ", cls: "bg-amber-100 text-amber-800" },
  defaulted: { label: "ผิดนัด (NPL)", cls: "bg-red-100 text-red-800" },
};

export function FundQuickRepaymentPage({ lockedFundId, onBack }: FundQuickRepaymentPageProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [fundFilter, setFundFilter] = useState<string>(
    lockedFundId !== undefined ? String(lockedFundId) : "all"
  );
  const [contracts, setContracts] = useState<FundLoanContractDto[]>([]);
  const [cashByFund, setCashByFund] = useState<Record<number, FundCashAccountDto[]>>({});
  const [depositsByFund, setDepositsByFund] = useState<Record<number, FundDepositAccountDto[]>>({});

  const [selectedMemberKey, setSelectedMemberKey] = useState<string | null>(null);
  const [selectedContractId, setSelectedContractId] = useState<number | null>(null);
  const [schedules, setSchedules] = useState<FundLoanScheduleDto[]>([]);

  const [channel, setChannel] = useState<"cash" | "bank" | "deposit_account">("cash");
  const [cashAccountId, setCashAccountId] = useState<string>("");
  const [depositAccountId, setDepositAccountId] = useState<string>("");
  const [amountBaht, setAmountBaht] = useState<string>("");
  const [paymentDate, setPaymentDate] = useState<string>(todayIsoDate());
  const [note, setNote] = useState<string>("");
  const [earlyQuote, setEarlyQuote] = useState<EarlySettlementQuote | null>(null);

  const [sessionReceipts, setSessionReceipts] = useState<CounterReceiptItem[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const rawFunds = (await fundApi.listFunds()).filter((f) => f.status === "active");
      const list =
        lockedFundId !== undefined ? rawFunds.filter((f) => f.id === lockedFundId) : rawFunds;
      setFunds(list);
      if (lockedFundId !== undefined) {
        setFundFilter(String(lockedFundId));
      } else if (list.length === 1) {
        setFundFilter(String(list[0].id));
      }

      const [contractResults, cashResults, depResults] = await Promise.all([
        Promise.all(list.map((f) => fundApi.listLoanContracts(f.id))),
        Promise.all(list.map((f) => fundApi.listCashAccounts(f.id))),
        Promise.all(list.map((f) => fundApi.listDepositAccounts(f.id))),
      ]);

      const mergedContracts: FundLoanContractDto[] = [];
      const cashMap: Record<number, FundCashAccountDto[]> = {};
      const depMap: Record<number, FundDepositAccountDto[]> = {};
      list.forEach((f, idx) => {
        mergedContracts.push(
          ...contractResults[idx].filter(
            (c) => c.status === "active" || c.status === "overdue" || c.status === "defaulted"
          )
        );
        cashMap[f.id] = cashResults[idx];
        depMap[f.id] = depResults[idx].filter((d) => d.status === "open");
      });
      setContracts(mergedContracts);
      setCashByFund(cashMap);
      setDepositsByFund(depMap);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [lockedFundId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const fundMap = useMemo(() => {
    const map = new Map<number, FundEntityDto>();
    funds.forEach((f) => map.set(f.id, f));
    return map;
  }, [funds]);

  const filteredContracts = useMemo(() => {
    if (fundFilter === "all") return contracts;
    const fid = Number(fundFilter);
    return contracts.filter((c) => c.fund_id === fid);
  }, [contracts, fundFilter]);

  const memberOptions = useMemo(() => {
    const byKey = new Map<
      string,
      {
        key: string;
        memberName: string;
        memberNo: string;
        fundCode: string;
        fundName: string;
        contractNos: string[];
        count: number;
      }
    >();
    filteredContracts.forEach((c) => {
      const key = `${c.fund_id}:${c.member_id}`;
      const fund = fundMap.get(c.fund_id);
      const existing = byKey.get(key);
      if (existing) {
        existing.contractNos.push(c.contract_no);
        existing.count++;
      } else {
        byKey.set(key, {
          key,
          memberName: c.member_name,
          memberNo: c.member_no,
          fundCode: fund?.code ?? `F${c.fund_id}`,
          fundName: fund?.name ?? "",
          contractNos: [c.contract_no],
          count: 1,
        });
      }
    });
    return Array.from(byKey.values()).map((m) => ({
      value: m.key,
      label: `${m.memberName} (${m.memberNo})`,
      sublabel: `${m.fundCode} • ${m.count} สัญญา: ${m.contractNos.join(", ")}`,
      keywords: `${m.memberName} ${m.memberNo} ${m.fundCode} ${m.fundName} ${m.contractNos.join(" ")}`,
    }));
  }, [filteredContracts, fundMap]);

  const memberContracts = useMemo(() => {
    if (!selectedMemberKey) return [];
    const [fidStr, midStr] = selectedMemberKey.split(":");
    const fid = Number(fidStr);
    const mid = Number(midStr);
    return filteredContracts.filter((c) => c.fund_id === fid && c.member_id === mid);
  }, [filteredContracts, selectedMemberKey]);

  useEffect(() => {
    if (memberContracts.length === 0) {
      setSelectedContractId(null);
      return;
    }
    if (!memberContracts.some((c) => c.id === selectedContractId)) {
      setSelectedContractId(memberContracts[0].id);
    }
  }, [memberContracts, selectedContractId]);

  const selectedContract = useMemo(
    () => memberContracts.find((c) => c.id === selectedContractId) ?? null,
    [memberContracts, selectedContractId]
  );

  const selectedFund = selectedContract ? fundMap.get(selectedContract.fund_id) ?? null : null;
  const availableCashAccounts = selectedContract ? cashByFund[selectedContract.fund_id] ?? [] : [];
  const memberDepositAccounts = useMemo(() => {
    if (!selectedContract) return [];
    return (depositsByFund[selectedContract.fund_id] ?? []).filter(
      (d) => d.member_id === selectedContract.member_id && d.status === "open"
    );
  }, [selectedContract, depositsByFund]);

  useEffect(() => {
    setEarlyQuote(null);
    if (!selectedContract) {
      setSchedules([]);
      setCashAccountId("");
      setDepositAccountId("");
      return;
    }
    const cashList = cashByFund[selectedContract.fund_id] ?? [];
    if (!cashList.some((c) => String(c.id) === cashAccountId)) {
      setCashAccountId(cashList[0] ? String(cashList[0].id) : "");
    }
    const depList = (depositsByFund[selectedContract.fund_id] ?? []).filter(
      (d) => d.member_id === selectedContract.member_id && d.status === "open"
    );
    if (!depList.some((d) => String(d.id) === depositAccountId)) {
      setDepositAccountId(depList[0] ? String(depList[0].id) : "");
    }
    fundApi
      .getLoanSchedules(selectedContract.id)
      .then((rows) => setSchedules(rows))
      .catch(() => setSchedules([]));
  }, [selectedContract, cashByFund, depositsByFund, cashAccountId, depositAccountId]);

  const unpaidSchedules = useMemo(
    () => schedules.filter((s) => s.status !== "paid" && s.status !== "waived"),
    [schedules]
  );

  const nextSchedule = unpaidSchedules[0] ?? null;
  const nextScheduleRemainingSatang = nextSchedule
    ? Math.max(
        0,
        nextSchedule.principal_due_satang -
          nextSchedule.paid_principal_satang +
          (nextSchedule.interest_due_satang - nextSchedule.paid_interest_satang)
      )
    : 0;

  const parsedSatang = parseBahtToSatang(amountBaht || "0");
  const validAmount = !Number.isNaN(parsedSatang) && parsedSatang > 0;
  const missingDepositForChannel =
    channel === "deposit_account" && (!depositAccountId || memberDepositAccounts.length === 0);

  function handleFillNextInstallment() {
    if (!nextSchedule || nextScheduleRemainingSatang <= 0) return;
    setEarlyQuote(null);
    setAmountBaht(satangToBahtInput(nextScheduleRemainingSatang, true));
  }

  async function handleQuoteEarly() {
    if (!selectedContract) return;
    try {
      const q = await fundApi.quoteEarlySettlement(selectedContract.id, paymentDate);
      setEarlyQuote(q);
      setAmountBaht(satangToBahtInput(q.net_payoff_satang, true));
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleResetMember() {
    setSelectedMemberKey(null);
    setSelectedContractId(null);
    setAmountBaht("");
    setNote("");
    setEarlyQuote(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !selectedContract || !selectedFund) return;
    if (!validAmount) {
      swal.toastError("กรุณากรอกจำนวนเงินรับชำระให้มากกว่า 0.00 บาท");
      return;
    }
    if (missingDepositForChannel) {
      swal.toastError("สมาชิกไม่มีบัญชีเงินฝากที่เปิดอยู่ในกองทุนนี้");
      return;
    }
    if (channel !== "deposit_account" && !cashAccountId) {
      swal.toastError("กรุณาเลือกบัญชีรับเงินกองทุน");
      return;
    }

    const confirmed = await swal.confirm({
      title: "ยืนยันรับชำระเงินกู้?",
      text: `${selectedContract.member_name} • สัญญา ${selectedContract.contract_no} (${selectedFund.code}) • ช่องทาง${CHANNEL_LABELS[channel]} • จำนวน ${formatSatang(parsedSatang)} บาท`,
      confirmText: "ยืนยันรับชำระ",
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const receiptNo = await fundApi.recordLoanRepayment({
        contract_id: selectedContract.id,
        payment_date: paymentDate,
        channel,
        cash_account_id: channel === "deposit_account" ? null : Number(cashAccountId),
        source_deposit_account_id: channel === "deposit_account" ? Number(depositAccountId) : null,
        amount_satang: parsedSatang,
        note: note.trim() || undefined,
        idempotency_key: newIdempotencyKey("LRC"),
      });

      swal.toastSuccess(`บันทึกรับชำระสำเร็จ (ใบเสร็จ ${receiptNo})`);

      const nowTime = new Intl.DateTimeFormat("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());

      setSessionReceipts((prev) => [
        {
          receiptNo,
          timeLabel: nowTime,
          memberName: selectedContract.member_name,
          contractNo: selectedContract.contract_no,
          fundCode: selectedFund.code,
          channel,
          amountSatang: parsedSatang,
        },
        ...prev.slice(0, 14),
      ]);

      // Refresh contracts, schedules & deposits for this fund
      const [updatedContracts, updatedDeposits, updatedSchedules] = await Promise.all([
        fundApi.listLoanContracts(selectedContract.fund_id),
        fundApi.listDepositAccounts(selectedContract.fund_id),
        fundApi.getLoanSchedules(selectedContract.id),
      ]);
      setContracts((prev) => [
        ...prev.filter((c) => c.fund_id !== selectedContract.fund_id),
        ...updatedContracts.filter(
          (c) => c.status === "active" || c.status === "overdue" || c.status === "defaulted"
        ),
      ]);
      setDepositsByFund((prev) => ({
        ...prev,
        [selectedContract.fund_id]: updatedDeposits.filter((d) => d.status === "open"),
      }));
      setSchedules(updatedSchedules);
      setAmountBaht("");
      setNote("");
      setEarlyQuote(null);
      window.dispatchEvent(new CustomEvent("the-village:funds-changed"));
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={lockedFundId !== undefined ? "space-y-5" : "mx-auto max-w-7xl space-y-5"}>
      {lockedFundId === undefined && onBack && (
        <FundBreadcrumbBar
          items={[{ label: "บริหารกองทุน", onClick: onBack }, { label: "รับชำระเงินกู้ด่วน" }]}
          onBack={onBack}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-700 ring-1 ring-blue-200/70">
            <Banknote className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">รับชำระเงินกู้ด่วน (เคาน์เตอร์)</h1>
            <p className="text-sm text-slate-600">
              ค้นหาสมาชิกหรือเลขสัญญา ดูงวดถัดไป กรอกเต็มงวด หรือปิดยอดก่อนกำหนดได้ในหน้าเดียว
            </p>
          </div>
        </div>
        {selectedMemberKey && (
          <button
            type="button"
            onClick={handleResetMember}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Search className="h-3.5 w-3.5" />
            <span>เปลี่ยนสมาชิกคนใหม่</span>
          </button>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : funds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-10 text-center shadow-xs">
          <Landmark className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-800">
            ไม่พบกองทุนที่ใช้งานอยู่และคุณมีสิทธิ์เข้าถึง
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Repayment Counter Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7"
          >
            {/* Step 1: Fund + Member/Contract Search */}
            <div
              className={`grid grid-cols-1 gap-4 ${
                lockedFundId !== undefined ? "" : "sm:grid-cols-3"
              }`}
            >
              {lockedFundId === undefined && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    เลือกกองทุน
                  </label>
                  <select
                    value={fundFilter}
                    onChange={(e) => {
                      setFundFilter(e.target.value);
                      setSelectedMemberKey(null);
                      setSelectedContractId(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    {funds.length > 1 && (
                      <option value="all">ทุกกองทุนที่มีสิทธิ์ ({funds.length})</option>
                    )}
                    {funds.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.code} — {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={lockedFundId !== undefined ? "" : "sm:col-span-2"}>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  ค้นหาสมาชิก / รหัส / เลขสัญญากู้ *
                </label>
                <Autocomplete
                  options={memberOptions}
                  value={selectedMemberKey}
                  onChange={(v) => setSelectedMemberKey(v ? String(v) : null)}
                  placeholder="พิมพ์ชื่อสมาชิก, รหัสสมาชิก หรือเลขสัญญา..."
                />
              </div>
            </div>

            {/* Step 2: Member's Open Loan Contracts */}
            {selectedMemberKey && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  สัญญากู้ที่ยังเปิดอยู่ ({memberContracts.length} สัญญา)
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {memberContracts.map((c) => {
                    const active = c.id === selectedContractId;
                    const fund = fundMap.get(c.fund_id);
                    const badge = CONTRACT_STATUS_BADGES[c.status] ?? {
                      label: c.status,
                      cls: "bg-slate-100 text-slate-700",
                    };
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedContractId(c.id)}
                        className={`rounded-xl border p-3 text-left transition ${
                          active
                            ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                            : "border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-num text-xs font-bold text-slate-900">
                            {c.contract_no}
                          </span>
                          <div className="flex items-center gap-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="font-mono-num rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-100">
                              {fund?.code}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1 truncate text-xs text-slate-600">
                          {c.product_name}
                        </div>
                        <div className="mt-2 flex items-baseline justify-between text-xs">
                          <span className="text-slate-500">เงินต้นคงเหลือ</span>
                          <span className="font-mono-num text-sm font-bold text-blue-800">
                            {formatSatang(c.outstanding_principal_satang)} ฿
                          </span>
                        </div>
                        {c.advance_credit_satang > 0 && (
                          <div className="mt-0.5 flex items-baseline justify-between text-[11px] text-emerald-700">
                            <span>ยอดพักชำระล่วงหน้า</span>
                            <span className="font-mono-num font-semibold">
                              {formatSatang(c.advance_credit_satang)} ฿
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 3: Next Installment Quick Actions + Payment Form */}
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-900">
                ลำดับการตัดยอด: <strong>1. ค่าปรับ → 2. ดอกเบี้ย → 3. เงินต้น</strong>{" "}
                (ยอดที่ชำระเกินจะถูกพักไว้ตัดงวดถัดไปอัตโนมัติ)
              </div>

              {selectedContract && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs text-slate-700">
                    {nextSchedule ? (
                      <>
                        <div className="font-semibold text-slate-900">
                          งวดถัดไป: งวดที่ {nextSchedule.installment_no} (ครบกำหนด{" "}
                          <span className="font-mono-num">
                            {formatThaiDate(nextSchedule.due_date)}
                          </span>
                          )
                        </div>
                        <div className="font-mono-num mt-0.5 text-slate-600">
                          ค่างวดคงค้าง:{" "}
                          <strong className="text-blue-800">
                            {formatSatang(nextScheduleRemainingSatang)} บาท
                          </strong>
                        </div>
                      </>
                    ) : (
                      <div className="font-semibold text-emerald-700">ไม่มีงวดค้างชำระ</div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!nextSchedule || nextScheduleRemainingSatang <= 0}
                      onClick={handleFillNextInstallment}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>กรอกเต็มงวด</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleQuoteEarly}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      <span>คำนวณปิดยอดก่อนกำหนด</span>
                    </button>
                  </div>
                </div>
              )}

              {earlyQuote && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
                  <div className="font-semibold">
                    สรุปยอดปิดบัญชีก่อนกำหนด ณ {formatThaiDate(paymentDate)}:
                  </div>
                  <div className="font-mono-num mt-1">
                    เงินต้น {formatSatang(earlyQuote.principal_satang)} + ดอกเบี้ย{" "}
                    {formatSatang(earlyQuote.accrued_interest_satang)} + ค่าปรับ{" "}
                    {formatSatang(earlyQuote.penalty_satang)} - หักยอดล่วงหน้า{" "}
                    {formatSatang(earlyQuote.advance_credit_applied_satang)} ={" "}
                    <strong>{formatSatang(earlyQuote.net_payoff_satang)} บาท</strong>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    ช่องทางการรับชำระ
                  </label>
                  <select
                    value={channel}
                    onChange={(e) =>
                      setChannel(e.target.value as "cash" | "bank" | "deposit_account")
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="cash">เงินสด</option>
                    <option value="bank">โอนผ่านบัญชีธนาคารกองทุน</option>
                    <option value="deposit_account">หักจากบัญชีเงินฝากสมาชิก</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    วันที่รับชำระ *
                  </label>
                  <ThaiDateInput
                    value={paymentDate}
                    onChange={(v) => {
                      setPaymentDate(v);
                      setEarlyQuote(null);
                    }}
                  />
                </div>
              </div>

              {channel === "deposit_account" ? (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    บัญชีเงินฝากสมาชิก (ในกองทุนเดียวกัน) *
                  </label>
                  {memberDepositAccounts.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      {selectedContract
                        ? "สมาชิกไม่มีบัญชีเงินฝากที่เปิดอยู่ในกองทุนนี้ กรุณาเลือกช่องทางเงินสดหรือโอนธนาคาร"
                        : "กรุณาเลือกสมาชิกและสัญญากู้ก่อน"}
                    </div>
                  ) : (
                    <select
                      required
                      value={depositAccountId}
                      onChange={(e) => setDepositAccountId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {memberDepositAccounts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.account_no} — คงเหลือ {formatSatang(d.balance_satang)} บาท
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    บัญชีรับเงินกองทุน *
                  </label>
                  <select
                    required
                    disabled={!selectedContract}
                    value={cashAccountId}
                    onChange={(e) => setCashAccountId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    {availableCashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    จำนวนเงินที่รับชำระ (บาท) *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAmountBaht("");
                      setEarlyQuote(null);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100"
                  >
                    ล้าง
                  </button>
                </div>
                <CurrencyInput
                  required
                  value={amountBaht}
                  onValueChange={(v) => {
                    setAmountBaht(v);
                    setEarlyQuote(null);
                  }}
                  placeholder="0.00"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-xl font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ระบุเพิ่มเติม (ถ้ามี)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 pt-4">
              <button
                type="submit"
                disabled={saving || !selectedContract || !validAmount || missingDepositForChannel}
                className="min-h-[44px] rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-blue-800 disabled:opacity-50"
              >
                {saving ? "กำลังบันทึก..." : "ยืนยันรับชำระเงินกู้"}
              </button>
            </div>
          </form>

          {/* Right: Upcoming Schedule Preview & Recent Receipts */}
          <div className="space-y-4 lg:col-span-5">
            {selectedContract && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <CalendarClock className="h-4 w-4 text-blue-700" />
                  <span>ตารางงวดถัดไป ({selectedContract.contract_no})</span>
                </div>
                {unpaidSchedules.length === 0 ? (
                  <p className="mt-3 text-xs text-emerald-700">ชำระครบทุกงวดแล้ว</p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 text-left font-semibold">งวด</th>
                          <th className="py-1.5 text-left font-semibold">ครบกำหนด</th>
                          <th className="py-1.5 text-right font-semibold">คงค้าง (฿)</th>
                          <th className="py-1.5 text-right font-semibold">สถานะ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unpaidSchedules.slice(0, 5).map((s) => {
                          const rem = Math.max(
                            0,
                            s.principal_due_satang -
                              s.paid_principal_satang +
                              (s.interest_due_satang - s.paid_interest_satang)
                          );
                          const isOverdue = s.due_date < paymentDate;
                          return (
                            <tr key={s.id}>
                              <td className="font-mono-num py-2 font-semibold text-slate-800">
                                {s.installment_no}
                              </td>
                              <td className="font-mono-num py-2 text-slate-600">
                                {formatThaiDate(s.due_date)}
                              </td>
                              <td className="font-mono-num py-2 text-right font-bold text-slate-900">
                                {formatSatang(rem)}
                              </td>
                              <td className="py-2 text-right">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isOverdue
                                      ? "bg-red-100 text-red-700"
                                      : s.status === "partial"
                                        ? "bg-amber-100 text-amber-800"
                                        : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {isOverdue ? "เกินกำหนด" : s.status === "partial" ? "บางส่วน" : "ปกติ"}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Clock className="h-4 w-4 text-emerald-700" />
                <span>ใบเสร็จที่เพิ่งรับชำระในรอบนี้</span>
              </div>
              {sessionReceipts.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  เมื่อบันทึกรับชำระสำเร็จ เลขที่ใบเสร็จและยอดรับจะแสดงที่นี่ทันที
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {sessionReceipts.map((r) => (
                    <div
                      key={`${r.receiptNo}-${r.timeLabel}`}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span className="font-mono-num font-bold text-slate-800">
                            {r.receiptNo}
                          </span>
                          <span className="font-mono-num text-[10px] text-slate-400">
                            {r.timeLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-slate-600">
                          {r.memberName} • {r.contractNo} ({r.fundCode})
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          ช่องทาง: {CHANNEL_LABELS[r.channel]}
                        </div>
                      </div>
                      <div className="font-mono-num shrink-0 font-bold text-blue-800">
                        {formatSatang(r.amountSatang)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default FundQuickRepaymentPage;
