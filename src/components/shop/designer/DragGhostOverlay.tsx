import { GripVertical, PlusCircle } from "lucide-react";
import type { ActiveDragState } from "./useBlockDragDrop";

export function DragGhostOverlay({ dragState }: { dragState: ActiveDragState | null }) {
  if (!dragState) return null;
  const label =
    dragState.payload.label ||
    (dragState.payload.mode === "new" ? `เพิ่มบล็อก ${dragState.payload.kind}` : "กำลังย้ายบล็อก");
  const canDrop = dragState.activeTarget !== null;

  return (
    <div
      className="fixed z-[120] pointer-events-none select-none"
      style={{
        left: `${dragState.x + 14}px`,
        top: `${dragState.y + 12}px`,
      }}
    >
      <div
        className={`flex items-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-semibold shadow-xl transition-colors ${
          canDrop
            ? "border-blue-600 bg-blue-700 text-white"
            : "border-slate-400 bg-slate-800/95 text-white"
        }`}
      >
        {dragState.payload.mode === "new" ? (
          <PlusCircle className="h-4 w-4 shrink-0" />
        ) : (
          <GripVertical className="h-4 w-4 shrink-0" />
        )}
        <span>{label}</span>
        {canDrop && (
          <span className="rounded bg-white/20 px-1.5 py-0.5 text-xs font-medium">
            ปล่อยเพื่อวาง
          </span>
        )}
      </div>
    </div>
  );
}
