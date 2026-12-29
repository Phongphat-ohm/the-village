import { useCallback, useEffect, useMemo, useState } from "react";
import { FileSignature, Plus, RefreshCw, Wallet } from "lucide-react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { TableSkeleton } from "../../components/Loading";
import { Modal } from "../../components/Modal";
import { LoanApplicationModal } from "../../components/fund/LoanApplicationModal";
import { LoanApprovalModal } from "../../components/fund/LoanApprovalModal";
import { LoanDisbursementModal } from "../../components/fund/LoanDisbursementModal";
import { LoanProductModal } from "../../components/fund/LoanProductModal";
import { LoanRepaymentModal } from "../../components/fund/LoanRepaymentModal";
import { formatThaiDate, todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundDepositAccountDto,
  FundEntityDto,
  FundLoanApplicationDto,
  FundLoanContractDto,
  FundLoanProductDto,
  FundLoanScheduleDto,
  FundMemberDto,
  LoanRepaymentDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundLoansPageProps {
  user: SessionUser;
  lockedFundId?: number;
}

type SubTab = "contracts" | "applications" | "products";

export function FundLoansPage({ user, lockedFundId }: FundLoansPageProps) {
  const canManageProducts = hasPermission(user, "fund.loans.products.manage");
  const canApply = hasPermission(user, "fund.loans.apply");
  const canApprove = hasPermission(user, "fund.loans.approve");
  const canDisburse = hasPermission(user, "fund.loans.disburse");
  const canRepay = hasPermission(user, "fund.loans.repay");
  const canReverse = hasPermission(user, "fund.transactions.reverse");

  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [selectedFundId, setSelectedFundId] = useState<number | null>(lockedFundId ?? null);

  useEffect(() => {
    if (lockedFundId !== undefined) setSelectedFundId(lockedFundId);
  }, [lockedFundId]);
  const [subTab, setSubTab] = useState<SubTab>("contracts");

  const [products, setProducts] = useState<FundLoanProductDto[]>([]);
  const [apps, setApps] = useState<FundLoanApplicationDto[]>([]);
  const [contracts, setContracts] = useState<FundLoanContractDto[]>([]);
  const [members, setMembers] = useState<FundMemberDto[]>([]);
  const [cashAccounts, setCashAccounts] = useState<FundCashAccountDto[]>([]);
  const [depositAccounts, setDepositAccounts] = useState<FundDepositAccountDto[]>([]);

  const [prodOpen, setProdOpen] = useState(false);
  const [appOpen, setAppOpen] = useState(false);
  const [approveTarget, setApproveTarget] = useState<FundLoanApplicationDto | null>(null);
  const [disbTarget, setDisbTarget] = useState<FundLoanContractDto | null>(null);
  const [schedTarget, setSchedTarget] = useState<FundLoanContractDto | null>(null);
  const [schedules, setSchedules] = useState<FundLoanScheduleDto[]>([]);
  const [repayTarget, setRepayTarget] = useState<FundLoanContractDto | null>(null);
  const [histTarget, setHistTarget] = useState<FundLoanContractDto | null>(null);
  const [repayments, setRepayments] = useState<LoanRepaymentDto[]>([]);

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
    const [prods, appList, conList, mems, cash, deps] = await Promise.all([
      fundApi.listLoanProducts(fundId),
      fundApi.listLoanApplications(fundId),
      fundApi.listLoanContracts(fundId),
      fundApi.listMembers(fundId),
      fundApi.listCashAccounts(fundId),
      fundApi.listDepositAccounts(fundId),
    ]);
    setProducts(prods);
    setApps(appList);
    setContracts(conList);
    setMembers(mems);
    setCashAccounts(cash);
    setDepositAccounts(deps);
  }, []);

  useEffect(() => { loadFunds(); }, [loadFunds]);
  useEffect(() => { if (selectedFund?.id) loadAll(selectedFund.id); }, [selectedFund?.id, loadAll]);

  async function handleCreateContract(app: FundLoanApplicationDto) {
    try {
      const no = await fundApi.createLoanContract(app.id, todayIsoDate());
      swal.toastSuccess(`สร้างสัญญากู้และตารางผ่อนเรียบร้อย (${no})`);
      if (selectedFund?.id) loadAll(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleConfirmSigned(c: FundLoanContractDto) {
    const ok = await swal.confirm({
      title: `ยืนยันการลงนามสัญญา ${c.contract_no}?`,
      text: "เมื่อยืนยันแล้ว สัญญาจะพร้อมสำหรับการเบิกจ่ายเงินกู้",
      confirmText: "ยืนยันลงนามแล้ว",
      cancelText: "ยกเลิก",
    });
    if (!ok) return;
    try {
      await fundApi.confirmContractSigned(c.id, todayIsoDate());
      swal.toastSuccess("ยืนยันการลงนามเรียบร้อยแล้ว");
      if (selectedFund?.id) loadAll(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function openSchedules(c: FundLoanContractDto) {
    setSchedTarget(c);
    try {
      const rows = await fundApi.getLoanSchedules(c.id);
      setSchedules(rows);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function openRepayments(c: FundLoanContractDto) {
    setHistTarget(c);
    try {
      const rows = await fundApi.listLoanRepayments(c.id);
      setRepayments(rows);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRefreshAging() {
    if (!selectedFund) return;
    try {
      const sum = await fundApi.refreshLoanAging(selectedFund.id, todayIsoDate());
      swal.toastSuccess(
        `อัปเดตสถานะแล้ว: ปกติ ${sum.active_count}, ค้างชำระ ${sum.overdue_count}, NPL ${sum.defaulted_count}`
      );
      loadAll(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRequestReversal(rep: LoanRepaymentDto) {
    const ok = await swal.confirm({
      title: `ขอกลับรายการใบเสร็จ ${rep.receipt_no}?`,
      text: `ระบบบังคับกฎ LIFO (กลับได้เฉพาะรายการล่าสุด) และต้องผ่าน Maker-Checker — ยอดเงิน ${formatSatang(rep.total_paid_satang)} บาท`,
      confirmText: "ส่งคำขอกลับรายการ",
      cancelText: "ยกเลิก",
      danger: true,
    });
    if (!ok) return;
    try {
      const reqNo = await fundApi.requestRepaymentReversal(rep.id, "ขอกลับรายการรับชำระผ่านหน้าจอระบบ");
      swal.toastSuccess(`ส่งคำขอกลับรายการเข้าคิวอนุมัติแล้ว (${reqNo})`);
      if (histTarget) openRepayments(histTarget);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  const contractColumns: ColumnDef<FundLoanContractDto>[] = [
    { key: "no", header: "เลขที่สัญญา", sortValue: (r) => r.contract_no, searchValue: (r) => `${r.contract_no} ${r.member_name}`, render: (r) => <div><div className="font-mono-num font-semibold text-blue-700">{r.contract_no}</div><div className="text-xs text-slate-500">{r.product_name}</div></div> },
    { key: "member", header: "ผู้กู้", render: (r) => <div><div className="font-medium text-slate-900">{r.member_name}</div><div className="font-mono-num text-xs text-slate-500">{r.member_no}</div></div> },
    { key: "principal", header: "เงินต้น / คงเหลือ", align: "right", render: (r) => <div className="font-mono-num"><div className="font-semibold text-slate-900">{formatSatang(r.outstanding_principal_satang)}</div><div className="text-xs text-slate-500">จาก {formatSatang(r.principal_satang)}</div></div> },
    { key: "status", header: "สถานะ", render: (r) => <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.status === "active" ? "bg-emerald-100 text-emerald-800" : r.status === "closed" ? "bg-slate-100 text-slate-600" : r.status === "overdue" || r.status === "defaulted" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>{r.status === "pending_signature" ? "รอลงนาม" : r.status === "signed" ? "ลงนามแล้ว/รอเบิก" : r.status === "active" ? "กำลังผ่อนชำระ" : r.status === "overdue" ? "ค้างชำระ" : r.status === "defaulted" ? "ผิดนัด/NPL" : "ปิดบัญชีแล้ว"}</span> },
    { key: "actions", header: "ดำเนินการ", align: "right", render: (r) => (
      <div className="inline-flex gap-1">
        <button type="button" onClick={() => openSchedules(r)} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">ตารางผ่อน</button>
        {canApply && r.status === "pending_signature" && <button type="button" onClick={() => handleConfirmSigned(r)} className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white"><FileSignature className="h-3.5 w-3.5" /> ยืนยันลงนาม</button>}
        {canDisburse && r.status === "signed" && <button type="button" onClick={() => setDisbTarget(r)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white"><Wallet className="h-3.5 w-3.5" /> เบิกจ่าย</button>}
        {canRepay && (r.status === "active" || r.status === "overdue" || r.status === "defaulted") && <button type="button" onClick={() => setRepayTarget(r)} className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-800">รับชำระ</button>}
        {(r.status === "active" || r.status === "overdue" || r.status === "defaulted" || r.status === "closed") && <button type="button" onClick={() => openRepayments(r)} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">ประวัติ</button>}
      </div>
    )},
  ];

  const appColumns: ColumnDef<FundLoanApplicationDto>[] = [
    { key: "app_no", header: "เลขที่คำขอ", searchValue: (r) => `${r.app_no} ${r.member_name}`, render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.app_no}</span> },
    { key: "member", header: "ผู้ขอกู้", render: (r) => <div><div className="font-medium text-slate-900">{r.member_name}</div><div className="text-xs text-slate-500">{r.product_name}</div></div> },
    { key: "amount", header: "วงเงินขอ / อนุมัติ", align: "right", render: (r) => <div className="font-mono-num"><div className="font-semibold">{formatSatang(r.requested_amount_satang)}</div>{r.approved_amount_satang ? <div className="text-xs text-emerald-700">อนุมัติ {formatSatang(r.approved_amount_satang)}</div> : null}</div> },
    { key: "status", header: "สถานะ", render: (r) => <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.status === "submitted" ? "bg-amber-100 text-amber-800" : r.status === "rejected" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-800"}`}>{r.status === "submitted" ? "รอพิจารณา" : r.status === "approved" ? "อนุมัติแล้ว" : r.status === "partially_approved" ? "อนุมัติบางส่วน" : "ปฏิเสธแล้ว"}</span> },
    { key: "actions", header: "จัดการ", align: "right", render: (r) => (
      <div className="inline-flex gap-1">
        {canApprove && r.status === "submitted" && <button type="button" onClick={() => setApproveTarget(r)} className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white">พิจารณา</button>}
        {canApply && (r.status === "approved" || r.status === "partially_approved") && !r.has_contract && <button type="button" onClick={() => handleCreateContract(r)} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white">ออกสัญญา</button>}
      </div>
    )},
  ];

  const prodColumns: ColumnDef<FundLoanProductDto>[] = [
    { key: "code", header: "รหัส", render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.code}</span> },
    { key: "name", header: "ชื่อผลิตภัณฑ์", render: (r) => <div className="font-medium text-slate-900">{r.name}</div> },
    { key: "method", header: "วิธีดอกเบี้ย", render: (r) => <span className="text-xs text-slate-600">{r.interest_method === "reducing_pmt" ? "ลดต้นลดดอก (PMT)" : r.interest_method === "reducing_equal_principal" ? "ลดต้นลดดอก (ต้นเท่ากัน)" : "Flat Rate"}</span> },
    { key: "rate", header: "ดอกเบี้ย/ปี", align: "right", render: (r) => <span className="font-mono-num font-semibold text-emerald-700">{(r.annual_rate_bps / 100).toFixed(2)}%</span> },
    { key: "range", header: "วงเงิน (บาท)", align: "right", render: (r) => <span className="font-mono-num text-xs">{formatSatang(r.min_amount_satang)} – {formatSatang(r.max_amount_satang)}</span> },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ระบบสินเชื่อกองทุนชุมชน</h1>
          <p className="text-sm text-slate-600">แยก 4 เหตุการณ์ชัดเจน: ยื่นคำขอ → พิจารณาอนุมัติ → ออกสัญญา/ลงนาม → เบิกจ่าย</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedFund && <button type="button" onClick={handleRefreshAging} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw className="h-4 w-4" /> อัปเดต Aging/NPL</button>}
          {canManageProducts && selectedFund && <button type="button" onClick={() => setProdOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" /> สร้างผลิตภัณฑ์สินเชื่อ</button>}
          {canApply && selectedFund && products.length > 0 && <button type="button" onClick={() => setAppOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Plus className="h-4 w-4" /> ยื่นคำขอกู้ใหม่</button>}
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
            {([["contracts", `สัญญาเงินกู้ (${contracts.length})`], ["applications", `คำขอกู้ (${apps.length})`], ["products", `ผลิตภัณฑ์สินเชื่อ (${products.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setSubTab(k)} className={`border-b-2 px-4 py-2 text-sm font-semibold ${subTab === k ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600"}`}>{label}</button>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
            {subTab === "contracts" && <DataTable data={contracts} columns={contractColumns} rowKey={(r) => r.id} emptyText="ยังไม่มีสัญญาเงินกู้" />}
            {subTab === "applications" && <DataTable data={apps} columns={appColumns} rowKey={(r) => r.id} emptyText="ยังไม่มีคำขอกู้" />}
            {subTab === "products" && <DataTable data={products} columns={prodColumns} rowKey={(r) => r.id} emptyText="ยังไม่มีผลิตภัณฑ์สินเชื่อ" />}
          </div>
        </>
      )}

      <LoanProductModal open={prodOpen} fundId={selectedFund?.id ?? null} onClose={() => setProdOpen(false)} onSaved={() => selectedFund?.id && loadAll(selectedFund.id)} />
      <LoanApplicationModal open={appOpen} fundId={selectedFund?.id ?? null} members={members} products={products} onClose={() => setAppOpen(false)} onSaved={() => selectedFund?.id && loadAll(selectedFund.id)} />
      <LoanApprovalModal open={approveTarget !== null} app={approveTarget} onClose={() => setApproveTarget(null)} onSaved={() => selectedFund?.id && loadAll(selectedFund.id)} />
      <LoanDisbursementModal open={disbTarget !== null} contract={disbTarget} cashAccounts={cashAccounts} depositAccounts={depositAccounts} onClose={() => setDisbTarget(null)} onSaved={() => selectedFund?.id && loadAll(selectedFund.id)} />
      <LoanRepaymentModal open={repayTarget !== null} contract={repayTarget} cashAccounts={cashAccounts} depositAccounts={depositAccounts} onClose={() => setRepayTarget(null)} onSaved={() => selectedFund?.id && loadAll(selectedFund.id)} />
      <Modal open={histTarget !== null} onClose={() => setHistTarget(null)} title={`ประวัติรับชำระ / กลับรายการ — ${histTarget?.contract_no ?? ""}`} maxWidth="2xl">
        <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-200">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">ใบเสร็จ</th>
                <th className="px-3 py-2 text-left">วันที่</th>
                <th className="px-3 py-2 text-right">รวมรับชำระ</th>
                <th className="px-3 py-2 text-right">ตัดต้น/ดอก/ปรับ</th>
                <th className="px-3 py-2 text-right">ล่วงหน้า</th>
                <th className="px-3 py-2 text-right">ดำเนินการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {repayments.map((rep) => (
                <tr key={rep.id}>
                  <td className="font-mono-num px-3 py-2 font-semibold text-blue-700">{rep.receipt_no}</td>
                  <td className="font-mono-num px-3 py-2">{formatThaiDate(rep.payment_date)}</td>
                  <td className="font-mono-num px-3 py-2 text-right font-semibold">{formatSatang(rep.total_paid_satang)}</td>
                  <td className="font-mono-num px-3 py-2 text-right text-slate-600">{formatSatang(rep.alloc_principal_satang)} / {formatSatang(rep.alloc_interest_satang)} / {formatSatang(rep.alloc_penalty_satang)}</td>
                  <td className="font-mono-num px-3 py-2 text-right text-amber-700">{formatSatang(rep.alloc_advance_satang)}</td>
                  <td className="px-3 py-2 text-right">
                    {rep.payment_type === "reversal" ? (
                      <span className="text-slate-400">รายการกลับ</span>
                    ) : rep.is_reversed ? (
                      <span className="text-red-600">กลับรายการแล้ว</span>
                    ) : canReverse ? (
                      <button type="button" onClick={() => handleRequestReversal(rep)} className="rounded-lg border border-red-200 px-2 py-0.5 font-semibold text-red-700 hover:bg-red-50">ขอกลับรายการ</button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {repayments.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">ยังไม่มีประวัติการรับชำระ</td></tr>}
            </tbody>
          </table>
        </div>
      </Modal>
      <Modal open={schedTarget !== null} onClose={() => setSchedTarget(null)} title={`ตารางผ่อนชำระ — ${schedTarget?.contract_no ?? ""}`} maxWidth="2xl">
        <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-200">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-center">งวด</th>
                <th className="px-3 py-2 text-left">วันครบกำหนด</th>
                <th className="px-3 py-2 text-right">เงินต้น</th>
                <th className="px-3 py-2 text-right">ดอกเบี้ย</th>
                <th className="px-3 py-2 text-right">คงเหลือ</th>
                <th className="px-3 py-2 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {schedules.map((s) => (
                <tr key={s.id}>
                  <td className="font-mono-num px-3 py-2 text-center">{s.installment_no}</td>
                  <td className="font-mono-num px-3 py-2">{formatThaiDate(s.due_date)}</td>
                  <td className="font-mono-num px-3 py-2 text-right">{formatSatang(s.principal_due_satang)}</td>
                  <td className="font-mono-num px-3 py-2 text-right">{formatSatang(s.interest_due_satang)}</td>
                  <td className="font-mono-num px-3 py-2 text-right font-semibold">{formatSatang(s.remaining_principal_after_satang)}</td>
                  <td className="px-3 py-2 text-center">{s.status === "paid" ? "ชำระแล้ว" : s.status === "partial" ? "บางส่วน" : "รอชำระ"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </div>
  );
}
export default FundLoansPage;
