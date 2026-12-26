import { useCallback, useEffect, useState, type FormEvent } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Cloud,
  DatabaseBackup,
  FileClock,
  HardDriveUpload,
  KeyRound,
  Save,
  Settings2,
  ShieldAlert,
  Store,
} from "lucide-react";
import type {
  AuditLogDto,
  BackupFileDto,
  ErrorLogDto,
  SessionUser,
  VillageSettings,
} from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatBytes, formatThaiDateTime } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { Spinner } from "../components/Loading";
import { SyncSettingsPanel } from "../components/settings/SyncSettingsPanel";
import { ShopSettingsPanel } from "../components/shop/ShopSettingsPanel";

type SettingsSection = "general" | "shop" | "password" | "sync" | "audit" | "errors" | "backup" | "reset";

interface SettingsPageProps {
  user: SessionUser;
  onSettingsUpdated: () => void;
}

export function SettingsPage({ user, onSettingsUpdated }: SettingsPageProps) {
  const caps = useCapabilities();
  const canGeneral = hasPermission(user, "settings.general");
  const canShop = hasPermission(user, "shop.settings");
  const canSync = caps.canManageSync && hasPermission(user, "settings.sync");
  const canAudit = hasPermission(user, "settings.audit");
  const canErrors = caps.isDesktop && canAudit;
  const canBackup = caps.canBackupRestore && hasPermission(user, "settings.backup");
  const canReset = caps.isDesktop && hasPermission(user, "settings.reset");

  const [section, setSection] = useState<SettingsSection>(canGeneral ? "general" : "password");
  const [settings, setSettings] = useState<VillageSettings | null>(null);
  const [saving, setSaving] = useState(false);

  // Password form
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  // Logs & Backups
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLogDto[]>([]);
  const [backups, setBackups] = useState<BackupFileDto[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Reset form
  const [resetTier, setResetTier] = useState<"operational" | "factory">("operational");
  const [resetPhrase, setResetPhrase] = useState("");
  const [resetAdminPw, setResetAdminPw] = useState("");

  const loadSectionData = useCallback(async () => {
    setLoadingList(true);
    try {
      if (section === "general" && canGeneral) {
        setSettings(await api.getSettings());
      } else if (section === "audit" && canAudit) {
        setAuditLogs(await api.listAuditLogs());
      } else if (section === "errors" && canErrors) {
        setErrorLogs(await api.listErrorLogs());
      } else if (section === "backup" && canBackup) {
        setBackups(await api.listBackups());
      }
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoadingList(false);
    }
  }, [section, canGeneral, canAudit, canErrors, canBackup]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData]);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings || saving || !caps.canWrite) return;
    setSaving(true);
    try {
      const updated = await api.updateSettings(settings);
      setSettings(updated);
      swal.toastSuccess("บันทึกข้อมูลหมู่บ้านและผู้ลงนามเรียบร้อยแล้ว");
      onSettingsUpdated();
    } catch (err) {
      swal.alertError("บันทึกไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (newPw.length < 6) {
      swal.toastError("รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร");
      return;
    }
    if (newPw !== confirmPw) {
      swal.toastError("รหัสผ่านยืนยันไม่ตรงกัน");
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(curPw, newPw);
      setCurPw("");
      setNewPw("");
      setConfirmPw("");
      swal.toastSuccess("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว");
    } catch (err) {
      swal.alertError("เปลี่ยนรหัสผ่านไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateBackup() {
    if (saving) return;
    setSaving(true);
    try {
      const file = await api.createBackup();
      swal.toastSuccess(`สำรองฐานข้อมูลเรียบร้อย: ${file.filename}`);
      loadSectionData();
    } catch (err) {
      swal.alertError("สำรองข้อมูลไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRestoreFromPicker(path?: string) {
    let targetPath = path;
    if (!targetPath) {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "SQLite Database", extensions: ["db"] }],
      });
      if (!picked || typeof picked !== "string") return;
      targetPath = picked;
    }
    const ok = await swal.confirm({
      title: "ยืนยันการกู้คืนฐานข้อมูล?",
      text: "ระบบจะสร้างไฟล์ Safety Snapshot ของข้อมูลปัจจุบันให้อัตโนมัติก่อนกู้คืน",
      confirmText: "กู้คืนฐานข้อมูล",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.restoreBackup(targetPath);
      swal.alertSuccess("กู้คืนฐานข้อมูลเรียบร้อยแล้ว", "ข้อมูลและตารางทั้งหมดได้รับการอัปเดตแล้ว");
      onSettingsUpdated();
      loadSectionData();
    } catch (err) {
      swal.alertError("กู้คืนไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const ok = await swal.confirm({
      title: "ยืนยันการล้างข้อมูลระบบ?",
      text: "ระบบจะสร้างไฟล์ Safety Snapshot ให้อัตโนมัติก่อนล้างข้อมูล",
      confirmText: "ยืนยันล้างข้อมูล",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.resetSystem({
        tier: resetTier,
        confirmation_phrase: resetPhrase.trim(),
        admin_password: resetAdminPw,
      });
      setResetPhrase("");
      setResetAdminPw("");
      swal.alertSuccess("ล้างข้อมูลระบบเรียบร้อยแล้ว", "ไฟล์สำรองก่อนล้างระบบถูกเก็บไว้ในโฟลเดอร์ backups");
      onSettingsUpdated();
    } catch (err) {
      swal.alertError("ล้างข้อมูลไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const auditCols: ColumnDef<AuditLogDto>[] = [
    {
      key: "created_at",
      header: "วัน-เวลา",
      className: "font-mono-num text-xs whitespace-nowrap",
      render: (a) => formatThaiDateTime(a.created_at),
    },
    { key: "username", header: "ผู้ดำเนินการ", className: "font-semibold text-xs", render: (a) => a.username },
    {
      key: "action",
      header: "การกระทำ",
      render: (a) => (
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono-num text-xs font-semibold text-slate-700">
          {a.action}
        </span>
      ),
    },
    {
      key: "entity",
      header: "ข้อมูลอ้างอิง",
      className: "font-mono-num text-xs",
      render: (a) => `${a.entity_type} #${a.entity_id}`,
    },
    {
      key: "after_json",
      header: "รายละเอียด",
      render: (a) => (
        <span className="block max-w-xs truncate font-mono-num text-[11px] text-slate-600">
          {a.after_json || a.before_json || "-"}
        </span>
      ),
    },
  ];

  const errorCols: ColumnDef<ErrorLogDto>[] = [
    {
      key: "created_at",
      header: "วัน-เวลา",
      className: "font-mono-num text-xs whitespace-nowrap",
      render: (e) => formatThaiDateTime(e.created_at),
    },
    { key: "operation", header: "คำสั่ง", className: "font-mono-num text-xs font-semibold", render: (e) => e.operation },
    { key: "username", header: "ผู้ใช้", className: "text-xs", render: (e) => e.username },
    { key: "message", header: "ข้อความผิดพลาด", render: (e) => <span className="text-xs text-red-700">{e.message}</span> },
  ];

  const backupCols: ColumnDef<BackupFileDto>[] = [
    { key: "filename", header: "ชื่อไฟล์สำรอง", className: "font-mono-num text-xs font-semibold", render: (b) => b.filename },
    {
      key: "size_bytes",
      header: "ขนาด",
      align: "right",
      className: "font-mono-num text-xs",
      render: (b) => formatBytes(b.size_bytes),
    },
    {
      key: "modified_at",
      header: "วันที่สร้าง",
      className: "font-mono-num text-xs whitespace-nowrap",
      render: (b) => formatThaiDateTime(b.modified_at),
    },
    {
      key: "actions",
      header: "กู้คืน",
      align: "right",
      render: (b) => (
        <button
          type="button"
          onClick={() => handleRestoreFromPicker(b.path)}
          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
        >
          กู้คืนไฟล์นี้
        </button>
      ),
    },
  ];

  const navItems: { id: SettingsSection; label: string; show: boolean; danger?: boolean; Icon: typeof Settings2 }[] = [
    { id: "general", label: "ข้อมูลหมู่บ้านและผู้ลงนาม", show: canGeneral, Icon: Settings2 },
    { id: "shop", label: "ร้านค้าหมู่บ้าน & เครื่องพิมพ์ 58/80mm", show: canShop, Icon: Store },
    { id: "password", label: "เปลี่ยนรหัสผ่านของฉัน", show: true, Icon: KeyRound },
    { id: "sync", label: "Cloud Sync และข้อขัดแย้ง", show: canSync, Icon: Cloud },
    { id: "audit", label: "ประวัติการใช้งาน (Audit Log)", show: canAudit, Icon: FileClock },
    { id: "errors", label: "บันทึกข้อผิดพลาด (Error Log)", show: canErrors, Icon: AlertTriangle },
    { id: "backup", label: "สำรองและกู้คืนฐานข้อมูล", show: canBackup, Icon: DatabaseBackup },
    { id: "reset", label: "ล้างข้อมูลระบบ (Reset)", show: canReset, danger: true, Icon: ShieldAlert },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">ตั้งค่าระบบและบำรุงรักษา</h1>
        <p className="text-xs text-slate-600">
          จัดการข้อมูลหมู่บ้าน ผู้ลงนามเอกสาร ประวัติตรวจสอบ และสำรอง/กู้คืนฐานข้อมูล SQLite
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Vertical Nav */}
        <aside className="space-y-1 rounded-2xl border border-slate-200/90 bg-white p-2.5 shadow-xs lg:col-span-3 lg:self-start">
          {navItems
            .filter((i) => i.show)
            .map((item) => {
              const Icon = item.Icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                    active
                      ? item.danger
                        ? "bg-red-600 text-white"
                        : "bg-blue-700 text-white"
                      : item.danger
                        ? "text-red-700 hover:bg-red-50"
                        : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
        </aside>

        {/* Right Panel */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-9">
          {section === "general" && settings && (
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">ข้อมูลหมู่บ้านและผู้ลงนามเอกสาร</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อหมู่บ้าน</label>
                  <input
                    type="text"
                    required
                    value={settings.village_name}
                    onChange={(e) => setSettings({ ...settings, village_name: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">หมู่ที่</label>
                  <input
                    type="text"
                    value={settings.moo_no}
                    onChange={(e) => setSettings({ ...settings, moo_no: e.target.value })}
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">ตำบล</label>
                  <input
                    type="text"
                    value={settings.subdistrict}
                    onChange={(e) => setSettings({ ...settings, subdistrict: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">อำเภอ</label>
                  <input
                    type="text"
                    value={settings.district}
                    onChange={(e) => setSettings({ ...settings, district: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">จังหวัด</label>
                  <input
                    type="text"
                    value={settings.province}
                    onChange={(e) => setSettings({ ...settings, province: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ชื่อผู้ใหญ่บ้าน / ผู้ลงนาม
                  </label>
                  <input
                    type="text"
                    value={settings.head_name}
                    onChange={(e) => setSettings({ ...settings, head_name: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">ตำแหน่งผู้ลงนาม</label>
                  <input
                    type="text"
                    value={settings.head_title}
                    onChange={(e) => setSettings({ ...settings, head_title: e.target.value })}
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    คำนำหน้าเลขหนังสือรับรอง
                  </label>
                  <input
                    type="text"
                    value={settings.cert_prefix}
                    onChange={(e) =>
                      setSettings({ ...settings, cert_prefix: e.target.value.toUpperCase() })
                    }
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    รหัสพร้อมเพย์ (PromptPay ID) รับค่าน้ำ
                  </label>
                  <input
                    type="text"
                    value={settings.promptpay_id ?? ""}
                    onChange={(e) =>
                      setSettings({ ...settings, promptpay_id: e.target.value })
                    }
                    placeholder="เบอร์ 10 หลัก / เลข 13 หลัก / e-Wallet 15 หลัก"
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ชื่อบัญชีพร้อมเพย์ (แสดงใต้ QR)
                  </label>
                  <input
                    type="text"
                    value={settings.promptpay_account_name ?? ""}
                    onChange={(e) =>
                      setSettings({ ...settings, promptpay_account_name: e.target.value })
                    }
                    placeholder="เช่น กองทุนประปาหมู่บ้านบ้านตัวอย่าง"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
              {caps.canWrite && (
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    {saving ? <Spinner /> : <Save className="h-4 w-4" />}
                    <span>บันทึกการตั้งค่า</span>
                  </button>
                </div>
              )}
            </form>
          )}

          {section === "password" && (
            <form onSubmit={handleChangePassword} className="max-w-md space-y-4">
              <h2 className="text-base font-bold text-slate-900">เปลี่ยนรหัสผ่านของฉัน</h2>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสผ่านเดิม</label>
                <input
                  type="password"
                  required
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)
                </label>
                <input
                  type="password"
                  required
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">ยืนยันรหัสผ่านใหม่</label>
                <input
                  type="password"
                  required
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {saving && <Spinner />}
                <span>บันทึกรหัสผ่านใหม่</span>
              </button>
            </form>
          )}

          {section === "sync" && canSync && (
            <SyncSettingsPanel onStatusChanged={onSettingsUpdated} />
          )}

          {section === "audit" && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">ประวัติการเปลี่ยนแปลงข้อมูล (Audit Log)</h2>
              <DataTable
                data={auditLogs}
                columns={auditCols}
                rowKey={(a) => a.id}
                loading={loadingList}
                searchPlaceholder="ค้นหาผู้ดำเนินการ, การกระทำ..."
                emptyText="ยังไม่มีประวัติการเปลี่ยนแปลง"
              />
            </div>
          )}

          {section === "errors" && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">บันทึกข้อผิดพลาดระบบ (Error Log)</h2>
              <DataTable
                data={errorLogs}
                columns={errorCols}
                rowKey={(e) => e.id}
                loading={loadingList}
                searchPlaceholder="ค้นหาคำสั่งหรือข้อความผิดพลาด..."
                emptyText="ไม่พบบันทึกข้อผิดพลาด"
              />
            </div>
          )}

          {section === "backup" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">สำรองและกู้คืนฐานข้อมูล (SQLite Online Backup)</h2>
                  <p className="text-xs text-slate-600">
                    ระบบสำรองข้อมูลอัตโนมัติวันละ 1 ครั้ง และสร้าง Safety Snapshot ก่อนกู้คืนทุกครั้ง
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleCreateBackup}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <DatabaseBackup className="h-3.5 w-3.5" />
                    <span>สำรองเดี๋ยวนี้</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleRestoreFromPicker()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <HardDriveUpload className="h-3.5 w-3.5" />
                    <span>เลือกไฟล์ .db กู้คืน</span>
                  </button>
                </div>
              </div>
              <DataTable
                data={backups}
                columns={backupCols}
                rowKey={(b) => b.filename}
                loading={loadingList}
                searchable={false}
                emptyText="ยังไม่มีไฟล์สำรองข้อมูล"
              />
            </div>
          )}

          {section === "shop" && canShop && <ShopSettingsPanel />}

          {section === "reset" && (
            <form onSubmit={handleReset} className="max-w-lg space-y-4">
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                <div className="font-bold">คำเตือน: ล้างข้อมูลบนเครื่องนี้เท่านั้น (Local Force Reset)</div>
                <p className="mt-1">
                  ล้างข้อมูลบนเครื่องนี้เท่านั้นและตัดการเชื่อมต่อ Online Sync อัตโนมัติ (ไม่ส่งคำสั่งลบไปยัง Cloud Server) พร้อมสร้างไฟล์ Safety Snapshot ก่อนลบทุกครั้ง
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">ระดับการล้างข้อมูล</label>
                <select
                  value={resetTier}
                  onChange={(e) => setResetTier(e.target.value as "operational" | "factory")}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-red-600 focus:outline-none"
                >
                  <option value="operational">
                    ระดับ 1: ล้างข้อมูลทะเบียนบ้าน ประชากร ประวัติย้าย หนังสือรับรอง มิเตอร์และบิลค่าน้ำ (เก็บคุ้ม อัตราค่าน้ำ และผู้ใช้ไว้)
                  </option>
                  <option value="factory">
                    ระดับ 2: ล้างข้อมูลทั้งหมดกลับเป็นค่าเริ่มต้น (รวมบัญชีผู้ใช้และการตั้งค่าหมู่บ้าน — กลับสู่หน้า Setup Wizard)
                  </option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  พิมพ์คำว่า <span className="font-mono-num font-bold text-red-700">RESET</span> เพื่อยืนยัน
                </label>
                <input
                  type="text"
                  required
                  value={resetPhrase}
                  onChange={(e) => setResetPhrase(e.target.value)}
                  placeholder="RESET"
                  className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-red-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  ยืนยันรหัสผ่านผู้ดูแลระบบของคุณ
                </label>
                <input
                  type="password"
                  required
                  value={resetAdminPw}
                  onChange={(e) => setResetAdminPw(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-red-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={saving || resetPhrase.trim() !== "RESET"}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {saving && <Spinner />}
                <span>ล้างข้อมูลระบบ</span>
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
