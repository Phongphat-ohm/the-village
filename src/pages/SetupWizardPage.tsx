import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import type { PublicSyncStatus, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage } from "../lib/format";
import { swal } from "../lib/swal";
import { AppLogo } from "../components/AppLogo";
import { Spinner } from "../components/Loading";
import { TitleBar } from "../components/TitleBar";
import { SyncStatusBar } from "../components/SyncStatusBar";

interface SetupWizardPageProps {
  syncStatus: PublicSyncStatus | null;
  onComplete: (user: SessionUser) => void;
}

export function SetupWizardPage({ syncStatus, onComplete }: SetupWizardPageProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);

  // Step 1: Village Profile
  const [villageName, setVillageName] = useState("");
  const [mooNo, setMooNo] = useState("");
  const [subdistrict, setSubdistrict] = useState("");
  const [district, setDistrict] = useState("");
  const [province, setProvince] = useState("");
  const [headName, setHeadName] = useState("");

  // Step 2: Super Admin Account
  const [adminUsername, setAdminUsername] = useState("");
  const [adminFullName, setAdminFullName] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminConfirm, setAdminConfirm] = useState("");

  // Step 3: Defaults & First Zone
  const [certPrefix, setCertPrefix] = useState("CERT");
  const [firstZoneCode, setFirstZoneCode] = useState("Z01");
  const [firstZoneName, setFirstZoneName] = useState("คุ้มที่ 1");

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
                ตั้งค่าข้อมูลหมู่บ้านและสร้างบัญชีผู้ดูแลระบบสูงสุดก่อนเริ่มใช้งาน
              </p>
            </div>
          </div>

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
              {step > 1 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>ย้อนกลับ</span>
                </button>
              ) : (
                <div />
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
        </div>
      </main>
      <SyncStatusBar status={syncStatus} showSyncButton={false} />
    </div>
  );
}
