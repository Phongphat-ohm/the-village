import { Box, Plus } from "lucide-react";
import type { DesignerColorPalette } from "../../../lib/designerPalettes";
import type {
  BoxAlignItems,
  BoxCardBlock,
  BoxFlexDirection,
  BoxJustifyContent,
  LeafCardBlock,
} from "../../../types/couponCard";
import { CanvaColorPicker } from "./CanvaColorPicker";

const CHILD_OPTIONS: Array<{ kind: LeafCardBlock["kind"]; label: string }> = [
  { kind: "text", label: "ข้อความ" },
  { kind: "badge", label: "ป้ายเด่น" },
  { kind: "barcode", label: "บาร์โค้ด/QR" },
  { kind: "image", label: "รูปภาพ" },
  { kind: "divider", label: "เส้นคั่น" },
  { kind: "spacer", label: "ช่องว่าง" },
];

export function FlexBoxInspectorSection({
  block,
  paletteColors,
  onChange,
  createChildLeaf,
  onSelectChildBlock,
}: {
  block: BoxCardBlock;
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (updated: BoxCardBlock) => void;
  createChildLeaf: (kind: LeafCardBlock["kind"]) => LeafCardBlock;
  onSelectChildBlock?: (id: string) => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
      <div className="flex items-center gap-2 text-sm font-bold text-indigo-900">
        <Box className="h-4 w-4 text-indigo-700" />
        ตั้งค่ากล่องจัดวาง (Flex Box)
      </div>

      {/* Direction */}
      <div>
        <label className="text-xs font-bold text-slate-700">ทิศทางการเรียง (Flex Direction)</label>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          {(
            [
              ["row", "แนวนอน (Row →)"],
              ["column", "แนวตั้ง (Column ↓)"],
            ] as Array<[BoxFlexDirection, string]>
          ).map(([dir, lbl]) => (
            <button
              key={dir}
              type="button"
              onClick={() => onChange({ ...block, flexDirection: dir })}
              className={`h-9 rounded-lg border text-xs font-bold transition ${
                block.flexDirection === dir
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Justify & Align */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs font-bold text-slate-700">จัดเรียงแกนหลัก (Justify)</label>
          <select
            value={block.justifyContent}
            onChange={(e) =>
              onChange({ ...block, justifyContent: e.target.value as BoxJustifyContent })
            }
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium"
          >
            <option value="flex-start">ชิดเริ่มต้น (Start)</option>
            <option value="center">กึ่งกลาง (Center)</option>
            <option value="flex-end">ชิดท้าย (End)</option>
            <option value="space-between">กระจายชิดขอบ (Between)</option>
            <option value="space-around">กระจายเท่ากัน (Around)</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">จัดเรียงแกนรอง (Align)</label>
          <select
            value={block.alignItems}
            onChange={(e) => onChange({ ...block, alignItems: e.target.value as BoxAlignItems })}
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium"
          >
            <option value="flex-start">ชิดบน/ซ้าย (Start)</option>
            <option value="center">กึ่งกลาง (Center)</option>
            <option value="flex-end">ชิดล่าง/ขวา (End)</option>
            <option value="stretch">ยืดเต็มช่อง (Stretch)</option>
          </select>
        </div>
      </div>

      {/* Gap & Wrap */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs font-bold text-slate-700">ช่องไฟระหว่างบล็อก (Gap px)</label>
          <input
            type="number"
            min={0}
            max={40}
            value={block.gapPx}
            onChange={(e) =>
              onChange({ ...block, gapPx: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono-num text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">ขึ้นบรรทัดใหม่ (Wrap)</label>
          <select
            value={block.flexWrap || "nowrap"}
            onChange={(e) =>
              onChange({ ...block, flexWrap: e.target.value as "nowrap" | "wrap" })
            }
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium"
          >
            <option value="nowrap">บรรทัดเดียว (No Wrap)</option>
            <option value="wrap">ขึ้นบรรทัดอัตโนมัติ (Wrap)</option>
          </select>
        </div>
      </div>

      {/* Border */}
      <div className="grid grid-cols-3 gap-2 border-t border-indigo-200/70 pt-2.5">
        <div>
          <label className="text-xs font-bold text-slate-700">ความหนาขอบ</label>
          <input
            type="number"
            min={0}
            max={6}
            value={block.borderWidth}
            onChange={(e) =>
              onChange({ ...block, borderWidth: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono-num text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">เส้นขอบ</label>
          <select
            value={block.borderStyle || "solid"}
            onChange={(e) =>
              onChange({ ...block, borderStyle: e.target.value as "solid" | "dashed" })
            }
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-1.5 text-xs"
          >
            <option value="solid">เส้นทึบ</option>
            <option value="dashed">เส้นประ</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">สีขอบ</label>
          <div className="mt-1">
            <CanvaColorPicker
              value={block.borderColor || "#cbd5e1"}
              onChange={(borderColor) => onChange({ ...block, borderColor })}
              paletteColors={paletteColors}
              compact
            />
          </div>
        </div>
      </div>

      {/* Quick Add Child Block */}
      <div className="border-t border-indigo-200/70 pt-2.5">
        <label className="text-xs font-bold text-slate-700">
          เพิ่มบล็อกลงในกล่องนี้ ({block.blocks.length} ชิ้น)
        </label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {CHILD_OPTIONS.map((opt) => (
            <button
              key={opt.kind}
              type="button"
              onClick={() => {
                const created = createChildLeaf(opt.kind);
                onChange({ ...block, blocks: [...block.blocks, created] });
                onSelectChildBlock?.(created.id);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              <Plus className="h-3 w-3" />
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
