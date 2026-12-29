import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Plus, Scale } from "lucide-react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { TableSkeleton } from "../../components/Loading";
import { Modal } from "../../components/Modal";
import { ThaiDateInput } from "../../components/ThaiDateInput";
import { exportFundReportExcel } from "../../lib/exportFundExcel";
import { formatThaiDate, todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey, parseBahtToSatang } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundEntityDto,
  FundFinancialSummaryDto,
  OperatingExpenseDto,
  ReconciliationDto,
  TrialBalanceRowDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundReportsPageProps {
  user: SessionUser;
  lockedFundId?: number;
}

type SubTab = "summary" | "trial" | "expenses" | "reconcile";

export function FundReportsPage({ user, lockedFundId }: FundReportsPageProps) {
  const canReconcile = hasPermission(user, "fund.accounting.reconcile");
  const canExport = hasPermission(user, "fund.reports.export");

  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [selectedFundId, setSelectedFundId] = useState<number | null>(lockedFundId ?? null);

  useEffect(() => {
    if (lockedFundId !== undefined) setSelectedFundId(lockedFundId);
  }, [lockedFundId]);
  const [subTab, setSubTab] = useState<SubTab>("summary");

  const [summary, setSummary] = useState<FundFinancialSummaryDto | null>(null);
  const [expenses, setExpenses] = useState<OperatingExpenseDto[]>([]);
  const [recons, setRecons] = useState<ReconciliationDto[]>([]);
  const [cashAccounts, setCashAccounts] = useState<FundCashAccountDto[]>([]);

  const [expOpen, setExpOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cashId, setCashId] = useState("");
  const [txDate, setTxDate] = useState(todayIsoDate());
  const [category, setCategory] = useState("ค่าเอกสารและอุปกรณ์");
  const [desc, setDesc] = useState("");
  const [amountBaht, setAmountBaht] = useState("");
  const [note, setNote] = useState("");

  const selectedFund = useMemo(
    () => funds.find((f) => f.id === selectedFundId) ?? funds[0] ?? null,
    [funds, selectedFundId]
  );

  const loadFunds = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fundApi.listFunds();
      setFunds(list);
      if (list.length > 0 && !selectedFundId) setSelectedFundId(list[0].id);
    } finally {
      setLoading(false);
    }
  }, [selectedFundId]);

  const loadAll = useCallback(async (fundId: number) => {
    try {
      const [sum, exp, rec, cash] = await Promise.all([
        fundApi.getFinancialSummary(fundId),
        fundApi.listOperatingExpenses(fundId),
        fundApi.listReconciliations(fundId),
        fundApi.listCashAccounts(fundId),
      ]);
      setSummary(sum);
      setExpenses(exp);
      setRecons(rec);
      setCashAccounts(cash);
      if (cash.length > 0 && !cashId) setCashId(String(cash[0].id));
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }, [cashId]);

  useEffect(() => { loadFunds(); }, [loadFunds]);
  useEffect(() => { if (selectedFund?.id) loadAll(selectedFund.id); }, [selectedFund?.id, loadAll]);

  async function handleExportExcel() {
    if (!selectedFund || !summary) return;
    try {
      const filename = await exportFundReportExcel(selectedFund.code, summary, expenses, recons);
      swal.toastSuccess(`ส่งออกไฟล์ ${filename} เรียบร้อยแล้ว`);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleAddExpense(e: FormEvent) {
    e.preventDefault();
    if (saving || !selectedFund) return;
    const satang = parseBahtToSatang(amountBaht);
    if (Number.isNaN(satang) || satang <= 0) {
      swal.toastError("กรุณากรอกจำนวนเงินให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      const expNo = await fundApi.recordOperatingExpense({
        fund_id: selectedFund.id,
        cash_account_id: Number(cashId),
        expense_date: txDate,
        category,
        description: desc,
        amount_satang: satang,
        idempotency_key: newIdempotencyKey("EXP"),
      });
      swal.toastSuccess(`บันทึกค่าใช้จ่ายสำเร็จ (${expNo})`);
      setExpOpen(false);
      setAmountBaht("");
      setDesc("");
      loadAll(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleReconcile(e: FormEvent) {
    e.preventDefault();
    if (saving || !selectedFund) return;
    const satang = parseBahtToSatang(amountBaht);
    if (Number.isNaN(satang) || satang < 0) {
      swal.toastError("กรุณากรอกยอดตรวจนับให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      await fundApi.recordReconciliation({
        fund_id: selectedFund.id,
        cash_account_id: Number(cashId),
        reconcile_date: txDate,
        counted_balance_satang: satang,
        note,
      });
      swal.toastSuccess("บันทึกการกระทบยอดเรียบร้อยแล้ว");
      setRecOpen(false);
      setAmountBaht("");
      setNote("");
      loadAll(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const tbColumns: ColumnDef<TrialBalanceRowDto>[] = [
    { key: "code", header: "รหัสบัญชี", render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.account_code}</span> },
    { key: "name", header: "ชื่อบัญชี", render: (r) => <span className="font-medium text-slate-900">{r.account_name}</span> },
    { key: "dr", header: "เดบิต (บาท)", align: "right", render: (r) => <span className="font-mono-num">{formatSatang(r.debit_satang)}</span> },
    { key: "cr", header: "เครดิต (บาท)", align: "right", render: (r) => <span className="font-mono-num">{formatSatang(r.credit_satang)}</span> },
  ];

  const expColumns: ColumnDef<OperatingExpenseDto>[] = [
    { key: "no", header: "เลขที่", render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.expense_no}</span> },
    { key: "date", header: "วันที่", render: (r) => <span className="font-mono-num">{formatThaiDate(r.expense_date)}</span> },
    { key: "desc", header: "หมวด / รายละเอียด", render: (r) => <div><div className="font-medium text-slate-900">{r.category}</div><div className="text-xs text-slate-500">{r.description}</div></div> },
    { key: "amount", header: "จำนวนเงิน (บาท)", align: "right", render: (r) => <span className="font-mono-num font-semibold text-red-700">{formatSatang(r.amount_satang)}</span> },
  ];

  const recColumns: ColumnDef<ReconciliationDto>[] = [
    { key: "date", header: "วันที่ตรวจนับ", render: (r) => <span className="font-mono-num">{formatThaiDate(r.reconcile_date)}</span> },
    { key: "acct", header: "บัญชี", render: (r) => <span className="font-medium text-slate-900">{r.cash_account_name}</span> },
    { key: "ledger", header: "ยอดในระบบ", align: "right", render: (r) => <span className="font-mono-num">{formatSatang(r.ledger_balance_satang)}</span> },
    { key: "counted", header: "ยอดตรวจนับจริง", align: "right", render: (r) => <span className="font-mono-num font-semibold">{formatSatang(r.counted_balance_satang)}</span> },
    { key: "var", header: "ผลต่าง", align: "right", render: (r) => <span className={`font-mono-num font-semibold ${r.variance_satang === 0 ? "text-emerald-700" : "text-red-700"}`}>{formatSatang(r.variance_satang)}</span> },
    { key: "note", header: "หมายเหตุ", render: (r) => <span className="text-xs text-slate-600">{r.note || "-"}</span> },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">รายงานและกระทบยอดกองทุน</h1>
          <p className="text-sm text-slate-600">งบการเงินเบื้องต้น งบทดลองบัญชีคู่ (Dr/Cr) ค่าใช้จ่ายดำเนินงาน กระทบยอดเงินสด/ธนาคาร และ Aging/NPL</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReconcile && selectedFund && (
            <>
              <button type="button" onClick={() => setExpOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" /> บันทึกค่าใช้จ่าย</button>
              <button type="button" onClick={() => setRecOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"><Scale className="h-4 w-4" /> กระทบยอดเงินสด/ธนาคาร</button>
            </>
          )}
          {canExport && summary && (
            <button type="button" onClick={handleExportExcel} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><Download className="h-4 w-4" /> ส่งออก Excel (.xlsx)</button>
          )}
        </div>
      </div>

      {loading ? <TableSkeleton rows={5} /> : (
        <>
          {!lockedFundId && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-xs">
              <span className="px-2 text-xs font-semibold text-slate-500">เลือกกองทุน:</span>
              {funds.map((f) => (
                <button key={f.id} type="button" onClick={() => setSelectedFundId(f.id)} className={`rounded-xl px-3 py-1.5 text-sm font-semibold ${selectedFund?.id === f.id ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
                  <span className="font-mono-num mr-1.5">{f.code}</span>{f.name}
                </button>
              ))}
            </div>
          )}

          <div className="flex gap-1 border-b border-slate-200">
            {([["summary", "ภาพรวมและ Aging"], ["trial", "งบทดลอง (Dr/Cr)"], ["expenses", `ค่าใช้จ่ายดำเนินงาน (${expenses.length})`], ["reconcile", `ประวัติกระทบยอด (${recons.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setSubTab(k)} className={`border-b-2 px-4 py-2 text-sm font-semibold ${subTab === k ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600"}`}>{label}</button>
            ))}
          </div>

          {subTab === "summary" && summary && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"><div className="text-xs text-slate-500">สภาพคล่องรวม (เงินสด+ธนาคาร)</div><div className="font-mono-num mt-2 text-xl font-bold text-slate-900">{formatSatang(summary.total_cash_bank_satang)}</div></div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"><div className="text-xs text-slate-500">เงินรับฝากสมาชิกรวม</div><div className="font-mono-num mt-2 text-xl font-bold text-blue-700">{formatSatang(summary.total_deposits_satang)}</div></div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"><div className="text-xs text-slate-500">ลูกหนี้เงินกู้คงเหลือ</div><div className="font-mono-num mt-2 text-xl font-bold text-amber-700">{formatSatang(summary.total_loans_outstanding_satang)}</div></div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"><div className="text-xs text-slate-500">กำไร(ขาดทุน)สุทธิสะสม</div><div className={`font-mono-num mt-2 text-xl font-bold ${summary.net_surplus_satang >= 0 ? "text-emerald-700" : "text-red-700"}`}>{formatSatang(summary.net_surplus_satang)}</div></div>
              </div>
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                <h2 className="text-sm font-bold text-slate-900">รายงานลูกหนี้ค้างชำระตามช่วงอายุหนี้ (Aging Buckets)</h2>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-xl bg-emerald-50 p-3"><div className="text-[11px] text-emerald-800">ปกติ (ยังไม่ค้าง)</div><div className="font-mono-num mt-1 text-sm font-bold text-emerald-900">{formatSatang(summary.aging.current_satang)}</div></div>
                  <div className="rounded-xl bg-amber-50 p-3"><div className="text-[11px] text-amber-800">ค้าง 1–30 วัน</div><div className="font-mono-num mt-1 text-sm font-bold text-amber-900">{formatSatang(summary.aging.days_1_30_satang)}</div></div>
                  <div className="rounded-xl bg-amber-100/70 p-3"><div className="text-[11px] text-amber-900">ค้าง 31–60 วัน</div><div className="font-mono-num mt-1 text-sm font-bold text-amber-950">{formatSatang(summary.aging.days_31_60_satang)}</div></div>
                  <div className="rounded-xl bg-orange-100/70 p-3"><div className="text-[11px] text-orange-900">ค้าง 61–90 วัน</div><div className="font-mono-num mt-1 text-sm font-bold text-orange-950">{formatSatang(summary.aging.days_61_90_satang)}</div></div>
                  <div className="rounded-xl bg-red-100/80 p-3"><div className="text-[11px] text-red-800">เกิน 90 วัน (NPL)</div><div className="font-mono-num mt-1 text-sm font-bold text-red-900">{formatSatang(summary.aging.over_90_satang)}</div></div>
                </div>
              </div>
            </div>
          )}

          {subTab === "trial" && summary && (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-4 py-2.5 text-sm">
                <span className="font-semibold text-slate-700">ยอดรวมงบทดลอง (Double-Entry Check)</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  เดบิต {formatSatang(summary.trial_balance_debit_satang)} = เครดิต {formatSatang(summary.trial_balance_credit_satang)} บาท
                </span>
              </div>
              <DataTable data={summary.trial_balance} columns={tbColumns} rowKey={(r) => r.account_code} emptyText="ยังไม่มีรายการบัญชี" />
            </div>
          )}

          {subTab === "expenses" && (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <DataTable data={expenses} columns={expColumns} rowKey={(r) => r.id} emptyText="ยังไม่มีรายการค่าใช้จ่ายดำเนินงาน" />
            </div>
          )}

          {subTab === "reconcile" && (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <DataTable data={recons} columns={recColumns} rowKey={(r) => r.id} emptyText="ยังไม่มีประวัติการกระทบยอด" />
            </div>
          )}
        </>
      )}

      <Modal open={expOpen} onClose={() => !saving && setExpOpen(false)} title="บันทึกค่าใช้จ่ายดำเนินงาน" maxWidth="lg">
        <form onSubmit={handleAddExpense} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีที่จ่ายเงิน</label><select value={cashId} onChange={(e) => setCashId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">{cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">วันที่จ่าย *</label><ThaiDateInput value={txDate} onChange={setTxDate} /></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">หมวดหมู่ *</label><input required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนเงิน (บาท) *</label><input required value={amountBaht} onChange={(e) => setAmountBaht(e.target.value)} placeholder="0.00" className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm" /></div>
          </div>
          <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">รายละเอียด *</label><textarea required rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" disabled={saving} onClick={() => setExpOpen(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">ยกเลิก</button>
            <button type="submit" disabled={saving} className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white">บันทึกค่าใช้จ่าย</button>
          </div>
        </form>
      </Modal>

      <Modal open={recOpen} onClose={() => !saving && setRecOpen(false)} title="บันทึกการกระทบยอดเงินสด/ธนาคาร" maxWidth="lg">
        <form onSubmit={handleReconcile} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีที่ตรวจนับ</label><select value={cashId} onChange={(e) => setCashId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">{cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name} ({formatSatang(a.balance_satang)})</option>)}</select></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">วันที่ตรวจนับ *</label><ThaiDateInput value={txDate} onChange={setTxDate} /></div>
          </div>
          <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">ยอดเงินที่ตรวจนับได้จริง (บาท) *</label><input required value={amountBaht} onChange={(e) => setAmountBaht(e.target.value)} placeholder="0.00" className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm" /></div>
          <div><label className="mb-1.5 block text-xs font-semibold text-slate-700">หมายเหตุ (บังคับเมื่อมีผลต่าง)</label><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" disabled={saving} onClick={() => setRecOpen(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">ยกเลิก</button>
            <button type="submit" disabled={saving} className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white">บันทึกผลกระทบยอด</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default FundReportsPage;
