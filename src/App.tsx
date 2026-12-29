import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Menu } from "lucide-react";
import type {
  AppTab,
  PublicBranding,
  PublicSyncStatus,
  SessionUser,
  SetupStatus,
} from "./types/models";
import { api } from "./lib/api";
import { canAccessTab } from "./lib/permissions";
import { isTauriRuntime, useCapabilities } from "./lib/transport/runtime";
import { swal } from "./lib/swal";
import { AppLogo } from "./components/AppLogo";
import { PageLoader, Spinner } from "./components/Loading";
import { Sidebar } from "./components/Sidebar";
import { SyncStatusBar } from "./components/SyncStatusBar";
import { TitleBar } from "./components/TitleBar";
import { AccessControlPage } from "./pages/AccessControlPage";
import { CertificatesPage } from "./pages/CertificatesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ForceChangePasswordPage } from "./pages/ForceChangePasswordPage";
import { HouseholdsPage } from "./pages/HouseholdsPage";
import { LoginPage } from "./pages/LoginPage";
import { MovementsPage } from "./pages/MovementsPage";
import { ResidentsPage } from "./pages/ResidentsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SetupWizardPage } from "./pages/SetupWizardPage";
import { WaterBillsPage } from "./pages/WaterBillsPage";
import { WaterMetersPage } from "./pages/WaterMetersPage";
import { WaterRatesPage } from "./pages/WaterRatesPage";
import { ZonesPage } from "./pages/ZonesPage";

const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const WaterScanPage = lazy(() => import("./pages/WaterScanPage"));
const ShopPosPage = lazy(() => import("./pages/ShopPosPage"));
const ShopMembersPage = lazy(() => import("./pages/ShopMembersPage"));
const ShopProductsPage = lazy(() => import("./pages/ShopProductsPage"));
const ShopCouponsPage = lazy(() => import("./pages/ShopCouponsPage"));
const ShopStudioPage = lazy(() => import("./pages/ShopStudioPage"));
const ShopSalesPage = lazy(() => import("./pages/ShopSalesPage"));
const ShopDividendsPage = lazy(() => import("./pages/ShopDividendsPage"));
const ShopReportsPage = lazy(() => import("./pages/ShopReportsPage"));
import type { FundWorkspaceSection } from "./pages/fund/FundWorkspacePage";

const FundHubPage = lazy(() =>
  import("./pages/fund/FundHubPage").then((m) => ({ default: m.FundHubPage })),
);
const FundWorkspacePage = lazy(() =>
  import("./pages/fund/FundWorkspacePage").then((m) => ({ default: m.FundWorkspacePage })),
);
const FundMembersPage = lazy(() => import("./pages/fund/FundMembersPage"));
const FundDepositsPage = lazy(() => import("./pages/fund/FundDepositsPage"));
const FundLoansPage = lazy(() => import("./pages/fund/FundLoansPage"));
const FundReportsPage = lazy(() => import("./pages/fund/FundReportsPage"));

const SHORTCUT_TABS: Record<string, AppTab> = {
  "1": "dashboard",
  "2": "households",
  "3": "residents",
  "4": "movements",
  "5": "certificates",
  "6": "reports",
  "7": "zones",
  "8": "access",
  "9": "settings",
};

const TAB_LABELS: Record<AppTab, string> = {
  dashboard: "ภาพรวมหมู่บ้าน (Dashboard)",
  households: "ทะเบียนบ้านเลขที่",
  residents: "ทะเบียนประชากร",
  movements: "ประวัติย้ายเข้า-ย้ายออก",
  certificates: "หนังสือรับรอง",
  water_scan: "สแกนจด/รับชำระค่าน้ำ",
  water_meters: "ทะเบียนมิเตอร์น้ำประปา",
  water_rates: "อัตราค่าน้ำและขนาดมิเตอร์",
  water_bills: "จดมิเตอร์และบิลค่าน้ำประปา",
  shop_pos: "ขายสินค้า (POS ร้านค้าหมู่บ้าน)",
  shop_members: "สมาชิกร้านค้าและทุนเรือนหุ้น",
  shop_products: "สินค้า หมวดหมู่ และคลังสินค้า",
  shop_coupons: "คูปองส่วนลดร้านค้า",
  shop_studio: "สตูดิโอออกแบบบัตรและป้ายราคา",
  shop_sales: "ประวัติขาย / คืนสินค้า / เงินเชื่อ",
  shop_dividends: "ปันผลและเฉลี่ยคืนร้านค้า",
  shop_reports: "รายงานและกราฟร้านค้า",
  fund_manage: "บริหารกองทุนชุมชนและทุนกองทุน",
  fund_members: "ทะเบียนสมาชิกกองทุนชุมชน",
  fund_deposits: "ระบบเงินฝากสมาชิก",
  fund_loans: "ระบบสินเชื่อกองทุนชุมชน",
  fund_reports: "รายงานและกระทบยอดกองทุน",
  reports: "รายงานและส่งออก",
  zones: "ข้อมูลคุ้ม / โซน",
  access: "ผู้ใช้และสิทธิ์ (RBAC)",
  settings: "ตั้งค่าระบบ",
};

export default function App() {
  const caps = useCapabilities();
  const [booting, setBooting] = useState(true);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [branding, setBranding] = useState<PublicBranding | null>(null);
  const [syncStatus, setSyncStatus] = useState<PublicSyncStatus | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("dashboard");
  const [selectedFundId, setSelectedFundId] = useState<number | null>(null);
  const [fundSection, setFundSection] = useState<FundWorkspaceSection>("home");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelectTab = useCallback((tab: AppTab) => {
    if (tab === "fund_manage") {
      setSelectedFundId(null);
      setFundSection("home");
    }
    setActiveTab(tab);
  }, []);

  const handleSelectFund = useCallback((fundId: number) => {
    setSelectedFundId(fundId);
    setFundSection("home");
    setActiveTab("fund_manage");
  }, []);

  const loadBootData = useCallback(async () => {
    try {
      const [status, brand, sync, curUser] = await Promise.all([
        api.getSetupStatus(),
        api.getPublicBranding(),
        api.getPublicSyncStatus(),
        api.getCurrentUser(),
      ]);
      setSetupStatus(status);
      setBranding(brand);
      setSyncStatus(sync);
      setUser(curUser);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    if (isTauriRuntime()) {
      getCurrentWindow().show().catch(() => {});
    }
    loadBootData();
  }, [loadBootData]);

  useEffect(() => {
    if (isTauriRuntime()) return;
    const onExpired = () => {
      setUser(null);
      setActiveTab("dashboard");
      swal.toastError("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง");
    };
    window.addEventListener("the-village:auth-expired", onExpired);
    return () => window.removeEventListener("the-village:auth-expired", onExpired);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    listen<PublicSyncStatus>("sync:status", (event) => {
      setSyncStatus(event.payload);
      window.dispatchEvent(new CustomEvent("the-village:funds-changed"));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Global Alt+1..9 tab shortcuts
  useEffect(() => {
    if (!user || user.must_change_password) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && SHORTCUT_TABS[e.key]) {
        const targetTab = SHORTCUT_TABS[e.key];
        if (canAccessTab(user, targetTab)) {
          e.preventDefault();
          setActiveTab(targetTab);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [user]);

  async function handleLogout() {
    const ok = await swal.confirm({
      title: "ออกจากระบบ?",
      text: "คุณต้องการออกจากระบบใช่หรือไม่",
      confirmText: "ออกจากระบบ",
    });
    if (!ok) return;
    await api.logout();
    setUser(null);
    setActiveTab("dashboard");
    setSelectedFundId(null);
    setFundSection("home");
  }

  const orgName = branding?.village_name || setupStatus?.village_name || "The Village";

  if (booting) {
    return (
      <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafc]">
        <TitleBar />
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <AppLogo size={64} />
          <div className="text-lg font-bold text-slate-900">The Village</div>
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Spinner className="h-4 w-4 text-blue-700" />
            <span>กำลังเชื่อมต่อฐานข้อมูลหมู่บ้าน...</span>
          </div>
        </div>
        <SyncStatusBar status={syncStatus} appVersion={setupStatus?.app_version} showSyncButton={false} />
      </div>
    );
  }

  if (setupStatus && !setupStatus.is_initialized) {
    return (
      <SetupWizardPage
        syncStatus={syncStatus}
        onComplete={(newUser) => {
          setUser(newUser);
          loadBootData();
        }}
      />
    );
  }

  if (!user) {
    return (
      <LoginPage
        branding={branding}
        syncStatus={syncStatus}
        appVersion={setupStatus?.app_version}
        onLogin={(loggedIn) => setUser(loggedIn)}
      />
    );
  }

  if (user.must_change_password) {
    return (
      <ForceChangePasswordPage
        user={user}
        orgName={orgName}
        syncStatus={syncStatus}
        onUpdated={(updated) => setUser(updated)}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#f8fafc]">
      <TitleBar orgName={orgName} user={user} />

      {/* Mobile Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200/90 bg-[#f1f5f9] px-3 lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="เปิดเมนู"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-200/70"
          >
            <Menu className="h-5 w-5" />
          </button>
          <AppLogo size={28} />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-900">{orgName}</div>
            <div className="truncate text-[11px] text-slate-600">{user.full_name}</div>
          </div>
        </div>
        {caps.readOnlyMode && (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
            อ่านอย่างเดียว
          </span>
        )}
      </header>

      {/* Main Layout */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          activeFundId={selectedFundId}
          onSelectFund={handleSelectFund}
          user={user}
          orgName={orgName}
          appVersion={setupStatus?.app_version}
          onLogout={handleLogout}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {activeTab === "dashboard" ? (
            <DashboardPage orgName={orgName} onNavigate={setActiveTab} />
          ) : activeTab === "zones" ? (
            <ZonesPage user={user} />
          ) : activeTab === "households" ? (
            <HouseholdsPage user={user} />
          ) : activeTab === "residents" ? (
            <ResidentsPage user={user} />
          ) : activeTab === "movements" ? (
            <MovementsPage />
          ) : activeTab === "certificates" ? (
            <CertificatesPage user={user} branding={branding} />
          ) : activeTab === "water_scan" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดระบบสแกนค่าน้ำ..." />}>
              <WaterScanPage user={user} branding={branding} onNavigate={setActiveTab} />
            </Suspense>
          ) : activeTab === "water_meters" ? (
            <WaterMetersPage user={user} branding={branding} />
          ) : activeTab === "water_rates" ? (
            <WaterRatesPage user={user} />
          ) : activeTab === "water_bills" ? (
            <WaterBillsPage user={user} branding={branding} />
          ) : activeTab === "shop_pos" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดหน้าจอขายสินค้า (POS)..." />}>
              <ShopPosPage />
            </Suspense>
          ) : activeTab === "shop_members" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดทะเบียนสมาชิกร้านค้า..." />}>
              <ShopMembersPage />
            </Suspense>
          ) : activeTab === "shop_products" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดคลังสินค้า..." />}>
              <ShopProductsPage />
            </Suspense>
          ) : activeTab === "shop_coupons" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดคูปองส่วนลด..." />}>
              <ShopCouponsPage />
            </Suspense>
          ) : activeTab === "shop_studio" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดสตูดิโอออกแบบ..." />}>
              <ShopStudioPage />
            </Suspense>
          ) : activeTab === "shop_sales" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดประวัติการขาย..." />}>
              <ShopSalesPage />
            </Suspense>
          ) : activeTab === "shop_dividends" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดระบบปันผล..." />}>
              <ShopDividendsPage />
            </Suspense>
          ) : activeTab === "shop_reports" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดรายงานและกราฟร้านค้า..." />}>
              <ShopReportsPage />
            </Suspense>
          ) : activeTab === "fund_manage" ? (
            selectedFundId === null ? (
              <Suspense fallback={<PageLoader label="กำลังโหลดหน้าบริหารกองทุนชุมชน..." />}>
                <FundHubPage user={user} onSelectFund={handleSelectFund} />
              </Suspense>
            ) : (
              <Suspense fallback={<PageLoader label="กำลังโหลดพื้นที่ทำงานกองทุน..." />}>
                <FundWorkspacePage
                  user={user}
                  fundId={selectedFundId}
                  activeSection={fundSection}
                  onSectionChange={setFundSection}
                  onBackToHub={() => {
                    setSelectedFundId(null);
                    setFundSection("home");
                  }}
                />
              </Suspense>
            )
          ) : activeTab === "fund_members" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดทะเบียนสมาชิกกองทุน..." />}>
              <FundMembersPage user={user} />
            </Suspense>
          ) : activeTab === "fund_deposits" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดระบบเงินฝากสมาชิก..." />}>
              <FundDepositsPage user={user} />
            </Suspense>
          ) : activeTab === "fund_loans" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดระบบสินเชื่อกองทุนชุมชน..." />}>
              <FundLoansPage user={user} />
            </Suspense>
          ) : activeTab === "fund_reports" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดรายงานและกระทบยอดกองทุน..." />}>
              <FundReportsPage user={user} />
            </Suspense>
          ) : activeTab === "reports" ? (
            <Suspense fallback={<PageLoader label="กำลังโหลดรายงานสถิติ..." />}>
              <ReportsPage user={user} />
            </Suspense>
          ) : activeTab === "access" ? (
            <AccessControlPage user={user} />
          ) : activeTab === "settings" ? (
            <SettingsPage user={user} onSettingsUpdated={loadBootData} />
          ) : (
            <div className="mx-auto max-w-7xl">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
                <h1 className="text-lg font-bold text-slate-900">{TAB_LABELS[activeTab]}</h1>
                <p className="mt-1 text-sm text-slate-600">
                  โมดูลนี้จะถูกเติมเต็มในเฟสถัดไปตามแผนใน plans.html
                </p>
              </div>
            </div>
          )}
        </main>
      </div>

      <SyncStatusBar
        status={syncStatus}
        appVersion={setupStatus?.app_version}
        canOpenSettings={user.is_super_admin || user.permissions.includes("settings.sync")}
        onSyncNow={() => {
          api.triggerSyncNow().catch(() => {});
        }}
        onOpenSyncSettings={() => setActiveTab("settings")}
        onOpenConflicts={() => setActiveTab("settings")}
      />
    </div>
  );
}
