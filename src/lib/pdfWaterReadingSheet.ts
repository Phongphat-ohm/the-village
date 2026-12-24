import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterMeterDto } from "../types/models";
import { formatThaiBillingPeriod, formatThaiDate, todayIsoDate } from "./format";
import { createPdfMakeInstance } from "./pdfHouseholdRecord";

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
  const active = [...opts.meters]
    .filter((m) => m.status === "active")
    .sort((a, b) => {
      const z = a.zone_code.localeCompare(b.zone_code);
      if (z !== 0) return z;
      const h = a.house_no.localeCompare(b.house_no, "th", { numeric: true });
      if (h !== 0) return h;
      return a.meter_code.localeCompare(b.meter_code);
    });

  const villageLine = [
    opts.branding?.village_name || "หมู่บ้าน",
    opts.branding?.moo_no ? `หมู่ที่ ${opts.branding.moo_no}` : "",
    opts.branding?.subdistrict,
    opts.branding?.district,
    opts.branding?.province,
  ]
    .filter(Boolean)
    .join(" ");

  const groups: Array<{ title: string; rows: WaterMeterDto[] }> = [];
  if (opts.separateByZone) {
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
      { text: "ลำดับ", bold: true, alignment: "center", fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "บ้านเลขที่", bold: true, alignment: "center", fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "เจ้าบ้าน / ผู้ใช้น้ำ", bold: true, fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "รหัสมิเตอร์ (ขนาด)", bold: true, alignment: "center", fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "เลขครั้งก่อน", bold: true, alignment: "right", fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "เลขที่อ่านได้", bold: true, alignment: "center", fillColor: "#eff6ff", color: "#1e3a8a" },
      { text: "หมายเหตุ", bold: true, alignment: "center", fillColor: "#eff6ff", color: "#1e3a8a" },
    ];

    const body: TableCell[][] = [headerRow];
    group.rows.forEach((m, idx) => {
      body.push([
        { text: String(idx + 1), alignment: "center", margin: [0, 4, 0, 4] },
        { text: m.house_no, alignment: "center", bold: true, margin: [0, 4, 0, 4] },
        {
          text: m.head_full_name || "ไม่ระบุเจ้าบ้าน",
          margin: [2, 4, 2, 4],
          fontSize: 9.5,
        },
        {
          text: `${m.meter_code}\n(${m.meter_size_label})`,
          alignment: "center",
          fontSize: 8.5,
          margin: [0, 2, 0, 2],
        },
        {
          text: m.last_reading.toLocaleString("th-TH"),
          alignment: "right",
          bold: true,
          margin: [0, 4, 4, 4],
        },
        { text: "", margin: [0, 10, 0, 2] }, // Blank box for handwriting
        { text: "", margin: [0, 10, 0, 2] },
      ]);
    });

    if (group.rows.length === 0) {
      body.push([
        {
          text: "ไม่มีมิเตอร์ประปาที่ใช้งานอยู่ในขอบเขตนี้",
          colSpan: 7,
          alignment: "center",
          italics: true,
          color: "#64748b",
          margin: [0, 12, 0, 12],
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
              stack: [
                { text: "ใบจดเลขมิเตอร์น้ำประปาประจำเดือน", fontSize: 16, bold: true, color: "#0f172a" },
                { text: villageLine, fontSize: 10, color: "#475569" },
              ],
            },
            {
              alignment: "right",
              stack: [
                {
                  text: `รอบบิล: ${formatThaiBillingPeriod(opts.billingPeriod)}`,
                  fontSize: 11,
                  bold: true,
                  color: "#1d4ed8",
                },
                { text: `วันที่พิมพ์: ${formatThaiDate(todayIsoDate())}`, fontSize: 9, color: "#64748b" },
              ],
            },
          ],
          margin: [0, 0, 0, 8],
        },
        {
          columns: [
            { text: `คุ้ม/ขอบเขต: ${group.title}`, bold: true, fontSize: 10.5 },
            {
              text: `จำนวนมิเตอร์: ${group.rows.length} รายการ`,
              alignment: "right",
              fontSize: 10,
              color: "#334155",
            },
          ],
          margin: [0, 0, 0, 6],
        },
        {
          columns: [
            { text: "วันที่จดจริง: ........ / ........ / ..............", fontSize: 9.5, color: "#334155" },
            {
              text: "ผู้จดมิเตอร์: ......................................................",
              alignment: "right",
              fontSize: 9.5,
              color: "#334155",
            },
          ],
          margin: [0, 0, 0, 8],
        },
        {
          table: {
            headerRows: 1,
            widths: [28, 56, "*", 86, 56, 78, 72],
            body,
          },
          layout: {
            hLineWidth: () => 0.7,
            vLineWidth: () => 0.7,
            hLineColor: () => "#94a3b8",
            vLineColor: () => "#94a3b8",
          },
        },
        {
          columns: [
            {
              text: "คำแนะนำ: จดเฉพาะเลขจำนวนเต็มตามหน้าปัดมิเตอร์ และนำรหัสมิเตอร์มากรอกในหน้า \"จดมิเตอร์รายคุ้ม\" ของระบบ",
              fontSize: 8.5,
              color: "#64748b",
            },
            {
              text: "ลงชื่อผู้จด ........................................",
              alignment: "right",
              fontSize: 9.5,
            },
          ],
          margin: [0, 14, 0, 0],
        },
      ],
    });
  });

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [28, 28, 28, 32],
    defaultStyle: { font: "ThaiFont", fontSize: 10, lineHeight: 1.25 },
    footer: (currentPage, pageCount) => ({
      text: `หน้า ${currentPage} / ${pageCount}`,
      alignment: "right",
      fontSize: 8.5,
      color: "#64748b",
      margin: [0, 6, 28, 0],
    }),
    content,
  };

  return new Promise((resolve, reject) => {
    try {
      const pdfDoc = pdfMake.createPdf(docDef) as unknown as {
        getBuffer?: (cb: (buf: Uint8Array) => void) => void;
        getUint8Array?: () => Promise<Uint8Array>;
      };
      if (pdfDoc.getUint8Array) {
        pdfDoc.getUint8Array().then(resolve).catch(reject);
      } else if (pdfDoc.getBuffer) {
        pdfDoc.getBuffer((buf) => resolve(buf));
      } else {
        reject(new Error("pdfMake buffer API not available"));
      }
    } catch (err) {
      reject(err);
    }
  });
}
