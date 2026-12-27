import { useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import type { CardBlock, CardBlockKind } from "../../../types/couponCard";
import {
  encodeDropSpecAttr,
  isSameDropTarget,
  type DragPayload,
  type DropTargetSpec,
} from "./useBlockDragDrop";

interface BlockLayerTreeProps {
  blocks: CardBlock[];
  selectedBlockId: string | null;
  blockTypeLabels: Record<CardBlockKind, string>;
  activeDropTarget: DropTargetSpec | null;
  onSelectBlock: (id: string) => void;
  onStartPointerDrag: (e: ReactPointerEvent, payload: DragPayload) => void;
  onMoveBlock: (id: string, dir: -1 | 1) => void;
  onDuplicateBlock: (id: string) => void;
  onRemoveBlock: (id: string) => void;
  onAddBlockIntoBox: (boxId: string, kind: CardBlockKind) => void;
}

const ADD_INTO_BOX_OPTIONS: Array<{ kind: CardBlockKind; label: string }> = [
  { kind: "text", label: "ข้อความ (Text)" },
  { kind: "badge", label: "ป้ายเด่น (Badge)" },
  { kind: "barcode", label: "บาร์โค้ด / QR" },
  { kind: "image", label: "รูปภาพ / โลโก้" },
  { kind: "box", label: "กล่องซ้อนในกล่อง (Nested Box)" },
  { kind: "columns", label: "แบ่งคอลัมน์ (Columns)" },
  { kind: "divider", label: "เส้นคั่น (Divider)" },
  { kind: "spacer", label: "ช่องว่าง (Spacer)" },
];

/**
 * Figma/Webflow-style collapsible recursive Layer Tree:
 * - Boxes render as collapsible dropdown folders (`▾` / `▸`) with nested indentation
 * - Each Box has an inline `+ เพิ่มบล็อก` dropdown (`<select>`) to insert ANY component
 * - Supports recursive Pointer Drag & Drop, Move Up/Down, Duplicate, and Delete at every depth
 */
export function BlockLayerTree({
  blocks,
  selectedBlockId,
  blockTypeLabels,
  activeDropTarget,
  onSelectBlock,
  onStartPointerDrag,
  onMoveBlock,
  onDuplicateBlock,
  onRemoveBlock,
  onAddBlockIntoBox,
}: BlockLayerTreeProps) {
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderNode = (
    blk: CardBlock,
    idx: number,
    parentSpec: (childIdx: number) => DropTargetSpec,
    depth: number
  ) => {
    const isSel = selectedBlockId === blk.id;
    const nodeSpec = parentSpec(idx);
    const isHover = isSameDropTarget(activeDropTarget, nodeSpec);
    const displayName = blk.label?.trim() || blockTypeLabels[blk.kind];
    const isContainer = blk.kind === "box" || blk.kind === "columns";
    const isCollapsed = Boolean(collapsedIds[blk.id]);

    return (
      <div
        key={blk.id}
        data-drop-spec={encodeDropSpecAttr(nodeSpec)}
        onPointerDown={(e) =>
          onStartPointerDrag(e, {
            mode: "move",
            blockId: blk.id,
            isColumnsContainer: blk.kind === "columns",
            label: `ย้าย: ${displayName}`,
          })
        }
        className={`rounded-xl border transition select-none ${
          isHover
            ? "border-t-4 border-t-blue-600 bg-blue-50/70"
            : isSel
              ? "border-blue-600 bg-blue-50/50 shadow-2xs"
              : depth > 0
                ? "border-slate-200/90 bg-white"
                : "border-slate-200 bg-white"
        }`}
      >
        {/* Row Header */}
        <div
          onClick={(e) => {
            e.stopPropagation();
            onSelectBlock(blk.id);
          }}
          className="flex items-center justify-between gap-1 px-2 py-2 cursor-pointer"
        >
          <div className="flex items-center gap-1 min-w-0">
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400 cursor-grab" />
            {isContainer ? (
              <button
                type="button"
                data-no-drag="true"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(blk.id);
                }}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-600 hover:bg-slate-200/70"
                title={isCollapsed ? "กางรายการด้านใน" : "พับรายการด้านใน"}
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            ) : null}

            {blk.kind === "box" && (
              <Box className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            )}
            {blk.kind === "columns" && (
              <Columns3 className="h-3.5 w-3.5 shrink-0 text-blue-600" />
            )}

            <span className="text-xs font-bold text-slate-800 truncate">
              {depth === 0 ? `${idx + 1}. ` : ""}
              {displayName}
            </span>
            {blk.kind === "box" && (
              <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                {blk.flexDirection === "row" ? "Row" : "Col"} • {blk.blocks.length}
              </span>
            )}
            {blk.kind === "columns" && (
              <span className="shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
                {blk.columns.length} ช่อง
              </span>
            )}
          </div>

          {/* Row Actions */}
          <div
            className="flex items-center gap-0.5 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-no-drag="true"
              onClick={() => onMoveBlock(blk.id, -1)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-800"
              title="เลื่อนขึ้น (Alt+↑)"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-no-drag="true"
              onClick={() => onMoveBlock(blk.id, 1)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-800"
              title="เลื่อนลง (Alt+↓)"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-no-drag="true"
              onClick={() => onDuplicateBlock(blk.id)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-700"
              title="ทำซ้ำ (Ctrl+D)"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-no-drag="true"
              onClick={() => onRemoveBlock(blk.id)}
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
              title="ลบ (Delete)"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Collapsible Box Dropdown Body */}
        {blk.kind === "box" && !isCollapsed && (() => {
          const boxEndSpec: DropTargetSpec = {
            zone: "box",
            boxBlockId: blk.id,
            index: blk.blocks.length,
          };
          const isBoxEndHover = isSameDropTarget(activeDropTarget, boxEndSpec);

          return (
            <div
              data-drop-spec={encodeDropSpecAttr(boxEndSpec)}
              className={`mx-2 mb-2 rounded-lg border-l-2 border-indigo-300 pl-2 pr-1 py-1.5 space-y-1.5 transition ${
                isBoxEndHover ? "bg-blue-50/80 ring-1 ring-blue-500" : "bg-slate-50/70"
              }`}
            >
              {blk.blocks.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 bg-white/70 px-2 py-2 text-center text-[11px] text-slate-500">
                  กล่องยังว่าง — เลือกเพิ่มคอมโพเนนต์ด้านล่าง หรือลากมาวางได้เลย
                </div>
              ) : (
                blk.blocks.map((child, childIdx) =>
                  renderNode(
                    child,
                    childIdx,
                    (ci) => ({ zone: "box", boxBlockId: blk.id, index: ci }),
                    depth + 1
                  )
                )
              )}

              {/* Inline "+ เพิ่มคอมโพเนนต์ลงในกล่อง" Dropdown */}
              <div
                className="flex items-center gap-1 pt-0.5"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Plus className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                <select
                  value=""
                  onChange={(e) => {
                    const kind = e.target.value as CardBlockKind;
                    if (!kind) return;
                    onAddBlockIntoBox(blk.id, kind);
                    e.target.value = "";
                  }}
                  className="h-8 w-full rounded-lg border border-indigo-200 bg-white px-2 text-xs font-semibold text-indigo-800 hover:border-indigo-400 focus:border-blue-600 focus:outline-none cursor-pointer"
                >
                  <option value="">+ เพิ่มคอมโพเนนต์ลงในกล่องนี้...</option>
                  {ADD_INTO_BOX_OPTIONS.map((opt) => (
                    <option key={opt.kind} value={opt.kind}>
                      + {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          );
        })()}

        {/* Collapsible Columns Dropdown Body */}
        {blk.kind === "columns" && !isCollapsed && (
          <div className="mx-2 mb-2 space-y-1.5 border-l-2 border-blue-200 pl-2">
            {blk.columns.map((col, colIdx) => {
              const colEndSpec: DropTargetSpec = {
                zone: "column",
                columnsBlockId: blk.id,
                columnId: col.id,
                index: col.blocks.length,
              };
              const isColHover = isSameDropTarget(activeDropTarget, colEndSpec);
              return (
                <div
                  key={col.id}
                  data-drop-spec={encodeDropSpecAttr(colEndSpec)}
                  className={`rounded-lg border p-1.5 space-y-1 transition ${
                    isColHover
                      ? "border-blue-600 bg-blue-50"
                      : "border-slate-200 bg-slate-50/70"
                  }`}
                >
                  <div className="flex items-center justify-between px-1 text-[11px] font-bold text-slate-600">
                    <span>คอลัมน์ที่ {colIdx + 1}</span>
                    <span className="font-normal text-slate-400">ลากมาวางได้</span>
                  </div>
                  {col.blocks.map((child, childIdx) =>
                    renderNode(
                      child,
                      childIdx,
                      (ci) => ({
                        zone: "column",
                        columnsBlockId: blk.id,
                        columnId: col.id,
                        index: ci,
                      }),
                      depth + 1
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-1.5">
      {blocks.map((blk, idx) =>
        renderNode(blk, idx, (i) => ({ zone: "root", index: i }), 0)
      )}
    </div>
  );
}
