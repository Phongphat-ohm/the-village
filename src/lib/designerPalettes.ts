export interface DesignerColorPalette {
  id: string;
  name: string;
  isCustom?: boolean;
  colors: {
    primary: string;   // แถบคาด / พื้นหลัง Badge เด่น
    secondary: string; // สีเน้นรอง / ราคา / หัวข้อ
    accent: string;    // สีตัวอักษรบน Badge หรือสีเน้นพิเศษ
    surface: string;   // พื้นหลังป้าย / บัตร
    text: string;      // สีข้อความหลัก
    border: string;    // สีเส้นขอบ / เส้นคั่น
  };
}

const PALETTE_STORAGE_KEY = "the_village_designer_custom_palettes_v1";

export const BUILTIN_COLOR_PALETTES: DesignerColorPalette[] = [
  {
    id: "coop-blue",
    name: "สหกรณ์น้ำเงิน (Deep Blue)",
    colors: {
      primary: "#1d4ed8",
      secondary: "#1e3a8a",
      accent: "#ffffff",
      surface: "#ffffff",
      text: "#0f172a",
      border: "#94a3b8",
    },
  },
  {
    id: "minimart-promo",
    name: "มินิมาร์ทเหลือง-แดง (Promo)",
    colors: {
      primary: "#dc2626",
      secondary: "#b91c1c",
      accent: "#ffffff",
      surface: "#fefce8",
      text: "#0f172a",
      border: "#f59e0b",
    },
  },
  {
    id: "fresh-emerald",
    name: "เขียวสดชุมชน (Fresh)",
    colors: {
      primary: "#059669",
      secondary: "#047857",
      accent: "#ffffff",
      surface: "#f0fdf4",
      text: "#064e3b",
      border: "#6ee7b7",
    },
  },
  {
    id: "warm-orange",
    name: "ส้มโปรโมชัน (Warm Orange)",
    colors: {
      primary: "#ea580c",
      secondary: "#c2410c",
      accent: "#ffffff",
      surface: "#fff7ed",
      text: "#431407",
      border: "#fdba74",
    },
  },
  {
    id: "royal-violet",
    name: "ม่วงพรีเมียม (VIP Violet)",
    colors: {
      primary: "#6d28d9",
      secondary: "#4c1d95",
      accent: "#ffffff",
      surface: "#f5f3ff",
      text: "#1e1b4b",
      border: "#c4b5fd",
    },
  },
  {
    id: "soft-rose",
    name: "ชมพูโรส (Soft Rose)",
    colors: {
      primary: "#e11d48",
      secondary: "#be123c",
      accent: "#ffffff",
      surface: "#fff1f2",
      text: "#4c0519",
      border: "#fda4af",
    },
  },
  {
    id: "cafe-cream",
    name: "ครีมมินิมอล (Warm Cream)",
    colors: {
      primary: "#78350f",
      secondary: "#92400e",
      accent: "#fef3c7",
      surface: "#fffbeb",
      text: "#292524",
      border: "#d6d3d1",
    },
  },
  {
    id: "ink-saver",
    name: "ขาว-ดำประหยัดหมึก (Laser B&W)",
    colors: {
      primary: "#0f172a",
      secondary: "#1e293b",
      accent: "#ffffff",
      surface: "#ffffff",
      text: "#0f172a",
      border: "#64748b",
    },
  },
];

export function loadCustomColorPalettes(): DesignerColorPalette[] {
  try {
    const raw = localStorage.getItem(PALETTE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomColorPalettes(palettes: DesignerColorPalette[]): void {
  localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(palettes));
}

export function getAllColorPalettes(): DesignerColorPalette[] {
  return [...BUILTIN_COLOR_PALETTES, ...loadCustomColorPalettes()];
}

export function addCustomColorPalette(
  name: string,
  colors: DesignerColorPalette["colors"]
): DesignerColorPalette[] {
  const entry: DesignerColorPalette = {
    id: `cpal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || "ชุดสีกำหนดเอง",
    isCustom: true,
    colors: { ...colors },
  };
  const next = [...loadCustomColorPalettes(), entry];
  saveCustomColorPalettes(next);
  return next;
}

export function deleteCustomColorPalette(id: string): DesignerColorPalette[] {
  const next = loadCustomColorPalettes().filter((p) => p.id !== id);
  saveCustomColorPalettes(next);
  return next;
}
