import { AlertTriangle, Cloud, CloudOff, RefreshCw } from "lucide-react";
import type { PublicSyncStatus } from "../types/models";
import { useCapabilities } from "../lib/transport/runtime";
import { formatTimeOnly } from "../lib/format";
import { resolveVersionInfo } from "../lib/version";

interface SyncStatusBarProps {
  status: PublicSyncStatus | null;
  appVersion?: string;
  showSyncButton?: boolean;
  canOpenSettings?: boolean;
  syncing?: boolean;
  onSyncNow?: () => void;
  onOpenSyncSettings?: () => void;
  onOpenConflicts?: () => void;
}

export function SyncStatusBar({
  status,
  appVersion,
  showSyncButton = true,
  canOpenSettings = false,
  syncing = false,
  onSyncNow,
  onOpenSyncSettings,
  onOpenConflicts,
}: SyncStatusBarProps) {
  const caps = useCapabilities();
  if (!caps.isDesktop) return null;
  const versionInfo = resolveVersionInfo(appVersion, true);

  const mode = status?.mode ?? "offline";
  const state = syncing ? "syncing" : (status?.state ?? "offline");
  const pendingCount = status?.pending_count ?? 0;
  const conflictCount = status?.conflict_count ?? 0;

  const stateMeta =
    state === "online"
      ? { dot: "bg-emerald-600", label: "ออนไลน์ (Cloud Sync พร้อมใช้งาน)", Icon: Cloud }
      : state === "syncing"
        ? { dot: "bg-amber-500 animate-pulse", label: "กำลังซิงค์ข้อมูล...", Icon: Cloud }
        : state === "error"
          ? { dot: "bg-red-600", label: "ขาดการเชื่อมต่อ Cloud", Icon: CloudOff }
          : { dot: "bg-slate-500", label: "โหมดออฟไลน์ (SQLite พร้อมใช้งาน)", Icon: CloudOff };

  const StatusIcon = stateMeta.Icon;

  return (
    <footer
      role="status"
      aria-live="polite"
      className="flex h-8 shrink-0 select-none items-center justify-between border-t border-slate-200/90 bg-[#f1f5f9] px-4 text-xs text-slate-700"
    >
      {/* Left Cluster */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          disabled={!canOpenSettings || !onOpenSyncSettings}
          onClick={onOpenSyncSettings}
          className={`inline-flex items-center gap-1.5 font-medium ${
            canOpenSettings && onOpenSyncSettings
              ? "cursor-pointer hover:text-blue-700"
              : "cursor-default"
          }`}
        >
          <StatusIcon className="h-3.5 w-3.5 text-slate-500" />
          <span className={`h-2 w-2 rounded-full ${stateMeta.dot}`} aria-hidden="true" />
          <span>{stateMeta.label}</span>
        </button>

        {mode === "online" && status?.station_code && (
          <span className="font-mono-num rounded border border-slate-300/80 bg-white/80 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
            สถานี {status.station_code}
          </span>
        )}

        {pendingCount > 0 && (
          <span className="font-mono-num rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
            ค้างส่ง {pendingCount} รายการ
          </span>
        )}

        {conflictCount > 0 && (
          <button
            type="button"
            onClick={onOpenConflicts}
            className="font-mono-num inline-flex items-center gap-1 rounded border border-red-300 bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800 hover:bg-red-200/80"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>พบข้อขัดแย้ง {conflictCount} รายการ</span>
          </button>
        )}

        {state === "error" && status?.last_error && (
          <span
            title={status.last_error}
            className="hidden max-w-[320px] truncate text-[11px] text-red-700 md:inline"
          >
            {status.last_error}
          </span>
        )}
      </div>

      {/* Right Cluster */}
      <div className="flex items-center gap-2.5">
        {status?.last_sync_at && (
          <span className="font-mono-num hidden text-[11px] text-slate-600 sm:inline">
            ซิงค์ล่าสุด: {formatTimeOnly(status.last_sync_at)}
          </span>
        )}

        {showSyncButton && mode === "online" && onSyncNow && (
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncNow}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
            <span>ซิงค์เดี๋ยวนี้</span>
          </button>
        )}

        {showSyncButton && mode === "offline" && canOpenSettings && onOpenSyncSettings && (
          <button
            type="button"
            onClick={onOpenSyncSettings}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <span>ตั้งค่า Online Sync</span>
          </button>
        )}

        <span
          title={versionInfo.tooltip}
          className="font-mono-num rounded border border-slate-300/70 bg-white/75 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
        >
          {versionInfo.label}
        </span>
      </div>
    </footer>
  );
}
