import { useCallback, useEffect, useRef, useState } from "react";
import { clampZoom } from "./CanvasZoomBar";

const MAX_HISTORY = 40;

interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

/**
 * Pure, React 19 StrictMode-safe Undo/Redo state wrapper (up to 40 steps).
 * Stores past/present/future inside a single immutable state object so React's
 * dev double-invocation of updaters never corrupts history stacks.
 */
export function useUndoableState<T>(initial: T | (() => T)) {
  const [history, setHistory] = useState<HistoryState<T>>(() => ({
    past: [],
    present: typeof initial === "function" ? (initial as () => T)() : initial,
    future: [],
  }));

  const setWithHistory = useCallback((updater: T | ((prev: T) => T)) => {
    setHistory((h) => {
      const next =
        typeof updater === "function" ? (updater as (p: T) => T)(h.present) : updater;
      if (Object.is(next, h.present)) return h;
      return {
        past: [...h.past.slice(-(MAX_HISTORY - 1)), h.present],
        present: next,
        future: [],
      };
    });
  }, []);

  const resetHistory = useCallback((value: T) => {
    setHistory({ past: [], present: value, future: [] });
  }, []);

  const canUndoRef = useRef(false);
  const canRedoRef = useRef(false);
  canUndoRef.current = history.past.length > 0;
  canRedoRef.current = history.future.length > 0;

  const undo = useCallback(() => {
    if (!canUndoRef.current) return false;
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future.slice(0, MAX_HISTORY - 1)],
      };
    });
    return true;
  }, []);

  const redo = useCallback(() => {
    if (!canRedoRef.current) return false;
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past.slice(-(MAX_HISTORY - 1)), h.present],
        present: next,
        future: h.future.slice(1),
      };
    });
    return true;
  }, []);

  return {
    state: history.present,
    setState: setWithHistory,
    resetState: resetHistory,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}

export interface DesignerShortcutsOptions {
  enabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onPrintPdf: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onMoveSelected: (dir: -1 | 1) => void;
  onSelectAdjacent: (dir: -1 | 1) => void;
  onToggleView: () => void;
  onZoomChange: (updater: (prev: number) => number) => void;
  onClearSelection: () => void;
  onToggleHelp: () => void;
}

/**
 * Returns true only when focus is inside a text-typing field (input text/number/search or textarea).
 * `<select>` and `<button>` are NOT text-typing fields, so Ctrl+Z/Y/D still work cleanly after picking dropdowns.
 */
function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === "TEXTAREA") return true;
  if (target.tagName === "INPUT") {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return type !== "checkbox" && type !== "radio" && type !== "button" && type !== "color";
  }
  return target.isContentEditable;
}

/**
 * Full keyboard shortcut handler for both Coupon & Price Tag Designer Studios.
 * Uses physical `e.code` (KeyZ, KeyY, KeyS, KeyP, KeyD, KeyV, Equal, Minus, Digit0)
 * so every shortcut works 100% identically on BOTH Thai and English keyboard layouts!
 */
export function useDesignerShortcuts(options: DesignerShortcutsOptions) {
  const optRef = useRef(options);
  optRef.current = options;

  useEffect(() => {
    if (!options.enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const o = optRef.current;
      const mod = e.ctrlKey || e.metaKey;
      const code = e.code;
      const typingText = isTextInputElement(e.target);

      // F1 always toggles Shortcuts Help
      if (code === "F1" || e.key === "F1") {
        e.preventDefault();
        o.onToggleHelp();
        return;
      }

      // Ctrl+S (Save template) & Ctrl+P (Print PDF) work even from text inputs (Thai or EN layout)
      if (mod && code === "KeyS") {
        e.preventDefault();
        o.onSave();
        return;
      }
      if (mod && code === "KeyP") {
        e.preventDefault();
        o.onPrintPdf();
        return;
      }

      // Ctrl + Zoom (+ / - / 0) works on both Thai & EN layouts and Numpad
      if (mod && (code === "Equal" || code === "NumpadAdd" || e.key === "+" || e.key === "=")) {
        e.preventDefault();
        o.onZoomChange((z) => clampZoom(z + 10));
        return;
      }
      if (mod && (code === "Minus" || code === "NumpadSubtract" || e.key === "-")) {
        e.preventDefault();
        o.onZoomChange((z) => clampZoom(z - 10));
        return;
      }
      if (mod && (code === "Digit0" || code === "Numpad0")) {
        e.preventDefault();
        o.onZoomChange(() => 100);
        return;
      }

      // Skip editing/navigation shortcuts while user is actively typing text in an input/textarea
      if (typingText) return;

      // Undo (Ctrl+Z) & Redo (Ctrl+Y or Ctrl+Shift+Z) — works on BOTH Thai (ผ/ั) and EN layouts!
      if (mod && code === "KeyZ" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        o.onUndo();
        return;
      }
      if ((mod && code === "KeyY") || (mod && e.shiftKey && code === "KeyZ")) {
        e.preventDefault();
        e.stopPropagation();
        o.onRedo();
        return;
      }

      // Duplicate selected block (Ctrl+D)
      if (mod && code === "KeyD") {
        e.preventDefault();
        e.stopPropagation();
        o.onDuplicateSelected();
        return;
      }

      // Delete selected block (Delete or Backspace)
      if (!mod && (code === "Delete" || code === "Backspace")) {
        e.preventDefault();
        o.onDeleteSelected();
        return;
      }

      // Reorder selected block (Alt + Up/Down)
      if (e.altKey && code === "ArrowUp") {
        e.preventDefault();
        o.onMoveSelected(-1);
        return;
      }
      if (e.altKey && code === "ArrowDown") {
        e.preventDefault();
        o.onMoveSelected(1);
        return;
      }

      // Navigate selection (Arrow Up / Down)
      if (!e.altKey && !mod && code === "ArrowUp") {
        e.preventDefault();
        o.onSelectAdjacent(-1);
        return;
      }
      if (!e.altKey && !mod && code === "ArrowDown") {
        e.preventDefault();
        o.onSelectAdjacent(1);
        return;
      }

      // Switch Single / A4 View (V — works on both Thai อ and EN V)
      if (!mod && !e.altKey && code === "KeyV") {
        e.preventDefault();
        o.onToggleView();
        return;
      }

      // Help (?)
      if (!mod && (e.key === "?" || (e.shiftKey && code === "Slash"))) {
        e.preventDefault();
        o.onToggleHelp();
        return;
      }

      // Escape: clear block selection or close help modal
      if (code === "Escape") {
        o.onClearSelection();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [options.enabled]);
}
