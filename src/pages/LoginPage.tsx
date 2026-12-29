import { useState, type FormEvent } from "react";
import {
  Building2,
  Droplets,
  Eye,
  EyeOff,
  Landmark,
  Lock,
  ShieldCheck,
  Store,
  User,
} from "lucide-react";
import type { PublicBranding, PublicSyncStatus, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { useCapabilities } from "../lib/transport/runtime";
import { extractErrorMessage } from "../lib/format";
import { resolveVersionInfo } from "../lib/version";
import { swal } from "../lib/swal";
import { AppLogo } from "../components/AppLogo";
import { Spinner } from "../components/Loading";
import { TitleBar } from "../components/TitleBar";
import { SyncStatusBar } from "../components/SyncStatusBar";

interface LoginPageProps {
  branding: PublicBranding | null;
  syncStatus: PublicSyncStatus | null;
  appVersion?: string;
  onLogin: (user: SessionUser) => void;
}

export function LoginPage({ branding, syncStatus, appVersion, onLogin }: LoginPageProps) {
  const caps = useCapabilities();
  const versionInfo = resolveVersionInfo(appVersion, caps.isDesktop);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const villageTitle = branding?.village_name || "The Village";
  const locationLine = [
    branding?.moo_no ? `หมู่ที่ ${branding.moo_no}` : "",
    branding?.subdistrict,
    branding?.district,
    branding?.province,
  ]
    .filter(Boolean)
    .join(" ");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!username.trim() || !password) {
      swal.toastError("กรุณากรอกชื่อผู้ใช้และรหัสผ่าน");
      return;
    }
    setSubmitting(true);
    try {
      const user = await api.login(username.trim(), password);
      swal.toastSuccess(`ยินดีต้อนรับ ${user.full_name}`);
      onLogin(user);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafc]">
      <TitleBar orgName={villageTitle} />

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Brand Showcase */}
        <section className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#0f172a] via-[#172554] to-[#1e3a8a] p-10 text-white lg:col-span-7 lg:flex">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <AppLogo size={38} className="ring-1 ring-white/25" />
              <div>
                <div className="text-sm font-bold tracking-tight">The Village</div>
                <div className="text-xs text-blue-200/90">{villageTitle}</div>
              </div>
            </div>
            <span
              title={versionInfo.tooltip}
              className={`rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur-xs ${
                versionInfo.isMismatch
                  ? "border-amber-300/60 bg-amber-400/20 text-amber-100"
                  : "border-white/20 bg-white/10 text-blue-100"
              }`}
            >
              {caps.isDesktop ? "Desktop Edition" : "Browser Web View"}
              <span className="font-mono-num ml-1.5 opacity-90">• {versionInfo.label}</span>
            </span>
          </div>

          <div className="my-auto py-6">
            <h1 className="max-w-xl text-3xl font-bold leading-snug tracking-tight text-white">
              ระบบบริหารจัดการหมู่บ้านครบวงจร
              <br />
              <span className="text-blue-200">ทะเบียน • ประปา • ร้านค้า • กองทุนชุมชน</span>
            </h1>
            {locationLine && (
              <p className="mt-2.5 text-sm text-blue-100/80">{locationLine}</p>
            )}

            {/* Layered Product UI Preview Mockup */}
            <div className="relative mt-8 max-w-lg">
              <div className="overflow-hidden rounded-2xl border border-white/15 bg-white/95 text-slate-900 shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-3.5 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    The Village • Hybrid Desktop &amp; Cloud Sync
                  </span>
                  <span className="w-8" />
                </div>
                <div className="grid grid-cols-12 gap-3 p-4">
                  <div className="col-span-4 space-y-1.5 rounded-xl bg-slate-100/80 p-2.5 text-[11px] font-semibold text-slate-600">
                    <div className="rounded-lg bg-blue-700 px-2 py-1.5 text-white">ภาพรวมหมู่บ้าน</div>
                    <div className="px-2 py-1">ทะเบียนบ้าน &amp; ประชากร</div>
                    <div className="px-2 py-1">ประปาหมู่บ้าน</div>
                    <div className="px-2 py-1">ร้านค้าชุมชน (POS)</div>
                    <div className="px-2 py-1 text-blue-800">กองทุนชุมชน</div>
                  </div>
                  <div className="col-span-8 space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <div className="text-[10px] text-slate-500">ประชากร / ครัวเรือน</div>
                        <div className="font-mono-num text-lg font-bold text-slate-900">612 / 184</div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <div className="text-[10px] text-slate-500">กองทุนชุมชน</div>
                        <div className="font-mono-num text-lg font-bold text-emerald-700">Double-Entry</div>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between font-semibold text-slate-800">
                        <span>Maker-Checker &amp; Per-Fund RBAC</span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                          พร้อมใช้งาน
                        </span>
                      </div>
                      <div className="font-mono-num mt-1 text-slate-500">
                        Offline-First SQLite WAL • Cloud Sync PostgreSQL
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Floating Badge */}
              <div className="absolute -bottom-4 -right-3 flex items-center gap-2 rounded-xl border border-blue-200/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-lg">
                <ShieldCheck className="h-4 w-4 text-blue-700" />
                <span>PDPA Encryption &amp; Per-Fund RBAC</span>
              </div>
            </div>
          </div>

          {/* Bottom 4-Column Capability Strip */}
          <div className="grid grid-cols-2 gap-4 border-t border-white/15 pt-5 text-xs xl:grid-cols-4">
            <div className="flex items-start gap-2">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <div>
                <div className="font-semibold">ทะเบียน &amp; PDF</div>
                <div className="text-blue-200/80">คุ้ม บ้าน ประชากร PDPA และหนังสือรับรอง</div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Droplets className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <div>
                <div className="font-semibold">ประปาหมู่บ้าน</div>
                <div className="text-blue-200/80">มิเตอร์ จดหน่วย สแกน QR และ PromptPay</div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Store className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <div>
                <div className="font-semibold">ร้านค้าชุมชน</div>
                <div className="text-blue-200/80">POS คลังสินค้า คูปอง หุ้นและปันผล</div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Landmark className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <div>
                <div className="font-semibold">กองทุนชุมชน</div>
                <div className="text-blue-200/80">ออมทรัพย์ สินเชื่อ บัญชีคู่ และเคาน์เตอร์ด่วน</div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Login Form */}
        <section className="flex flex-col items-center justify-center overflow-y-auto p-6 lg:col-span-5">
          <div className="w-full max-w-sm">
            <div className="mb-6 flex items-center gap-3 lg:hidden">
              <AppLogo size={40} />
              <div>
                <div className="text-base font-bold text-slate-900">The Village</div>
                <div className="text-xs text-slate-600">{villageTitle}</div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-7">
              <h2 className="text-xl font-bold text-slate-900">เข้าสู่ระบบ</h2>
              <p className="mt-1 text-xs text-slate-600">
                กรุณากรอกบัญชีเจ้าหน้าที่เพื่อเข้าใช้งานระบบบริหารจัดการหมู่บ้าน
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    ชื่อผู้ใช้ (Username)
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-username"
                      type="text"
                      autoFocus
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="ระบุชื่อผู้ใช้"
                      className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50/70 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    รหัสผ่าน
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="ระบุรหัสผ่าน"
                      className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50/70 pl-9 pr-10 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-800 disabled:opacity-60"
                >
                  {submitting && <Spinner />}
                  <span>เข้าสู่ระบบ</span>
                </button>
              </form>
            </div>

            <p className="mt-4 text-center text-[11px] text-slate-500">
              The Village • ระบบบริหารจัดการหมู่บ้าน ({caps.isDesktop ? "Desktop" : "Web View"})
              <span
                title={versionInfo.tooltip}
                className={`font-mono-num ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  versionInfo.isMismatch
                    ? "bg-amber-100 text-amber-900"
                    : "bg-slate-200/80 text-slate-600"
                }`}
              >
                {versionInfo.label}
              </span>
            </p>
          </div>
        </section>
      </div>

      <SyncStatusBar status={syncStatus} appVersion={appVersion} showSyncButton={false} />
    </div>
  );
}
