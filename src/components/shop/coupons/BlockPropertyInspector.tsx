import type { ChangeEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, Upload } from "lucide-react";
import {
  TEMPLATE_VARIABLES,
  type A4PrintConfig,
  type BoxSpacing,
  type CardBlock,
  type CardContainerStyle,
} from "../../../types/couponCard";
import { swal } from "../../../lib/swal";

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
      <label className="text-[11px] font-semibold text-slate-600">{label} (px)</label>
      <div className="mt-1 grid grid-cols-4 gap-1.5">
        {(
          [
            ["top", "บน"],
            ["right", "ขวา"],
            ["bottom", "ล่าง"],
            ["left", "ซ้าย"],
          ] as const
        ).map(([side, th]) => (
          <div key={side}>
            <span className="block text-[10px] text-slate-400 text-center">{th}</span>
            <input
              type="number"
              min="0"
              max="80"
              value={value[side]}
              onChange={(e) => onChange({ ...value, [side]: Math.max(0, Number(e.target.value) || 0) })}
              className="w-full rounded border border-slate-300 px-1.5 py-1 text-center text-xs font-mono-num"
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
  onChange,
}: {
  block: CardBlock | null;
  onChange: (updated: CardBlock) => void;
}) {
  if (!block) {
    return (
      <div className="py-10 text-center text-xs text-slate-400">
        คลิกเลือกบล็อกจากรายการด้านซ้าย หรือคลิกบนตัวบัตรตรงกลางเพื่อปรับแต่ง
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

  return (
    <div className="space-y-3 text-xs">
      {/* Text / Badge content + variable chips */}
      {(block.kind === "text" || block.kind === "badge") && (
        <div className="space-y-1.5">
          <label className="font-semibold text-slate-700">ข้อความ (รองรับหลายบรรทัดและตัวแปร)</label>
          <textarea
            rows={2}
            value={block.text}
            onChange={(e) => onChange({ ...block, text: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <div className="flex flex-wrap gap-1">
            {TEMPLATE_VARIABLES.map((v) => (
              <button
                key={v.token}
                type="button"
                onClick={() => onChange({ ...block, text: `${block.text}${block.text ? " " : ""}${v.token}` })}
                className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 hover:bg-blue-100"
                title={v.token}
              >
                + {v.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="text-[11px] text-slate-600">ขนาดฟอนต์ (px)</label>
              <input
                type="number"
                min="8"
                max="42"
                value={block.fontSize}
                onChange={(e) => onChange({ ...block, fontSize: Number(e.target.value) || 12 })}
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600">สีตัวอักษร</label>
              <input
                type="color"
                value={block.color || "#0f172a"}
                onChange={(e) => onChange({ ...block, color: e.target.value })}
                className="mt-0.5 h-7 w-full rounded border border-slate-300 cursor-pointer"
              />
            </div>
          </div>

          {block.kind === "text" && (
            <div>
              <label className="text-[11px] text-slate-600">น้ำหนักตัวอักษร</label>
              <select
                value={block.fontWeight}
                onChange={(e) =>
                  onChange({ ...block, fontWeight: e.target.value as "normal" | "bold" })
                }
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
              >
                <option value="normal">ปกติ (Normal)</option>
                <option value="bold">ตัวหนา (Bold)</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* Image settings */}
      {block.kind === "image" && (
        <div className="space-y-2">
          <label className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 font-semibold text-blue-700 hover:bg-blue-100">
            <Upload className="h-3.5 w-3.5" />
            เลือกรูปภาพ / โลโก้จากเครื่อง
            <input type="file" accept="image/*" onChange={handleImageFile} className="hidden" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-600">ความกว้าง (px)</label>
              <input
                type="number"
                min="20"
                max="360"
                value={block.widthPx}
                onChange={(e) => onChange({ ...block, widthPx: Number(e.target.value) || 72 })}
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600">ความสูง (px)</label>
              <input
                type="number"
                min="20"
                max="240"
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 48 })}
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-slate-600">การปรับสัดส่วนภาพ</label>
            <select
              value={block.objectFit}
              onChange={(e) =>
                onChange({ ...block, objectFit: e.target.value as "contain" | "cover" })
              }
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            >
              <option value="contain">พอดีสัดส่วน (Contain)</option>
              <option value="cover">เต็มกรอบ (Cover)</option>
            </select>
          </div>
        </div>
      )}

      {/* Barcode / QR settings */}
      {block.kind === "barcode" && (
        <div className="space-y-2">
          <div>
            <label className="text-[11px] text-slate-600">รูปแบบรหัสสแกน</label>
            <select
              value={block.format}
              onChange={(e) =>
                onChange({ ...block, format: e.target.value as "code128" | "qr" })
              }
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            >
              <option value="code128">Barcode 1D (Code128 — เครื่องยิงบาร์โค้ด)</option>
              <option value="qr">QR Code 2D</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-600">ความสูง/ขนาด (px)</label>
              <input
                type="number"
                min="20"
                max="140"
                value={block.heightPx}
                onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 38 })}
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600">สีบาร์โค้ด</label>
              <input
                type="color"
                value={block.foregroundColor || "#0f172a"}
                onChange={(e) => onChange({ ...block, foregroundColor: e.target.value })}
                className="mt-0.5 h-7 w-full rounded border border-slate-300 cursor-pointer"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={block.showCodeText}
              onChange={(e) => onChange({ ...block, showCodeText: e.target.checked })}
              className="rounded border-slate-300"
            />
            แสดงตัวอักษรรหัสคูปองใต้บาร์โค้ด
          </label>
        </div>
      )}

      {/* Divider settings */}
      {block.kind === "divider" && (
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="text-[11px] text-slate-600">รูปแบบเส้น</label>
            <select
              value={block.lineStyle}
              onChange={(e) =>
                onChange({ ...block, lineStyle: e.target.value as "solid" | "dashed" })
              }
              className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1"
            >
              <option value="dashed">เส้นประ</option>
              <option value="solid">เส้นทึบ</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-600">ความหนา</label>
            <input
              type="number"
              min="1"
              max="6"
              value={block.thickness}
              onChange={(e) => onChange({ ...block, thickness: Number(e.target.value) || 1 })}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-600">สีเส้น</label>
            <input
              type="color"
              value={block.lineColor || "#cbd5e1"}
              onChange={(e) => onChange({ ...block, lineColor: e.target.value })}
              className="mt-0.5 h-7 w-full rounded border border-slate-300"
            />
          </div>
        </div>
      )}

      {/* Spacer settings */}
      {block.kind === "spacer" && (
        <div>
          <label className="text-[11px] text-slate-600">ความสูงช่องว่าง (px)</label>
          <input
            type="number"
            min="2"
            max="100"
            value={block.heightPx}
            onChange={(e) => onChange({ ...block, heightPx: Number(e.target.value) || 10 })}
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
          />
        </div>
      )}

      {/* Row settings */}
      {block.kind === "row" && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] text-slate-600">สัดส่วน ซ้าย : ขวา</label>
            <select
              value={block.ratio}
              onChange={(e) =>
                onChange({ ...block, ratio: e.target.value as typeof block.ratio })
              }
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1"
            >
              <option value="50-50">50% : 50%</option>
              <option value="65-35">65% : 35%</option>
              <option value="35-65">35% : 65%</option>
              <option value="70-30">70% : 30%</option>
              <option value="30-70">30% : 70%</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-600">ระยะห่างคอลัมน์ (px)</label>
            <input
              type="number"
              min="0"
              max="40"
              value={block.gapPx}
              onChange={(e) => onChange({ ...block, gapPx: Number(e.target.value) || 0 })}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
            />
          </div>
        </div>
      )}

      {/* Alignment */}
      {block.kind !== "spacer" && block.kind !== "divider" && block.kind !== "row" && (
        <div>
          <label className="text-[11px] font-semibold text-slate-600">การจัดวางแนวนอน</label>
          <div className="mt-1 grid grid-cols-3 gap-1">
            {(
              [
                ["left", "ซ้าย", AlignLeft],
                ["center", "กลาง", AlignCenter],
                ["right", "ขวา", AlignRight],
              ] as const
            ).map(([al, lbl, Icon]) => (
              <button
                key={al}
                type="button"
                onClick={() => onChange({ ...block, align: al })}
                className={`inline-flex items-center justify-center gap-1 rounded border py-1 font-medium ${
                  block.align === al
                    ? "border-blue-600 bg-blue-50 text-blue-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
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
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-600">สีพื้นหลังบล็อก</label>
                  <div className="mt-0.5 flex items-center gap-1">
                    <input
                      type="color"
                      value={block.backgroundColor || "#ffffff"}
                      onChange={(e) => onChange({ ...block, backgroundColor: e.target.value })}
                      className="h-7 w-9 rounded border border-slate-300"
                    />
                    <button
                      type="button"
                      onClick={() => onChange({ ...block, backgroundColor: "" })}
                      className="rounded border border-slate-200 px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-50"
                    >
                      โปร่งใส
                    </button>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] text-slate-600">มุมโค้ง (px)</label>
                  <input
                    type="number"
                    min="0"
                    max="32"
                    value={block.borderRadius}
                    onChange={(e) =>
                      onChange({ ...block, borderRadius: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-600">ความหนาขอบ (px)</label>
                  <input
                    type="number"
                    min="0"
                    max="6"
                    value={block.borderWidth}
                    onChange={(e) =>
                      onChange({ ...block, borderWidth: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-600">สีเส้นขอบ</label>
                  <input
                    type="color"
                    value={block.borderColor || "#cbd5e1"}
                    onChange={(e) => onChange({ ...block, borderColor: e.target.value })}
                    className="mt-0.5 h-7 w-full rounded border border-slate-300"
                  />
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
  onChange,
}: {
  container: CardContainerStyle;
  onChange: (next: CardContainerStyle) => void;
}) {
  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-[11px] text-slate-600">สีพื้นหลังบัตร</label>
          <input
            type="color"
            value={container.backgroundColor || "#ffffff"}
            onChange={(e) => onChange({ ...container, backgroundColor: e.target.value })}
            className="mt-0.5 h-7 w-full rounded border border-slate-300"
          />
        </div>
        <div>
          <label className="text-[11px] text-slate-600">มุมโค้งบัตร (px)</label>
          <input
            type="number"
            min="0"
            max="32"
            value={container.borderRadius}
            onChange={(e) =>
              onChange({ ...container, borderRadius: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="text-[11px] text-slate-600">รูปแบบขอบ</label>
          <select
            value={container.borderStyle}
            onChange={(e) =>
              onChange({
                ...container,
                borderStyle: e.target.value as CardContainerStyle["borderStyle"],
              })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1"
          >
            <option value="solid">เส้นทึบ</option>
            <option value="dashed">เส้นประ</option>
            <option value="none">ไม่มีขอบ</option>
          </select>
        </div>
        <div>
          <label className="text-[11px] text-slate-600">หนา (px)</label>
          <input
            type="number"
            min="0"
            max="6"
            value={container.borderWidth}
            onChange={(e) =>
              onChange({ ...container, borderWidth: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
          />
        </div>
        <div>
          <label className="text-[11px] text-slate-600">สีขอบ</label>
          <input
            type="color"
            value={container.borderColor || "#1e3a8a"}
            onChange={(e) => onChange({ ...container, borderColor: e.target.value })}
            className="mt-0.5 h-7 w-full rounded border border-slate-300"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-[11px] text-slate-600">แถบสีด้านบน (Accent)</label>
          <div className="mt-0.5 flex items-center gap-1">
            <input
              type="color"
              value={container.accentBarColor || "#1d4ed8"}
              onChange={(e) => onChange({ ...container, accentBarColor: e.target.value })}
              className="h-7 w-9 rounded border border-slate-300"
            />
            <button
              type="button"
              onClick={() => onChange({ ...container, accentBarColor: "", accentBarHeight: 0 })}
              className="rounded border border-slate-200 px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-50"
            >
              ซ่อน
            </button>
          </div>
        </div>
        <div>
          <label className="text-[11px] text-slate-600">ความสูงแถบสี (px)</label>
          <input
            type="number"
            min="0"
            max="20"
            value={container.accentBarHeight}
            onChange={(e) =>
              onChange({ ...container, accentBarHeight: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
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
    <div className="space-y-3 text-xs">
      <div>
        <label className="font-semibold text-slate-700">จำนวนคอลัมน์บนกระดาษ A4</label>
        <div className="mt-1 grid grid-cols-3 gap-1.5">
          {([1, 2, 3] as const).map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => onChange({ ...config, columns: col })}
              className={`rounded-lg border py-2 font-bold ${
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
        <label className="font-semibold text-slate-700">แนวกระดาษ A4</label>
        <div className="mt-1 grid grid-cols-2 gap-1.5">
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
              className={`rounded-lg border py-1.5 font-semibold ${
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

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-[11px] text-slate-600">ขอบกระดาษ A4 (mm)</label>
          <input
            type="number"
            min="5"
            max="30"
            value={config.pageMarginMm}
            onChange={(e) =>
              onChange({ ...config, pageMarginMm: Math.max(5, Number(e.target.value) || 10) })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
          />
        </div>
        <div>
          <label className="text-[11px] text-slate-600">ระยะห่างระหว่างใบ (mm)</label>
          <input
            type="number"
            min="0"
            max="25"
            value={config.gapMm}
            onChange={(e) =>
              onChange({ ...config, gapMm: Math.max(0, Number(e.target.value) || 0) })
            }
            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
          />
        </div>
      </div>

      <div>
        <label className="text-[11px] text-slate-600">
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
          className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono-num"
        />
      </div>

      <label className="flex items-center gap-2 text-slate-700 pt-1">
        <input
          type="checkbox"
          checked={config.showCutLines}
          onChange={(e) => onChange({ ...config, showCutLines: e.target.checked })}
          className="rounded border-slate-300"
        />
        แสดงเส้นประช่วยตัดกระดาษ (กรณีตั้งค่าบัตรไม่มีกรอบ)
      </label>
    </div>
  );
}
