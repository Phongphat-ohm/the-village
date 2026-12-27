import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Pipette } from "lucide-react";
import type { DesignerColorPalette } from "../../../lib/designerPalettes";

/**
 * Curated Canva-style default color grid (6 columns × 5 rows = 30 crisp colors)
 */
const CANVA_DEFAULT_COLORS: string[] = [
  // Neutrals
  "#000000", "#0f172a", "#334155", "#64748b", "#cbd5e1", "#ffffff",
  // Reds & Roses
  "#991b1b", "#dc2626", "#ef4444", "#f87171", "#fecaca", "#fef2f2",
  // Oranges & Yellows
  "#9a3412", "#ea580c", "#f59e0b", "#facc15", "#fef08a", "#fefce8",
  // Greens & Teals
  "#065f46", "#059669", "#10b981", "#14b8a6", "#a7f3d0", "#f0fdf4",
  // Blues & Purples
  "#1e3a8a", "#1d4ed8", "#3b82f6", "#6d28d9", "#9333ea", "#eff6ff",
];

interface CanvaColorPickerProps {
  value: string;
  onChange: (nextColor: string) => void;
  paletteColors?: DesignerColorPalette["colors"];
  allowTransparent?: boolean;
  compact?: boolean;
}

export function CanvaColorPicker({
  value,
  onChange,
  paletteColors,
  allowTransparent = false,
  compact = false,
}: CanvaColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(value || "");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    setHexDraft(value || "");
  }, [value]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = 264;
    const popH = 340;
    let left = rect.left;
    if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popW - 12);
    }
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= popH || spaceBelow >= rect.top
        ? Math.min(window.innerHeight - popH - 12, rect.bottom + 6)
        : Math.max(12, rect.top - popH - 6);
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const isTransparent = !value;
  const normalizedVal = (value || "").toLowerCase();

  const pickColor = (hex: string) => {
    onChange(hex);
    setHexDraft(hex);
    setOpen(false);
  };

  const paletteEntries = paletteColors
    ? [
        { label: "สีหลัก", hex: paletteColors.primary },
        { label: "สีรอง", hex: paletteColors.secondary },
        { label: "สีเน้น", hex: paletteColors.accent },
        { label: "พื้นหลัง", hex: paletteColors.surface },
        { label: "ข้อความ", hex: paletteColors.text },
        { label: "เส้นขอบ", hex: paletteColors.border },
      ]
    : [];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-2.5 text-left hover:border-blue-500 transition ${
          compact ? "h-8 text-xs" : "h-10 text-sm"
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span
            className="h-5 w-5 rounded-md border border-slate-300 shrink-0"
            style={
              isTransparent
                ? {
                    backgroundImage:
                      "linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)",
                    backgroundSize: "8px 8px",
                    backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
                  }
                : { backgroundColor: value }
            }
          />
          <span className="font-mono-num text-xs font-semibold text-slate-700 truncate uppercase">
            {isTransparent ? "โปร่งใส" : value}
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: `${pos.top}px`, left: `${pos.left}px`, width: "264px" }}
            className="fixed z-[115] rounded-xl border border-slate-200 bg-white p-3 shadow-2xl space-y-3"
          >
            {/* Section 1: Active Palette Colors */}
            {paletteEntries.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-600">
                  สีจากชุดสีปัจจุบัน (คลิกเลือกได้เลย)
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {paletteEntries.map((item, idx) => {
                    const active = normalizedVal === item.hex.toLowerCase();
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => pickColor(item.hex)}
                        title={`${item.label} (${item.hex})`}
                        style={{ backgroundColor: item.hex }}
                        className={`relative h-8 w-full rounded-lg border transition hover:scale-105 ${
                          active
                            ? "border-blue-700 ring-2 ring-blue-500 ring-offset-1"
                            : "border-slate-300"
                        }`}
                      >
                        {active && (
                          <Check className="h-3.5 w-3.5 mx-auto text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Section 2: Canva Default Colors Grid */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600">สีพื้นฐาน (Default Colors)</span>
                {allowTransparent && (
                  <button
                    type="button"
                    onClick={() => pickColor("")}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                      isTransparent
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    โปร่งใส
                  </button>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {CANVA_DEFAULT_COLORS.map((hex) => {
                  const active = normalizedVal === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => pickColor(hex)}
                      title={hex}
                      style={{ backgroundColor: hex }}
                      className={`relative h-7 w-full rounded-md border transition hover:scale-105 ${
                        active
                          ? "border-blue-700 ring-2 ring-blue-500 ring-offset-1"
                          : "border-slate-300/80"
                      }`}
                    >
                      {active && (
                        <Check className="h-3.5 w-3.5 mx-auto text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 3: Custom Color (Hex + Rainbow Wheel button) */}
            <div className="border-t border-slate-200 pt-2.5 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-600">เลือกสีเอง / พิมพ์รหัสสี</div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => nativeInputRef.current?.click()}
                  className="flex h-9 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 shadow-2xs hover:scale-105 transition"
                  style={{
                    background:
                      "conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ec4899, #ef4444)",
                  }}
                  title="เปิดวงล้อเลือกสีเพิ่มเติม"
                >
                  <Pipette className="h-4 w-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]" />
                </button>
                <input
                  ref={nativeInputRef}
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#1d4ed8"}
                  onChange={(e) => {
                    onChange(e.target.value);
                    setHexDraft(e.target.value);
                  }}
                  className="sr-only"
                />
                <input
                  type="text"
                  value={hexDraft}
                  onChange={(e) => {
                    const v = e.target.value;
                    setHexDraft(v);
                    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
                      onChange(v);
                    }
                  }}
                  placeholder="#1D4ED8"
                  className="h-9 flex-1 rounded-lg border border-slate-300 px-2.5 font-mono-num text-xs font-semibold uppercase"
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
