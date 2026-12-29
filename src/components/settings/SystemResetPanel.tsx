import { useState, type FormEvent } from "react";
import {
  CheckCircle2,
  CloudOff,
  DatabaseBackup,
  Eye,
  EyeOff,
  RotateCcw,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Spinner } from "../Loading";

interface SystemResetPanelProps {
  onResetComplete: () => void;
}

export function SystemResetPanel({ onResetComplete }: SystemResetPanelProps) {
  const [tier, setTier] = useState<"operational" | "factory">("operational");
  const [phrase, setPhrase] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  const phraseMatched = phrase.trim() === "RESET";
  const canSubmit = !saving && phraseMatched && adminPassword.length > 0;

  async function handleReset(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    const isFactory = tier === "factory";
    const ok = await swal.confirm({
      title: isFactory ? "ยืนยันรีเซ็ตระบบกลับเป็นค่าเริ่มต้น?" : "ยืนยันล้างข้อมูลการดำเนินงาน?",
      text: isFactory
        ? "ข้อมูลทั้งหมดรวมถึงบัญชีผู้ใช้และการตั้งค่าหมู่บ้านจะถูกล้าง และกลับสู่หน้า Setup Wizard (ระบบจะสร้าง Safety Snapshot ก่อนลบ)"
        : "ทะเบียนบ้าน ประชากร ประวัติย้าย หนังสือรับรอง มิเตอร์และบิลค่าน้ำจะถูกล้าง โดยยังเก็บบัญชีผู้ใช้และตั้งค่าระบบไว้ (ระบบจะสร้าง Safety Snapshot ก่อนลบ)",
      confirmText: isFactory ? "ยืนยันรีเซ็ตทั้งหมด" : "ยืนยันล้างข้อมูล",
      danger: true,
    });
    if (!ok) return;

    setSaving(true);
    try {
      await api.resetSystem({
        tier,
        confirmation_phrase: phrase.trim(),
        admin_password: adminPassword,
      });
      setPhrase("");
      setAdminPassword("");
      swal.alertSuccess(
        "ล้างข้อมูลระบบเรียบร้อยแล้ว",
        "ไฟล์สำรองก่อนล้างระบบถูกเก็บไว้ในโฟลเดอร์ backups"
      );
      window.dispatchEvent(new CustomEvent("the-village:funds-changed"));
      onResetComplete();
    } catch (err) {
      swal.alertError("ล้างข้อมูลไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleReset} className="space-y-6">
      {/* Header */}
      <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200/80">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900">
            ล้างข้อมูลระบบ (Local Force Reset)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            พื้นที่ดำเนินการที่มีความเสี่ยงสูง กรุณาตรวจสอบระดับการล้างข้อมูลและยืนยันตัวตนก่อนดำเนินการทุกครั้ง
          </p>
        </div>
      </div>

      {/* Safety Guarantees */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-xs text-emerald-900">
          <DatabaseBackup className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <div>
            <div className="font-bold">Safety Snapshot อัตโนมัติ</div>
            <div className="mt-0.5 text-[11px] text-emerald-800/90">
              สำรองฐานข้อมูลก่อนลบทุกครั้งในโฟลเดอร์ backups
            </div>
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-xs text-amber-900">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <div className="font-bold">เฉพาะเครื่องนี้เท่านั้น</div>
            <div className="mt-0.5 text-[11px] text-amber-800/90">
              ไม่ส่งคำสั่งลบไปยัง Cloud Server
            </div>
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-800">
          <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
          <div>
            <div className="font-bold">ตัด Online Sync อัตโนมัติ</div>
            <div className="mt-0.5 text-[11px] text-slate-600">
              ป้องกันการซิงก์ข้อมูลที่ถูกลบย้อนกลับโดยไม่ตั้งใจ
            </div>
          </div>
        </div>
      </div>

      {/* Step 1: Select Reset Tier (2 visual cards) */}
      <div className="space-y-3">
        <div className="text-xs font-bold tracking-wide text-slate-700">
          1. เลือกระดับการล้างข้อมูล
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Tier 1: Operational */}
          <button
            type="button"
            onClick={() => setTier("operational")}
            className={`flex flex-col rounded-2xl border p-4 text-left transition ${
              tier === "operational"
                ? "border-amber-500 bg-amber-50/40 ring-2 ring-amber-500/20"
                : "border-slate-200 bg-white hover:border-amber-300 hover:bg-slate-50/60"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  ระดับ 1 — ล้างข้อมูลการดำเนินงาน
                </span>
                <div className="mt-2 text-sm font-bold text-slate-900">
                  ล้างข้อมูลรายวันและเอกสาร
                </div>
              </div>
              <span
                className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  tier === "operational"
                    ? "border-amber-600 bg-amber-600 text-white"
                    : "border-slate-300 bg-white"
                }`}
              >
                {tier === "operational" && <span className="h-2 w-2 rounded-full bg-white" />}
              </span>
            </div>

            <div className="mt-3 space-y-2 border-t border-slate-200/70 pt-3 text-xs">
              <div className="flex items-start gap-2 text-red-700">
                <Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>ลบ:</strong> ทะเบียนบ้าน ประชากร ประวัติย้าย หนังสือรับรอง มิเตอร์-บิลค่าน้ำ สมาชิก-ยอดขายร้านค้า และสมาชิก-บัญชีเงินฝาก-สินเชื่อ-สมุดรายวันกองทุน
                </span>
              </div>
              <div className="flex items-start gap-2 text-emerald-700">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>เก็บไว้:</strong> ข้อมูลคุ้ม/โซน อัตราค่าน้ำ โครงสร้างกองทุนและผลิตภัณฑ์ สินค้าร้านค้า (รีเซ็ตสต็อกเป็น 0) บัญชีผู้ใช้ สิทธิ์ และการตั้งค่าหมู่บ้าน
                </span>
              </div>
            </div>
          </button>

          {/* Tier 2: Factory */}
          <button
            type="button"
            onClick={() => setTier("factory")}
            className={`flex flex-col rounded-2xl border p-4 text-left transition ${
              tier === "factory"
                ? "border-red-600 bg-red-50/40 ring-2 ring-red-600/20"
                : "border-slate-200 bg-white hover:border-red-300 hover:bg-slate-50/60"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-800">
                  ระดับ 2 — รีเซ็ตโรงงาน (ความเสี่ยงสูง)
                </span>
                <div className="mt-2 text-sm font-bold text-slate-900">
                  ล้างข้อมูลทั้งหมดกลับเป็นค่าเริ่มต้น
                </div>
              </div>
              <span
                className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  tier === "factory"
                    ? "border-red-600 bg-red-600 text-white"
                    : "border-slate-300 bg-white"
                }`}
              >
                {tier === "factory" && <span className="h-2 w-2 rounded-full bg-white" />}
              </span>
            </div>

            <div className="mt-3 space-y-2 border-t border-slate-200/70 pt-3 text-xs">
              <div className="flex items-start gap-2 text-red-700">
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>ลบทั้งหมด:</strong> ข้อมูลการดำเนินงาน บัญชีผู้ใช้ สิทธิ์ การตั้งค่าหมู่บ้าน และข้อมูลหลักทั้งหมด
                </span>
              </div>
              <div className="flex items-start gap-2 text-slate-600">
                <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>หลังรีเซ็ต ระบบจะกลับเข้าสู่หน้า Setup Wizard เพื่อตั้งค่าเริ่มต้นใหม่</span>
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Step 2: Double Verification */}
      <div className="space-y-4 rounded-2xl border border-red-200/80 bg-red-50/30 p-5">
        <div className="text-xs font-bold tracking-wide text-red-900">
          2. ยืนยันความปลอดภัย 2 ขั้นตอน
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>
                พิมพ์คำว่า <span className="font-mono-num font-bold text-red-700">RESET</span> เพื่อยืนยัน
              </span>
              {phrase.length > 0 && (
                <span
                  className={`text-[11px] font-bold ${
                    phraseMatched ? "text-emerald-700" : "text-red-600"
                  }`}
                >
                  {phraseMatched ? "✓ ตรงกัน" : "ยังไม่ตรง"}
                </span>
              )}
            </label>
            <input
              type="text"
              required
              autoComplete="off"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="RESET"
              className={`font-mono-num h-10 w-full rounded-xl border bg-white px-3 text-sm font-semibold tracking-wider focus:outline-none ${
                phraseMatched
                  ? "border-emerald-500 ring-1 ring-emerald-500/30"
                  : "border-slate-300 focus:border-red-600"
              }`}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              รหัสผ่านผู้ดูแลระบบของคุณ *
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                required
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านเพื่อยืนยันตัวตน"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 pr-10 text-sm focus:border-red-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-red-200/70 pt-4">
          <div className="text-xs text-slate-700">
            ระดับที่เลือก:{" "}
            <strong className={tier === "factory" ? "text-red-700" : "text-amber-800"}>
              {tier === "factory"
                ? "ระดับ 2 — รีเซ็ตโรงงานทั้งหมด"
                : "ระดับ 1 — ล้างข้อมูลการดำเนินงาน"}
            </strong>
          </div>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-bold text-white shadow-xs transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Spinner /> : <Trash2 className="h-4 w-4" />}
            <span>
              {saving
                ? "กำลังล้างข้อมูล..."
                : tier === "factory"
                  ? "ยืนยันรีเซ็ตระบบทั้งหมด"
                  : "ยืนยันล้างข้อมูลการดำเนินงาน"}
            </span>
          </button>
        </div>
      </div>
    </form>
  );
}
