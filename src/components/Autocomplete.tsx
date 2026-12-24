import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";

export interface AutocompleteOption {
  value: string | number;
  label: string;
  sublabel?: string;
  keywords?: string;
}

interface AutocompleteProps {
  options: AutocompleteOption[];
  value: string | number | null | undefined;
  onChange: (value: string | number | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  size?: "sm" | "md";
  clearable?: boolean;
  disabled?: boolean;
  emptyText?: string;
  className?: string;
}

export function Autocomplete({
  options,
  value,
  onChange,
  placeholder = "เลือกหรือพิมพ์ค้นหา...",
  ariaLabel,
  id,
  size = "md",
  clearable = true,
  disabled = false,
  emptyText = "ไม่พบรายการที่ตรงกัน",
  className = "",
}: AutocompleteProps) {
  const autoId = useId();
  const listId = `${autoId}-list`;
  const triggerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    width: 240,
    flipUp: false,
  });

  const selected = useMemo(
    () => options.find((o) => String(o.value) === String(value ?? "")) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel ?? ""} ${o.keywords ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  function updatePosition() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const flipUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    setPos({
      top: flipUp ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      flipUp,
    });
  }

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
    };
    // Capture-phase Esc so parent <Modal> stays open
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        setQuery("");
      }
    };

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDownCapture, true);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDownCapture, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const item = menuRef.current?.querySelector(`[data-idx="${highlightIdx}"]`) as HTMLElement | null;
    item?.scrollIntoView({ block: "nearest" });
  }, [highlightIdx, open]);

  function selectOption(opt: AutocompleteOption) {
    onChange(opt.value);
    setOpen(false);
    setQuery("");
  }

  const heightCls = size === "sm" ? "h-8 text-xs px-2.5" : "h-10 text-sm px-3";

  return (
    <div ref={triggerRef} className={`relative ${className}`}>
      <div
        className={`flex items-center gap-1 rounded-xl border border-slate-300 bg-white focus-within:border-blue-600 ${heightCls} ${
          disabled ? "cursor-not-allowed bg-slate-100 opacity-70" : ""
        }`}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          disabled={disabled}
          value={open ? query : (selected?.label ?? "")}
          placeholder={selected ? selected.label : placeholder}
          onFocus={() => {
            if (disabled) return;
            setOpen(true);
            setHighlightIdx(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
            setHighlightIdx(0);
          }}
          onKeyDown={(e) => {
            if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
              e.preventDefault();
              setOpen(true);
              return;
            }
            if (!open) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHighlightIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setHighlightIdx((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const target = filtered[highlightIdx];
              if (target) selectOption(target);
            } else if (e.key === "Tab") {
              setOpen(false);
              setQuery("");
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />
        {clearable && selected && !disabled && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="ล้างค่า"
            onClick={() => {
              onChange(null);
              setQuery("");
              inputRef.current?.focus();
            }}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </div>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            style={{
              position: "fixed",
              left: pos.left,
              width: pos.width,
              top: pos.flipUp ? undefined : pos.top,
              bottom: pos.flipUp ? window.innerHeight - pos.top : undefined,
            }}
            className="z-[70] max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl"
          >
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-500">{emptyText}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = String(opt.value) === String(value ?? "");
                const isActive = idx === highlightIdx;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-idx={idx}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt);
                    }}
                    className={`flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "bg-blue-50 text-blue-900"
                        : isSelected
                          ? "bg-slate-50 text-slate-900"
                          : "text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    <span className="text-sm font-medium">{opt.label}</span>
                    {opt.sublabel && (
                      <span className="font-mono-num text-xs text-slate-500">{opt.sublabel}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
