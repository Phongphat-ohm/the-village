import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterMeterDto } from "../types/models";
import { formatThaiDate, todayIsoDate } from "./format";
import {
  buildPageFooter,
  createPdfMakeInstance,
  formatVillageHeader,
  PDF_COLORS,
} from "./pdfEngine";
import { buildExactQrNode } from "./pdfQr";

/**
 * Generates an A4 Portrait Grid (3 columns × 5 rows = 15 stickers per page)
 * of water meter QR stickers pointing to `https://<publicBaseUrl>/scan?m=<meter_code>`.
 * Redesigned with Deep Blue accent headers, dashed cut guides, and high-contrast meter codes.
 */
export async function buildWaterMeterQrSheetPdfBytes(opts: {
  meters: WaterMeterDto[];
  publicBaseUrl: string;
  branding: PublicBranding | null;
}): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(opts.branding);
  const cleanBase = opts.publicBaseUrl.trim().replace(/\/$/, "");
  const printDate = formatThaiDate(todayIsoDate(), true);

  const active = [...opts.meters]
    .filter((m) => m.status === "active")
    .sort((a, b) => {
      const z = a.zone_code.localeCompare(b.zone_code);
      if (z !== 0) return z;
      const h = a.house_no.localeCompare(b.house_no, "th", { numeric: true });
      if (h !== 0) return h;
      return a.meter_code.localeCompare(b.meter_code);
    });

  const qrNodes = await Promise.all(
    active.map((m) => {
      const payload = cleanBase
        ? `${cleanBase}/scan?m=${encodeURIComponent(m.meter_code)}`
        : m.meter_code;
      return buildExactQrNode(payload, 74, {
        foreground: PDF_COLORS.ink,
        borderColor: PDF_COLORS.borderLight,
      });
    })
  );

  const COLS = 3;
  const rows: TableCell[][] = [];
  for (let i = 0; i < active.length; i += COLS) {
    const row: TableCell[] = [];
    for (let c = 0; c < COLS; c += 1) {
      const idx = i + c;
      const m = active[idx];
      if (!m) {
        row.push({ text: "", border: [false, false, false, false] });
        continue;
      }
      row.push({
        margin: [6, 6, 6, 6],
        stack: [
          {
            table: {
              widths: ["*"],
              body: [
                [
                  {
                    text: village.title,
                    fontSize: 7.2,
                    bold: true,
                    color: PDF_COLORS.white,
                    fillColor: PDF_COLORS.primary,
                    alignment: "center",
                    margin: [2, 2, 2, 2],
                  },
                ],
              ],
            },
            layout: "noBorders",
          },
          {
            text: `บ้านเลขที่ ${m.house_no}`,
            fontSize: 11.5,
            bold: true,
            color: PDF_COLORS.ink,
            alignment: "center",
            margin: [0, 3, 0, 0],
          },
          {
            text: `${m.zone_code} • ${m.zone_name}`,
            fontSize: 6.8,
            color: PDF_COLORS.muted,
            alignment: "center",
            margin: [0, 0, 0, 4],
          },
          {
            columns: [
              { width: "*", text: "" },
              { width: 78, stack: [qrNodes[idx]] },
              { width: "*", text: "" },
            ],
          },
          {
            text: m.meter_code,
            fontSize: 9.8,
            bold: true,
            color: PDF_COLORS.primary,
            alignment: "center",
            margin: [0, 4, 0, 0],
          },
          {
            text: "สแกนเพื่อจดเลขมิเตอร์น้ำประปา",
            fontSize: 6.2,
            color: PDF_COLORS.subtle,
            alignment: "center",
          },
        ],
      });
    }
    rows.push(row);
  }

  const content: Content[] =
    rows.length === 0
      ? [
          {
            text: "ไม่มีมิเตอร์ประปาที่ใช้งานอยู่ในขอบเขตที่เลือก",
            alignment: "center",
            color: PDF_COLORS.muted,
            margin: [0, 40, 0, 0],
          },
        ]
      : [
          {
            table: {
              widths: ["*", "*", "*"],
              dontBreakRows: true,
              body: rows,
            },
            layout: {
              hLineWidth: () => 0.7,
              vLineWidth: () => 0.7,
              hLineColor: () => PDF_COLORS.border,
              vLineColor: () => PDF_COLORS.border,
              hLineStyle: () => ({ dash: { length: 3, space: 3 } }),
              vLineStyle: () => ({ dash: { length: 3, space: 3 } }),
            },
          },
        ];

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [24, 22, 24, 28],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9, color: PDF_COLORS.ink },
    footer: buildPageFooter(`${village.title} • สติกเกอร์ QR มิเตอร์น้ำประปา (ตัดตามเส้นประ)`, printDate),
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
