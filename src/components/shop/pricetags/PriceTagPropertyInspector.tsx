import type { ChangeEvent } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns3,
  ImageUp,
  Info,
  Plus,
  Scissors,
  Trash2,
} from "lucide-react";
import {
  createEmptyColumnSlot,
  type BlockAlign,
  type BoxSpacing,
  type CardBlock,
  type ColumnSlot,
  type LeafCardBlock,
} from "../../../types/couponCard";
import { FlexBoxInspectorSection } from "../designer/FlexBoxInspectorSection";
import { CanvaColorPicker } from "../designer/CanvaColorPicker";
import { BackgroundImageControls } from "../designer/BackgroundImageControls";
import { TextContentSizeControls } from "../designer/TextContentSizeControls";
import type { DesignerFontOption } from "../../../lib/designerFonts";
import type { DesignerColorPalette } from "../../../lib/designerPalettes";
import {
  computePriceTagGridMetrics,
  createNewPriceTagBlock,
  createNewPriceTagLeafBlock,
  estimatePriceTagContentHeightMm,
  PRICE_TAG_SIZE_PRESETS,
  PRICE_TAG_VARIABLES,
  resolveEffectiveTagHeightMm,
  type PriceTagA4Config,
  type PriceTagContainerStyle,
  type PriceTagHeightMode,
  type PriceTagTemplate,
} from "../../../types/priceTag";

const LEAF_BLOCK_OPTIONS: Array<{ kind: LeafCardBlock["kind"]; label: string }> = [
  { kind: "text", label: "+ ข้อความ" },
  { kind: "badge", label: "+ ป้ายราคา" },
  { kind: "barcode", label: "+ บาร์โค้ด/QR" },
  { kind: "image", label: "+ รูปภาพ" },
  { kind: "divider", label: "+ เส้นคั่น" },
  { kind: "spacer", label: "+ ช่องว่าง" },
];

function BoxSpacingEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: BoxSpacing;
  onChange: (next: BoxSpacing) => void;
}) {
  const fields: Array<{ key: keyof BoxSpacing; title: string }> = [
    { key: "top", title: "บน" },
    { key: "right", title: "ขวา" },
    { key: "bottom", title: "ล่าง" },
    { key: "left", title: "ซ้าย" },
  ];
  return (
    <div>
      <label className="text-xs font-bold text-slate-700">{label} (px)</label>
      <div className="mt-1.5 grid grid-cols-4 gap-2">
        {fields.map((f) => (
          <div key={f.key}>
            <span className="block text-[11px] font-medium text-slate-500 text-center mb-0.5">
              {f.title}
            </span>
            <input
              type="number"
              min={0}
              max={64}
              value={value[f.key]}
              onChange={(e) => onChange({ ...value, [f.key]: Math.max(0, Number(e.target.value) || 0) })}
              className="h-9 w-full rounded-lg border border-slate-300 px-1.5 text-center font-mono-num text-sm"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function AlignPicker({ value, onChange }: { value: BlockAlign; onChange: (a: BlockAlign) => void }) {
  const items: Array<{ val: BlockAlign; icon: typeof AlignLeft; title: string }> = [
    { val: "left", icon: AlignLeft, title: "ชิดซ้าย" },
    { val: "center", icon: AlignCenter, title: "กึ่งกลาง" },
    { val: "right", icon: AlignRight, title: "ชิดขวา" },
  ];
  return (
    <div>
      <label className="text-xs font-bold text-slate-700">การจัดวางแนวนอน</label>
      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
        {items.map((it) => {
          const Icon = it.icon;
          return (
            <button
              key={it.val}
              type="button"
              onClick={() => onChange(it.val)}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition ${
                value === it.val
                  ? "border-blue-700 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {it.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PriceTagBlockInspector({
  block,
  fonts = [],
  paletteColors,
  onChange,
  onSelectChildBlock,
}: {
  block: CardBlock | null;
  fonts?: DesignerFontOption[];
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (updated: CardBlock) => void;
  onSelectChildBlock?: (id: string) => void;
}) {
  if (!block) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
        คลิกเลือกบล็อกบนป้ายราคา หรือจากรายการด้านซ้าย เพื่อปรับแต่งข้อความ สี และระยะห่าง
      </div>
    );
  }

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || block.kind !== "image") return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange({ ...block, dataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      {/* Component Rename (Label) */}
      <div>
        <label className="text-xs font-bold text-slate-700">ชื่อคอมโพเนนต์ (ตั้งชื่อเพื่อจำง่าย)</label>
        <input
          type="text"
          value={block.label ?? ""}
          onChange={(e) => onChange({ ...block, label: e.target.value })}
          placeholder="เช่น ชื่อสินค้า, ป้ายราคาหลัก, กล่องหัวป้าย..."
          className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-medium"
        />
      </div>

      {block.kind === "box" && (
        <FlexBoxInspectorSection
          block={block}
          paletteColors={paletteColors}
          onChange={onChange}
          createChildBlock={createNewPriceTagBlock}
          onSelectChildBlock={onSelectChildBlock}
        />
      )}

      {(block.kind === "text" || block.kind === "badge") && (
        <>
          <div>
            <label className="text-xs font-bold text-slate-700">ข้อความ / ตัวแปรสินค้า</label>
            <textarea
              rows={2}
              value={block.text}
              onChange={(e) => onChange({ ...block, text: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRICE_TAG_VARIABLES.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => onChange({ ...block, text: `${block.text}${v.token}` })}
                  className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                  title={`แทรก ${v.token}`}
                >
                  + {v.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700">ขนาดตัวอักษร (px)</label>
              <input
                type="number"
                min={6}
                max={96}
                value={block.fontSize}
                onChange={(e) => onChange({ ...block, fontSize: Number(e.target.value) || 12 })}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">สีตัวอักษร</label>
              <div className="mt-1.5">
                <CanvaColorPicker
                  value={block.color || "#0f172a"}
                  onChange={(color) => onChange({ ...block, color })}
                  paletteColors={paletteColors}
                />
              </div>
            </div>
          </div>

          {fonts.length > 0 && (
            <div>
              <label className="text-xs font-bold text-slate-700">ฟอนต์เฉพาะบล็อกนี้</label>
              <select
                value={block.fontFamily ?? ""}
                onChange={(e) =>
                  onChange({ ...block, fontFamily: e.target.value || undefined })
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="">ใช้ฟอนต์หลักของป้าย (ค่าเริ่มต้น)</option>
                {fonts.map((f) => (
                  <option key={f.id} value={f.family}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {block.kind === "text" && (
            <div>
              <label className="text-xs font-bold text-slate-700">ความหนาตัวอักษร</label>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {(["normal", "bold"] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onChange({ ...block, fontWeight: w })}
                    className={`h-10 rounded-lg border text-sm font-semibold ${
                      block.fontWeight === w
                        ? "border-blue-700 bg-blue-50 text-blue-700"
                        : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    {w === "bold" ? "ตัวหนา (Bold)" : "ตัวปกติ"}
                  </button>
                ))}
              </div>
            </div>
          )}

          <TextContentSizeControls
            block={block}
            defaultLineHeight={block.kind === "badge" ? 1.2 : 1.25}
            onChange={(next) => onChange(next)}
          />
        </>
      )}

      {block.kind === "image" && (
        <div className="space-y-3">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/50 px-4 py-3 text-sm font-bold text-blue-700 hover:bg-blue-50">
            <ImageUp className="h-4 w-4" />
            เลือกรูปภาพ / โลโก้ร้าน (PNG / JPG)
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700">กว้าง (px)</label>
              <input
                type="number"
                min={16}
                max={260}
                value={block.widthPx}
                onChange={(e) => onChange({ ...block, widthPx: Number(e.target.value) || 44 })}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">สูง (px)</label>
              <input
                type="number"
                min={16}
                max={160}
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 32 })}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
              />
            </div>
          </div>
        </div>
      )}

      {block.kind === "barcode" && (
        <div className="space-y-3">
          <div>
            <label className="text-xs font-bold text-slate-700">รูปแบบรหัสสินค้า</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {(["code128", "qr"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => onChange({ ...block, format: fmt })}
                  className={`h-10 rounded-lg border text-sm font-semibold ${
                    block.format === fmt
                      ? "border-blue-700 bg-blue-50 text-blue-700"
                      : "border-slate-300 bg-white text-slate-700"
                  }`}
                >
                  {fmt === "code128" ? "บาร์โค้ด Code128" : "QR Code"}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700">ความสูง (px)</label>
              <input
                type="number"
                min={16}
                max={100}
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 24 })}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">สีบาร์โค้ด</label>
              <div className="mt-1.5">
                <CanvaColorPicker
                  value={block.foregroundColor || "#0f172a"}
                  onChange={(foregroundColor) => onChange({ ...block, foregroundColor })}
                  paletteColors={paletteColors}
                />
              </div>
            </div>
          </div>
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={block.showCodeText}
              onChange={(e) => onChange({ ...block, showCodeText: e.target.checked })}
              className="h-4 w-4 rounded"
            />
            แสดงเลขบาร์โค้ด / SKU ใต้แท่งบาร์โค้ด
          </label>
        </div>
      )}

      {block.kind === "divider" && (
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="text-xs font-bold text-slate-700">ลักษณะเส้น</label>
            <select
              value={block.lineStyle}
              onChange={(e) =>
                onChange({ ...block, lineStyle: e.target.value as "solid" | "dashed" })
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2 text-sm"
            >
              <option value="solid">เส้นทึบ</option>
              <option value="dashed">เส้นประ</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">ความหนา</label>
            <input
              type="number"
              min={1}
              max={6}
              value={block.thickness}
              onChange={(e) => onChange({ ...block, thickness: Number(e.target.value) || 1 })}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2 font-mono-num text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">สีเส้น</label>
            <div className="mt-1.5">
              <CanvaColorPicker
                value={block.lineColor || "#cbd5e1"}
                onChange={(lineColor) => onChange({ ...block, lineColor })}
                paletteColors={paletteColors}
              />
            </div>
          </div>
        </div>
      )}

      {block.kind === "spacer" && (
        <div>
          <label className="text-xs font-bold text-slate-700">ความสูงช่องว่าง (px)</label>
          <input
            type="number"
            min={2}
            max={60}
            value={block.heightPx}
            onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 6 })}
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
          />
        </div>
      )}

      {block.kind === "columns" && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
          <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
            <Columns3 className="h-4 w-4 text-blue-700" />
            ตั้งค่าคอลัมน์ในป้าย (1–4 คอลัมน์)
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => {
                  const cur = block.columns;
                  if (count === cur.length) return;
                  if (count > cur.length) {
                    const added: ColumnSlot[] = Array.from({ length: count - cur.length }, () =>
                      createEmptyColumnSlot(1, [])
                    );
                    onChange({ ...block, columns: [...cur, ...added] });
                  } else {
                    const kept = cur.slice(0, count);
                    const overflow = cur.slice(count).flatMap((c) => c.blocks);
                    if (overflow.length > 0 && kept.length > 0) {
                      kept[kept.length - 1] = {
                        ...kept[kept.length - 1],
                        blocks: [...kept[kept.length - 1].blocks, ...overflow],
                      };
                    }
                    onChange({ ...block, columns: kept });
                  }
                }}
                className={`h-9 rounded-lg border font-mono-num text-xs font-bold ${
                  block.columns.length === count
                    ? "border-blue-700 bg-blue-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {count} ช่อง
              </button>
            ))}
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700">ช่องไฟระหว่างคอลัมน์ (px)</label>
            <input
              type="number"
              min={0}
              max={24}
              value={block.gapPx}
              onChange={(e) => onChange({ ...block, gapPx: Math.max(0, Number(e.target.value) || 0) })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono-num text-sm"
            />
          </div>

          <div className="space-y-2">
            {block.columns.map((col, colIdx) => {
              const updateCol = (patch: Partial<ColumnSlot>) =>
                onChange({
                  ...block,
                  columns: block.columns.map((c) => (c.id === col.id ? { ...c, ...patch } : c)),
                });
              return (
                <div key={col.id} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">คอลัมน์ที่ {colIdx + 1}</span>
                    {block.columns.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const remaining = block.columns.filter((c) => c.id !== col.id);
                          onChange({ ...block, columns: remaining });
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="ลบคอลัมน์นี้"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <span className="text-[11px] text-slate-500">สัดส่วนกว้าง</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={col.widthWeight}
                        onChange={(e) =>
                          updateCol({ widthWeight: Math.max(1, Number(e.target.value) || 1) })
                        }
                        className="mt-0.5 h-8 w-full rounded border border-slate-300 px-2 font-mono-num text-xs"
                      />
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500">แนวตั้ง</span>
                      <select
                        value={col.verticalAlign}
                        onChange={(e) =>
                          updateCol({ verticalAlign: e.target.value as ColumnSlot["verticalAlign"] })
                        }
                        className="mt-0.5 h-8 w-full rounded border border-slate-300 px-1 text-xs"
                      >
                        <option value="top">บน</option>
                        <option value="center">กลาง</option>
                        <option value="bottom">ล่าง</option>
                      </select>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500">สีพื้นหลัง</span>
                      <div className="mt-0.5">
                        <CanvaColorPicker
                          value={col.backgroundColor || ""}
                          onChange={(backgroundColor) => updateCol({ backgroundColor })}
                          paletteColors={paletteColors}
                          allowTransparent
                          compact
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {LEAF_BLOCK_OPTIONS.map((opt) => (
                      <button
                        key={opt.kind}
                        type="button"
                        onClick={() => {
                          const created = createNewPriceTagLeafBlock(opt.kind);
                          updateCol({ blocks: [...col.blocks, created] });
                          onSelectChildBlock?.(created.id);
                        }}
                        className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Plus className="h-3 w-3" />
                        {opt.label.replace("+ ", "")}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {block.kind !== "divider" && block.kind !== "spacer" && (
        <AlignPicker value={block.align} onChange={(align) => onChange({ ...block, align })} />
      )}

      {/* Inner block styling — inner blocks (e.g. badge) can still adjust borderRadius */}
      {block.kind !== "spacer" && block.kind !== "divider" && (
        <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
          <div>
            <label className="text-xs font-bold text-slate-700">สีพื้นหลังบล็อก</label>
            <div className="mt-1.5">
              <CanvaColorPicker
                value={block.backgroundColor || ""}
                onChange={(backgroundColor) => onChange({ ...block, backgroundColor })}
                paletteColors={paletteColors}
                allowTransparent
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">มุมมนบล็อกย่อย (px)</label>
            <input
              type="number"
              min={0}
              max={24}
              value={block.borderRadius}
              onChange={(e) =>
                onChange({ ...block, borderRadius: Math.max(0, Number(e.target.value) || 0) })
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
            />
          </div>
        </div>
      )}

      <div className="space-y-3 border-t border-slate-200 pt-3">
        <BoxSpacingEditor
          label="ระยะห่างภายนอก (Margin)"
          value={block.margin}
          onChange={(margin) => onChange({ ...block, margin })}
        />
        {block.kind !== "spacer" && block.kind !== "divider" && (
          <BoxSpacingEditor
            label="ระยะห่างภายใน (Padding)"
            value={block.padding}
            onChange={(padding) => onChange({ ...block, padding })}
          />
        )}
      </div>
    </div>
  );
}

export function PriceTagContainerInspector({
  container,
  paletteColors,
  onChange,
}: {
  container: PriceTagContainerStyle;
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (next: PriceTagContainerStyle) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
        <div>
          <div className="font-bold">กรอบป้ายราคาล็อกมุมเหลี่ยม 0px และวางชิดกัน 0mm</div>
          <p className="mt-0.5 text-amber-800">
            ไม่สามารถกำหนดความโค้งมนที่กรอบป้ายได้ เพื่อให้กรีดตัดเป็นเส้นตรงได้สะดวกรวดเร็ว (บล็อกย่อยด้านในยังปรับมุมมนได้)
          </p>
        </div>
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700">สีพื้นหลังป้ายราคา</label>
        <div className="mt-1.5">
          <CanvaColorPicker
            value={container.backgroundColor || "#ffffff"}
            onChange={(backgroundColor) => onChange({ ...container, backgroundColor })}
            paletteColors={paletteColors}
          />
        </div>
      </div>

      <BackgroundImageControls
        label="ภาพพื้นหลังป้ายราคา"
        value={container.backgroundImage}
        paletteColors={paletteColors}
        onChange={(backgroundImage) => onChange({ ...container, backgroundImage })}
      />

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-700">สีแถบคาดด้านบน</label>
          <div className="mt-1.5">
            <CanvaColorPicker
              value={container.accentBarColor || "#1d4ed8"}
              onChange={(accentBarColor) => onChange({ ...container, accentBarColor })}
              paletteColors={paletteColors}
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">ความสูงแถบคาด (px)</label>
          <input
            type="number"
            min={0}
            max={24}
            value={container.accentBarHeight}
            onChange={(e) =>
              onChange({ ...container, accentBarHeight: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
          />
        </div>
      </div>

      <BoxSpacingEditor
        label="ระยะขอบด้านในป้าย (Padding)"
        value={container.padding}
        onChange={(padding) => onChange({ ...container, padding })}
      />
    </div>
  );
}

export function PriceTagA4Inspector({
  config,
  template,
  measuredHeightMm,
  paletteColors,
  onChange,
}: {
  config: PriceTagA4Config;
  template: PriceTagTemplate;
  measuredHeightMm?: number | null;
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (next: PriceTagA4Config) => void;
}) {
  const heightMode: PriceTagHeightMode = config.heightMode ?? "manual";
  const effectiveHeightMm = resolveEffectiveTagHeightMm(template, config, measuredHeightMm);
  const effectiveConfig = { ...config, tagHeightMm: effectiveHeightMm };
  const metrics = computePriceTagGridMetrics(effectiveConfig);
  const autoContentMm =
    measuredHeightMm && measuredHeightMm > 0
      ? measuredHeightMm
      : estimatePriceTagContentHeightMm(template, config);

  return (
    <div className="space-y-4">
      {/* Quick Size Presets */}
      <div>
        <label className="text-xs font-bold text-slate-700">ขนาดป้ายยอดนิยมบนกระดาษ A4</label>
        <div className="mt-1.5 space-y-1.5">
          {PRICE_TAG_SIZE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange({ ...config, ...p.config, heightMode: "manual" })}
              className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:border-blue-500 hover:bg-blue-50"
            >
              <span className="text-xs font-bold text-slate-800">{p.label}</span>
              <span className="font-mono-num text-[11px] font-medium text-slate-500">{p.desc}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Columns 1..5 */}
      <div>
        <label className="text-xs font-bold text-slate-700">จำนวนคอลัมน์บน A4 (วางชิดกัน 0mm)</label>
        <div className="mt-1.5 grid grid-cols-5 gap-1.5">
          {([1, 2, 3, 4, 5] as const).map((cols) => (
            <button
              key={cols}
              type="button"
              onClick={() => onChange({ ...config, columns: cols })}
              className={`h-10 rounded-lg border font-mono-num text-sm font-bold ${
                config.columns === cols
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {cols}
            </button>
          ))}
        </div>
      </div>

      {/* Orientation */}
      <div>
        <label className="text-xs font-bold text-slate-700">แนวกระดาษ A4</label>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          {(["portrait", "landscape"] as const).map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => onChange({ ...config, orientation: o })}
              className={`h-10 rounded-lg border text-sm font-semibold ${
                config.orientation === o
                  ? "border-blue-700 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700"
              }`}
            >
              {o === "portrait" ? "แนวตั้ง (Portrait)" : "แนวนอน (Landscape)"}
            </button>
          ))}
        </div>
      </div>

      {/* Height Calculation Mode */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <label className="text-xs font-bold text-slate-700">โหมดคำนวณความสูงป้าย</label>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["auto_content", "อัตโนมัติ (พอดีเนื้อหา)"],
              ["auto_rows", "เต็มแผ่น (ตามแถว)"],
              ["manual", "กำหนดเอง (mm)"],
            ] as const
          ).map(([mode, lbl]) => (
            <button
              key={mode}
              type="button"
              onClick={() =>
                onChange({
                  ...config,
                  heightMode: mode,
                  tagHeightMm: mode === "manual" ? effectiveHeightMm : config.tagHeightMm,
                })
              }
              className={`rounded-lg border px-2 py-2 text-[11px] font-bold leading-tight transition ${
                heightMode === mode
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {heightMode === "auto_content" && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            คำนวณอัตโนมัติจากบล็อกและฟอนต์บนป้าย:{" "}
            <b className="font-mono-num">{autoContentMm.toFixed(1)} mm</b> (ปรับเปลี่ยนให้อัตโนมัติเมื่อแก้บล็อก)
          </div>
        )}

        {heightMode === "auto_rows" && (
          <div>
            <label className="text-xs font-bold text-slate-700">จำนวนแถวต่อ 1 แผ่น A4</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={16}
                value={config.targetRowsPerPage ?? 8}
                onChange={(e) =>
                  onChange({
                    ...config,
                    targetRowsPerPage: Math.max(1, Math.min(16, Number(e.target.value) || 8)),
                  })
                }
                className="h-9 w-20 rounded-lg border border-slate-300 bg-white px-2.5 text-center font-mono-num text-sm font-bold"
              />
              <span className="text-xs text-slate-600">
                แถว → สูงป้ายละ <b className="font-mono-num text-blue-700">{effectiveHeightMm.toFixed(1)} mm</b>
              </span>
            </div>
          </div>
        )}

        {heightMode === "manual" && (
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="text-xs font-bold text-slate-700">ความสูงป้าย (mm)</label>
              <input
                type="number"
                min={18}
                max={140}
                step={0.5}
                value={config.tagHeightMm}
                onChange={(e) =>
                  onChange({ ...config, tagHeightMm: Math.max(18, Number(e.target.value) || 35) })
                }
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono-num text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => onChange({ ...config, tagHeightMm: autoContentMm })}
              className="h-10 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
              title="ปรับความสูงให้พอดีกับบล็อกปัจจุบัน"
            >
              พอดีเนื้อหา ({autoContentMm}mm)
            </button>
          </div>
        )}
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700">ขอบกระดาษ A4 (mm)</label>
        <input
          type="number"
          min={0}
          max={25}
          value={config.pageMarginMm}
          onChange={(e) =>
            onChange({ ...config, pageMarginMm: Math.max(0, Number(e.target.value) || 0) })
          }
          className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm"
        />
      </div>

      {/* Shared Cutting Line */}
      <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
        <div>
          <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
            <Scissors className="h-3.5 w-3.5 text-slate-500" /> เส้นตัดแบ่งป้าย
          </label>
          <select
            value={config.cutLineStyle}
            onChange={(e) =>
              onChange({
                ...config,
                cutLineStyle: e.target.value as PriceTagA4Config["cutLineStyle"],
              })
            }
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
          >
            <option value="solid">เส้นทึบบาง (แนะนำ)</option>
            <option value="dashed">เส้นประบาง</option>
            <option value="none">ไม่แสดงเส้น</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-700">สีเส้นตัด</label>
          <div className="mt-1.5">
            <CanvaColorPicker
              value={config.cutLineColor || "#94a3b8"}
              onChange={(cutLineColor) => onChange({ ...config, cutLineColor })}
              paletteColors={paletteColors}
            />
          </div>
        </div>
      </div>

      {/* Live Sheet Summary */}
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 space-y-1">
        <div className="font-bold">สรุปขนาดป้ายต่อแผ่น A4 (วางชิดกัน 0mm)</div>
        <div className="font-mono-num">
          • ขนาดป้ายจริง: <b>{metrics.tagWidthMm.toFixed(1)} × {effectiveHeightMm.toFixed(1)} mm</b>
        </div>
        <div className="font-mono-num">
          • จัดเรียง: <b>{config.columns} คอลัมน์ × {metrics.rowsPerPage} แถว = {metrics.perPage} ป้าย/แผ่น</b>
        </div>
      </div>
    </div>
  );
}
