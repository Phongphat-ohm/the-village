import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Cloud, CloudOff, RefreshCw } from "lucide-react";
import type { SyncConfigDto, SyncConflictDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage, formatThaiDateTime } from "../../lib/format";
import { swal } from "../../lib/swal";
import { DataTable, type ColumnDef } from "../DataTable";
import { Spinner } from "../Loading";

interface SyncSettingsPanelProps {
  onStatusChanged: () => void;
}

export function SyncSettingsPanel({ onStatusChanged }: SyncSettingsPanelProps) {
  const [config, setConfig] = useState<SyncConfigDto | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflictDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [serverUrl, setServerUrl] = useState("http://127.0.0.1:8080");
  const [stationCode, setStationCode] = useState("S1");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, conf] = await Promise.all([api.getSyncConfig(), api.listSyncConflicts()]);
      setConfig(cfg);
      setConflicts(conf);
      if (cfg.server_url) setServerUrl(cfg.server_url);
      if (cfg.station_code) setStationCode(cfg.station_code);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleConnect(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const next = await api.configureOnlineSync({
        server_url: serverUrl.trim(),
        station_code: stationCode.trim().toUpperCase(),
        username: username.trim(),
        password,
      });
      setConfig(next);
      setPassword("");
      swal.toastSuccess("เชื่อมต่อ Cloud Sync Server เรียบร้อยแล้ว");
      onStatusChanged();
    } catch (err) {
      swal.alertError("เชื่อมต่อ Cloud Sync ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    const ok = await swal.confirm({
      title: "ตัดการเชื่อมต่อ Cloud Sync?",
      text: "เครื่องนี้จะสลับกลับไปทำงานแบบออฟไลน์ล้วน (ข้อมูลในเครื่องยังคงอยู่ครบ)",
      confirmText: "ตัดการเชื่อมต่อ",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      const next = await api.disconnectOnlineSync();
      setConfig(next);
      swal.toastSuccess("สลับกลับเป็นโหมดออฟไลน์แล้ว");
      onStatusChanged();
    } catch (err) {
      swal.alertError("ดำเนินการไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    try {
      await api.triggerSyncNow();
      swal.toastInfo("กำลังซิงค์ข้อมูลกับ Cloud Server...");
      setTimeout(() => {
        loadData();
        onStatusChanged();
      }, 1200);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    }
  }

  async function handleResolve(id: number, resolution: "resolved_local" | "resolved_remote") {
    try {
      await api.resolveSyncConflict(id, resolution);
      swal.toastSuccess("บันทึกการแก้ข้อขัดแย้งเรียบร้อยแล้ว");
      loadData();
      onStatusChanged();
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    }
  }

  const conflictCols: ColumnDef<SyncConflictDto>[] = [
    {
      key: "created_at",
      header: "วัน-เวลา",
      className: "font-mono-num text-xs whitespace-nowrap",
      render: (c) => formatThaiDateTime(c.created_at),
    },
    {
      key: "entity_type",
      header: "ตาราง",
      className: "font-mono-num text-xs font-semibold",
      render: (c) => c.entity_type,
    },
    { key: "reason", header: "สาเหตุ", render: (c) => <span className="text-xs text-red-700">{c.reason}</span> },
    {
      key: "status",
      header: "สถานะ",
      align: "center",
      render: (c) =>
        c.status === "open" ? (
          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
            รอตัดสินใจ
          </span>
        ) : (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
            แก้ไขแล้ว
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (c) =>
        c.status === "open" ? (
          <div className="inline-flex gap-1.5">
            <button
              type="button"
              onClick={() => handleResolve(c.id, "resolved_local")}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              ใช้ค่าเครื่องนี้
            </button>
            <button
              type="button"
              onClick={() => handleResolve(c.id, "resolved_remote")}
              className="rounded-lg bg-blue-700 px-2 py-1 text-xs font-semibold text-white hover:bg-blue-800"
            >
              ใช้ค่าจาก Cloud
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">-</span>
        ),
    },
  ];

  const isOnline = config?.mode === "online";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">การเชื่อมต่อ Cloud Sync (Multi-Station)</h2>
          <p className="text-xs text-slate-600">
            ซิงค์ข้อมูลทะเบียนบ้าน ประชากร และหนังสือรับรองระหว่างเครื่องหน้างานกับ Cloud Server อัตโนมัติ
          </p>
        </div>
        {isOnline && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSyncNow}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>ซิงค์เดี๋ยวนี้</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleDisconnect}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              <CloudOff className="h-3.5 w-3.5" />
              <span>ตัดการเชื่อมต่อ</span>
            </button>
          </div>
        )}
      </div>

      {/* Status Summary */}
      {config && (
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-4">
          <div>
            <div className="text-slate-500">สถานะโหมด</div>
            <div className="mt-1 flex items-center gap-1.5 font-bold">
              {isOnline ? (
                <>
                  <Cloud className="h-4 w-4 text-emerald-600" />
                  <span className="text-emerald-700">ออนไลน์ ({config.station_code})</span>
                </>
              ) : (
                <>
                  <CloudOff className="h-4 w-4 text-slate-500" />
                  <span className="text-slate-700">ออฟไลน์ล้วน</span>
                </>
              )}
            </div>
          </div>
          <div>
            <div className="text-slate-500">รายการค้างส่ง (Outbox)</div>
            <div className="font-mono-num mt-1 text-sm font-bold text-slate-900">
              {config.pending_count} รายการ
            </div>
          </div>
          <div>
            <div className="text-slate-500">Cursor ล่าสุด</div>
            <div className="font-mono-num mt-1 text-sm font-bold text-slate-900">
              #{config.last_cursor}
            </div>
          </div>
          <div>
            <div className="text-slate-500">ซิงค์ล่าสุด</div>
            <div className="font-mono-num mt-1 font-semibold text-slate-800">
              {config.last_sync_at ? formatThaiDateTime(config.last_sync_at) : "-"}
            </div>
          </div>
        </div>
      )}

      {/* Connect Form */}
      {!isOnline && (
        <form onSubmit={handleConnect} className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              URL ของ Cloud Server <span className="text-red-600">*</span>
            </label>
            <input
              type="url"
              required
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://127.0.0.1:8080 หรือ https://village.example.com"
              className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              รหัสสถานีเครื่องนี้ (Station Code)
            </label>
            <input
              type="text"
              required
              value={stationCode}
              onChange={(e) => setStationCode(e.target.value.toUpperCase())}
              placeholder="S1"
              className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ชื่อผู้ใช้บน Cloud Server
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              รหัสผ่านบน Cloud Server
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex justify-end sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {saving && <Spinner />}
              <span>เชื่อมต่อและเริ่มซิงค์ข้อมูล</span>
            </button>
          </div>
        </form>
      )}

      {/* Conflict Queue */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900">คิวข้อขัดแย้งการซิงค์ (Sync Conflicts)</h3>
        <DataTable
          data={conflicts}
          columns={conflictCols}
          rowKey={(c) => c.id}
          loading={loading}
          searchable={false}
          emptyText="ไม่มีข้อขัดแย้งการซิงค์ข้อมูล"
        />
      </div>
    </div>
  );
}
