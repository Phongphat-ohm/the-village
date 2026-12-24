import { useState, type FormEvent } from "react";
import { KeyRound, LogOut } from "lucide-react";
import type { PublicSyncStatus, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage } from "../lib/format";
import { swal } from "../lib/swal";
import { Spinner } from "../components/Loading";
import { TitleBar } from "../components/TitleBar";
import { SyncStatusBar } from "../components/SyncStatusBar";

interface ForceChangePasswordPageProps {
  user: SessionUser;
  orgName: string;
  syncStatus: PublicSyncStatus | null;
  onUpdated: (user: SessionUser) => void;
  onLogout: () => void;
}

export function ForceChangePasswordPage({
  user,
  orgName,
  syncStatus,
  onUpdated,
  onLogout,
}: ForceChangePasswordPageProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (newPassword.length < 6) {
      swal.toastError("รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร");
      return;
    }
    if (newPassword !== confirmPassword) {
      swal.toastError("รหัสผ่านยืนยันไม่ตรงกัน");
      return;
    }
    setSaving(true);
    try {
      const updated = await api.changePassword(currentPassword, newPassword);
      swal.toastSuccess("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว");
      onUpdated(updated);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafc]">
      <TitleBar orgName={orgName} user={user} />
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">กรุณาเปลี่ยนรหัสผ่าน</h1>
              <p className="text-xs text-slate-600">
                บัญชีของคุณต้องตั้งรหัสผ่านใหม่ก่อนเข้าใช้งานระบบ
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                รหัสผ่านชั่วคราว / เดิม
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)
              </label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                ยืนยันรหัสผ่านใหม่
              </label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>ออกจากระบบ</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {saving && <Spinner />}
                <span>บันทึกรหัสผ่านใหม่</span>
              </button>
            </div>
          </form>
        </div>
      </main>
      <SyncStatusBar status={syncStatus} showSyncButton={false} />
    </div>
  );
}
