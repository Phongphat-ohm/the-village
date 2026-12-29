import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Calculator, Landmark, Plus } from "lucide-react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { TableSkeleton } from "../../components/Loading";
import { DepositProductModal } from "../../components/fund/DepositProductModal";
import { DepositTxModal, type DepositTxMode } from "../../components/fund/DepositTxModal";
import { InterestRunModal } from "../../components/fund/InterestRunModal";
import { formatThaiDate } from "../../lib/format";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundDepositAccountDto,
  FundDepositProductDto,
  FundDepositTxDto,
  FundEntityDto,
  FundMemberDto,
  InterestRunDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundDepositsPageProps {
  user: SessionUser;
  lockedFundId?: number;
}

type SubTab = "accounts" | "products" | "history" | "interest";

export function FundDepositsPage({ user, lockedFundId }: FundDepositsPageProps) {
  const canTransact = hasPermission(user, "fund.deposits.transact");
  const canManageProducts = hasPermission(user, "fund.deposits.products.manage");
  const canRunInterest = hasPermission(user, "fund.deposits.interest.run");

  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [selectedFundId, setSelectedFundId] = useState<number | null>(lockedFundId ?? null);

  useEffect(() => {
    if (lockedFundId !== undefined) setSelectedFundId(lockedFundId);
  }, [lockedFundId]);
  const [subTab, setSubTab] = useState<SubTab>("accounts");

  const [products, setProducts] = useState<FundDepositProductDto[]>([]);
  const [accounts, setAccounts] = useState<FundDepositAccountDto[]>([]);
  const [txs, setTxs] = useState<FundDepositTxDto[]>([]);
  const [members, setMembers] = useState<FundMemberDto[]>([]);
  const [cashAccounts, setCashAccounts] = useState<FundCashAccountDto[]>([]);
  const [interestRuns, setInterestRuns] = useState<InterestRunDto[]>([]);

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [interestModalOpen, setInterestModalOpen] = useState(false);
  const [txMode, setTxMode] = useState<DepositTxMode | null>(null);
  const [txTarget, setTxTarget] = useState<FundDepositAccountDto | null>(null);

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
      const [prods, accs, hist, mems, cash, runs] = await Promise.all([
        fundApi.listDepositProducts(fundId),
        fundApi.listDepositAccounts(fundId),
        fundApi.listDepositTransactions(fundId),
        fundApi.listMembers(fundId),
        fundApi.listCashAccounts(fundId),
        fundApi.listInterestRuns(fundId),
      ]);
      setProducts(prods);
      setAccounts(accs);
      setTxs(hist);
      setMembers(mems);
      setCashAccounts(cash);
      setInterestRuns(runs);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  useEffect(() => {
    if (selectedFund?.id) loadAll(selectedFund.id);
  }, [selectedFund?.id, loadAll]);

  const totalDeposits = useMemo(
    () => accounts.filter((a) => a.status !== "closed").reduce((s, a) => s + a.balance_satang, 0),
    [accounts]
  );

  const accountColumns: ColumnDef<FundDepositAccountDto>[] = [
    {
      key: "account_no",
      header: "เลขที่บัญชี",
      sortValue: (r) => r.account_no,
      searchValue: (r) => `${r.account_no} ${r.member_name} ${r.member_no}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-semibold text-blue-700">{r.account_no}</div>
          <div className="text-xs text-slate-500">{r.product_name}</div>
        </div>
      ),
    },
    {
      key: "member",
      header: "เจ้าของบัญชี",
      sortValue: (r) => r.member_name,
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.member_name}</div>
          <div className="font-mono-num text-xs text-slate-500">{r.member_no}</div>
        </div>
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
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            r.status === "open"
              ? "bg-emerald-100 text-emerald-800"
              : r.status === "dormant"
                ? "bg-amber-100 text-amber-800"
                : "bg-slate-100 text-slate-600"
          }`}
        >
          {r.status === "open" ? "ปกติ" : r.status === "dormant" ? "ไม่เคลื่อนไหว" : "ปิดบัญชีแล้ว"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "ธุรกรรม",
      align: "right",
      render: (r) =>
        canTransact && r.status === "open" ? (
          <div className="inline-flex gap-1">
            <button
              type="button"
              onClick={() => {
                setTxTarget(r);
                setTxMode("deposit");
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <ArrowDownLeft className="h-3.5 w-3.5" /> ฝาก
            </button>
            <button
              type="button"
              onClick={() => {
                setTxTarget(r);
                setTxMode("withdraw");
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50"
            >
              <ArrowUpRight className="h-3.5 w-3.5" /> ถอน
            </button>
            <button
              type="button"
              onClick={() => {
                setTxTarget(r);
                setTxMode("close");
              }}
              className="rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              ปิด
            </button>
          </div>
        ) : null,
    },
  ];

  const productColumns: ColumnDef<FundDepositProductDto>[] = [
    {
      key: "code",
      header: "รหัส",
      sortValue: (r) => r.code,
      searchValue: (r) => `${r.code} ${r.name}`,
      render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.code}</span>,
    },
    {
      key: "name",
      header: "ชื่อประเภทบัญชี",
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.name}</div>
          <div className="text-xs text-slate-500">
            {r.archetype === "savings" ? "ออมทรัพย์ทั่วไป" : "ออมทรัพย์พิเศษ / สัจจะ"}
          </div>
        </div>
      ),
    },
    {
      key: "rate",
      header: "ดอกเบี้ยปัจจุบัน",
      align: "right",
      render: (r) => (
        <span className="font-mono-num font-semibold text-emerald-700">
          {(r.current_rate_bps / 100).toFixed(2)}% / ปี
        </span>
      ),
    },
    {
      key: "min",
      header: "เปิด / คงเหลือขั้นต่ำ",
      align: "right",
      render: (r) => (
        <span className="font-mono-num text-xs text-slate-700">
          {formatSatang(r.min_opening_satang)} / {formatSatang(r.min_balance_satang)}
        </span>
      ),
    },
    {
      key: "limits",
      header: "ข้อจำกัดการถอน",
      render: (r) => (
        <span className="font-mono-num text-xs text-slate-600">
          {r.max_withdrawals_per_month ? `≤ ${r.max_withdrawals_per_month} ครั้ง/ด.` : "ไม่จำกัดครั้ง"}
          {r.lock_days > 0 ? ` • ล็อก ${r.lock_days} วัน` : ""}
        </span>
      ),
    },
  ];

  const txColumns: ColumnDef<FundDepositTxDto>[] = [
    {
      key: "tx_no",
      header: "เลขที่รายการ",
      sortValue: (r) => r.tx_no,
      searchValue: (r) => `${r.tx_no} ${r.account_no} ${r.member_name}`,
      render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.tx_no}</span>,
    },
    {
      key: "date",
      header: "วันที่",
      sortValue: (r) => r.tx_date,
      render: (r) => <span className="font-mono-num text-slate-700">{formatThaiDate(r.tx_date)}</span>,
    },
    {
      key: "account",
      header: "บัญชี / เจ้าของ",
      render: (r) => (
        <div>
          <div className="font-mono-num text-xs font-semibold text-slate-800">{r.account_no}</div>
          <div className="text-xs text-slate-500">{r.member_name}</div>
        </div>
      ),
    },
    {
      key: "type",
      header: "ประเภท",
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
            r.tx_type === "deposit" || r.tx_type === "interest"
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-800"
          }`}
        >
          {r.tx_type === "deposit"
            ? "ฝากเงิน"
            : r.tx_type === "withdrawal"
              ? "ถอนเงิน"
              : r.tx_type === "interest"
                ? "ดอกเบี้ย"
                : r.tx_type}
        </span>
      ),
    },
    {
      key: "amount",
      header: "จำนวนเงิน (บาท)",
      align: "right",
      render: (r) => (
        <span className="font-mono-num font-semibold text-slate-900">
          {formatSatang(r.amount_satang)}
        </span>
      ),
    },
    {
      key: "after",
      header: "คงเหลือหลังทำรายการ",
      align: "right",
      render: (r) => (
        <span className="font-mono-num text-slate-600">{formatSatang(r.balance_after_satang)}</span>
      ),
    },
  ];

  const interestColumns: ColumnDef<InterestRunDto>[] = [
    {
      key: "product",
      header: "ประเภทบัญชี",
      searchValue: (r) => `${r.product_code} ${r.product_name}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-semibold text-blue-700">{r.product_code}</div>
          <div className="text-xs text-slate-500">{r.product_name}</div>
        </div>
      ),
    },
    {
      key: "period",
      header: "ช่วงคำนวณ",
      sortValue: (r) => r.period_end,
      render: (r) => (
        <span className="font-mono-num text-xs text-slate-700">
          {formatThaiDate(r.period_start)} – {formatThaiDate(r.period_end)}
        </span>
      ),
    },
    {
      key: "accounts",
      header: "จำนวนบัญชี",
      align: "right",
      render: (r) => <span className="font-mono-num">{r.accounts_count}</span>,
    },
    {
      key: "net",
      header: "ดอกเบี้ยสุทธิ (บาท)",
      align: "right",
      render: (r) => (
        <span className="font-mono-num font-semibold text-emerald-700">
          {formatSatang(r.total_net_satang)}
        </span>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            r.status === "posted"
              ? "bg-emerald-100 text-emerald-800"
              : r.status === "pending"
                ? "bg-amber-100 text-amber-800"
                : "bg-red-100 text-red-700"
          }`}
        >
          {r.status === "posted" ? "จ่ายแล้ว" : r.status === "pending" ? "รออนุมัติ" : "ปฏิเสธแล้ว"}
        </span>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ระบบเงินฝากสมาชิก</h1>
          <p className="text-sm text-slate-600">
            จัดการประเภทบัญชี ออมทรัพย์ทั่วไป/สัจจะ เปิดบัญชี ฝาก-ถอน และปิดบัญชี (Maker-Checker)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRunInterest && selectedFund && products.length > 0 && (
            <button
              type="button"
              onClick={() => setInterestModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <Calculator className="h-4 w-4" /> คำนวณดอกเบี้ย
            </button>
          )}
          {canManageProducts && selectedFund && (
            <button
              type="button"
              onClick={() => setProductModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" /> เพิ่มประเภทบัญชี
            </button>
          )}
          {canTransact && selectedFund && products.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTxTarget(null);
                setTxMode("open");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" /> เปิดบัญชีเงินฝาก
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : funds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-10 text-center shadow-xs">
          <Landmark className="mx-auto h-10 w-10 text-slate-300" />
          <div className="mt-3 text-base font-semibold text-slate-900">ยังไม่มีกองทุนชุมชน</div>
        </div>
      ) : (
        <>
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
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">ยอดเงินฝากสมาชิกรวม (บาท)</div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                {formatSatang(totalDeposits)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">จำนวนบัญชีที่เปิดใช้งาน</div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-emerald-700">
                {accounts.filter((a) => a.status === "open").length}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">เพดานถอนที่ต้อง Maker-Checker</div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                {formatSatang(selectedFund?.withdrawal_approval_threshold_satang ?? 0)}
              </div>
            </div>
          </div>

          <div className="flex gap-1 border-b border-slate-200">
            {(
              [
                ["accounts", `บัญชีเงินฝาก (${accounts.length})`],
                ["products", `ประเภทบัญชีและดอกเบี้ย (${products.length})`],
                ["history", `ประวัติฝาก-ถอนล่าสุด (${txs.length})`],
                ["interest", `รอบจ่ายดอกเบี้ย (${interestRuns.length})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubTab(k)}
                className={`border-b-2 px-4 py-2 text-sm font-semibold transition ${
                  subTab === k
                    ? "border-blue-700 text-blue-700"
                    : "border-transparent text-slate-600 hover:text-slate-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
            {subTab === "accounts" && (
              <DataTable
                data={accounts}
                columns={accountColumns}
                rowKey={(r) => r.id}
                emptyText="ยังไม่มีบัญชีเงินฝากในกองทุนนี้"
              />
            )}
            {subTab === "products" && (
              <DataTable
                data={products}
                columns={productColumns}
                rowKey={(r) => r.id}
                emptyText="ยังไม่มีประเภทบัญชีเงินฝาก กรุณากดเพิ่มประเภทบัญชี"
              />
            )}
            {subTab === "history" && (
              <DataTable
                data={txs}
                columns={txColumns}
                rowKey={(r) => r.id}
                emptyText="ยังไม่มีรายการฝาก-ถอน"
              />
            )}
            {subTab === "interest" && (
              <DataTable
                data={interestRuns}
                columns={interestColumns}
                rowKey={(r) => r.id}
                emptyText="ยังไม่มีรอบการคำนวณดอกเบี้ย"
              />
            )}
          </div>
        </>
      )}

      <DepositProductModal
        open={productModalOpen}
        fundId={selectedFund?.id ?? null}
        onClose={() => setProductModalOpen(false)}
        onSaved={() => selectedFund?.id && loadAll(selectedFund.id)}
      />
      <DepositTxModal
        open={txMode !== null}
        mode={txMode ?? "deposit"}
        fundId={selectedFund?.id ?? null}
        targetAccount={txTarget}
        members={members}
        products={products}
        cashAccounts={cashAccounts}
        onClose={() => setTxMode(null)}
        onSaved={() => selectedFund?.id && loadAll(selectedFund.id)}
      />
      <InterestRunModal
        open={interestModalOpen}
        fundId={selectedFund?.id ?? null}
        products={products}
        onClose={() => setInterestModalOpen(false)}
        onSubmitted={() => selectedFund?.id && loadAll(selectedFund.id)}
      />
    </div>
  );
}
export default FundDepositsPage;
