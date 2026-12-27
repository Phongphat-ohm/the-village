export interface DesignerFontOption {
  id: string;
  name: string;
  family: string;
  isCustom?: boolean;
  dataUrl?: string;
}

const STORAGE_KEY = "the_village_designer_custom_fonts_v1";
const STYLE_EL_ID = "village-custom-designer-fonts";

export const BUILTIN_DESIGNER_FONTS: DesignerFontOption[] = [
  {
    id: "ibm-plex-thai",
    name: "IBM Plex Sans Thai (ค่าเริ่มต้น)",
    family: "'IBM Plex Sans Thai', sans-serif",
  },
  {
    id: "leelawadee",
    name: "Leelawadee UI (ป้ายราคาคมชัด)",
    family: "'Leelawadee UI', 'Tahoma', sans-serif",
  },
  {
    id: "tahoma",
    name: "Tahoma (กระชับ อ่านง่าย)",
    family: "'Tahoma', 'Leelawadee UI', sans-serif",
  },
  {
    id: "sarabun",
    name: "TH Sarabun New (เอกสาร/สหกรณ์)",
    family: "'TH Sarabun New', 'Sarabun', 'Leelawadee UI', sans-serif",
  },
  {
    id: "angsana",
    name: "Angsana New (คลาสสิก/ทางการ)",
    family: "'Angsana New', 'Cordia New', serif",
  },
  {
    id: "segoe",
    name: "Segoe UI (โมเดิร์น)",
    family: "'Segoe UI', 'IBM Plex Sans Thai', sans-serif",
  },
  {
    id: "mono",
    name: "Consolas Mono (ตัวเลข/รหัส)",
    family: "'Consolas', 'Courier New', monospace",
  },
];

export function loadCustomDesignerFonts(): DesignerFontOption[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f): f is DesignerFontOption =>
        Boolean(f && typeof f.id === "string" && typeof f.name === "string" && typeof f.dataUrl === "string")
    );
  } catch {
    return [];
  }
}

export function saveCustomDesignerFonts(fonts: DesignerFontOption[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fonts));
  } catch {
    throw new Error("พื้นที่จัดเก็บฟอนต์เต็ม กรุณาลบฟอนต์เก่าบางรายการหรือใช้ไฟล์ขนาดเล็กลง");
  }
}

/**
 * Injects `@font-face` rules for all uploaded custom fonts into `<head>` so they
 * work immediately in both the live Designer Preview and WYSIWYG A4 PDF export.
 */
export function syncCustomFontsToDocument(customFonts: DesignerFontOption[]): void {
  if (typeof document === "undefined") return;
  let styleEl = document.getElementById(STYLE_EL_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = STYLE_EL_ID;
    document.head.appendChild(styleEl);
  }

  const rules = customFonts
    .filter((f) => f.dataUrl)
    .map((f) => {
      const safeName = f.name.replace(/['"\\]/g, "");
      return `@font-face { font-family: '${safeName}'; src: url('${f.dataUrl}'); font-display: swap; }`;
    })
    .join("\n");

  styleEl.textContent = rules;
}

export function getAllDesignerFonts(): DesignerFontOption[] {
  const custom = loadCustomDesignerFonts();
  syncCustomFontsToDocument(custom);
  return [...BUILTIN_DESIGNER_FONTS, ...custom];
}

export async function addCustomFontFromFile(
  file: File,
  customLabel?: string
): Promise<DesignerFontOption[]> {
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("ไฟล์ฟอนต์มีขนาดใหญ่เกิน 4 MB กรุณาเลือกไฟล์ขนาดเล็กกว่า 4 MB");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("ไม่สามารถอ่านไฟล์ฟอนต์ได้"));
    };
    reader.onerror = () => reject(new Error("เกิดข้อผิดพลาดในการอ่านไฟล์ฟอนต์"));
    reader.readAsDataURL(file);
  });

  const baseName = file.name.replace(/\.(ttf|otf|woff2?|TTF|OTF|WOFF2?)$/, "").trim();
  const cleanName = (customLabel?.trim() || baseName || "CustomFont").replace(/['"\\]/g, "");
  const entry: DesignerFontOption = {
    id: `cfont_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    family: `'${cleanName}', 'IBM Plex Sans Thai', sans-serif`,
    isCustom: true,
    dataUrl,
  };

  const existing = loadCustomDesignerFonts();
  const next = [...existing, entry];
  saveCustomDesignerFonts(next);
  syncCustomFontsToDocument(next);
  return next;
}

export function deleteCustomDesignerFont(id: string): DesignerFontOption[] {
  const next = loadCustomDesignerFonts().filter((f) => f.id !== id);
  saveCustomDesignerFonts(next);
  syncCustomFontsToDocument(next);
  return next;
}
