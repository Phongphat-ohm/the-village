import { useEffect, useRef } from "react";

export type ScannerBeepKind = "success" | "duplicate" | "error";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function playScannerBeep(kind: ScannerBeepKind): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const now = ctx.currentTime;

    const tone = (
      freq: number,
      start: number,
      duration: number,
      type: OscillatorType = "sine",
      gainPeak = 0.09
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(gainPeak, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    };

    if (kind === "success") {
      tone(880, now, 0.08, "sine", 0.09);
      tone(1320, now + 0.09, 0.12, "sine", 0.1);
    } else if (kind === "duplicate") {
      tone(520, now, 0.09, "triangle", 0.09);
      tone(520, now + 0.12, 0.09, "triangle", 0.09);
    } else {
      tone(220, now, 0.24, "sawtooth", 0.07);
    }
  } catch {
    // Audio feedback is non-critical
  }
}

interface UseBarcodeScannerOptions {
  enabled?: boolean;
  maxInterKeyMs?: number;
  minLength?: number;
  cooldownMs?: number;
  onScan: (code: string) => void;
}

/**
 * Global keyboard-wedge USB/Bluetooth Barcode/QR scanner listener.
 * Captures fast bursts ending in `Enter` while ignoring manual typing inside inputs.
 */
export function useBarcodeScanner({
  enabled = true,
  maxInterKeyMs = 65,
  minLength = 4,
  cooldownMs = 1500,
  onScan,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = "";
    let lastKeyTs = 0;
    let lastEmittedCode = "";
    let lastEmittedTs = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      const now = performance.now();
      if (now - lastKeyTs > maxInterKeyMs) {
        buffer = "";
      }
      lastKeyTs = now;

      if (e.key === "Enter") {
        const code = buffer.trim();
        buffer = "";
        if (code.length >= minLength) {
          if (code === lastEmittedCode && now - lastEmittedTs < cooldownMs) {
            playScannerBeep("duplicate");
            return;
          }
          lastEmittedCode = code;
          lastEmittedTs = now;
          e.preventDefault();
          onScanRef.current(code);
        }
        return;
      }

      if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, maxInterKeyMs, minLength, cooldownMs]);
}
