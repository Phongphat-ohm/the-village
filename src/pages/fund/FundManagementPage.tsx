import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Landmark,
  Plus,
  ShieldCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { TableSkeleton } from "../../components/Loading";
import { Modal } from "../../components/Modal";
import { ThaiDateInput } from "../../components/ThaiDateInput";
import { CapitalTxModal, type CapitalTxMode } from "../../components/fund/CapitalTxModal";
import { CashAccountModal } from "../../components/fund/CashAccountModal";
import { FundFormModal } from "../../components/fund/FundFormModal";
import { formatThaiDate, todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type {
  FundApprovalRequestDto,
  FundCashAccountDto,
  FundEntityDto,
  FundJournalEntryDto,
  FundPeriodDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundManagementPageProps {
  user: SessionUser;
  lockedFundId?: number;
  initialSubTab?: SubTab;
}

type SubTab = "cash" | "periods" | "approvals" | "ledger";

export function FundManagementPage({
  user,
  lockedFundId,
  initialSubTab = "cash",
}: FundManagementPageProps) {
  const canManage = hasPermission(user, "fund.manage");
  const canApprove = hasPermission(user, "fund.approvals.act");

  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [selectedFundId, setSelectedFundId] = useState<number | null>(lockedFundId ?? null);
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);

  useEffect(() => {
    if (lockedFundId !== undefined) setSelectedFundId(lockedFundId);
  }, [lockedFundId]);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const [accounts, setAccounts] = useState<FundCashAccountDto[]>([]);
  const [periods, setPeriods] = useState<FundPeriodDto[]>([]);
  const [approvals, setApprovals] = useState<FundApprovalRequestDto[]>([]);
  const [journals, setJournals] = useState<FundJournalEntryDto[]>([]);

  const [fundModalOpen, setFundModalOpen] = useState(false);
  const [editingFund, setEditingFund] = useState<FundEntityDto | null>(null);
  const [cashModalOpen, setCashModalOpen] = useState(false);
  const [capMode, setCapMode] = useState<CapitalTxMode | null>(null);
  const [periodModalOpen, setPeriodModalOpen] = useState(false);
  const [periodLabel, setPeriodLabel] = useState("");
  const [periodStart, setPeriodStart] = useState(todayIsoDate());
  const [periodEnd, setPeriodEnd] = useState(todayIsoDate());
  const [savingPeriod, setSavingPeriod] = useState(false);

  const selectedFund = useMemo(
    () => funds.find((f) => f.id === selectedFundId) ?? funds[0] ?? null,
    [funds, selectedFundId]
  );

  const loadFunds = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fundApi.listFunds();
      setFunds(list);
      if (list.length > 0 && !selectedFundId) {
        setSelectedFundId(list[0].id);
      }
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedFundId]);

  const loadFundDetails = useCallback(async (fundId: number) => {
    try {
      const [accts, pds, reqs, jvs] = await Promise.all([
        fundApi.listCashAccounts(fundId),
        fundApi.listPeriods(fundId),
        fundApi.listApprovalRequests(fundId),
        fundApi.listJournalEntries(fundId),
      ]);
      setAccounts(accts);
      setPeriods(pds);
      setApprovals(reqs);
      setJournals(jvs);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  useEffect(() => {
    if (selectedFund?.id) {
      loadFundDetails(selectedFund.id);
    }
  }, [selectedFund?.id, loadFundDetails]);

  const refreshAll = useCallback(() => {
    loadFunds();
    if (selectedFund?.id) loadFundDetails(selectedFund.id);
  }, [loadFunds, loadFundDetails, selectedFund?.id]);

  async function handleCreatePeriod(e: React.FormEvent) {
    e.preventDefault();
    if (savingPeriod || !selectedFund) return;
    setSavingPeriod(true);
    try {
      await fundApi.createPeriod({
        fund_id: selectedFund.id,
        period_label: periodLabel,
        start_date: periodStart,
        end_date: periodEnd,
      });
      swal.toastSuccess("เปิดรอบปีบัญชีใหม่เรียบร้อยแล้ว");
      setPeriodModalOpen(false);
      setPeriodLabel("");
      refreshAll();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPeriod(false);
    }
  }

  async function handleClosePeriod(period: FundPeriodDto) {
    const ok = await swal.confirm({
      title: `ยืนยันปิดรอบบัญชี "${period.period_label}"?`,
      text: "เมื่อปิดรอบบัญชีแล้ว จะไม่สามารถบันทึกรายการหรือกลับรายการย้อนหลังในช่วงวันที่นี้ได้",
      confirmText: "ปิดรอบบัญชี",
      cancelText: "ยกเลิก",
      danger: true,
    });
    if (!ok) return;
    try {
      await fundApi.closePeriod(period.id);
      swal.toastSuccess("ปิดรอบปีบัญชีเรียบร้อยแล้ว");
      refreshAll();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDecideApproval(req: FundApprovalRequestDto, approve: boolean) {
    const ok = await swal.confirm({
      title: approve ? `อนุมัติคำขอ ${req.request_no}?` : `ปฏิเสธคำขอ ${req.request_no}?`,
      text: `ยอดเงิน ${formatSatang(req.amount_satang)} บาท — เหตุผลผู้ขอ: ${req.reason}`,
      confirmText: approve ? "ยืนยันอนุมัติ" : "ยืนยันปฏิเสธ",
      cancelText: "ยกเลิก",
      danger: !approve,
    });
    if (!ok) return;
    try {
      const entryNo = await fundApi.decideApproval({
        request_id: req.id,
        approve,
        note: approve ? "อนุมัติผ่านระบบ" : "ปฏิเสธคำขอ",
        idempotency_key: newIdempotencyKey("APR"),
      });
      swal.toastSuccess(
        approve
          ? `อนุมัติเรียบร้อยแล้ว${entryNo ? ` (ใบสำคัญ ${entryNo})` : ""}`
          : "ปฏิเสธคำขอเรียบร้อยแล้ว"
      );
      refreshAll();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  const cashColumns: ColumnDef<FundCashAccountDto>[] = [
    {
      key: "code",
      header: "รหัสบัญชี",
      sortValue: (r) => r.code,
      searchValue: (r) => r.code,
      render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.code}</span>,
    },
    {
      key: "name",
      header: "ชื่อบัญชี",
      sortValue: (r) => r.name,
      searchValue: (r) => `${r.name} ${r.bank_name} ${r.account_no}`,
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.name}</div>
          {r.account_type === "bank" && (r.bank_name || r.account_no) && (
            <div className="font-mono-num text-xs text-slate-500">
              {r.bank_name} {r.account_no}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "type",
      header: "ประเภท",
      sortValue: (r) => r.account_type,
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            r.account_type === "bank"
              ? "bg-blue-100 text-blue-800"
              : "bg-emerald-100 text-emerald-800"
          }`}
        >
          {r.account_type === "bank" ? "บัญชีธนาคาร" : "เงินสดในมือ"}
        </span>
      ),
    },
    {
      key: "balance",
      header: "ยอดคงเหลือ (บาท)",
      align: "right",
      sortValue: (r) => r.balance_satang,
      render: (r) => (
        <span className="font-mono-num font-semibold text-slate-900">
          {formatSatang(r.balance_satang)}
        </span>
      ),
    },
  ];

  const periodColumns: ColumnDef<FundPeriodDto>[] = [
    {
      key: "label",
      header: "ชื่อรอบปีบัญชี",
      sortValue: (r) => r.period_label,
      searchValue: (r) => r.period_label,
      render: (r) => <span className="font-semibold text-slate-900">{r.period_label}</span>,
    },
    {
      key: "range",
      header: "ช่วงวันที่",
      sortValue: (r) => r.start_date,
      render: (r) => (
        <span className="font-mono-num text-slate-700">
          {formatThaiDate(r.start_date)} – {formatThaiDate(r.end_date)}
        </span>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            r.status === "open"
              ? "bg-emerald-100 text-emerald-800"
              : "bg-slate-100 text-slate-600"
          }`}
        >
          {r.status === "open" ? "เปิดใช้งาน" : "ปิดรอบบัญชีแล้ว"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (r) =>
        canManage && r.status === "open" ? (
          <button
            type="button"
            onClick={() => handleClosePeriod(r)}
            className="rounded-lg border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
          >
            ปิดรอบบัญชี
          </button>
        ) : (
          <span className="text-xs text-slate-400">{r.closed_by ? `โดย ${r.closed_by}` : "-"}</span>
        ),
    },
  ];

  const approvalColumns: ColumnDef<FundApprovalRequestDto>[] = [
    {
      key: "request_no",
      header: "เลขที่คำขอ",
      sortValue: (r) => r.request_no,
      searchValue: (r) => `${r.request_no} ${r.reason} ${r.maker_username}`,
      render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.request_no}</span>,
    },
    {
      key: "type",
      header: "ประเภท / เหตุผล",
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">
            {r.request_type === "capital_withdrawal"
              ? "ลด/ถอนทุนกองทุน"
              : r.request_type === "deposit_withdrawal"
                ? "ถอนเงินฝากเกินเพดาน"
                : r.request_type === "deposit_closure"
                  ? "ปิดบัญชีเงินฝาก"
                  : r.request_type === "interest_run"
                    ? "จ่ายดอกเบี้ยเงินฝากประจำงวด"
                    : r.request_type === "tx_reversal"
                      ? "ขอกลับรายการธุรกรรม (Reversal)"
                      : r.request_type}
          </div>
          <div className="text-xs text-slate-500">{r.reason}</div>
        </div>
      ),
    },
    {
      key: "amount",
      header: "จำนวนเงิน (บาท)",
      align: "right",
      sortValue: (r) => r.amount_satang,
      render: (r) => <span className="font-mono-num font-semibold">{formatSatang(r.amount_satang)}</span>,
    },
    {
      key: "maker",
      header: "ผู้ส่งคำขอ",
      render: (r) => <span className="text-slate-700">{r.maker_username}</span>,
    },
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            r.status === "pending"
              ? "bg-amber-100 text-amber-800"
              : r.status === "approved"
                ? "bg-emerald-100 text-emerald-800"
                : "bg-red-100 text-red-700"
          }`}
        >
          {r.status === "pending"
            ? "รออนุมัติ"
            : r.status === "approved"
              ? "อนุมัติแล้ว"
              : "ปฏิเสธแล้ว"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "ดำเนินการ",
      align: "right",
      render: (r) =>
        canApprove && r.status === "pending" ? (
          <div className="inline-flex gap-1.5">
            <button
              type="button"
              onClick={() => handleDecideApproval(r, true)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> อนุมัติ
            </button>
            <button
              type="button"
              onClick={() => handleDecideApproval(r, false)}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              <XCircle className="h-3.5 w-3.5" /> ปฏิเสธ
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">{r.checker_username ?? "-"}</span>
        ),
    },
  ];

  const journalColumns: ColumnDef<FundJournalEntryDto>[] = [
    {
      key: "entry_no",
      header: "เลขที่ใบสำคัญ",
      sortValue: (r) => r.entry_no,
      searchValue: (r) => `${r.entry_no} ${r.description}`,
      render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.entry_no}</span>,
    },
    {
      key: "date",
      header: "วันที่",
      sortValue: (r) => r.entry_date,
      render: (r) => <span className="font-mono-num text-slate-700">{formatThaiDate(r.entry_date)}</span>,
    },
    {
      key: "desc",
      header: "รายการบัญชี",
      searchValue: (r) => r.description,
      render: (r) => <span className="text-slate-900">{r.description}</span>,
    },
    {
      key: "total",
      header: "ยอดเดบิต/เครดิต (บาท)",
      align: "right",
      sortValue: (r) => r.total_satang,
      render: (r) => (
        <span className="font-mono-num font-semibold text-slate-900">
          {formatSatang(r.total_satang)}
        </span>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {!lockedFundId && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">บริหารกองทุนชุมชนและทุนกองทุน</h1>
            <p className="text-sm text-slate-600">
              จัดการหลายกองทุน รอบปีบัญชี บัญชีเงินสด/ธนาคาร เงินสำรองสภาพคล่อง และคำขอ Maker-Checker
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setEditingFund(null);
                setFundModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" /> สร้างกองทุนใหม่
            </button>
          )}
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={4} />
      ) : funds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-10 text-center shadow-xs">
          <Building2 className="mx-auto h-10 w-10 text-slate-300" />
          <div className="mt-3 text-base font-semibold text-slate-900">ยังไม่มีกองทุนชุมชนในระบบ</div>
          <p className="mt-1 text-sm text-slate-500">
            เริ่มต้นด้วยการสร้างกองทุนแรกเพื่อกำหนดรอบปีบัญชีและบัญชีเงินสดเริ่มต้น
          </p>
        </div>
      ) : (
        <>
          {/* Fund Selector Bar */}
          {!lockedFundId && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-xs">
              <span className="px-2 text-xs font-semibold text-slate-500">เลือกกองทุน:</span>
              {funds.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedFundId(f.id)}
                  className={`rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                    selectedFund?.id === f.id
                      ? "bg-blue-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <span className="font-mono-num mr-1.5">{f.code}</span>
                  {f.name}
                </button>
              ))}
              {canManage && selectedFund && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingFund(selectedFund);
                    setFundModalOpen(true);
                  }}
                  className="ml-auto rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  ตั้งค่ากองทุน
                </button>
              )}
            </div>
          )}

          {selectedFund && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>สภาพคล่องรวม (เงินสด+ธนาคาร)</span>
                    <Wallet className="h-4 w-4 text-blue-600" />
                  </div>
                  <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                    {formatSatang(selectedFund.total_cash_bank_satang)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>ยอดเงินรับฝากสมาชิกรวม</span>
                    <Landmark className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                    {formatSatang(selectedFund.total_deposits_satang)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>เกณฑ์เงินสำรองขั้นต่ำ</span>
                    <ShieldCheck className="h-4 w-4 text-slate-500" />
                  </div>
                  <div className="font-mono-num mt-2 text-lg font-bold text-slate-900">
                    {selectedFund.reserve_policy_type === "none"
                      ? "ไม่กำหนด"
                      : selectedFund.reserve_policy_type === "percent_of_deposits"
                        ? `${(selectedFund.reserve_policy_value / 100).toFixed(2)}% ของเงินฝาก`
                        : `${formatSatang(selectedFund.reserve_policy_value)} บาท`}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>คำขอรออนุมัติ (Maker-Checker)</span>
                    <ShieldCheck className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="font-mono-num mt-2 text-2xl font-bold text-amber-700">
                    {selectedFund.pending_approval_count}
                  </div>
                </div>
              </div>

              {/* Action Toolbar */}
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCashModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> เพิ่มบัญชีธนาคาร/เงินสด
                  </button>
                  <button
                    type="button"
                    onClick={() => setCapMode("inject")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> เพิ่มทุน / เงินสมทบ
                  </button>
                  <button
                    type="button"
                    onClick={() => setCapMode("donation")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <Plus className="h-3.5 w-3.5" /> รับเงินบริจาค
                  </button>
                  <button
                    type="button"
                    disabled={accounts.length < 2}
                    onClick={() => setCapMode("transfer")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" /> โอนย้ายเงินสด/ธนาคาร
                  </button>
                  <button
                    type="button"
                    onClick={() => setCapMode("withdraw_request")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    ขอลดทุน (Maker-Checker)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPeriodModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" /> เปิดรอบปีบัญชี
                  </button>
                </div>
              )}

              {/* Sub Tabs */}
              <div className="flex gap-1 border-b border-slate-200">
                {(
                  [
                    ["cash", `บัญชีเงินสด/ธนาคาร (${accounts.length})`],
                    ["periods", `รอบปีบัญชี (${periods.length})`],
                    ["approvals", `คำขออนุมัติ (${approvals.filter((a) => a.status === "pending").length})`],
                    ["ledger", `สมุดบัญชีคู่ล่าสุด (${journals.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSubTab(key)}
                    className={`border-b-2 px-4 py-2 text-sm font-semibold transition ${
                      subTab === key
                        ? "border-blue-700 text-blue-700"
                        : "border-transparent text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                {subTab === "cash" && (
                  <DataTable
                    data={accounts}
                    columns={cashColumns}
                    rowKey={(r) => r.id}
                    emptyText="ยังไม่มีบัญชีเงินสดหรือธนาคารในกองทุนนี้"
                  />
                )}
                {subTab === "periods" && (
                  <DataTable
                    data={periods}
                    columns={periodColumns}
                    rowKey={(r) => r.id}
                    emptyText="ยังไม่มีรอบปีบัญชีที่กำหนดไว้"
                  />
                )}
                {subTab === "approvals" && (
                  <DataTable
                    data={approvals}
                    columns={approvalColumns}
                    rowKey={(r) => r.id}
                    emptyText="ไม่มีคำขออนุมัติในคิว"
                  />
                )}
                {subTab === "ledger" && (
                  <DataTable
                    data={journals}
                    columns={journalColumns}
                    rowKey={(r) => r.id}
                    emptyText="ยังไม่มีรายการสมุดบัญชีคู่ในกองทุนนี้"
                  />
                )}
              </div>
            </>
          )}
        </>
      )}

      <FundFormModal
        open={fundModalOpen}
        editing={editingFund}
        onClose={() => setFundModalOpen(false)}
        onSaved={refreshAll}
      />
      <CashAccountModal
        open={cashModalOpen}
        fundId={selectedFund?.id ?? null}
        onClose={() => setCashModalOpen(false)}
        onSaved={refreshAll}
      />
      <CapitalTxModal
        open={capMode !== null}
        mode={capMode ?? "inject"}
        fundId={selectedFund?.id ?? null}
        accounts={accounts}
        onClose={() => setCapMode(null)}
        onSaved={refreshAll}
      />
      <Modal
        open={periodModalOpen}
        onClose={() => !savingPeriod && setPeriodModalOpen(false)}
        title="เปิดรอบปีบัญชีใหม่"
        maxWidth="sm"
      >
        <form onSubmit={handleCreatePeriod} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อรอบปีบัญชี *</label>
            <input
              required
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              placeholder="เช่น ปีบัญชี 2569"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันเริ่มต้น *</label>
            <ThaiDateInput value={periodStart} onChange={setPeriodStart} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันสิ้นสุด *</label>
            <ThaiDateInput value={periodEnd} onChange={setPeriodEnd} />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={savingPeriod}
              onClick={() => setPeriodModalOpen(false)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={savingPeriod}
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {savingPeriod ? "กำลังบันทึก..." : "เปิดรอบบัญชี"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default FundManagementPage;
