import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  HardDrive,
  ShieldCheck,
} from "lucide-react";
import type { PublicSyncStatus, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage } from "../lib/format";
import { swal } from "../lib/swal";
import { isTauriRuntime } from "../lib/transport/runtime";
import { AppLogo } from "../components/AppLogo";
import { Spinner } from "../components/Loading";
import { TitleBar } from "../components/TitleBar";
import { SyncStatusBar } from "../components/SyncStatusBar";

interface SetupWizardPageProps {
  syncStatus: PublicSyncStatus | null;
  onComplete: (user: SessionUser) => void;
}

type SetupMode = "choose" | "offline" | "cloud";

export function SetupWizardPage({ syncStatus, onComplete }: SetupWizardPageProps) {
  const isDesktop = isTauriRuntime();
  const [mode, setMode] = useState<SetupMode>(isDesktop ? "choose" : "offline");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);

  // Cloud mode fields
  const [serverUrl, setServerUrl] = useState("https://");
  const [stationCode, setStationCode] = useState("S1");
  const [cloudUsername, setCloudUsername] = useState("");
  const [cloudPassword, setCloudPassword] = useState("");
  const [showCloudPassword, setShowCloudPassword] = useState(false);

  // Offline Step 1: Village Profile
  const [villageName, setVillageName] = useState("");
  const [mooNo, setMooNo] = useState("");
  const [subdistrict, setSubdistrict] = useState("");
  const [district, setDistrict] = useState("");
  const [province, setProvince] = useState("");
  const [headName, setHeadName] = useState("");

  // Offline Step 2: Super Admin Account
  const [adminUsername, setAdminUsername] = useState("");
  const [adminFullName, setAdminFullName] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminConfirm, setAdminConfirm] = useState("");

  // Offline Step 3: Defaults & First Zone
  const [certPrefix, setCertPrefix] = useState("CERT");
  const [firstZoneCode, setFirstZoneCode] = useState("Z01");
  const [firstZoneName, setFirstZoneName] = useState("คุ้มที่ 1");

  async function handleCloudConnect(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const cleanUrl = serverUrl.trim().replace(/\/+$/, "");
    if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
      swal.toastError("กรุณาระบุ URL ให้ถูกต้อง (ขึ้นต้นด้วย https:// หรือ http://)");
      return;
    }
    if (!stationCode.trim()) {
      swal.toastError("กรุณาระบุรหัสสถานี เช่น S1 หรือ S2");
      return;
    }
    if (!cloudUsername.trim() || !cloudPassword) {
      swal.toastError("กรุณาระบุชื่อผู้ใช้และรหัสผ่านบน Cloud Server");
      return;
    }

    setSaving(true);
    try {
      const user = await api.completeCloudInitialSetup({
        server_url: cleanUrl,
        station_code: stationCode.trim().toUpperCase(),
        username: cloudUsername.trim(),
        password: cloudPassword,
      });
      swal.toastSuccess("เชื่อมต่อและดึงข้อมูลจาก Cloud Server เรียบร้อยแล้ว");
      onComplete(user);
    } catch (err) {
      swal.alertError("เชื่อมต่อ Cloud Server ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function handleNextStep(e: FormEvent) {
    e.preventDefault();
    if (step === 1) {
      if (!villageName.trim()) {
        swal.toastError("กรุณาระบุชื่อหมู่บ้าน");
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (!adminUsername.trim() || !adminFullName.trim()) {
        swal.toastError("กรุณาระบุชื่อผู้ใช้และชื่อ-นามสกุลผู้ดูแลระบบ");
        return;
      }
      if (adminPassword.length < 6) {
        swal.toastError("รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร");
        return;
      }
      if (adminPassword !== adminConfirm) {
        swal.toastError("รหัสผ่านยืนยันไม่ตรงกัน");
        return;
      }
      setStep(3);
    } else {
      handleFinish();
    }
  }

  async function handleFinish() {
    if (saving) return;
    setSaving(true);
    try {
      const user = await api.completeInitialSetup({
        village_name: villageName.trim(),
        moo_no: mooNo.trim(),
        subdistrict: subdistrict.trim(),
        district: district.trim(),
        province: province.trim(),
        head_name: headName.trim(),
        admin_username: adminUsername.trim(),
        admin_full_name: adminFullName.trim(),
        admin_password: adminPassword,
        cert_prefix: certPrefix.trim() || "CERT",
        first_zone_code: firstZoneCode.trim() || undefined,
        first_zone_name: firstZoneName.trim() || undefined,
      });
      swal.toastSuccess("ตั้งค่าระบบเริ่มต้นเรียบร้อยแล้ว");
      onComplete(user);
    } catch (err) {
      swal.alertError("ตั้งค่าระบบไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const steps = [
    { num: 1, title: "ข้อมูลหมู่บ้าน" },
    { num: 2, title: "บัญชีผู้ดูแลระบบ" },
    { num: 3, title: "เอกสารและคุ้มเริ่มต้น" },
  ] as const;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafc]">
      <TitleBar orgName="ตั้งค่าระบบครั้งแรก" />
      <main className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        <div className="w-full max-w-2xl rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex items-center gap-3.5">
            <AppLogo size={44} />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                ยินดีต้อนรับสู่ The Village
              </h1>
              <p className="text-xs text-slate-600">
                {mode === "choose"
                  ? "เลือกรูปแบบการเริ่มต้นใช้งานโปรแกรมสำหรับเครื่องนี้"
                  : mode === "cloud"
                    ? "เชื่อมต่อ Cloud Server เพื่อดึงการตั้งค่าหมู่บ้านและข้อมูลทั้งหมดอัตโนมัติ"
                    : isDesktop
                      ? "ตั้งค่าข้อมูลหมู่บ้านและสร้างบัญชีผู้ดูแลระบบสูงสุดก่อนเริ่มใช้งาน"
                      : "ตั้งค่าข้อมูลหมู่บ้านและสร้างบัญชีผู้ดูแลระบบสูงสุดบน Cloud Server"}
              </p>
            </div>
          </div>

          {mode === "choose" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode("cloud")}
                className="group flex flex-col items-start rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-5 text-left transition hover:border-blue-600 hover:bg-blue-50 focus:border-blue-600 focus:outline-none"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-700 text-white shadow-xs">
                  <Cloud className="h-5 w-5" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    เชื่อมต่อ Cloud Server
                  </span>
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                    แนะนำ
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  สำหรับเครื่องที่ต้องการเชื่อมกับ Server ที่มีข้อมูลอยู่แล้ว ดึงการตั้งค่าหมู่บ้าน รายชื่อคุ้ม บ้านเลขที่ และข้อมูลทั้งหมดมาใช้งานทันทีโดยไม่ต้องตั้งค่าใหม่
                </p>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 group-hover:translate-x-0.5 transition">
                  <span>เชื่อมต่อและดึงข้อมูล</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setMode("offline");
                }}
                className="group flex flex-col items-start rounded-2xl border-2 border-slate-200 bg-slate-50/50 p-5 text-left transition hover:border-slate-400 hover:bg-white focus:border-blue-600 focus:outline-none"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-700 text-white shadow-xs">
                  <HardDrive className="h-5 w-5" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  ใช้งานออฟไลน์ในเครื่อง (Offline)
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  สำหรับเครื่องเดี่ยวที่ยังไม่มี Cloud Server ตั้งค่าข้อมูลหมู่บ้านและสร้างบัญชีผู้ดูแลระบบใหม่ลงในฐานข้อมูล SQLite บนเครื่องนี้
                </p>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 group-hover:translate-x-0.5 transition">
                  <span>ตั้งค่าใหม่ในเครื่อง</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            </div>
          )}

          {mode === "cloud" && (
            <form onSubmit={handleCloudConnect} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <span>
                  ระบบจะยืนยันตัวตน ดึงข้อมูลตั้งค่าหมู่บ้านและข้อมูลทั้งหมดจาก Server ลงเครื่องนี้ และสร้างบัญชีออฟไลน์ด้วยรหัสผ่านเดียวกันให้ใช้งานต่อได้แม้เน็ตหลุด
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    URL ของ Cloud Server <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="url"
                    required
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://the-village.example.com"
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    รหัสสถานี <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={stationCode}
                    onChange={(e) => setStationCode(e.target.value.toUpperCase())}
                    placeholder="S1"
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ชื่อผู้ใช้บน Server <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={cloudUsername}
                    onChange={(e) => setCloudUsername(e.target.value)}
                    placeholder="เช่น admin"
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    รหัสผ่านบน Server <span className="text-red-600">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showCloudPassword ? "text" : "password"}
                      required
                      value={cloudPassword}
                      onChange={(e) => setCloudPassword(e.target.value)}
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-3 pr-10 text-sm focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowCloudPassword((v) => !v)}
                      aria-label={showCloudPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                      className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500 hover:text-slate-800"
                    >
                      {showCloudPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200/80 pt-4">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setMode("choose")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>ย้อนกลับ</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {saving ? <Spinner /> : <Cloud className="h-4 w-4" />}
                  <span>
                    {saving ? "กำลังเชื่อมต่อและดึงข้อมูล..." : "เชื่อมต่อและดึงข้อมูลจาก Server"}
                  </span>
                </button>
              </div>
            </form>
          )}

          {mode === "offline" && (
            <>
              {/* Stepper */}
              <div className="mb-6 grid grid-cols-3 gap-2">
                {steps.map((s) => {
                  const active = step === s.num;
                  const done = step > s.num;
                  return (
                    <div
                      key={s.num}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                        active
                          ? "border-blue-600 bg-blue-50 text-blue-800"
                          : done
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-slate-200 bg-slate-50 text-slate-500"
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <span className="font-mono-num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] shadow-2xs">
                          {s.num}
                        </span>
                      )}
                      <span className="truncate">{s.title}</span>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleNextStep} className="space-y-4">
                {step === 1 && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        ชื่อหมู่บ้าน <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={villageName}
                        onChange={(e) => setVillageName(e.target.value)}
                        placeholder="เช่น บ้านหนองนาคำ"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">หมู่ที่</label>
                      <input
                        type="text"
                        value={mooNo}
                        onChange={(e) => setMooNo(e.target.value)}
                        placeholder="เช่น 5"
                        className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">ตำบล</label>
                      <input
                        type="text"
                        value={subdistrict}
                        onChange={(e) => setSubdistrict(e.target.value)}
                        placeholder="เช่น ต.นาคำ"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">อำเภอ</label>
                      <input
                        type="text"
                        value={district}
                        onChange={(e) => setDistrict(e.target.value)}
                        placeholder="เช่น อ.เมือง"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">จังหวัด</label>
                      <input
                        type="text"
                        value={province}
                        onChange={(e) => setProvince(e.target.value)}
                        placeholder="เช่น จ.ขอนแก่น"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        ชื่อผู้ใหญ่บ้าน / ผู้ลงนามเอกสาร
                      </label>
                      <input
                        type="text"
                        value={headName}
                        onChange={(e) => setHeadName(e.target.value)}
                        placeholder="เช่น นายสมชาย ใจดี"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-4">
                    <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>
                        ระบบไม่มีรหัสผ่านตั้งต้น เพื่อความปลอดภัย กรุณากำหนดชื่อผู้ใช้และรหัสผ่านสำหรับผู้ดูแลระบบสูงสุดด้วยตนเอง
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          ชื่อผู้ใช้ (Username) <span className="text-red-600">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={adminUsername}
                          onChange={(e) => setAdminUsername(e.target.value)}
                          placeholder="เช่น admin"
                          className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          ชื่อ-นามสกุล <span className="text-red-600">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={adminFullName}
                          onChange={(e) => setAdminFullName(e.target.value)}
                          placeholder="เช่น ผู้ดูแลระบบหมู่บ้าน"
                          className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          รหัสผ่าน (อย่างน้อย 6 ตัวอักษร) <span className="text-red-600">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                          className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          ยืนยันรหัสผ่าน <span className="text-red-600">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          value={adminConfirm}
                          onChange={(e) => setAdminConfirm(e.target.value)}
                          className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {step === 3 && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        คำนำหน้าเลขที่หนังสือรับรอง
                      </label>
                      <input
                        type="text"
                        value={certPrefix}
                        onChange={(e) => setCertPrefix(e.target.value.toUpperCase())}
                        placeholder="CERT"
                        className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        รหัสคุ้มแรก (ไม่บังคับ)
                      </label>
                      <input
                        type="text"
                        value={firstZoneCode}
                        onChange={(e) => setFirstZoneCode(e.target.value.toUpperCase())}
                        placeholder="Z01"
                        className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        ชื่อคุ้มแรก (ไม่บังคับ)
                      </label>
                      <input
                        type="text"
                        value={firstZoneName}
                        onChange={(e) => setFirstZoneName(e.target.value)}
                        placeholder="คุ้มที่ 1"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-slate-200/80 pt-4">
                  {step > 1 || isDesktop ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        if (step === 1) setMode("choose");
                        else setStep((s) => (s === 3 ? 2 : 1));
                      }}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      <span>ย้อนกลับ</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    {saving && <Spinner />}
                    <span>{step < 3 ? "ถัดไป" : "เริ่มใช้งานระบบ"}</span>
                    {step < 3 && <ArrowRight className="h-4 w-4" />}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </main>
      <SyncStatusBar status={syncStatus} showSyncButton={false} />
    </div>
  );
}
