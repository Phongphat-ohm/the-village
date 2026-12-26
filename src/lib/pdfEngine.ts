import type { Content } from "pdfmake/interfaces";
import type { PublicBranding } from "../types/models";

/** Shared Cool Slate + Deep Blue PDF design tokens aligned with DESIGN.md */
export const PDF_COLORS = {
  ink: "#0f172a",
  inkSecondary: "#334155",
  muted: "#64748b",
  subtle: "#94a3b8",
  primary: "#1e3a8a",
  primaryAccent: "#1d4ed8",
  primarySoft: "#eff6ff",
  primaryBorder: "#bfdbfe",
  surface: "#f8fafc",
  surfaceAlt: "#f1f5f9",
  border: "#cbd5e1",
  borderLight: "#e2e8f0",
  emerald: "#065f46",
  emeraldSoft: "#ecfdf5",
  emeraldBorder: "#a7f3d0",
  danger: "#b91c1c",
  dangerSoft: "#fef2f2",
  dangerBorder: "#fecaca",
  white: "#ffffff",
} as const;

export type PdfFontFamily = "Sarabun" | "IBMPlexSansThai";

interface PdfMakeLike {
  addVirtualFileSystem?: (vfs: Record<string, string>) => void;
  vfs?: Record<string, string>;
  fonts?: Record<string, unknown>;
  addFonts?: (fonts: Record<string, unknown>) => void;
  createPdf: typeof import("pdfmake/build/pdfmake")["createPdf"];
}

let cachedPdfMakePromise: Promise<PdfMakeLike> | null = null;

/**
 * Lazy-loads pdfmake and registers embedded SIL OFL 1.1 Thai TTF fonts:
 * - `Sarabun` (Regular + Bold): Official Thai government document font
 * - `IBMPlexSansThai` (Regular + Bold): Matches the app UI for tables & receipts
 * - `ThaiFont` alias -> `Sarabun`
 */
export async function createPdfMakeInstance(): Promise<PdfMakeLike> {
  if (!cachedPdfMakePromise) {
    cachedPdfMakePromise = (async () => {
      const [{ default: pdfMake }, fonts] = await Promise.all([
        import("pdfmake/build/pdfmake"),
        import("./thaiPdfFonts"),
      ]);
      const pm = pdfMake as unknown as PdfMakeLike;
      const vfsData: Record<string, string> = {
        "Sarabun-Regular.ttf": fonts.SARABUN_REGULAR_B64,
        "Sarabun-Bold.ttf": fonts.SARABUN_BOLD_B64,
        "IBMPlexSansThai-Regular.ttf": fonts.IBM_PLEX_THAI_REGULAR_B64,
        "IBMPlexSansThai-Bold.ttf": fonts.IBM_PLEX_THAI_BOLD_B64,
      };
      if (pm.addVirtualFileSystem) {
        pm.addVirtualFileSystem(vfsData);
      } else {
        pm.vfs = vfsData;
      }

      const fontMap: Record<string, unknown> = {
        Sarabun: {
          normal: "Sarabun-Regular.ttf",
          bold: "Sarabun-Bold.ttf",
          italics: "Sarabun-Regular.ttf",
          bolditalics: "Sarabun-Bold.ttf",
        },
        IBMPlexSansThai: {
          normal: "IBMPlexSansThai-Regular.ttf",
          bold: "IBMPlexSansThai-Bold.ttf",
          italics: "IBMPlexSansThai-Regular.ttf",
          bolditalics: "IBMPlexSansThai-Bold.ttf",
        },
        ThaiFont: {
          normal: "Sarabun-Regular.ttf",
          bold: "Sarabun-Bold.ttf",
          italics: "Sarabun-Regular.ttf",
          bolditalics: "Sarabun-Bold.ttf",
        },
      };
      if (pm.addFonts) {
        pm.addFonts(fontMap);
      } else {
        pm.fonts = fontMap;
      }
      return pm;
    })();
  }
  return cachedPdfMakePromise;
}

export function formatVillageHeader(branding: PublicBranding | null): {
  title: string;
  addressLine: string;
  fullLine: string;
} {
  const name = branding?.village_name?.trim() || "หมู่บ้าน";
  const moo = branding?.moo_no?.trim() ? `หมู่ที่ ${branding.moo_no.trim()}` : "";
  const sub = branding?.subdistrict?.trim() ? `ต.${branding.subdistrict.trim()}` : "";
  const dist = branding?.district?.trim() ? `อ.${branding.district.trim()}` : "";
  const prov = branding?.province?.trim() ? `จ.${branding.province.trim()}` : "";

  const title = [name, moo].filter(Boolean).join(" ");
  const addressLine = [sub, dist, prov].filter(Boolean).join(" ");
  const fullLine = [title, addressLine].filter(Boolean).join(" ");
  return { title, addressLine, fullLine };
}

export const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

/** Shared status pill badge aligned with DESIGN.md semantic colors. */
export function buildStatusBadge(
  label: string,
  textColor: string,
  bgColor: string,
  borderColor: string
): Content {
  return {
    table: {
      widths: ["auto"],
      body: [
        [
          {
            text: label,
            bold: true,
            fontSize: 8,
            color: textColor,
            fillColor: bgColor,
            margin: [7, 2, 7, 2],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
      hLineColor: () => borderColor,
      vLineColor: () => borderColor,
    },
  };
}

/** Consistent standard table layout for lists and receipts. */
export function buildStandardTableLayout(headerColor: string = PDF_COLORS.primary) {
  return {
    hLineWidth: (i: number, node: { table: { body: unknown[] } }) =>
      i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.45,
    vLineWidth: () => 0.45,
    hLineColor: (i: number) => (i === 0 || i === 1 ? headerColor : PDF_COLORS.borderLight),
    vLineColor: () => PDF_COLORS.borderLight,
    paddingTop: () => 3,
    paddingBottom: () => 3,
    paddingLeft: () => 5,
    paddingRight: () => 5,
  };
}

/** Standard subtle page footer showing document title, print date, and page number. */
export function buildPageFooter(docLabel: string, printDate: string) {
  return (currentPage: number, pageCount: number): Content => ({
    margin: [24, 6, 24, 0],
    columns: [
      {
        width: "*",
        text: `${docLabel}  •  พิมพ์เมื่อ ${printDate}`,
        fontSize: 7.5,
        color: PDF_COLORS.subtle,
      },
      {
        width: "auto",
        text: `หน้า ${currentPage} / ${pageCount}`,
        fontSize: 7.5,
        bold: true,
        color: PDF_COLORS.muted,
        alignment: "right",
      },
    ],
  });
}

/**
 * Generates a subtle horizontal accent bar across the full printable width.
 */
export function buildAccentRule(
  width: number,
  primaryColor: string = PDF_COLORS.primary,
  secondaryColor: string = PDF_COLORS.border
): Content {
  return {
    canvas: [
      {
        type: "rect",
        x: 0,
        y: 0,
        w: width,
        h: 2.5,
        color: primaryColor,
      },
      {
        type: "rect",
        x: 0,
        y: 4,
        w: width,
        h: 0.75,
        color: secondaryColor,
      },
    ],
  };
}
