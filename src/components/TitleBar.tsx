import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Maximize2, Minimize2, Minus, Plus, X } from "lucide-react";
import type { SessionUser } from "../types/models";
import { isTauriRuntime } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { AppLogo } from "./AppLogo";

interface TitleBarProps {
  orgName?: string;
  user?: SessionUser | null;
}

export function TitleBar({ orgName, user }: TitleBarProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    appWindow.isFullscreen().then(setIsFullscreen).catch(() => {});

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!isTauriRuntime()) return null;

  async function toggleFullscreen() {
    try {
      const appWindow = getCurrentWindow();
      const cur = await appWindow.isFullscreen();
      const next = !cur;
      await appWindow.setFullscreen(next);
      setIsFullscreen(next);
      if (next) {
        swal.toastInfo("เข้าสู่โหมดเต็มหน้าจอ (กด F11 เพื่อออก)");
      }
    } catch {
      // Ignore if window state call fails
    }
  }

  async function handleMinimize() {
    try {
      await getCurrentWindow().minimize();
    } catch {}
  }

  async function handleToggleMaximize() {
    try {
      const appWindow = getCurrentWindow();
      const curFs = await appWindow.isFullscreen();
      if (curFs) {
        await appWindow.setFullscreen(false);
        setIsFullscreen(false);
      } else {
        await appWindow.toggleMaximize();
      }
    } catch {}
  }

  async function handleClose() {
    try {
      await getCurrentWindow().close();
    } catch {}
  }

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={handleToggleMaximize}
      className="flex h-10 shrink-0 select-none items-center justify-between border-b border-slate-200/90 bg-[#f1f5f9]/95 px-4 backdrop-blur-md"
    >
      {/* Left Brand Lockup */}
      <div
        data-tauri-drag-region
        className="pointer-events-none flex min-w-0 items-center gap-2 text-xs font-semibold"
      >
        <AppLogo size={20} />
        <span className="text-slate-900">The Village</span>
        {orgName && (
          <>
            <span className="text-slate-400">•</span>
            <span className="max-w-[360px] truncate font-medium text-slate-600">{orgName}</span>
          </>
        )}
      </div>

      {/* Right Controls */}
      <div className="z-10 flex items-center gap-3">
        {user && (
          <div className="hidden items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/85 px-2.5 py-0.5 text-xs shadow-2xs sm:flex">
            <span
              className={`h-2 w-2 rounded-full ${
                user.is_super_admin ? "bg-blue-600" : "bg-emerald-600"
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-slate-800">{user.full_name}</span>
            <span className="text-slate-500">({user.role_name})</span>
          </div>
        )}

        <button
          type="button"
          onClick={toggleFullscreen}
          title="สลับโหมดเต็มหน้าจอ (F11)"
          className={`inline-flex h-6 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
            isFullscreen
              ? "border-blue-300 bg-blue-100 text-blue-800"
              : "border-slate-300/80 bg-white/80 text-slate-700 hover:bg-white"
          }`}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3 w-3" />
          ) : (
            <Maximize2 className="h-3 w-3" />
          )}
          <span className="font-mono-num">F11</span>
        </button>

        {/* macOS-style traffic light controls */}
        <div className="group flex items-center gap-2">
          <button
            type="button"
            onClick={handleMinimize}
            aria-label="ย่อหน้าต่าง"
            title="ย่อหน้าต่าง"
            className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[#d89e24] bg-[#febc2e] text-[#995700] transition-transform active:scale-95"
          >
            <Minus className="h-2.5 w-2.5 stroke-[3] opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            aria-label="ขยายหรือคืนขนาดหน้าต่าง"
            title="ขยาย/คืนขนาด"
            className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[#1aab29] bg-[#28c840] text-[#006500] transition-transform active:scale-95"
          >
            <Plus className="h-2.5 w-2.5 stroke-[3] opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="ปิดโปรแกรม"
            title="ปิดโปรแกรม"
            className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[#e0443e] bg-[#ff5f57] text-[#4d0000] transition-transform active:scale-95"
          >
            <X className="h-2.5 w-2.5 stroke-[3] opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        </div>
      </div>
    </header>
  );
}
