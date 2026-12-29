import { useCallback, useEffect, useState, type ComponentType } from "react";
import {
  ArrowDownUp,
  ArrowRight,
  Banknote,
  BarChart3,
  BookOpen,
  ClipboardList,
  Landmark,
  Settings2,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { PageLoader } from "../../components/Loading";
import { FundBreadcrumbBar, type BreadcrumbItem } from "../../components/fund/FundBreadcrumbBar";
import { FundFormModal } from "../../components/fund/FundFormModal";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { hasAnyPermission, hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type { FundEntityDto, FundFinancialSummaryDto } from "../../types/fund";
import type { SessionUser } from "../../types/models";
import { FundDepositsPage } from "./FundDepositsPage";
import { FundLoansPage } from "./FundLoansPage";
import { FundManagementPage } from "./FundManagementPage";
import { FundMembersPage } from "./FundMembersPage";
import { FundQuickDepositPage } from "./FundQuickDepositPage";
import { FundQuickRepaymentPage } from "./FundQuickRepaymentPage";
import { FundReportsPage } from "./FundReportsPage";
import { FundUserGuidePage } from "./FundUserGuidePage";

export type FundWorkspaceSection =
  | "home"
  | "quick_deposit"
  | "quick_repay"
  | "members"
  | "deposits"
  | "loans"
  | "approvals"
  | "capital"
  | "reports"
  | "guide";

interface FundWorkspacePageProps {
  user: SessionUser;
  fundId: number;
  activeSection: FundWorkspaceSection;
  onSectionChange: (section: FundWorkspaceSection) => void;
  onBackToHub: () => void;
}

const SECTION_LABELS: Record<Exclude<FundWorkspaceSection, "home">, string> = {
  quick_deposit: "ฝาก / ถอนเงินด่วน",
  quick_repay: "รับชำระเงินกู้ด่วน",
  members: "สมาชิกกองทุน",
  deposits: "เงินฝากและดอกเบี้ย",
  loans: "สินเชื่อและรับชำระ",
  approvals: "คิวอนุมัติ Maker-Checker",
  capital: "ทุนกองทุน เงินสด/ธนาคาร และรอบบัญชี",
  reports: "รายงาน งบทดลอง และกระทบยอด",
  guide: "คู่มือการใช้งานระบบกองทุน",
};

interface MetroTile {
  key: FundWorkspaceSection | "settings";
  title: string;
  subtitle: string;
  metric: string;
  metricLabel: string;
  badge?: number;
  Icon: ComponentType<{ className?: string }>;
  accentClass: string;
  iconBgClass: string;
  visible: boolean;
}

export function FundWorkspacePage({
  user,
  fundId,
  activeSection,
  onSectionChange,
  onBackToHub,
}: FundWorkspacePageProps) {
  const [loading, setLoading] = useState(true);
  const [fund, setFund] = useState<FundEntityDto | null>(null);
  const [summary, setSummary] = useState<FundFinancialSummaryDto | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const funds = await fundApi.listFunds();
      const target = funds.find((f) => f.id === fundId) ?? null;
      setFund(target);
      if (target && hasPermission(user, "fund.reports.view")) {
        const s = await fundApi.getFinancialSummary(fundId).catch(() => null);
        setSummary(s);
      } else {
        setSummary(null);
      }
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [fundId, user]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  function handleSettingsSaved() {
    window.dispatchEvent(new CustomEvent("the-village:funds-changed"));
    loadWorkspace();
  }

  if (loading) {
    return <PageLoader label="กำลังโหลดข้อมูลกองทุน..." />;
  }

  if (!fund) {
    return (
      <div className="mx-auto max-w-7xl space-y-4">
        <FundBreadcrumbBar
          onBack={onBackToHub}
          backLabel="กลับไปบริหารกองทุน"
          items={[{ label: "บริหารกองทุน", onClick: onBackToHub }, { label: "ไม่พบข้อมูล" }]}
        />
        <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-xs">
          <div className="text-base font-bold text-red-700">
            ไม่พบกองทุนนี้ หรือคุณไม่มีสิทธิ์เข้าถึง
          </div>
          <p className="mt-1 text-sm text-slate-500">
            กรุณาตรวจสอบสิทธิ์การเข้าถึงกองทุนกับผู้ดูแลระบบ
          </p>
        </div>
      </div>
    );
  }

  const breadcrumbs: BreadcrumbItem[] = [
    { label: "บริหารกองทุน", onClick: onBackToHub },
    {
      label: `${fund.code} ${fund.name}`,
      onClick: activeSection !== "home" ? () => onSectionChange("home") : undefined,
    },
  ];
  if (activeSection !== "home") {
    breadcrumbs.push({ label: SECTION_LABELS[activeSection] });
  }

  const tiles: MetroTile[] = [
    {
      key: "quick_deposit",
      title: "ฝาก / ถอนเงินด่วน",
      subtitle: "เคาน์เตอร์ฝาก-ถอน ค้นหาสมาชิก กรอกยอดไว พร้อมปุ่มลัดและตรวจยอดเรียลไทม์",
      metric: "เคาน์เตอร์",
      metricLabel: "ทำรายการทันที",
      Icon: ArrowDownUp,
      accentClass: "border-t-4 border-t-emerald-500 hover:border-emerald-300",
      iconBgClass: "bg-emerald-50 text-emerald-700",
      visible: hasPermission(user, "fund.deposits.transact"),
    },
    {
      key: "quick_repay",
      title: "รับชำระเงินกู้ด่วน",
      subtitle: "ค้นหาสมาชิกหรือเลขสัญญา ดูงวดถัดไป กรอกเต็มงวด หรือปิดยอดก่อนกำหนด",
      metric: "เคาน์เตอร์",
      metricLabel: "รับชำระทันที",
      Icon: Banknote,
      accentClass: "border-t-4 border-t-blue-500 hover:border-blue-300",
      iconBgClass: "bg-blue-50 text-blue-700",
      visible: hasPermission(user, "fund.loans.repay"),
    },
    {
      key: "members",
      title: "สมาชิกกองทุน",
      subtitle: "รับสมัครจากลูกบ้าน ดูเลขบัตร PDPA และจัดการสถานะ",
      metric: `${fund.active_member_count} คน`,
      metricLabel: "สมาชิกปกติ",
      Icon: Users,
      accentClass: "border-t-4 border-t-blue-600 hover:border-blue-300",
      iconBgClass: "bg-blue-50 text-blue-700",
      visible: hasAnyPermission(user, ["fund.members.view", "fund.members.manage"]),
    },
    {
      key: "deposits",
      title: "เงินฝากและดอกเบี้ย",
      subtitle: "ประเภทบัญชี เปิดบัญชี ฝาก-ถอน ปิดบัญชี และคำนวณดอกเบี้ย",
      metric: `${formatSatang(fund.total_deposits_satang)} ฿`,
      metricLabel: "เงินรับฝากรวม",
      Icon: Landmark,
      accentClass: "border-t-4 border-t-emerald-600 hover:border-emerald-300",
      iconBgClass: "bg-emerald-50 text-emerald-700",
      visible: hasAnyPermission(user, [
        "fund.deposits.view",
        "fund.deposits.transact",
        "fund.deposits.products.manage",
        "fund.deposits.interest.run",
      ]),
    },
    {
      key: "loans",
      title: "สินเชื่อและรับชำระ",
      subtitle: "ผลิตภัณฑ์ คำขอกู้ สัญญา เบิกจ่าย รับชำระ และ Aging/NPL",
      metric: summary ? `${formatSatang(summary.total_loans_outstanding_satang)} ฿` : "เข้าทำงาน",
      metricLabel: "ลูกหนี้เงินกู้คงเหลือ",
      Icon: ClipboardList,
      accentClass: "border-t-4 border-t-indigo-600 hover:border-indigo-300",
      iconBgClass: "bg-indigo-50 text-indigo-700",
      visible: hasAnyPermission(user, [
        "fund.loans.view",
        "fund.loans.apply",
        "fund.loans.approve",
        "fund.loans.disburse",
        "fund.loans.repay",
      ]),
    },
    {
      key: "approvals",
      title: "คิวอนุมัติ Maker-Checker",
      subtitle: "อนุมัติลดทุน ถอนเกินเพดาน ปิดบัญชี ดอกเบี้ย และกลับรายการ",
      metric: `${fund.pending_approval_count} รายการ`,
      metricLabel: "รอพิจารณา",
      badge: fund.pending_approval_count,
      Icon: ShieldCheck,
      accentClass: "border-t-4 border-t-amber-500 hover:border-amber-300",
      iconBgClass: "bg-amber-50 text-amber-700",
      visible: hasAnyPermission(user, ["fund.view", "fund.approvals.act"]),
    },
    {
      key: "capital",
      title: "ทุนกองทุน เงินสด/ธนาคาร และรอบบัญชี",
      subtitle: "เพิ่มทุน รับบริจาค โอนย้ายเงินสด-ธนาคาร และเปิด/ปิดรอบบัญชี",
      metric: `${formatSatang(fund.total_cash_bank_satang)} ฿`,
      metricLabel: "สภาพคล่องรวม",
      Icon: Wallet,
      accentClass: "border-t-4 border-t-cyan-600 hover:border-cyan-300",
      iconBgClass: "bg-cyan-50 text-cyan-700",
      visible: hasAnyPermission(user, ["fund.view", "fund.manage"]),
    },
    {
      key: "reports",
      title: "รายงาน งบทดลอง และกระทบยอด",
      subtitle: "งบการเงิน งบทดลอง Dr/Cr ค่าใช้จ่ายดำเนินงาน และส่งออก Excel",
      metric: summary ? `${formatSatang(summary.net_surplus_satang)} ฿` : "ดูรายงาน",
      metricLabel: "กำไร(ขาดทุน)สุทธิสะสม",
      Icon: BarChart3,
      accentClass: "border-t-4 border-t-slate-600 hover:border-slate-400",
      iconBgClass: "bg-slate-100 text-slate-700",
      visible: hasAnyPermission(user, [
        "fund.reports.view",
        "fund.reports.export",
        "fund.accounting.reconcile",
      ]),
    },
    {
      key: "settings",
      title: "ตั้งค่ากองทุน",
      subtitle: "แก้ไขชื่อกองทุน รอบปีบัญชี เงินสำรอง และเพดานอนุมัติ",
      metric: `NPL ${fund.npl_days_threshold} วัน`,
      metricLabel: "เกณฑ์ผิดนัดชำระ",
      Icon: Settings2,
      accentClass: "border-t-4 border-t-blue-800 hover:border-blue-300",
      iconBgClass: "bg-blue-50 text-blue-800",
      visible: hasPermission(user, "fund.manage"),
    },
    {
      key: "guide",
      title: "คู่มือการใช้งาน",
      subtitle: "ขั้นตอนตั้งค่าและใช้งานระบบกองทุนตั้งแต่เริ่มต้นแบบ Step-by-Step",
      metric: "10 ขั้นตอน",
      metricLabel: "รวมในหน้าเดียว",
      Icon: BookOpen,
      accentClass: "border-t-4 border-t-sky-600 hover:border-sky-300",
      iconBgClass: "bg-sky-50 text-sky-700",
      visible: hasPermission(user, "fund.view"),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <FundBreadcrumbBar
        items={breadcrumbs}
        onBack={() => (activeSection === "home" ? onBackToHub() : onSectionChange("home"))}
        backLabel={activeSection === "home" ? "กลับไปบริหารกองทุน" : "กลับหน้าหลักกองทุน"}
      />

      {activeSection === "home" ? (
        <>
          {/* Compact Fund Header & Summary Strip */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num rounded-lg bg-blue-700 px-2.5 py-0.5 text-xs font-bold text-white">
                    {fund.code}
                  </span>
                  <h1 className="text-xl font-bold text-slate-900">{fund.name}</h1>
                </div>
                {fund.description && (
                  <p className="mt-1 text-sm text-slate-600">{fund.description}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-3 text-right">
                <div className="rounded-xl bg-slate-50 px-3.5 py-2">
                  <div className="text-[11px] text-slate-500">เงินสำรองขั้นต่ำ</div>
                  <div className="font-mono-num text-sm font-bold text-slate-900">
                    {fund.reserve_policy_type === "none"
                      ? "ไม่กำหนด"
                      : fund.reserve_policy_type === "percent_of_deposits"
                        ? `${(fund.reserve_policy_value / 100).toFixed(2)}% ของเงินฝาก`
                        : `${formatSatang(fund.reserve_policy_value)} ฿`}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 px-3.5 py-2">
                  <div className="text-[11px] text-slate-500">เพดานถอน Maker-Checker</div>
                  <div className="font-mono-num text-sm font-bold text-slate-900">
                    {formatSatang(fund.withdrawal_approval_threshold_satang)} ฿
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 7 Modern Refined Metro Tile Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tiles
              .filter((t) => t.visible)
              .map((tile) => {
                const Icon = tile.Icon;
                return (
                  <button
                    key={tile.key}
                    type="button"
                    onClick={() => {
                      if (tile.key === "settings") {
                        setSettingsOpen(true);
                      } else {
                        onSectionChange(tile.key);
                      }
                    }}
                    className={`group relative flex min-h-[168px] flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:shadow-md ${tile.accentClass}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`flex h-12 w-12 items-center justify-center rounded-2xl ${tile.iconBgClass}`}
                      >
                        <Icon className="h-6 w-6" />
                      </div>
                      <div className="text-right">
                        {tile.badge !== undefined && tile.badge > 0 && (
                          <span className="font-mono-num mb-1 inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                            ค้าง {tile.badge}
                          </span>
                        )}
                        <div className="font-mono-num text-lg font-bold text-slate-900">
                          {tile.metric}
                        </div>
                        <div className="text-[11px] text-slate-500">{tile.metricLabel}</div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 group-hover:text-blue-800">
                          {tile.title}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                          {tile.subtitle}
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-blue-700" />
                    </div>
                  </button>
                );
              })}
          </div>
        </>
      ) : activeSection === "quick_deposit" ? (
        <FundQuickDepositPage user={user} lockedFundId={fund.id} />
      ) : activeSection === "quick_repay" ? (
        <FundQuickRepaymentPage user={user} lockedFundId={fund.id} />
      ) : activeSection === "members" ? (
        <FundMembersPage user={user} lockedFundId={fund.id} />
      ) : activeSection === "deposits" ? (
        <FundDepositsPage user={user} lockedFundId={fund.id} />
      ) : activeSection === "loans" ? (
        <FundLoansPage user={user} lockedFundId={fund.id} />
      ) : activeSection === "approvals" ? (
        <FundManagementPage user={user} lockedFundId={fund.id} initialSubTab="approvals" />
      ) : activeSection === "capital" ? (
        <FundManagementPage user={user} lockedFundId={fund.id} initialSubTab="cash" />
      ) : activeSection === "guide" ? (
        <FundUserGuidePage embedded onNavigateSection={onSectionChange} />
      ) : (
        <FundReportsPage user={user} lockedFundId={fund.id} />
      )}

      <FundFormModal
        open={settingsOpen}
        editing={fund}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
      />
    </div>
  );
}

export default FundWorkspacePage;
