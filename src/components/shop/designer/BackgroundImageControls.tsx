import type { ChangeEvent } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import type {
  BackgroundImageStyle,
  BgImageFit,
  BgImageRepeat,
} from "../../../types/couponCard";
import type { DesignerColorPalette } from "../../../lib/designerPalettes";
import { CanvaColorPicker } from "./CanvaColorPicker";
import { swal } from "../../../lib/swal";

const DEFAULT_BG_IMAGE: Omit<BackgroundImageStyle, "dataUrl"> = {
  fit: "cover",
  scalePct: 100,
  posX: 50,
  posY: 50,
  repeat: "no-repeat",
  opacity: 100,
  blurPx: 0,
  overlayColor: "",
  overlayOpacity: 0,
};

const ANCHOR_POINTS: Array<{ x: number; y: number; title: string }> = [
  { x: 0, y: 0, title: "บนซ้าย" },
  { x: 50, y: 0, title: "บนกลาง" },
  { x: 100, y: 0, title: "บนขวา" },
  { x: 0, y: 50, title: "กลางซ้าย" },
  { x: 50, y: 50, title: "กึ่งกลาง" },
  { x: 100, y: 50, title: "กลางขวา" },
  { x: 0, y: 100, title: "ล่างซ้าย" },
  { x: 50, y: 100, title: "ล่างกลาง" },
  { x: 100, y: 100, title: "ล่างขวา" },
];

interface BackgroundImageControlsProps {
  label?: string;
  value?: BackgroundImageStyle | null;
  paletteColors?: DesignerColorPalette["colors"];
  onChange: (next: BackgroundImageStyle | null) => void;
}

export function BackgroundImageControls({
  label = "ภาพพื้นหลัง (Background Image)",
  value,
  paletteColors,
  onChange,
}: BackgroundImageControlsProps) {
  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      swal.toastError("กรุณาเลือกไฟล์รูปภาพขนาดไม่เกิน 3 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange({
          ...(value ?? DEFAULT_BG_IMAGE),
          dataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const patch = (partial: Partial<BackgroundImageStyle>) => {
    if (!value) return;
    onChange({ ...value, ...partial });
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-800">{label}</span>
        {value?.dataUrl && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-600 hover:bg-red-100"
          >
            <Trash2 className="h-3 w-3" />
            ลบภาพพื้นหลัง
          </button>
        )}
      </div>

      {!value?.dataUrl ? (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-slate-300 bg-white px-3 py-4 text-center hover:border-blue-400 hover:bg-blue-50/40 transition">
          <ImagePlus className="h-5 w-5 text-blue-600" />
          <span className="text-xs font-bold text-slate-700">คลิกอัปโหลดภาพพื้นหลัง</span>
          <span className="text-[10px] text-slate-400">PNG, JPG, WebP, SVG (ไม่เกิน 3 MB)</span>
          <input
            type="file"
            accept="image/*"
            onChange={handleFileUpload}
            className="hidden"
          />
        </label>
      ) : (
        <div className="space-y-3">
          {/* Thumbnail + Replace button */}
          <div className="flex items-center gap-2.5">
            <div
              className="h-12 w-20 shrink-0 rounded-lg border border-slate-300 bg-white overflow-hidden"
              style={{
                backgroundImage: `url("${value.dataUrl}")`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }}
            />
            <label className="flex-1 cursor-pointer inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 text-xs font-bold text-blue-700 hover:bg-blue-50">
              <ImagePlus className="h-3.5 w-3.5" />
              เปลี่ยนรูปพื้นหลัง
              <input
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          {/* Fit Mode */}
          <div>
            <label className="text-[11px] font-bold text-slate-700">รูปแบบการแสดงผล (Fit)</label>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {(
                [
                  ["cover", "เต็มกรอบ (Cover)"],
                  ["contain", "พอดีรูป (Contain)"],
                  ["fill", "ยืดเต็ม (Fill)"],
                  ["custom", "กำหนดขนาด (%)"],
                ] as Array<[BgImageFit, string]>
              ).map(([fit, lbl]) => (
                <button
                  key={fit}
                  type="button"
                  onClick={() => patch({ fit })}
                  className={`h-8 rounded-lg border text-[11px] font-bold transition ${
                    value.fit === fit
                      ? "border-blue-700 bg-blue-700 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Scale % */}
          {value.fit === "custom" && (
            <div>
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                <span>ขนาดภาพ (Scale)</span>
                <span className="font-mono-num text-blue-700">{value.scalePct ?? 100}%</span>
              </div>
              <input
                type="range"
                min={15}
                max={300}
                step={5}
                value={value.scalePct ?? 100}
                onChange={(e) => patch({ scalePct: Number(e.target.value) })}
                className="mt-1 w-full accent-blue-700"
              />
            </div>
          )}

          {/* 9-Point Position Anchor + Fine X/Y Sliders */}
          <div className="grid grid-cols-12 gap-2.5 items-center">
            <div className="col-span-4">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                จุดวางภาพ
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-white p-1">
                {ANCHOR_POINTS.map((pt) => {
                  const active = value.posX === pt.x && value.posY === pt.y;
                  return (
                    <button
                      key={pt.title}
                      type="button"
                      title={pt.title}
                      onClick={() => patch({ posX: pt.x, posY: pt.y })}
                      className={`h-5 rounded transition ${
                        active
                          ? "bg-blue-700"
                          : "bg-slate-100 hover:bg-blue-200"
                      }`}
                    />
                  );
                })}
              </div>
            </div>
            <div className="col-span-8 space-y-1.5">
              <div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>ตำแหน่งแนวนอน (X)</span>
                  <span className="font-mono-num font-bold">{value.posX}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={value.posX}
                  onChange={(e) => patch({ posX: Number(e.target.value) })}
                  className="w-full accent-blue-700"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>ตำแหน่งแนวตั้ง (Y)</span>
                  <span className="font-mono-num font-bold">{value.posY}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={value.posY}
                  onChange={(e) => patch({ posY: Number(e.target.value) })}
                  className="w-full accent-blue-700"
                />
              </div>
            </div>
          </div>

          {/* Repeat */}
          <div>
            <label className="text-[11px] font-bold text-slate-700">การเรียงซ้ำ (Repeat)</label>
            <select
              value={value.repeat || "no-repeat"}
              onChange={(e) => patch({ repeat: e.target.value as BgImageRepeat })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium"
            >
              <option value="no-repeat">ไม่ซ้ำ (No Repeat)</option>
              <option value="repeat">เรียงซ้ำทั้งหมด (Tile Pattern)</option>
              <option value="repeat-x">เรียงซ้ำแนวนอน (Repeat-X)</option>
              <option value="repeat-y">เรียงซ้ำแนวตั้ง (Repeat-Y)</option>
            </select>
          </div>

          {/* Opacity & Blur */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <div className="flex justify-between text-[11px] font-bold text-slate-700">
                <span>ความทึบภาพ</span>
                <span className="font-mono-num text-blue-700">{value.opacity}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={100}
                step={5}
                value={value.opacity}
                onChange={(e) => patch({ opacity: Number(e.target.value) })}
                className="mt-1 w-full accent-blue-700"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-bold text-slate-700">
                <span>ความเบลอ (Blur)</span>
                <span className="font-mono-num text-blue-700">{value.blurPx}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={16}
                step={1}
                value={value.blurPx}
                onChange={(e) => patch({ blurPx: Number(e.target.value) })}
                className="mt-1 w-full accent-blue-700"
              />
            </div>
          </div>

          {/* Overlay Color + Opacity */}
          <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
            <label className="text-[11px] font-bold text-slate-700">
              ฟิล์มสีทับพื้นหลัง (ช่วยให้อ่านตัวหนังสือชัดขึ้น)
            </label>
            <div className="grid grid-cols-2 gap-2 items-center">
              <CanvaColorPicker
                value={value.overlayColor || ""}
                onChange={(overlayColor) =>
                  patch({
                    overlayColor,
                    overlayOpacity:
                      overlayColor && value.overlayOpacity === 0 ? 40 : value.overlayOpacity,
                  })
                }
                paletteColors={paletteColors}
                allowTransparent
              />
              <div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>ความเข้มฟิล์ม</span>
                  <span className="font-mono-num font-bold">{value.overlayOpacity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={5}
                  disabled={!value.overlayColor}
                  value={value.overlayOpacity}
                  onChange={(e) => patch({ overlayOpacity: Number(e.target.value) })}
                  className="w-full accent-blue-700 disabled:opacity-40"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
