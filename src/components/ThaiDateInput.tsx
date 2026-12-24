import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { THAI_MONTHS_FULL, THAI_MONTHS_SHORT, formatThaiDate } from "../lib/format";

const WEEKDAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

interface ThaiDateInputProps {
  value: string | null | undefined;
  onChange: (iso: string) => void;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  id?: string;
  className?: string;
}

export function ThaiDateInput({
  value,
  onChange,
  placeholder = "เลือกวันที่ (พ.ศ.)",
  clearable = true,
  disabled = false,
  size = "md",
  id,
  className = "",
}: ThaiDateInputProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => {
    if (!value) return null;
    const [y, m, d] = value.slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return null;
    return { year: y, month: m - 1, day: d };
  }, [value]);

  const now = new Date();
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth());
  const [yearInput, setYearInput] = useState(String((parsed?.year ?? now.getFullYear()) + 543));
  const [pos, setPos] = useState<{ top: number; left: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    flipUp: false,
  });

  useEffect(() => {
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
      setYearInput(String(parsed.year + 543));
    }
  }, [parsed?.year, parsed?.month]);

  function updatePosition() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < 340 && rect.top > spaceBelow;
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - 360));
    setPos({
      top: flipUp ? rect.top - 6 : rect.bottom + 6,
      left,
      flipUp,
    });
  }

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onPos = () => updatePosition();
    const onMouseDown = (e: MouseEvent) => {
      const path = e.composedPath();
      if (
        (triggerRef.current && path.includes(triggerRef.current)) ||
        (popRef.current && path.includes(popRef.current))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener("scroll", onPos, true);
    window.addEventListener("resize", onPos);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDownCapture, true);
    return () => {
      window.removeEventListener("scroll", onPos, true);
      window.removeEventListener("resize", onPos);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDownCapture, true);
    };
  }, [open]);

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  function pickDay(day: number) {
    const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    onChange(iso);
    setOpen(false);
  }

  function shiftMonth(delta: number) {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setYearInput(String(d.getFullYear() + 543));
  }

  function applyThaiYear(raw: string) {
    setYearInput(raw);
    const num = Number(raw);
    if (num >= 2400 && num <= 2700) {
      setViewYear(num - 543);
    } else if (num >= 1900 && num <= 2150) {
      setViewYear(num);
    }
  }

  const heightCls = size === "sm" ? "h-8 text-xs px-2.5" : "h-10 text-sm px-3";

  return (
    <div ref={triggerRef} className={`relative ${className}`}>
      <div
        className={`flex items-center gap-2 rounded-xl border border-slate-300 bg-white focus-within:border-blue-600 ${heightCls} ${
          disabled ? "cursor-not-allowed bg-slate-100 opacity-70" : "cursor-pointer"
        }`}
        onClick={() => !disabled && setOpen((o) => !o)}
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
        <input
          id={id}
          type="text"
          readOnly
          disabled={disabled}
          value={value ? formatThaiDate(value) : ""}
          placeholder={placeholder}
          className="font-mono-num min-w-0 flex-1 cursor-pointer bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />
        {clearable && value && !disabled && (
          <button
            type="button"
            aria-label="ล้างวันที่"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open &&
        createPortal(
          <div
            ref={popRef}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.flipUp ? undefined : pos.top,
              bottom: pos.flipUp ? window.innerHeight - pos.top : undefined,
            }}
            className="z-[9999] w-[340px] rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl"
          >
            {/* Header controls */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                aria-label="เดือนก่อนหน้า"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex flex-1 items-center gap-1.5">
                <select
                  aria-label="เลือกเดือน"
                  value={viewMonth}
                  onChange={(e) => setViewMonth(Number(e.target.value))}
                  className="h-8 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  {THAI_MONTHS_FULL.map((m, idx) => (
                    <option key={m} value={idx}>
                      {m} ({THAI_MONTHS_SHORT[idx]})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="ปี พ.ศ."
                  value={yearInput}
                  onChange={(e) => applyThaiYear(e.target.value)}
                  className="font-mono-num h-8 w-16 rounded-lg border border-slate-300 bg-white px-2 text-center text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                aria-label="เดือนถัดไป"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* Weekday labels */}
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold text-slate-500">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            {/* Days grid */}
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {Array.from({ length: firstWeekday }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1;
                const isSelected =
                  parsed &&
                  parsed.year === viewYear &&
                  parsed.month === viewMonth &&
                  parsed.day === day;
                const isToday =
                  now.getFullYear() === viewYear &&
                  now.getMonth() === viewMonth &&
                  now.getDate() === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => pickDay(day)}
                    className={`font-mono-num flex h-8 w-full items-center justify-center rounded-lg font-medium transition-colors ${
                      isSelected
                        ? "bg-blue-700 font-bold text-white"
                        : isToday
                          ? "border border-blue-400 bg-blue-50 font-semibold text-blue-800"
                          : "text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            {/* Footer */}
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
              <button
                type="button"
                onClick={() => {
                  const t = new Date();
                  const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
                  onChange(iso);
                  setOpen(false);
                }}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50"
              >
                วันนี้
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                ปิด
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
