import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CardBlockKind } from "../../../types/couponCard";

export type DropTargetSpec =
  | { zone: "root"; index: number }
  | { zone: "column"; columnsBlockId: string; columnId: string; index: number }
  | { zone: "box"; boxBlockId: string; index: number };

export type DragPayload =
  | { mode: "new"; kind: CardBlockKind; label?: string }
  | { mode: "move"; blockId: string; isColumnsContainer: boolean; label?: string };

export interface ActiveDragState {
  payload: DragPayload;
  x: number;
  y: number;
  activeTarget: DropTargetSpec | null;
}

export function dropSpecKey(target: DropTargetSpec | null): string {
  if (!target) return "";
  if (target.zone === "root") return `root:${target.index}`;
  if (target.zone === "box") return `box:${target.boxBlockId}:${target.index}`;
  return `col:${target.columnsBlockId}:${target.columnId}:${target.index}`;
}

export function isSameDropTarget(a: DropTargetSpec | null, b: DropTargetSpec | null): boolean {
  if (!a || !b) return false;
  return dropSpecKey(a) === dropSpecKey(b);
}

export function encodeDropSpecAttr(target: DropTargetSpec): string {
  return JSON.stringify(target);
}

function isTargetAllowed(payload: DragPayload, target: DropTargetSpec): boolean {
  // Boxes accept ANY block (including nested boxes and columns!), just not dropping a box into itself
  if (target.zone === "box") {
    if (payload.mode === "move" && payload.blockId === target.boxBlockId) return false;
    return true;
  }
  // Columns only accept leaf blocks
  if (target.zone === "column") {
    if (payload.mode === "new" && (payload.kind === "columns" || payload.kind === "box")) {
      return false;
    }
    if (payload.mode === "move" && payload.isColumnsContainer) return false;
    if (payload.mode === "move" && payload.blockId === target.columnsBlockId) return false;
  }
  return true;
}

function findDropTargetAtPoint(
  clientX: number,
  clientY: number,
  payload: DragPayload
): DropTargetSpec | null {
  const els = document.elementsFromPoint(clientX, clientY);
  for (const el of els) {
    if (!(el instanceof HTMLElement)) continue;
    const raw = el.dataset.dropSpec;
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as DropTargetSpec;
      if (isTargetAllowed(payload, parsed)) {
        return parsed;
      }
    } catch {
      // ignore malformed attribute
    }
  }
  return null;
}

/**
 * Pointer-Events based Drag & Drop engine.
 * Works 100% reliably inside Tauri v2 WebView2 (where native OS file-drop
 * can interfere with HTML5 dragstart/drop) as well as all modern browsers.
 */
export function useBlockDragDrop(
  onDropAtTarget: (payload: DragPayload, target: DropTargetSpec) => void
) {
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const onDropRef = useRef(onDropAtTarget);
  onDropRef.current = onDropAtTarget;

  const sessionRef = useRef<{
    payload: DragPayload;
    startX: number;
    startY: number;
    activated: boolean;
    activeTarget: DropTargetSpec | null;
  } | null>(null);

  const cleanupRef = useRef<(() => void) | null>(null);

  const cancelDrag = useCallback(() => {
    sessionRef.current = null;
    setDragState(null);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelDrag();
    };
  }, [cancelDrag]);

  const startPointerDrag = useCallback(
    (e: ReactPointerEvent, payload: DragPayload) => {
      // Primary button only
      if (e.button !== 0) return;
      // Don't hijack clicks on buttons/inputs inside a draggable card
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl &&
        targetEl.closest("button[data-no-drag='true'], input, textarea, select")
      ) {
        return;
      }

      e.stopPropagation();
      cancelDrag();

      const startX = e.clientX;
      const startY = e.clientY;
      sessionRef.current = {
        payload,
        startX,
        startY,
        activated: false,
        activeTarget: null,
      };

      const handlePointerMove = (ev: PointerEvent) => {
        const s = sessionRef.current;
        if (!s) return;
        const dx = ev.clientX - s.startX;
        const dy = ev.clientY - s.startY;
        if (!s.activated) {
          if (Math.hypot(dx, dy) < 5) return;
          s.activated = true;
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
        }
        ev.preventDefault();
        const found = findDropTargetAtPoint(ev.clientX, ev.clientY, s.payload);
        s.activeTarget = found;
        setDragState({
          payload: s.payload,
          x: ev.clientX,
          y: ev.clientY,
          activeTarget: found,
        });
      };

      const handlePointerUp = (ev: PointerEvent) => {
        const s = sessionRef.current;
        if (s && s.activated) {
          const finalTarget =
            findDropTargetAtPoint(ev.clientX, ev.clientY, s.payload) ?? s.activeTarget;
          if (finalTarget) {
            onDropRef.current(s.payload, finalTarget);
          }
        }
        cancelDrag();
      };

      const handleKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          cancelDrag();
        }
      };

      window.addEventListener("pointermove", handlePointerMove, { passive: false });
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
      window.addEventListener("keydown", handleKeyDown);

      cleanupRef.current = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [cancelDrag]
  );

  return {
    dragState,
    isDragging: dragState !== null,
    activeDropTarget: dragState?.activeTarget ?? null,
    startPointerDrag,
    cancelDrag,
  };
}
