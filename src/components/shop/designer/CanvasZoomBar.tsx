import { useEffect, useState, type RefObject } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

export const ZOOM_MIN = 25;
export const ZOOM_MAX = 300;
export const ZOOM_PRESETS = [50, 75, 100, 125, 150, 200] as const;

export function clampZoom(val: number): number {
  if (!Number.isFinite(val)) return 100;
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(val)));
}

/**
 * Attaches a non-passive Ctrl+Wheel listener while the designer studio is open
 * so Ctrl + Mouse Scroll zooms the canvas smoothly (scroll up = zoom in, scroll down = zoom out)
 * without triggering Tauri WebView2 / browser native page zoom.
 */
export function useCanvasWheelZoom(
  containerRef: RefObject<HTMLElement | null>,
  setZoom: (updater: (prev: number) => number) => void,
  enabled = true
) {
  useEffect(() => {
    if (!enabled) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const container = containerRef.current;
      // Only zoom when cursor is inside the canvas scroll area (or anywhere in studio if ref not set)
      if (container && e.target instanceof Node && !container.contains(e.target)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 10 : -10;
      setZoom((prev) => clampZoom(prev + delta));
    };

    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => window.removeEventListener("wheel", onWheel, { capture: true });
  }, [containerRef, setZoom, enabled]);
}

interface CanvasZoomBarProps {
  zoom: number;
  onChangeZoom: (next: number) => void;
  className?: string;
}

export function CanvasZoomBar({ zoom, onChangeZoom, className = "" }: CanvasZoomBarProps) {
  const [draft, setDraft] = useState(String(zoom));

  useEffect(() => {
    setDraft(String(zoom));
  }, [zoom]);

  const commitDraft = () => {
    const parsed = Number(draft.replace(/[^\d.]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) {
      const clamped = clampZoom(parsed);
      onChangeZoom(clamped);
      setDraft(String(clamped));
    } else {
      setDraft(String(zoom));
    }
  };

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1 shadow-xs ${className}`}
      title="ซูมพื้นที่ออกแบบ (รองรับ Ctrl + ล้อเมาส์)"
    >
      <button
        type="button"
        onClick={() => onChangeZoom(clampZoom(zoom - 10))}
        disabled={zoom <= ZOOM_MIN}
        className="flex h-8 w-8 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        title="ซูมออก (-10%)"
      >
        <ZoomOut className="h-4 w-4" />
      </button>

      {/* Editable percentage input */}
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitDraft();
              (e.target as HTMLInputElement).blur();
            }
          }}
          className="h-8 w-16 rounded-md border border-slate-200 bg-slate-50 pl-2 pr-5 text-right font-mono-num text-sm font-semibold text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          aria-label="เปอร์เซ็นต์การซูม"
        />
        <span className="pointer-events-none absolute right-2 text-xs font-semibold text-slate-500">
          %
        </span>
      </div>

      {/* Quick preset select */}
      <select
        value={ZOOM_PRESETS.includes(zoom as (typeof ZOOM_PRESETS)[number]) ? String(zoom) : ""}
        onChange={(e) => {
          if (e.target.value) onChangeZoom(clampZoom(Number(e.target.value)));
        }}
        className="h-8 rounded-md border border-slate-200 bg-white px-1.5 font-mono-num text-xs font-medium text-slate-700 hover:bg-slate-50"
        aria-label="เลือกระดับซูมด่วน"
      >
        <option value="" disabled>
          เลือก %
        </option>
        {ZOOM_PRESETS.map((p) => (
          <option key={p} value={p}>
            {p}%
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={() => onChangeZoom(clampZoom(zoom + 10))}
        disabled={zoom >= ZOOM_MAX}
        className="flex h-8 w-8 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        title="ซูมเข้า (+10%)"
      >
        <ZoomIn className="h-4 w-4" />
      </button>

      <button
        type="button"
        onClick={() => onChangeZoom(100)}
        disabled={zoom === 100}
        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
        title="รีเซ็ต 100%"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        100%
      </button>
    </div>
  );
}
