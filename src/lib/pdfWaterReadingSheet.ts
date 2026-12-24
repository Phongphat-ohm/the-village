import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterMeterDto } from "../types/models";
import { formatThaiBillingPeriod, formatThaiDate, todayIsoDate } from "./format";
import {
  buildAccentRule,
  createPdfMakeInstance,
  formatVillageHeader,
  PDF_COLORS,
} from "./pdfEngine";

/**
 * Generates an A4 Portrait Water Meter Reading Sheet PDF for field collection.
 * Lists active meters sorted strictly by `zone_code -> house_no -> meter_code`
 * so rows match `WaterBulkReadingModal` 1:1 when operators transcribe readings back into the app.
 */
export async function buildWaterReadingSheetPdfBytes(opts: {
  meters: WaterMeterDto[];
  billingPeriod: string;
  zoneLabel: string;
  separateByZone: boolean;
  branding: PublicBranding | null;
}): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(opts.branding);
  const periodLabel = formatThaiBillingPeriod(opts.billingPeriod);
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

  const groups: Array<{ title: string; rows: WaterMeterDto[] }> = [];
  if (opts.separateByZone && active.length > 0) {
    const map = new Map<string, WaterMeterDto[]>();
    for (const m of active) {
      const key = `${m.zone_code} — ${m.zone_name}`;
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    for (const [title, rows] of map.entries()) {
      groups.push({ title, rows });
    }
  } else {
    groups.push({ title: opts.zoneLabel, rows: active });
  }

  const content: Content[] = [];
  groups.forEach((group, gIdx) => {
    const headerRow: TableCell[] = [
      { text: "ลำดับ", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "บ้านเลขที่", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "เจ้าบ้าน / ผู้ใช้น้ำ", bold: true, fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "รหัสมิเตอร์ (ขนาด)", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "เลขครั้งก่อน", bold: true, alignment: "right", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "เลขที่อ่านได้", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
      { text: "หมายเหตุ", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    ];

    const body: TableCell[][] = [headerRow];
    group.rows.forEach((m, idx) => {
      const fill = idx % 2 === 1 ? PDF_COLORS.surface : PDF_COLORS.white;
      body.push([
        { text: String(idx + 1), alignment: "center", fontSize: 9, fillColor: fill, margin: [0, 5, 0, 5] },
        { text: m.house_no, alignment: "center", bold: true, fontSize: 10, fillColor: fill, margin: [0, 5, 0, 5] },
        {
          text: m.head_full_name || "ไม่ระบุเจ้าบ้าน",
          fontSize: 9,
          fillColor: fill,
          margin: [2, 5, 2, 5],
        },
        {
          stack: [
            { text: m.meter_code, fontSize: 8.5, bold: true, color: PDF_COLORS.ink },
            { text: `(${m.meter_size_label})`, fontSize: 7.5, color: PDF_COLORS.muted },
          ],
          alignment: "center",
          fillColor: fill,
          margin: [0, 3, 0, 3],
        },
        {
          text: m.last_reading.toLocaleString("th-TH"),
          alignment: "right",
          bold: true,
          fontSize: 9.5,
          fillColor: fill,
          margin: [0, 5, 3, 5],
        },
        // Generous blank cell for handwriting with a pen in the field
        { text: "", fillColor: PDF_COLORS.white, margin: [0, 13, 0, 3] },
        { text: "", fillColor: PDF_COLORS.white, margin: [0, 13, 0, 3] },
      ]);
    });

    if (group.rows.length === 0) {
      body.push([
        {
          text: "ไม่มีมิเตอร์ประปาที่ใช้งานอยู่ในขอบเขตนี้",
          colSpan: 7,
          alignment: "center",
          color: PDF_COLORS.muted,
          margin: [0, 14, 0, 14],
        },
        {},
        {},
        {},
        {},
        {},
        {},
      ]);
    }

    content.push({
      pageBreak: gIdx > 0 ? "before" : undefined,
      stack: [
        {
          columns: [
            {
              width: "*",
              stack: [
                { text: "ใบจดเลขมิเตอร์น้ำประปาประจำเดือน", fontSize: 15.5, bold: true, color: PDF_COLORS.primary },
                { text: village.fullLine, fontSize: 9, color: PDF_COLORS.muted, margin: [0, 1, 0, 0] },
              ],
            },
            {
              width: 170,
              alignment: "right",
              stack: [
                {
                  table: {
                    widths: ["*"],
                    body: [
                      [
                        {
                          text: `รอบบิล: ${periodLabel}`,
                          bold: true,
                          fontSize: 9.5,
                          color: PDF_COLORS.primary,
                          fillColor: PDF_COLORS.primarySoft,
                          alignment: "center",
                          margin: [4, 3, 4, 3],
                        },
                      ],
                    ],
                  },
                  layout: {
                    hLineWidth: () => 0.7,
                    vLineWidth: () => 0.7,
                    hLineColor: () => PDF_COLORS.primaryBorder,
                    vLineColor: () => PDF_COLORS.primaryBorder,
                  },
                },
                { text: `วันที่พิมพ์: ${printDate}`, fontSize: 8, color: PDF_COLORS.muted, margin: [0, 3, 0, 0] },
              ],
            },
          ],
          margin: [0, 0, 0, 7],
        },
        buildAccentRule(539),
        {
          margin: [0, 8, 0, 8],
          table: {
            widths: ["*", 120, 145],
            body: [
              [
                {
                  text: [
                    { text: "คุ้ม / ขอบเขต: ", bold: true, color: PDF_COLORS.muted },
                    { text: group.title, bold: true, color: PDF_COLORS.ink },
                  ],
                  fontSize: 9.5,
                  fillColor: PDF_COLORS.surface,
                  margin: [6, 4, 6, 4],
                },
                {
                  text: [
                    { text: "จำนวนมิเตอร์: ", color: PDF_COLORS.muted },
                    { text: `${group.rows.length} รายการ`, bold: true, color: PDF_COLORS.primary },
                  ],
                  fontSize: 9,
                  alignment: "center",
                  fillColor: PDF_COLORS.surface,
                  margin: [4, 4, 4, 4],
                },
                {
                  text: "วันที่จดจริง: ....../....../...........",
                  fontSize: 9,
                  color: PDF_COLORS.inkSecondary,
                  alignment: "right",
                  fillColor: PDF_COLORS.surface,
                  margin: [4, 4, 6, 4],
                },
              ],
            ],
          },
          layout: {
            hLineWidth: () => 0.6,
            vLineWidth: () => 0.6,
            hLineColor: () => PDF_COLORS.border,
            vLineColor: () => PDF_COLORS.border,
          },
        },
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            widths: [28, 52, "*", 86, 56, 84, 70],
            body,
          },
          layout: {
            hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.55),
            vLineWidth: () => 0.55,
            hLineColor: (i) => (i === 0 || i === 1 ? PDF_COLORS.primary : PDF_COLORS.border),
            vLineColor: () => PDF_COLORS.border,
          },
        },
        {
          unbreakable: true,
          margin: [0, 12, 0, 0],
          columns: [
            {
              width: "*",
              stack: [
                {
                  text: "คำแนะนำ: จดเฉพาะเลขจำนวนเต็มตามหน้าปัดมิเตอร์ และนำรหัสมิเตอร์มากรอกในหน้า \"จดมิเตอร์รายคุ้ม\" เพื่อออกบิลอัตโนมัติ",
                  fontSize: 8,
                  color: PDF_COLORS.muted,
                },
                {
                  text: "หากมิเตอร์ชำรุด ปิดวาล์ว หรือไม่มีผู้พักอาศัย กรุณาระบุรายละเอียดในช่องหมายเหตุ",
                  fontSize: 8,
                  color: PDF_COLORS.subtle,
                  margin: [0, 1, 0, 0],
                },
              ],
            },
            {
              width: 185,
              alignment: "center",
              stack: [
                { text: "ลงชื่อ .......................................... ผู้จดมิเตอร์", fontSize: 9, color: PDF_COLORS.inkSecondary },
                { text: "(..........................................)", fontSize: 8.5, color: PDF_COLORS.muted, margin: [0, 3, 0, 0] },
              ],
            },
          ],
        },
      ],
    });
  });

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [28, 26, 28, 34],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9.5, lineHeight: 1.28, color: PDF_COLORS.ink },
    footer: (currentPage, pageCount) => ({
      columns: [
        {
          text: `${village.fullLine} • ใบจดเลขมิเตอร์น้ำประปา รอบบิล ${periodLabel}`,
          fontSize: 7.5,
          color: PDF_COLORS.subtle,
          margin: [28, 6, 0, 0],
        },
        {
          text: `หน้า ${currentPage} / ${pageCount}`,
          alignment: "right",
          fontSize: 7.5,
          color: PDF_COLORS.muted,
          margin: [0, 6, 28, 0],
        },
      ],
    }),
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
