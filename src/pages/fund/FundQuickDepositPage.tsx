import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowDownUp,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Landmark,
  Search,
  Wallet,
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
  FundCashAccountDto,
  FundDepositAccountDto,
  FundDepositTxDto,
  FundEntityDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundQuickDepositPageProps {
  user: SessionUser;
  lockedFundId?: number;
  onBack?: () => void;
}

interface CounterHistoryItem {
  referenceNo: string;
  timeLabel: string;
  mode: "deposit" | "withdrawal";
  memberName: string;
  accountNo: string;
  fundCode: string;
  amountSatang: number;
  requiresApproval: boolean;
}

const QUICK_AMOUNTS_BAHT = [100, 500, 1000, 5000];

export function FundQuickDepositPage({ lockedFundId, onBack }: FundQuickDepositPageProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [fundFilter, setFundFilter] = useState<string>(
    lockedFundId !== undefined ? String(lockedFundId) : "all"
  );
  const [accounts, setAccounts] = useState<FundDepositAccountDto[]>([]);
  const [cashByFund, setCashByFund] = useState<Record<number, FundCashAccountDto[]>>({});

  const [selectedMemberKey, setSelectedMemberKey] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [mode, setMode] = useState<"deposit" | "withdrawal">("deposit");
  const [cashAccountId, setCashAccountId] = useState<string>("");
  const [amountBaht, setAmountBaht] = useState<string>("");
  const [txDate, setTxDate] = useState<string>(todayIsoDate());
  const [note, setNote] = useState<string>("");

  const [accountTxs, setAccountTxs] = useState<FundDepositTxDto[]>([]);
  const [sessionHistory, setSessionHistory] = useState<CounterHistoryItem[]>([]);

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

      const [accResults, cashResults] = await Promise.all([
        Promise.all(list.map((f) => fundApi.listDepositAccounts(f.id))),
        Promise.all(list.map((f) => fundApi.listCashAccounts(f.id))),
      ]);

      const mergedAccounts: FundDepositAccountDto[] = [];
      const cashMap: Record<number, FundCashAccountDto[]> = {};
      list.forEach((f, idx) => {
        mergedAccounts.push(...accResults[idx].filter((a) => a.status === "open"));
        cashMap[f.id] = cashResults[idx];
      });
      setAccounts(mergedAccounts);
      setCashByFund(cashMap);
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

  const filteredAccounts = useMemo(() => {
    if (fundFilter === "all") return accounts;
    const fid = Number(fundFilter);
    return accounts.filter((a) => a.fund_id === fid);
  }, [accounts, fundFilter]);

  // Group open deposit accounts by (fund_id, member_id) for member-first fast search
  const memberOptions = useMemo(() => {
    const byKey = new Map<
      string,
      {
        key: string;
        memberName: string;
        memberNo: string;
        fundCode: string;
        fundName: string;
        accountNos: string[];
        count: number;
      }
    >();
    filteredAccounts.forEach((a) => {
      const key = `${a.fund_id}:${a.member_id}`;
      const fund = fundMap.get(a.fund_id);
      const existing = byKey.get(key);
      if (existing) {
        existing.accountNos.push(a.account_no);
        existing.count++;
      } else {
        byKey.set(key, {
          key,
          memberName: a.member_name,
          memberNo: a.member_no,
          fundCode: fund?.code ?? `F${a.fund_id}`,
          fundName: fund?.name ?? "",
          accountNos: [a.account_no],
          count: 1,
        });
      }
    });
    return Array.from(byKey.values()).map((m) => ({
      value: m.key,
      label: `${m.memberName} (${m.memberNo})`,
      sublabel: `${m.fundCode} • ${m.count} บัญชี: ${m.accountNos.join(", ")}`,
      keywords: `${m.memberName} ${m.memberNo} ${m.fundCode} ${m.fundName} ${m.accountNos.join(" ")}`,
    }));
  }, [filteredAccounts, fundMap]);

  const memberAccounts = useMemo(() => {
    if (!selectedMemberKey) return [];
    const [fidStr, midStr] = selectedMemberKey.split(":");
    const fid = Number(fidStr);
    const mid = Number(midStr);
    return filteredAccounts.filter((a) => a.fund_id === fid && a.member_id === mid);
  }, [filteredAccounts, selectedMemberKey]);

  useEffect(() => {
    if (memberAccounts.length === 0) {
      setSelectedAccountId(null);
      return;
    }
    if (!memberAccounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(memberAccounts[0].id);
    }
  }, [memberAccounts, selectedAccountId]);

  const selectedAccount = useMemo(
    () => memberAccounts.find((a) => a.id === selectedAccountId) ?? null,
    [memberAccounts, selectedAccountId]
  );

  const selectedFund = selectedAccount ? fundMap.get(selectedAccount.fund_id) ?? null : null;
  const availableCashAccounts = selectedAccount ? cashByFund[selectedAccount.fund_id] ?? [] : [];

  useEffect(() => {
    if (!selectedAccount) {
      setCashAccountId("");
      setAccountTxs([]);
      return;
    }
    const list = cashByFund[selectedAccount.fund_id] ?? [];
    if (!list.some((c) => String(c.id) === cashAccountId)) {
      setCashAccountId(list[0] ? String(list[0].id) : "");
    }
    fundApi
      .listDepositTransactions(selectedAccount.fund_id, selectedAccount.id)
      .then((txs) => setAccountTxs(txs.slice(0, 6)))
      .catch(() => setAccountTxs([]));
  }, [selectedAccount, cashByFund, cashAccountId]);

  const parsedSatang = parseBahtToSatang(amountBaht || "0");
  const validAmount = !Number.isNaN(parsedSatang) && parsedSatang > 0;
  const previewBalance = selectedAccount
    ? mode === "deposit"
      ? selectedAccount.balance_satang + (validAmount ? parsedSatang : 0)
      : selectedAccount.balance_satang - (validAmount ? parsedSatang : 0)
    : 0;
  const insufficientBalance =
    mode === "withdrawal" && selectedAccount !== null && validAmount && previewBalance < 0;
  const willRequireApproval =
    mode === "withdrawal" &&
    selectedFund !== null &&
    selectedFund.withdrawal_approval_threshold_satang > 0 &&
    validAmount &&
    parsedSatang >= selectedFund.withdrawal_approval_threshold_satang;

  function addQuickAmount(baht: number) {
    const current = parseBahtToSatang(amountBaht || "0");
    const safeCurrent = Number.isNaN(current) ? 0 : current;
    setAmountBaht(satangToBahtInput(safeCurrent + baht * 100));
  }

  function handleResetMember() {
    setSelectedMemberKey(null);
    setSelectedAccountId(null);
    setAmountBaht("");
    setNote("");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !selectedAccount || !selectedFund) return;
    if (!validAmount) {
      swal.toastError("กรุณากรอกจำนวนเงินให้มากกว่า 0.00 บาท");
      return;
    }
    if (!cashAccountId) {
      swal.toastError("กรุณาเลือกบัญชีเงินสด/ธนาคารกองทุน");
      return;
    }
    if (insufficientBalance) {
      swal.toastError("ยอดเงินในบัญชีไม่เพียงพอสำหรับการถอน");
      return;
    }

    const modeLabel = mode === "deposit" ? "ฝากเงิน" : "ถอนเงิน";
    const confirmed = await swal.confirm({
      title: `ยืนยันรายการ${modeLabel}?`,
      text: `${selectedAccount.member_name} • บัญชี ${selectedAccount.account_no} (${selectedFund.code}) • จำนวน ${formatSatang(parsedSatang)} บาท${
        willRequireApproval ? " (จะส่งเข้าคิวอนุมัติ Maker-Checker)" : ""
      }`,
      confirmText: `ยืนยัน${modeLabel}`,
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      let referenceNo = "";
      let requiresApproval = false;

      if (mode === "deposit") {
        referenceNo = await fundApi.depositToAccount({
          fund_id: selectedAccount.fund_id,
          account_id: selectedAccount.id,
          cash_account_id: Number(cashAccountId),
          amount_satang: parsedSatang,
          tx_date: txDate,
          note: note.trim() || undefined,
          idempotency_key: newIdempotencyKey("DEP"),
        });
        swal.toastSuccess(`ฝากเงินสำเร็จ (${referenceNo})`);
      } else {
        const res = await fundApi.withdrawFromAccount({
          fund_id: selectedAccount.fund_id,
          account_id: selectedAccount.id,
          cash_account_id: Number(cashAccountId),
          amount_satang: parsedSatang,
          tx_date: txDate,
          is_closure: false,
          note: note.trim() || undefined,
          idempotency_key: newIdempotencyKey("WDR"),
        });
        referenceNo = res.reference_no;
        requiresApproval = res.requires_approval;
        if (requiresApproval) {
          swal.toastSuccess(`ส่งคำขอถอนเข้าคิวอนุมัติแล้ว (${referenceNo})`);
        } else {
          swal.toastSuccess(`ถอนเงินสำเร็จ (${referenceNo})`);
        }
      }

      const nowTime = new Intl.DateTimeFormat("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());

      setSessionHistory((prev) => [
        {
          referenceNo,
          timeLabel: nowTime,
          mode,
          memberName: selectedAccount.member_name,
          accountNo: selectedAccount.account_no,
          fundCode: selectedFund.code,
          amountSatang: parsedSatang,
          requiresApproval,
        },
        ...prev.slice(0, 14),
      ]);

      // Refresh balances for this fund & keep member selected with amount cleared
      const [updatedAccounts, updatedTxs] = await Promise.all([
        fundApi.listDepositAccounts(selectedAccount.fund_id),
        fundApi.listDepositTransactions(selectedAccount.fund_id, selectedAccount.id),
      ]);
      setAccounts((prev) => [
        ...prev.filter((a) => a.fund_id !== selectedAccount.fund_id),
        ...updatedAccounts.filter((a) => a.status === "open"),
      ]);
      setAccountTxs(updatedTxs.slice(0, 6));
      setAmountBaht("");
      setNote("");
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
          items={[{ label: "บริหารกองทุน", onClick: onBack }, { label: "ฝาก / ถอนเงินด่วน" }]}
          onBack={onBack}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70">
            <ArrowDownUp className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">ฝาก / ถอนเงินด่วน (เคาน์เตอร์)</h1>
            <p className="text-sm text-slate-600">
              ค้นหาสมาชิกและทำรายการฝาก-ถอนได้ทันทีโดยไม่ต้องเลื่อนหาในตาราง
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
          {/* Left: Counter Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7"
          >
            {/* Step 1: Fund + Member Search */}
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
                      setSelectedAccountId(null);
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
                  ค้นหาสมาชิก / รหัส / เลขบัญชี *
                </label>
                <Autocomplete
                  options={memberOptions}
                  value={selectedMemberKey}
                  onChange={(v) => setSelectedMemberKey(v ? String(v) : null)}
                  placeholder="พิมพ์ชื่อสมาชิก, รหัสสมาชิก หรือเลขบัญชี..."
                />
              </div>
            </div>

            {/* Step 2: Member's Open Deposit Accounts */}
            {selectedMemberKey && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  บัญชีเงินฝากที่เปิดอยู่ ({memberAccounts.length} บัญชี)
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {memberAccounts.map((acc) => {
                    const active = acc.id === selectedAccountId;
                    const fund = fundMap.get(acc.fund_id);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => setSelectedAccountId(acc.id)}
                        className={`rounded-xl border p-3 text-left transition ${
                          active
                            ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                            : "border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-num text-xs font-bold text-slate-900">
                            {acc.account_no}
                          </span>
                          <span className="font-mono-num rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-100">
                            {fund?.code}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-xs text-slate-600">
                          {acc.product_name}
                        </div>
                        <div className="mt-2 flex items-baseline justify-between text-xs">
                          <span className="text-slate-500">คงเหลือ</span>
                          <span className="font-mono-num text-sm font-bold text-emerald-700">
                            {formatSatang(acc.balance_satang)} ฿
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 3: Mode Toggle + Amount */}
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMode("deposit")}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                    mode === "deposit"
                      ? "border-emerald-700 bg-emerald-700 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                  }`}
                >
                  <ArrowDownLeft className="h-4 w-4" />
                  <span>ฝากเงิน</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode("withdrawal")}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                    mode === "withdrawal"
                      ? "border-amber-600 bg-amber-600 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                  }`}
                >
                  <ArrowUpRight className="h-4 w-4" />
                  <span>ถอนเงิน</span>
                </button>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    จำนวนเงิน (บาท) *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_AMOUNTS_BAHT.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => addQuickAmount(amt)}
                        className="font-mono-num rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      >
                        +{amt.toLocaleString("th-TH")}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAmountBaht("")}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100"
                    >
                      ล้าง
                    </button>
                  </div>
                </div>
                <CurrencyInput
                  required
                  value={amountBaht}
                  onValueChange={setAmountBaht}
                  placeholder="0.00"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-xl font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Real-time Balance Preview */}
              {selectedAccount && (
                <div
                  className={`rounded-xl border p-3.5 text-xs ${
                    insufficientBalance
                      ? "border-red-200 bg-red-50 text-red-900"
                      : mode === "deposit"
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                        : "border-amber-200 bg-amber-50/70 text-amber-900"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Wallet className="h-3.5 w-3.5" />
                      ยอดคงเหลือปัจจุบัน:{" "}
                      <strong className="font-mono-num">
                        {formatSatang(selectedAccount.balance_satang)} ฿
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      ยอดหลังทำรายการ:{" "}
                      <span className="font-mono-num text-sm">
                        {formatSatang(previewBalance)} ฿
                      </span>
                    </span>
                  </div>
                  {insufficientBalance && (
                    <div className="mt-1.5 flex items-center gap-1.5 font-semibold text-red-700">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>ยอดเงินในบัญชีไม่เพียงพอสำหรับการถอน</span>
                    </div>
                  )}
                </div>
              )}

              {willRequireApproval && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    ยอดถอนนี้ตั้งแต่{" "}
                    <strong className="font-mono-num">
                      {formatSatang(selectedFund?.withdrawal_approval_threshold_satang)} บาท
                    </strong>{" "}
                    ขึ้นไป ระบบจะส่งเข้าคิวอนุมัติ <strong>Maker-Checker</strong> อัตโนมัติ
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    ช่องทางเงินสด/บัญชีธนาคารกองทุน *
                  </label>
                  <select
                    required
                    disabled={!selectedAccount}
                    value={cashAccountId}
                    onChange={(e) => setCashAccountId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    {availableCashAccounts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    วันที่ทำรายการ *
                  </label>
                  <ThaiDateInput value={txDate} onChange={setTxDate} />
                </div>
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
                disabled={saving || !selectedAccount || !validAmount || insufficientBalance}
                className={`min-h-[44px] rounded-xl px-6 py-2.5 text-sm font-bold text-white shadow-xs transition disabled:opacity-50 ${
                  mode === "deposit"
                    ? "bg-emerald-700 hover:bg-emerald-800"
                    : "bg-amber-600 hover:bg-amber-700"
                }`}
              >
                {saving
                  ? "กำลังบันทึก..."
                  : mode === "deposit"
                    ? "ยืนยันฝากเงิน"
                    : willRequireApproval
                      ? "ส่งคำขอถอน (Maker-Checker)"
                      : "ยืนยันถอนเงิน"}
              </button>
            </div>
          </form>

          {/* Right: Recent Counter History + Selected Account Latest Txs */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Clock className="h-4 w-4 text-blue-700" />
                <span>รายการที่เพิ่งทำในรอบนี้</span>
              </div>
              {sessionHistory.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  เมื่อบันทึกรายการฝากหรือถอนสำเร็จ จะแสดงรายการล่าสุดที่นี่เพื่อตรวจสอบทันที
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {sessionHistory.map((item) => (
                    <div
                      key={`${item.referenceNo}-${item.timeLabel}`}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              item.requiresApproval ? "text-amber-600" : "text-emerald-600"
                            }`}
                          />
                          <span className="font-mono-num font-bold text-slate-800">
                            {item.referenceNo}
                          </span>
                          <span className="font-mono-num text-[10px] text-slate-400">
                            {item.timeLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-slate-600">
                          {item.memberName} • {item.accountNo} ({item.fundCode})
                        </div>
                        {item.requiresApproval && (
                          <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            รออนุมัติ Maker-Checker
                          </span>
                        )}
                      </div>
                      <div
                        className={`font-mono-num shrink-0 font-bold ${
                          item.mode === "deposit" ? "text-emerald-700" : "text-amber-700"
                        }`}
                      >
                        {item.mode === "deposit" ? "+" : "-"}
                        {formatSatang(item.amountSatang)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedAccount && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                <div className="text-sm font-bold text-slate-900">
                  ความเคลื่อนไหวล่าสุด ({selectedAccount.account_no})
                </div>
                {accountTxs.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">ยังไม่มีรายการเคลื่อนไหวในบัญชีนี้</p>
                ) : (
                  <div className="mt-3 divide-y divide-slate-100 text-xs">
                    {accountTxs.map((tx) => (
                      <div key={tx.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800">
                            {tx.tx_type === "deposit"
                              ? "ฝากเงิน"
                              : tx.tx_type === "withdrawal"
                                ? "ถอนเงิน"
                                : tx.tx_type === "interest"
                                  ? "ดอกเบี้ย"
                                  : tx.tx_type === "wht"
                                    ? "ภาษีหัก ณ ที่จ่าย"
                                    : "กลับรายการ"}
                          </div>
                          <div className="font-mono-num text-[11px] text-slate-500">
                            {formatThaiDate(tx.tx_date)} • {tx.tx_no}
                          </div>
                        </div>
                        <div className="text-right">
                          <div
                            className={`font-mono-num font-bold ${
                              tx.tx_type === "deposit" || tx.tx_type === "interest"
                                ? "text-emerald-700"
                                : "text-amber-700"
                            }`}
                          >
                            {tx.tx_type === "deposit" || tx.tx_type === "interest" ? "+" : "-"}
                            {formatSatang(tx.amount_satang)}
                          </div>
                          <div className="font-mono-num text-[10px] text-slate-500">
                            คงเหลือ {formatSatang(tx.balance_after_satang)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default FundQuickDepositPage;
