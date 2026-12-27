import { useCallback, useEffect, useRef, useState } from "react";
import { clampZoom } from "./CanvasZoomBar";

const MAX_HISTORY = 40;

/**
 * Lightweight Undo/Redo state wrapper for template editing (up to 40 steps).
 */
export function useUndoableState<T>(initial: T | (() => T)) {
  const [present, setPresent] = useState<T>(initial);
  const pastRef = useRef<T[]>([]);
  const futureRef = useRef<T[]>([]);
  const [, bump] = useState(0);

  const setWithHistory = useCallback((updater: T | ((prev: T) => T)) => {
    setPresent((prev) => {
      const next =
        typeof updater === "function" ? (updater as (p: T) => T)(prev) : updater;
      if (next === prev) return prev;
      pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), prev];
      futureRef.current = [];
      return next;
    });
  }, []);

  const resetHistory = useCallback((value: T) => {
    pastRef.current = [];
    futureRef.current = [];
    setPresent(value);
    bump((n) => n + 1);
  }, []);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return false;
    setPresent((curr) => {
      const previous = pastRef.current[pastRef.current.length - 1];
      pastRef.current = pastRef.current.slice(0, -1);
      futureRef.current = [curr, ...futureRef.current.slice(0, MAX_HISTORY - 1)];
      return previous;
    });
    bump((n) => n + 1);
    return true;
  }, []);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return false;
    setPresent((curr) => {
      const next = futureRef.current[0];
      futureRef.current = futureRef.current.slice(1);
      pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), curr];
      return next;
    });
    bump((n) => n + 1);
    return true;
  }, []);

  return {
    state: present,
    setState: setWithHistory,
    resetState: resetHistory,
    undo,
    redo,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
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

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

/**
 * Full keyboard shortcut handler for both Coupon & Price Tag Designer Studios.
 * Safely ignores single-key shortcuts while typing inside form inputs.
 */
export function useDesignerShortcuts(options: DesignerShortcutsOptions) {
  const optRef = useRef(options);
  optRef.current = options;

  useEffect(() => {
    if (!options.enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const o = optRef.current;
      const mod = e.ctrlKey || e.metaKey;
      const editable = isEditableElement(e.target);

      // F1 always toggles Shortcuts Help
      if (e.key === "F1") {
        e.preventDefault();
        o.onToggleHelp();
        return;
      }

      // Ctrl+S (Save template) & Ctrl+P (Print PDF) work even from inputs
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        o.onSave();
        return;
      }
      if (mod && e.key.toLowerCase() === "p") {
        e.preventDefault();
        o.onPrintPdf();
        return;
      }

      // Ctrl + Zoom (+ / - / 0)
      if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        o.onZoomChange((z) => clampZoom(z + 10));
        return;
      }
      if (mod && e.key === "-") {
        e.preventDefault();
        o.onZoomChange((z) => clampZoom(z - 10));
        return;
      }
      if (mod && e.key === "0") {
        e.preventDefault();
        o.onZoomChange(() => 100);
        return;
      }

      // Skip remaining shortcuts if user is typing in an input/textarea/select
      if (editable) return;

      // Undo / Redo
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        o.onUndo();
        return;
      }
      if ((mod && e.key.toLowerCase() === "y") || (mod && e.shiftKey && e.key.toLowerCase() === "z")) {
        e.preventDefault();
        o.onRedo();
        return;
      }

      // Duplicate selected block (Ctrl+D)
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        o.onDuplicateSelected();
        return;
      }

      // Delete selected block
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        o.onDeleteSelected();
        return;
      }

      // Reorder selected block (Alt + Up/Down)
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        o.onMoveSelected(-1);
        return;
      }
      if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        o.onMoveSelected(1);
        return;
      }

      // Navigate selection (Arrow Up / Down)
      if (!e.altKey && !mod && e.key === "ArrowUp") {
        e.preventDefault();
        o.onSelectAdjacent(-1);
        return;
      }
      if (!e.altKey && !mod && e.key === "ArrowDown") {
        e.preventDefault();
        o.onSelectAdjacent(1);
        return;
      }

      // Switch Single / A4 View (V)
      if (!mod && !e.altKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        o.onToggleView();
        return;
      }

      // Help (?)
      if (!mod && e.key === "?") {
        e.preventDefault();
        o.onToggleHelp();
        return;
      }

      // Escape: clear block selection
      if (e.key === "Escape") {
        o.onClearSelection();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [options.enabled]);
}
