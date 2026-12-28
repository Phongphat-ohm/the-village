import type { ChangeEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, Plus, Trash2, Upload } from "lucide-react";
import {
  createEmptyColumnSlot,
  createNewBlock,
  createNewLeafBlock,
  TEMPLATE_VARIABLES,
  type A4PrintConfig,
  type BoxSpacing,
  type CardBlock,
  type CardContainerStyle,
  type ColumnSlot,
  type LeafCardBlock,
} from "../../../types/couponCard";
import { swal } from "../../../lib/swal";
import type { DesignerFontOption } from "../../../lib/designerFonts";
import type { DesignerColorPalette } from "../../../lib/designerPalettes";
import { CanvaColorPicker } from "../designer/CanvaColorPicker";
import { BackgroundImageControls } from "../designer/BackgroundImageControls";
import { TextContentSizeControls } from "../designer/TextContentSizeControls";
import { FlexBoxInspectorSection } from "../designer/FlexBoxInspectorSection";

function BoxSpacingEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: BoxSpacing;
  onChange: (next: BoxSpacing) => void;
}) {
  return (
    <div>
      <label className="text-xs font-bold text-slate-700">{label} (px)</label>
      <div className="mt-1.5 grid grid-cols-4 gap-2">
        {(
          [
            ["top", "บน"],
            ["right", "ขวา"],
            ["bottom", "ล่าง"],
            ["left", "ซ้าย"],
          ] as const
        ).map(([side, th]) => (
          <div key={side}>
            <span className="block text-xs font-medium text-slate-500 text-center mb-0.5">{th}</span>
            <input
              type="number"
              min="0"
              max="100"
              value={value[side]}
              onChange={(e) =>
                onChange({ ...value, [side]: Math.max(0, Number(e.target.value) || 0) })
              }
              className="h-9 w-full rounded-lg border border-slate-300 px-2 text-center text-sm font-mono-num font-semibold"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function compressUploadedImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("ไฟล์รูปภาพไม่ถูกต้อง"));
      img.onload = () => {
        const maxDim = 420;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(String(reader.result));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png", 0.9));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function BlockInspectorPanel({
  block,
  fonts = [],
  paletteColors,
  variables,
  onChange,
  onSelectChildBlock,
}: {
  block: CardBlock | null;
  fonts?: DesignerFontOption[];
  paletteColors?: DesignerColorPalette["colors"];
  variables?: Array<{ token: string; label: string }>;
  onChange: (updated: CardBlock) => void;
  onSelectChildBlock?: (id: string) => void;
}) {
  if (!block) {
    return (
      <div className="py-12 px-4 text-center text-sm text-slate-500 leading-relaxed">
        คลิกเลือกบล็อกจากรายการด้านซ้าย หรือคลิกบนตัวบัตรตรงกลางเพื่อปรับแต่งค่าต่าง ๆ
      </div>
    );
  }

  const handleImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || block.kind !== "image") return;
    try {
      const dataUrl = await compressUploadedImage(file);
      onChange({ ...block, dataUrl });
    } catch (err) {
      swal.toastError(String(err));
    }
  };

  const setColumnCount = (targetCount: number) => {
    if (block.kind !== "columns") return;
    const clamped = Math.max(1, Math.min(4, targetCount));
    const current = [...block.columns];
    if (clamped > current.length) {
      while (current.length < clamped) {
        current.push(createEmptyColumnSlot(1));
      }
    } else if (clamped < current.length) {
      // Merge blocks from removed trailing columns into the last surviving column so user never loses blocks!
      const removed = current.splice(clamped);
      const orphanBlocks = removed.flatMap((c) => c.blocks);
      if (orphanBlocks.length > 0 && current.length > 0) {
        const lastIdx = current.length - 1;
        current[lastIdx] = {
          ...current[lastIdx],
          blocks: [...current[lastIdx].blocks, ...orphanBlocks],
        };
      }
    }
    onChange({ ...block, columns: current });
  };

  const updateSingleColumn = (colId: string, patch: Partial<ColumnSlot>) => {
    if (block.kind !== "columns") return;
    onChange({
      ...block,
      columns: block.columns.map((c) => (c.id === colId ? { ...c, ...patch } : c)),
    });
  };

  return (
    <div className="space-y-4 text-sm">
      {/* Component Rename (Label) */}
      <div>
        <label className="block text-xs font-bold text-slate-700">
          ชื่อคอมโพเนนต์ (ตั้งชื่อเพื่อจำง่าย)
        </label>
        <input
          type="text"
          value={block.label ?? ""}
          onChange={(e) => onChange({ ...block, label: e.target.value })}
          placeholder="เช่น หัวบัตร, กล่องส่วนลด, โลโก้ร้าน..."
          className="mt-1.5 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm font-medium"
        />
      </div>

      {block.kind === "box" && (
        <FlexBoxInspectorSection
          block={block}
          paletteColors={paletteColors}
          onChange={onChange}
          createChildBlock={createNewBlock}
          onSelectChildBlock={onSelectChildBlock}
        />
      )}

      {/* Text / Badge content + variable chips */}
      {(block.kind === "text" || block.kind === "badge") && (
        <div className="space-y-2.5">
          <label className="block font-bold text-slate-800">
            ข้อความบนบัตร (พิมพ์ได้หลายบรรทัด)
          </label>
          <textarea
            rows={3}
            value={block.text}
            onChange={(e) => onChange({ ...block, text: e.target.value })}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm leading-relaxed"
          />
          {fonts.length > 0 && (
            <div>
              <label className="block text-xs font-bold text-slate-700">ฟอนต์เฉพาะบล็อกนี้</label>
              <select
                value={block.fontFamily ?? ""}
                onChange={(e) =>
                  onChange({ ...block, fontFamily: e.target.value || undefined })
                }
                className="mt-1 h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="">ใช้ฟอนต์หลักของบัตร (ค่าเริ่มต้น)</option>
                {fonts.map((f) => (
                  <option key={f.id} value={f.family}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1.5">
              กดเพื่อแทรกข้อมูลอัตโนมัติ:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(variables ?? TEMPLATE_VARIABLES).map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() =>
                    onChange({ ...block, text: `${block.text}${block.text ? " " : ""}${v.token}` })
                  }
                  className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  title={v.token}
                >
                  + {v.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label className="text-xs font-semibold text-slate-700">ขนาดตัวอักษร (px)</label>
              <input
                type="number"
                min="6"
                max="96"
                value={block.fontSize}
                onChange={(e) => onChange({ ...block, fontSize: Number(e.target.value) || 12 })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num font-semibold"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">สีตัวอักษร</label>
              <div className="mt-1">
                <CanvaColorPicker
                  value={block.color || "#0f172a"}
                  onChange={(color) => onChange({ ...block, color })}
                  paletteColors={paletteColors}
                />
              </div>
            </div>
          </div>

          {block.kind === "text" && (
            <div>
              <label className="text-xs font-semibold text-slate-700">ความหนาตัวอักษร</label>
              <select
                value={block.fontWeight}
                onChange={(e) =>
                  onChange({ ...block, fontWeight: e.target.value as "normal" | "bold" })
                }
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
              >
                <option value="normal">ตัวปกติ (Normal)</option>
                <option value="bold">ตัวหนา (Bold)</option>
              </select>
            </div>
          )}

          <TextContentSizeControls
            block={block}
            defaultLineHeight={block.kind === "badge" ? 1.25 : 1.35}
            onChange={(next) => onChange(next)}
          />
        </div>
      )}

      {/* Image settings */}
      {block.kind === "image" && (
        <div className="space-y-3">
          <label className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-400 bg-blue-50 px-4 text-sm font-bold text-blue-700 hover:bg-blue-100">
            <Upload className="h-4 w-4" />
            อัปโหลดรูปภาพ / โลโก้จากเครื่อง
            <input type="file" accept="image/*" onChange={handleImageFile} className="hidden" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700">ความกว้าง (px)</label>
              <input
                type="number"
                min="20"
                max="360"
                value={block.widthPx}
                onChange={(e) => onChange({ ...block, widthPx: Number(e.target.value) || 72 })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">ความสูง (px)</label>
              <input
                type="number"
                min="20"
                max="240"
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 48 })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">การปรับสัดส่วนภาพ</label>
            <select
              value={block.objectFit}
              onChange={(e) =>
                onChange({ ...block, objectFit: e.target.value as "contain" | "cover" })
              }
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
            >
              <option value="contain">แสดงครบตามสัดส่วน (Contain)</option>
              <option value="cover">ขยายเต็มกรอบ (Cover)</option>
            </select>
          </div>
        </div>
      )}

      {/* Barcode / QR settings */}
      {block.kind === "barcode" && (
        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">ชนิดรหัสสแกน</label>
            <select
              value={block.format}
              onChange={(e) => onChange({ ...block, format: e.target.value as "code128" | "qr" })}
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
            >
              <option value="code128">Barcode แท่ง 1D (Code128 — เครื่องยิงบาร์โค้ด)</option>
              <option value="qr">QR Code 2D</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700">ความสูง / ขนาด (px)</label>
              <input
                type="number"
                min="20"
                max="150"
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 38 })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">สีบาร์โค้ด</label>
              <input
                type="color"
                value={block.foregroundColor || "#0f172a"}
                onChange={(e) => onChange({ ...block, foregroundColor: e.target.value })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 cursor-pointer p-1"
              />
            </div>
          </div>
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={block.showCodeText}
              onChange={(e) => onChange({ ...block, showCodeText: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300"
            />
            แสดงตัวอักษรรหัสคูปองใต้บาร์โค้ด
          </label>
        </div>
      )}

      {/* Divider settings */}
      {block.kind === "divider" && (
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="text-xs font-semibold text-slate-700">รูปแบบเส้น</label>
            <select
              value={block.lineStyle}
              onChange={(e) =>
                onChange({ ...block, lineStyle: e.target.value as "solid" | "dashed" })
              }
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2 text-sm"
            >
              <option value="dashed">เส้นประ</option>
              <option value="solid">เส้นทึบ</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">ความหนา</label>
            <input
              type="number"
              min="1"
              max="6"
              value={block.thickness}
              onChange={(e) => onChange({ ...block, thickness: Number(e.target.value) || 1 })}
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2.5 text-sm font-mono-num"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">สีเส้น</label>
            <input
              type="color"
              value={block.lineColor || "#cbd5e1"}
              onChange={(e) => onChange({ ...block, lineColor: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 p-1"
            />
          </div>
        </div>
      )}

      {/* Spacer settings */}
      {block.kind === "spacer" && (
        <div>
          <label className="text-xs font-semibold text-slate-700">ความสูงช่องว่าง (px)</label>
          <input
            type="number"
            min="2"
            max="120"
            value={block.heightPx}
            onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 10 })}
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
          />
        </div>
      )}

      {/* Flexible Multi-Column Container Settings */}
      {block.kind === "columns" && (
        <div className="space-y-3.5">
          <div>
            <label className="text-xs font-bold text-slate-800">
              จำนวนคอลัมน์ในแถวนี้ (ลากบล็อกมาใส่แต่ละคอลัมน์ได้อิสระ)
            </label>
            <div className="mt-1.5 grid grid-cols-4 gap-2">
              {[1, 2, 3, 4].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setColumnCount(cnt)}
                  className={`h-10 rounded-xl border-2 text-sm font-bold transition ${
                    block.columns.length === cnt
                      ? "border-blue-700 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {cnt} คอลัมน์
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">
              ระยะห่างระหว่างคอลัมน์ (Gap px)
            </label>
            <input
              type="number"
              min="0"
              max="48"
              value={block.gapPx}
              onChange={(e) => onChange({ ...block, gapPx: Math.max(0, Number(e.target.value) || 0) })}
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
            />
          </div>

          {/* Per-column configuration cards */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">ตั้งค่าแต่ละคอลัมน์</span>
              {block.columns.length < 4 && (
                <button
                  type="button"
                  onClick={() => setColumnCount(block.columns.length + 1)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100"
                >
                  <Plus className="h-3.5 w-3.5" /> เพิ่มคอลัมน์
                </button>
              )}
            </div>

            {block.columns.map((col, idx) => {
              const totalW = block.columns.reduce((s, x) => s + Math.max(1, x.widthWeight || 1), 0);
              const pct = Math.round((Math.max(1, col.widthWeight || 1) / totalW) * 100);
              return (
                <div
                  key={col.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">
                      คอลัมน์ที่ {idx + 1}{" "}
                      <span className="font-mono-num text-xs font-semibold text-blue-700">
                        (~{pct}%)
                      </span>
                    </span>
                    {block.columns.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const remaining = block.columns.filter((c) => c.id !== col.id);
                          if (col.blocks.length > 0 && remaining.length > 0) {
                            remaining[0] = {
                              ...remaining[0],
                              blocks: [...remaining[0].blocks, ...col.blocks],
                            };
                          }
                          onChange({ ...block, columns: remaining });
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> ลบคอลัมน์
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs text-slate-600">สัดส่วนความกว้าง (1–10)</label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={col.widthWeight}
                        onChange={(e) =>
                          updateSingleColumn(col.id, {
                            widthWeight: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-mono-num font-semibold"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-600">แนวตั้งในคอลัมน์</label>
                      <select
                        value={col.verticalAlign}
                        onChange={(e) =>
                          updateSingleColumn(col.id, {
                            verticalAlign: e.target.value as ColumnSlot["verticalAlign"],
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm"
                      >
                        <option value="top">ชิดบน</option>
                        <option value="center">กึ่งกลาง</option>
                        <option value="bottom">ชิดล่าง</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs text-slate-600">พื้นหลังคอลัมน์</label>
                      <div className="mt-1 flex items-center gap-1">
                        <input
                          type="color"
                          value={col.backgroundColor || "#ffffff"}
                          onChange={(e) =>
                            updateSingleColumn(col.id, { backgroundColor: e.target.value })
                          }
                          className="h-9 w-11 rounded-lg border border-slate-300 bg-white p-0.5"
                        />
                        <button
                          type="button"
                          onClick={() => updateSingleColumn(col.id, { backgroundColor: "" })}
                          className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 hover:bg-slate-100"
                        >
                          โปร่งใส
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-slate-600">เพิ่มบล็อกใส่คอลัมน์ {idx + 1}</label>
                      <select
                        value=""
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const child = createNewLeafBlock(
                            e.target.value as LeafCardBlock["kind"]
                          );
                          updateSingleColumn(col.id, { blocks: [...col.blocks, child] });
                          onSelectChildBlock?.(child.id);
                        }}
                        className="mt-1 h-9 w-full rounded-lg border border-blue-300 bg-blue-50 px-2 text-xs font-bold text-blue-700"
                      >
                        <option value="">+ เลือกบล็อกที่จะใส่...</option>
                        <option value="text">ข้อความ (Text)</option>
                        <option value="badge">ป้ายส่วนลด (Badge)</option>
                        <option value="image">รูปภาพ / โลโก้</option>
                        <option value="barcode">บาร์โค้ด / QR</option>
                        <option value="divider">เส้นคั่น</option>
                        <option value="spacer">ช่องว่าง</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Alignment */}
      {block.kind !== "spacer" && block.kind !== "divider" && block.kind !== "columns" && (
        <div>
          <label className="text-xs font-bold text-slate-700">การจัดวางแนวนอน</label>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5">
            {(
              [
                ["left", "ชิดซ้าย", AlignLeft],
                ["center", "กึ่งกลาง", AlignCenter],
                ["right", "ชิดขวา", AlignRight],
              ] as const
            ).map(([al, lbl, Icon]) => (
              <button
                key={al}
                type="button"
                onClick={() => onChange({ ...block, align: al })}
                className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold ${
                  block.align === al
                    ? "border-blue-600 bg-blue-50 text-blue-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Common Margin & Padding & Box Decoration */}
      {block.kind !== "spacer" && (
        <>
          <BoxSpacingEditor
            label="ระยะห่างภายนอก (Margin)"
            value={block.margin}
            onChange={(margin) => onChange({ ...block, margin })}
          />
          {block.kind !== "divider" && (
            <>
              <BoxSpacingEditor
                label="ระยะขอบภายใน (Padding)"
                value={block.padding}
                onChange={(padding) => onChange({ ...block, padding })}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700">สีพื้นหลังบล็อก</label>
                  <div className="mt-1">
                    <CanvaColorPicker
                      value={block.backgroundColor || ""}
                      onChange={(backgroundColor) => onChange({ ...block, backgroundColor })}
                      paletteColors={paletteColors}
                      allowTransparent
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">มุมโค้ง (px)</label>
                  <input
                    type="number"
                    min="0"
                    max="32"
                    value={block.borderRadius}
                    onChange={(e) =>
                      onChange({ ...block, borderRadius: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700">ความหนาขอบ (px)</label>
                  <input
                    type="number"
                    min="0"
                    max="6"
                    value={block.borderWidth}
                    onChange={(e) =>
                      onChange({ ...block, borderWidth: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">สีเส้นขอบ</label>
                  <div className="mt-1">
                    <CanvaColorPicker
                      value={block.borderColor || "#cbd5e1"}
                      onChange={(borderColor) => onChange({ ...block, borderColor })}
                      paletteColors={paletteColors}
                    />
                  </div>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export function CardContainerInspector({
  container,
  paletteColors,
  onChange,
}: {
  container: CardContainerStyle;
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (next: CardContainerStyle) => void;
}) {
  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-700">สีพื้นหลังบัตร</label>
          <div className="mt-1">
            <CanvaColorPicker
              value={container.backgroundColor || "#ffffff"}
              onChange={(backgroundColor) => onChange({ ...container, backgroundColor })}
              paletteColors={paletteColors}
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-700">มุมโค้งบัตร (px)</label>
          <input
            type="number"
            min="0"
            max="32"
            value={container.borderRadius}
            onChange={(e) =>
              onChange({ ...container, borderRadius: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
          />
        </div>
      </div>

      <BackgroundImageControls
        label="ภาพพื้นหลังบัตรคูปอง"
        value={container.backgroundImage}
        paletteColors={paletteColors}
        onChange={(backgroundImage) => onChange({ ...container, backgroundImage })}
      />

      <div className="grid grid-cols-3 gap-2.5">
        <div>
          <label className="text-xs font-semibold text-slate-700">รูปแบบขอบ</label>
          <select
            value={container.borderStyle}
            onChange={(e) =>
              onChange({
                ...container,
                borderStyle: e.target.value as CardContainerStyle["borderStyle"],
              })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2 text-sm"
          >
            <option value="solid">เส้นทึบ</option>
            <option value="dashed">เส้นประ</option>
            <option value="none">ไม่มีขอบ</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-700">หนา (px)</label>
          <input
            type="number"
            min="0"
            max="6"
            value={container.borderWidth}
            onChange={(e) =>
              onChange({ ...container, borderWidth: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2.5 text-sm font-mono-num"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-700">สีขอบ</label>
          <div className="mt-1">
            <CanvaColorPicker
              value={container.borderColor || "#1e3a8a"}
              onChange={(borderColor) => onChange({ ...container, borderColor })}
              paletteColors={paletteColors}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-700">แถบสีด้านบน (Accent)</label>
          <div className="mt-1">
            <CanvaColorPicker
              value={container.accentBarColor || ""}
              onChange={(accentBarColor) =>
                onChange({
                  ...container,
                  accentBarColor,
                  accentBarHeight: accentBarColor ? Math.max(4, container.accentBarHeight) : 0,
                })
              }
              paletteColors={paletteColors}
              allowTransparent
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-700">ความสูงแถบสี (px)</label>
          <input
            type="number"
            min="0"
            max="24"
            value={container.accentBarHeight}
            onChange={(e) =>
              onChange({ ...container, accentBarHeight: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
          />
        </div>
      </div>

      <BoxSpacingEditor
        label="ระยะขอบภายในบัตร (Card Padding)"
        value={container.padding}
        onChange={(padding) => onChange({ ...container, padding })}
      />
    </div>
  );
}

export function A4SheetInspector({
  config,
  onChange,
}: {
  config: A4PrintConfig;
  onChange: (next: A4PrintConfig) => void;
}) {
  return (
    <div className="space-y-4 text-sm">
      <div>
        <label className="text-xs font-bold text-slate-800">จำนวนคอลัมน์บัตรบนกระดาษ A4</label>
        <div className="mt-1.5 grid grid-cols-3 gap-2">
          {([1, 2, 3] as const).map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => onChange({ ...config, columns: col })}
              className={`h-11 rounded-xl border-2 text-sm font-bold ${
                config.columns === col
                  ? "border-blue-700 bg-blue-50 text-blue-700"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {col} คอลัมน์
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="text-xs font-bold text-slate-800">แนวกระดาษ A4</label>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          {(
            [
              ["portrait", "แนวตั้ง (Portrait)"],
              ["landscape", "แนวนอน (Landscape)"],
            ] as const
          ).map(([ori, lbl]) => (
            <button
              key={ori}
              type="button"
              onClick={() => onChange({ ...config, orientation: ori })}
              className={`h-10 rounded-xl border-2 text-sm font-semibold ${
                config.orientation === ori
                  ? "border-blue-700 bg-blue-50 text-blue-700"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-700">ขอบกระดาษ A4 (mm)</label>
          <input
            type="number"
            min="5"
            max="30"
            value={config.pageMarginMm}
            onChange={(e) =>
              onChange({ ...config, pageMarginMm: Math.max(5, Number(e.target.value) || 10) })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-700">ระยะห่างระหว่างใบ (mm)</label>
          <input
            type="number"
            min="0"
            max="25"
            value={config.gapMm}
            onChange={(e) =>
              onChange({ ...config, gapMm: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
          />
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-slate-700">
          ความสูงบัตรคงที่ (mm — ใส่ 0 เพื่อปรับอัตโนมัติตามเนื้อหา)
        </label>
        <input
          type="number"
          min="0"
          max="260"
          value={config.cardHeightMm}
          onChange={(e) =>
            onChange({ ...config, cardHeightMm: Math.max(0, Number(e.target.value) || 0) })
          }
          className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-mono-num"
        />
      </div>

      <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 pt-1">
        <input
          type="checkbox"
          checked={config.showCutLines}
          onChange={(e) => onChange({ ...config, showCutLines: e.target.checked })}
          className="h-4 w-4 rounded border-slate-300"
        />
        แสดงเส้นประช่วยตัดกระดาษ (กรณีตั้งค่าบัตรไม่มีกรอบ)
      </label>
    </div>
  );
}
