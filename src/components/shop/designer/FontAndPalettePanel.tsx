import { useState, type ChangeEvent } from "react";
import { Check, Palette, Plus, Trash2, Type, Upload } from "lucide-react";
import type { CardBlock, LeafCardBlock } from "../../../types/couponCard";
import {
  addCustomFontFromFile,
  deleteCustomDesignerFont,
  type DesignerFontOption,
} from "../../../lib/designerFonts";
import {
  addCustomColorPalette,
  deleteCustomColorPalette,
  type DesignerColorPalette,
} from "../../../lib/designerPalettes";
import { swal } from "../../../lib/swal";

function applyPaletteToLeaf(
  blk: LeafCardBlock,
  colors: DesignerColorPalette["colors"],
  idx: number
): LeafCardBlock {
  if (blk.kind === "text") {
    return {
      ...blk,
      color: idx === 1 || blk.fontSize >= 16 ? colors.secondary : colors.text,
    };
  }
  if (blk.kind === "badge") {
    return {
      ...blk,
      backgroundColor: colors.primary,
      color: colors.accent,
      borderColor: colors.secondary,
    };
  }
  if (blk.kind === "divider") {
    return { ...blk, lineColor: colors.border };
  }
  if (blk.kind === "barcode") {
    return { ...blk, foregroundColor: colors.text };
  }
  return blk;
}

/**
 * Applies a 6-role color palette across all root blocks, Flex Box children, and Column slots.
 */
export function applyPaletteToBlocks(
  blocks: CardBlock[],
  colors: DesignerColorPalette["colors"]
): CardBlock[] {
  return blocks.map((blk, idx) => {
    if (blk.kind === "columns") {
      return {
        ...blk,
        borderColor: blk.borderWidth > 0 ? colors.border : blk.borderColor,
        columns: blk.columns.map((col) => ({
          ...col,
          borderColor: col.borderWidth > 0 ? colors.border : col.borderColor,
          blocks: col.blocks.map((c, cIdx) => applyPaletteToLeaf(c, colors, cIdx)),
        })),
      };
    }
    if (blk.kind === "box") {
      return {
        ...blk,
        borderColor: blk.borderWidth > 0 ? colors.border : blk.borderColor,
        blocks: blk.blocks.map((c, cIdx) => applyPaletteToLeaf(c, colors, cIdx)),
      };
    }
    return applyPaletteToLeaf(blk, colors, idx);
  });
}

interface FontAndPalettePanelProps {
  fonts: DesignerFontOption[];
  onFontsChange: (nextAllFonts: DesignerFontOption[]) => void;
  palettes: DesignerColorPalette[];
  onPalettesChange: (nextAllPalettes: DesignerColorPalette[]) => void;
  activeFontFamily: string;
  onChangeContainerFont: (fontFamily: string) => void;
  onApplyPalette: (colors: DesignerColorPalette["colors"]) => void;
}

const COLOR_ROLE_LABELS: Array<{ key: keyof DesignerColorPalette["colors"]; label: string }> = [
  { key: "primary", label: "สีหลัก / ป้ายเด่น" },
  { key: "secondary", label: "สีรอง / ราคา" },
  { key: "accent", label: "ตัวอักษรบนป้ายเด่น" },
  { key: "surface", label: "สีพื้นหลังป้าย" },
  { key: "text", label: "สีข้อความหลัก" },
  { key: "border", label: "สีเส้นขอบ/เส้นคั่น" },
];

export function FontAndPalettePanel({
  fonts,
  onFontsChange,
  palettes,
  onPalettesChange,
  activeFontFamily,
  onChangeContainerFont,
  onApplyPalette,
}: FontAndPalettePanelProps) {
  const [fontNameInput, setFontNameInput] = useState("");
  const [uploadingFont, setUploadingFont] = useState(false);

  const [selectedPaletteId, setSelectedPaletteId] = useState<string>(palettes[0]?.id ?? "coop-blue");
  const [workingColors, setWorkingColors] = useState<DesignerColorPalette["colors"]>(
    () => palettes[0]?.colors ?? {
      primary: "#1d4ed8",
      secondary: "#1e3a8a",
      accent: "#ffffff",
      surface: "#ffffff",
      text: "#0f172a",
      border: "#94a3b8",
    }
  );
  const [newPaletteName, setNewPaletteName] = useState("");

  const handleUploadFont = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingFont(true);
    try {
      const customNext = await addCustomFontFromFile(file, fontNameInput);
      const builtins = fonts.filter((f) => !f.isCustom);
      const allNext = [...builtins, ...customNext];
      onFontsChange(allNext);
      const newest = customNext[customNext.length - 1];
      if (newest) {
        onChangeContainerFont(newest.family);
      }
      setFontNameInput("");
      swal.toastSuccess(`เพิ่มฟอนต์ "${newest?.name ?? file.name}" เรียบร้อยแล้ว`);
    } catch (err) {
      swal.alertError("เพิ่มฟอนต์ไม่สำเร็จ", String(err));
    } finally {
      setUploadingFont(false);
    }
  };

  const handleDeleteFont = (id: string) => {
    const customNext = deleteCustomDesignerFont(id);
    const builtins = fonts.filter((f) => !f.isCustom);
    onFontsChange([...builtins, ...customNext]);
    swal.toastInfo("ลบฟอนต์ที่อัปโหลดแล้ว");
  };

  const handleSelectPalette = (pal: DesignerColorPalette) => {
    setSelectedPaletteId(pal.id);
    setWorkingColors({ ...pal.colors });
    onApplyPalette(pal.colors);
  };

  const handleSaveCustomPalette = () => {
    const name = newPaletteName.trim() || `ชุดสีของฉัน ${palettes.filter((p) => p.isCustom).length + 1}`;
    const customNext = addCustomColorPalette(name, workingColors);
    const builtins = palettes.filter((p) => !p.isCustom);
    onPalettesChange([...builtins, ...customNext]);
    setSelectedPaletteId(customNext[customNext.length - 1]?.id ?? "");
    setNewPaletteName("");
    swal.toastSuccess(`บันทึกชุดสี "${name}" เรียบร้อยแล้ว`);
  };

  const handleDeletePalette = (id: string) => {
    const customNext = deleteCustomColorPalette(id);
    const builtins = palettes.filter((p) => !p.isCustom);
    onPalettesChange([...builtins, ...customNext]);
    swal.toastInfo("ลบชุดสีที่บันทึกไว้แล้ว");
  };

  return (
    <div className="space-y-5">
      {/* Section 1: Font Sets & Custom Font Upload */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Type className="h-4 w-4 text-blue-700" />
          ชุดฟอนต์ & เพิ่มฟอนต์เอง (Font System)
        </div>

        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
          {fonts.map((f) => {
            const active = activeFontFamily === f.family || (!activeFontFamily && f.id === "ibm-plex-thai");
            return (
              <div
                key={f.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                  active
                    ? "border-blue-700 bg-blue-50/70"
                    : "border-slate-200 bg-white hover:border-blue-400"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onChangeContainerFont(f.family)}
                  className="flex-1 text-left min-w-0"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 truncate">
                    {active && <Check className="h-3.5 w-3.5 text-blue-700 shrink-0" />}
                    <span className="truncate">{f.name}</span>
                    {f.isCustom && (
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                        เพิ่มเอง
                      </span>
                    )}
                  </div>
                  <div
                    style={{ fontFamily: f.family }}
                    className="mt-0.5 text-sm text-slate-600 truncate"
                  >
                    ตัวอย่างภาษาไทย ฿140.00 / กก.
                  </div>
                </button>
                {f.isCustom && (
                  <button
                    type="button"
                    onClick={() => handleDeleteFont(f.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="ลบฟอนต์นี้"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Upload custom font */}
        <div className="rounded-xl border border-dashed border-blue-300 bg-blue-50/40 p-3 space-y-2">
          <div className="text-xs font-bold text-blue-900">เพิ่มฟอนต์จากเครื่องของคุณ</div>
          <input
            type="text"
            value={fontNameInput}
            onChange={(e) => setFontNameInput(e.target.value)}
            placeholder="ชื่อฟอนต์ (ไม่บังคับ — ใช้ชื่อไฟล์อัตโนมัติ)"
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          />
          <label className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-700 px-3 text-xs font-bold text-white hover:bg-blue-800">
            <Upload className="h-4 w-4" />
            {uploadingFont ? "กำลังโหลดฟอนต์..." : "เลือกไฟล์ฟอนต์ (.ttf / .otf / .woff / .woff2)"}
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              onChange={handleUploadFont}
              disabled={uploadingFont}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Section 2: Color Palettes & Custom Color Editor */}
      <div className="space-y-3 border-t border-slate-200 pt-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Palette className="h-4 w-4 text-blue-700" />
          ชุดสีพื้นฐานครบชุด & ปรับแต่งชุดสี
        </div>

        <div className="grid grid-cols-1 gap-1.5 max-h-56 overflow-y-auto pr-1">
          {palettes.map((pal) => {
            const isSel = selectedPaletteId === pal.id;
            return (
              <div
                key={pal.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                  isSel
                    ? "border-blue-700 bg-blue-50/60"
                    : "border-slate-200 bg-white hover:border-blue-400"
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectPalette(pal)}
                  className="flex-1 text-left min-w-0 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 truncate">
                    {isSel && <Check className="h-3.5 w-3.5 text-blue-700 shrink-0" />}
                    <span className="truncate">{pal.name}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {Object.values(pal.colors).map((hex, i) => (
                      <span
                        key={i}
                        style={{ backgroundColor: hex }}
                        className="h-4 w-6 rounded border border-slate-300/80"
                        title={hex}
                      />
                    ))}
                  </div>
                </button>
                {pal.isCustom && (
                  <button
                    type="button"
                    onClick={() => handleDeletePalette(pal.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="ลบชุดสีนี้"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Customize 6 color roles */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
          <div className="text-xs font-bold text-slate-800">ปรับแก้สีในชุดสีนี้ได้อย่างอิสระ</div>
          <div className="grid grid-cols-2 gap-2">
            {COLOR_ROLE_LABELS.map(({ key, label }) => (
              <div key={key} className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600">{label}</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={workingColors[key]}
                    onChange={(e) => {
                      const next = { ...workingColors, [key]: e.target.value };
                      setWorkingColors(next);
                      onApplyPalette(next);
                    }}
                    className="h-8 w-10 rounded border border-slate-300 bg-white p-0.5 cursor-pointer shrink-0"
                  />
                  <input
                    type="text"
                    value={workingColors[key]}
                    onChange={(e) => {
                      const val = e.target.value;
                      const next = { ...workingColors, [key]: val };
                      setWorkingColors(next);
                      if (/^#[0-9a-fA-F]{6}$/.test(val)) onApplyPalette(next);
                    }}
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2 font-mono-num text-xs uppercase"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-1.5 pt-1">
            <input
              type="text"
              value={newPaletteName}
              onChange={(e) => setNewPaletteName(e.target.value)}
              placeholder="ตั้งชื่อชุดสีใหม่..."
              className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
            />
            <button
              type="button"
              onClick={handleSaveCustomPalette}
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-slate-800 px-3 text-xs font-bold text-white hover:bg-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
              บันทึกชุดสี
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
