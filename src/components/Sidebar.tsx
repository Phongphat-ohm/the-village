import { useEffect, useState, type ComponentType } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Droplets,
  FileBadge,
  Landmark,
  LayoutDashboard,
  LogOut,
  MapPin,
  Package,
  Palette,
  PieChart,
  QrCode,
  ReceiptText,
  Settings,
  Shield,
  ShoppingCart,
  SlidersHorizontal,
  TicketPercent,
  UserCheck,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import type { FundEntityDto } from "../types/fund";
import type { AppTab, SessionUser } from "../types/models";
import { fundApi } from "../lib/fundApi";
import { canAccessTab, hasPermission } from "../lib/permissions";
import { formatThaiDate, todayIsoDate } from "../lib/format";
import { useCapabilities } from "../lib/transport/runtime";
import { resolveVersionInfo } from "../lib/version";
import { AppLogo } from "./AppLogo";

interface NavItem {
  tab: AppTab;
  label: string;
  shortcut: string;
  Icon: ComponentType<{ className?: string }>;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "registry",
    label: "งานทะเบียนหมู่บ้าน",
    items: [
      { tab: "households", label: "ทะเบียนบ้านเลขที่", shortcut: "Alt+2", Icon: Building2 },
      { tab: "residents", label: "ทะเบียนประชากร", shortcut: "Alt+3", Icon: Users },
      { tab: "movements", label: "ประวัติย้ายเข้า-ออก", shortcut: "Alt+4", Icon: ArrowLeftRight },
    ],
  },
  {
    id: "water",
    label: "ประปาหมู่บ้าน",
    items: [
      { tab: "water_scan", label: "สแกนจด/รับค่าน้ำ", shortcut: "Alt+S", Icon: QrCode },
      { tab: "water_bills", label: "จดมิเตอร์และบิลค่าน้ำ", shortcut: "Alt+W", Icon: ClipboardList },
      { tab: "water_meters", label: "ทะเบียนมิเตอร์น้ำ", shortcut: "Alt+M", Icon: Droplets },
      { tab: "water_rates", label: "อัตราค่าน้ำและขนาด", shortcut: "Alt+R", Icon: SlidersHorizontal },
    ],
  },
  {
    id: "shop",
    label: "กองทุนร้านค้าหมู่บ้าน",
    items: [
      { tab: "shop_pos", label: "ขายสินค้า (POS)", shortcut: "F2", Icon: ShoppingCart },
      { tab: "shop_members", label: "สมาชิกร้านค้าและหุ้น", shortcut: "SHM", Icon: UserCheck },
      { tab: "shop_products", label: "สินค้าและคลังสินค้า", shortcut: "PRD", Icon: Package },
      { tab: "shop_coupons", label: "คูปองส่วนลด", shortcut: "CPN", Icon: TicketPercent },
      { tab: "shop_studio", label: "สตูดิโอออกแบบ & แม่แบบ", shortcut: "STD", Icon: Palette },
      { tab: "shop_sales", label: "ประวัติขาย / คืน / เชื่อ", shortcut: "POS", Icon: ReceiptText },
      { tab: "shop_dividends", label: "ปันผลและเฉลี่ยคืน", shortcut: "DIV", Icon: WalletCards },
      { tab: "shop_reports", label: "รายงานและกราฟร้านค้า", shortcut: "RPT", Icon: PieChart },
    ],
  },
  {
    id: "fund",
    label: "กองทุนชุมชน",
    items: [
      { tab: "fund_manage", label: "บริหารกองทุน", shortcut: "FND", Icon: WalletCards },
    ],
  },
  {
    id: "documents",
    label: "เอกสารและรายงาน",
    items: [
      { tab: "certificates", label: "หนังสือรับรอง", shortcut: "Alt+5", Icon: FileBadge },
      { tab: "reports", label: "รายงานและส่งออก", shortcut: "Alt+6", Icon: BarChart3 },
    ],
  },
  {
    id: "system",
    label: "ข้อมูลหลักและระบบ",
    items: [
      { tab: "zones", label: "ข้อมูลคุ้ม / โซน", shortcut: "Alt+7", Icon: MapPin },
      { tab: "access", label: "ผู้ใช้และสิทธิ์", shortcut: "Alt+8", Icon: Shield },
      { tab: "settings", label: "ตั้งค่าระบบ", shortcut: "Alt+9", Icon: Settings },
    ],
  },
];

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  activeFundId?: number | null;
  onSelectFund?: (fundId: number) => void;
  user: SessionUser;
  orgName: string;
  appVersion?: string;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const MAX_SIDEBAR_FUNDS = 6;

export function Sidebar({
  activeTab,
  onSelectTab,
  activeFundId = null,
  onSelectFund,
  user,
  orgName,
  appVersion,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const caps = useCapabilities();
  const versionInfo = resolveVersionInfo(appVersion, caps.isDesktop);
  const canViewFunds = hasPermission(user, "fund.view");
  const [sidebarFunds, setSidebarFunds] = useState<FundEntityDto[]>([]);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    registry: true,
    water: true,
    shop: true,
    fund: true,
    documents: true,
    system: true,
  });

  useEffect(() => {
    if (!canViewFunds) {
      setSidebarFunds([]);
      return;
    }
    let cancelled = false;
    const loadFunds = () => {
      fundApi
        .listFunds()
        .then((list) => {
          if (!cancelled) {
            setSidebarFunds(list.filter((f) => f.status === "active"));
          }
        })
        .catch(() => {
          if (!cancelled) setSidebarFunds([]);
        });
    };
    loadFunds();
    window.addEventListener("the-village:funds-changed", loadFunds);
    return () => {
      cancelled = true;
      window.removeEventListener("the-village:funds-changed", loadFunds);
    };
  }, [canViewFunds, user.id]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  function toggleGroup(id: string) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleNav(tab: AppTab) {
    onSelectTab(tab);
    onCloseMobile();
  }

  function handleSelectFund(fundId: number) {
    if (onSelectFund) {
      onSelectFund(fundId);
    } else {
      onSelectTab("fund_manage");
    }
    onCloseMobile();
  }

  const visibleSidebarFunds = sidebarFunds.slice(0, MAX_SIDEBAR_FUNDS);
  const hiddenFundsCount = Math.max(0, sidebarFunds.length - MAX_SIDEBAR_FUNDS);

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Top Brand Card */}
      <div className="p-3">
        <div className="rounded-2xl border border-slate-200/90 bg-white/95 p-3 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <AppLogo size={34} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900">The Village</div>
              <div className="truncate text-xs text-slate-600">{orgName}</div>
            </div>
          </div>
          <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]">
            <span className="font-mono-num inline-flex items-center gap-1 text-slate-600">
              <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
              {formatThaiDate(todayIsoDate())}
            </span>
            {caps.readOnlyMode ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                ดูข้อมูลเท่านั้น
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                พร้อมใช้งาน
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-2 overflow-y-auto px-3 pb-3" aria-label="เมนูหลัก">
        {canAccessTab(user, "dashboard") && (
          <button
            type="button"
            onClick={() => handleNav("dashboard")}
            className={`flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-sm font-semibold transition-colors ${
              activeTab === "dashboard"
                ? "bg-blue-700 text-white shadow-xs"
                : "text-slate-700 hover:bg-white/80 hover:text-slate-900"
            }`}
          >
            <LayoutDashboard className="h-4 w-4 shrink-0" />
            <span className="flex-1 text-left">ภาพรวมหมู่บ้าน</span>
          </button>
        )}

        <div className="border-t border-slate-200/80 pt-1" />

        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((i) => canAccessTab(user, i.tab));
          if (visibleItems.length === 0) return null;
          const isOpen = !!openGroups[group.id];
          const hasActiveChild = visibleItems.some((i) => i.tab === activeTab);

          return (
            <div key={group.id} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-bold tracking-wide text-slate-500 hover:text-slate-800"
              >
                <span className="flex items-center gap-1.5">
                  <span>{group.label}</span>
                  {!isOpen && hasActiveChild && (
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-700" aria-hidden="true" />
                  )}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
              </button>

              <div
                className={`grid transition-[grid-template-rows] duration-200 ${
                  isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                }`}
              >
                <div className="overflow-hidden">
                  <div className="ml-3 space-y-0.5 border-l-2 border-slate-300/70 pl-2.5">
                    {visibleItems.map((item) => {
                      const isFundMain = item.tab === "fund_manage";
                      const active = isFundMain
                        ? activeTab === "fund_manage" && activeFundId === null
                        : activeTab === item.tab;
                      const Icon = item.Icon;
                      return (
                        <div key={item.tab} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => handleNav(item.tab)}
                            className={`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors ${
                              active
                                ? "bg-blue-700 font-semibold text-white shadow-xs"
                                : "text-slate-700 hover:bg-white/85 hover:text-slate-900"
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span className="flex-1 truncate text-left">{item.label}</span>
                          </button>

                          {isFundMain && visibleSidebarFunds.length > 0 && (
                            <div className="ml-3 space-y-0.5 border-l border-slate-300/80 pl-2 pt-0.5">
                              {visibleSidebarFunds.map((f) => {
                                const fundActive =
                                  activeTab === "fund_manage" && activeFundId === f.id;
                                return (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => handleSelectFund(f.id)}
                                    title={`${f.code} - ${f.name}`}
                                    className={`flex min-h-[32px] w-full items-center gap-2 rounded-lg px-2 text-xs font-medium transition-colors ${
                                      fundActive
                                        ? "bg-blue-100 font-semibold text-blue-800"
                                        : "text-slate-600 hover:bg-white/85 hover:text-slate-900"
                                    }`}
                                  >
                                    <Landmark className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                    <span className="font-mono-num shrink-0 text-[11px] font-semibold">
                                      {f.code}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate text-left">
                                      {f.name}
                                    </span>
                                  </button>
                                );
                              })}
                              {hiddenFundsCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleNav("fund_manage")}
                                  className="flex min-h-[30px] w-full items-center rounded-lg px-2 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-50"
                                >
                                  ดูทั้งหมด (+{hiddenFundsCount} กองทุน)...
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="border-t border-slate-200/90 p-3">
        <div className="mb-2 rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2">
          <div className="truncate text-xs font-bold text-slate-900">{user.full_name}</div>
          <div className="truncate text-[11px] text-slate-500">{user.role_name}</div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>ออกจากระบบ</span>
        </button>
        {caps.isDesktop && (
          <p className="mt-2 text-center text-[10px] text-slate-500">
            Alt+1-9 เปลี่ยนหน้า • F2 เพิ่มรายการ • F11 เต็มจอ
          </p>
        )}
        <div
          title={versionInfo.tooltip}
          className="mt-2 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-[11px] text-slate-500"
        >
          <span>{caps.isDesktop ? "Desktop" : "Web View"}</span>
          <span
            className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              versionInfo.isMismatch
                ? "bg-amber-100 text-amber-900"
                : "bg-slate-200/70 text-slate-600"
            }`}
          >
            {versionInfo.label}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200/90 bg-[#f1f5f9]/75 lg:flex">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="เมนูนำทาง"
        >
          <div
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-[#f1f5f9] shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
              <span className="text-xs font-bold text-slate-700">เมนูหลัก</span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="ปิดเมนู"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-200/70"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1">{sidebarContent}</div>
          </div>
        </div>
      )}
    </>
  );
}
