import { useLayoutEffect, useRef, type ChangeEvent, type InputHTMLAttributes } from "react";

/**
 * Format a raw numeric/baht string with thousands commas while preserving
 * trailing decimal point and up to 2 decimal places while typing.
 */
export function formatBahtInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  if (!cleaned) return "";

  const dotIdx = cleaned.indexOf(".");
  const intRaw = dotIdx >= 0 ? cleaned.slice(0, dotIdx) : cleaned;
  const fracRaw = dotIdx >= 0 ? cleaned.slice(dotIdx + 1).replace(/\./g, "").slice(0, 2) : null;

  const intNormalized = intRaw.replace(/^0+(?=\d)/, "") || (fracRaw !== null ? "0" : "");
  const intFormatted = intNormalized.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  if (fracRaw === null) return intFormatted;
  return `${intFormatted}.${fracRaw}`;
}

/**
 * Convert satang (integer) to a comma-formatted baht input string.
 * Omits ".00" when the amount is a whole baht unless keepDecimals is true.
 */
export function satangToBahtInput(satang: number, keepDecimals = false): string {
  const safe = Math.round(satang);
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (frac === 0 && !keepDecimals) {
    return `${sign}${wholeStr}`;
  }
  return `${sign}${wholeStr}.${String(frac).padStart(2, "0")}`;
}

export interface CurrencyInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  value: string;
  onValueChange: (formattedValue: string) => void;
}

/**
 * Comma-formatted monetary input (baht, up to 2 decimals) that preserves caret
 * position when inserting or removing thousands separators.
 */
export function CurrencyInput({
  value,
  onValueChange,
  className = "",
  inputMode = "decimal",
  placeholder = "0.00",
  ...rest
}: CurrencyInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);

  const displayValue = formatBahtInput(value);

  useLayoutEffect(() => {
    const el = inputRef.current;
    const caret = pendingCaretRef.current;
    if (el && caret !== null && document.activeElement === el) {
      el.setSelectionRange(caret, caret);
    }
    pendingCaretRef.current = null;
  });

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const el = e.target;
    const raw = el.value;
    const selStart = el.selectionStart ?? raw.length;

    // Count significant characters (digits and first dot) before the caret
    const beforeCaret = raw.slice(0, selStart);
    let sigBefore = 0;
    let seenDot = false;
    for (let i = 0; i < beforeCaret.length; i++) {
      const ch = beforeCaret[i];
      if (ch >= "0" && ch <= "9") {
        sigBefore++;
      } else if (ch === "." && !seenDot) {
        sigBefore++;
        seenDot = true;
      }
    }

    const formatted = formatBahtInput(raw);

    // Map significant character count back to caret index in formatted string
    let nextCaret = formatted.length;
    if (sigBefore === 0) {
      nextCaret = 0;
    } else {
      let seen = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (formatted[i] !== ",") seen++;
        if (seen >= sigBefore) {
          nextCaret = i + 1;
          break;
        }
      }
    }
    pendingCaretRef.current = nextCaret;
    onValueChange(formatted);
  }

  return (
    <input
      {...rest}
      ref={inputRef}
      type="text"
      inputMode={inputMode}
      value={displayValue}
      placeholder={placeholder}
      onChange={handleChange}
      className={`font-mono-num text-right ${className}`}
    />
  );
}
