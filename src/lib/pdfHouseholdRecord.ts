import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { HouseholdDetailDto, PublicBranding } from "../types/models";
import { formatThaiDate, todayIsoDate } from "./format";
import {
  buildAccentRule,
  createPdfMakeInstance,
  formatVillageHeader,
  PDF_COLORS,
} from "./pdfEngine";

export { createPdfMakeInstance };

const RELATION_LABEL: Record<string, string> = {
  head: "เจ้าบ้าน",
  spouse: "คู่สมรส",
  child: "บุตร",
  parent: "บิดา/มารดา",
  relative: "ญาติ",
  other: "ผู้อาศัย",
};

const STATUS_LABEL: Record<string, string> = {
  active: "อาศัยอยู่",
  moved_out: "ย้ายออก",
  deceased: "เสียชีวิต",
};

const STATUS_COLOR: Record<string, string> = {
  active: PDF_COLORS.emerald,
  moved_out: PDF_COLORS.muted,
  deceased: PDF_COLORS.danger,
};

/**
 * Generates an official A4 Portrait Household Record PDF (`ใบทะเบียนประวัติครัวเรือน`)
 * using SIL OFL Sarabun typography and Cool Slate + Deep Blue visual hierarchy.
 */
export async function buildHouseholdRecordPdfBytes(
  detail: HouseholdDetailDto,
  branding: PublicBranding | null,
  signerName: string,
  signerTitle: string
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(branding);
  const printDate = formatThaiDate(todayIsoDate(), true);

  const activeCount = detail.residents.filter((r) => r.status === "active").length;
  const movedOutCount = detail.residents.filter((r) => r.status === "moved_out").length;
  const deceasedCount = detail.residents.filter((r) => r.status === "deceased").length;

  const headerRow: TableCell[] = [
    { text: "ลำดับ", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "รหัสลูกบ้าน", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "ชื่อ - นามสกุล", bold: true, fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "เลขประจำตัวประชาชน", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "ความสัมพันธ์", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "อายุ (ปี)", bold: true, alignment: "right", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
    { text: "สถานะ", bold: true, alignment: "center", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white },
  ];

  const bodyRows: TableCell[][] = [headerRow];

  if (detail.residents.length === 0) {
    bodyRows.push([
      {
        text: "ยังไม่มีรายชื่อสมาชิกในครัวเรือนนี้",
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
  } else {
    detail.residents.forEach((r, idx) => {
      const fill = idx % 2 === 1 ? PDF_COLORS.surface : PDF_COLORS.white;
      bodyRows.push([
        { text: String(idx + 1), alignment: "center", fillColor: fill },
        { text: r.resident_code, alignment: "center", fontSize: 10, color: PDF_COLORS.inkSecondary, fillColor: fill },
        { text: r.full_name, bold: r.relation_to_head === "head", fillColor: fill },
        { text: r.national_id_display, alignment: "center", fontSize: 10, color: PDF_COLORS.inkSecondary, fillColor: fill },
        { text: RELATION_LABEL[r.relation_to_head] ?? r.relation_to_head, alignment: "center", fillColor: fill },
        { text: r.age_years !== null ? String(r.age_years) : "-", alignment: "right", fillColor: fill },
        {
          text: STATUS_LABEL[r.status] ?? r.status,
          alignment: "center",
          bold: true,
          fontSize: 10.5,
          color: STATUS_COLOR[r.status] ?? PDF_COLORS.inkSecondary,
          fillColor: fill,
        },
      ]);
    });
  }

  const content: Content[] = [
    {
      columns: [
        {
          width: "*",
          stack: [
            { text: "ใบทะเบียนประวัติครัวเรือน", fontSize: 20, bold: true, color: PDF_COLORS.primary },
            { text: village.title, fontSize: 12.5, bold: true, color: PDF_COLORS.ink, margin: [0, 1, 0, 0] },
            ...(village.addressLine
              ? [{ text: village.addressLine, fontSize: 10.5, color: PDF_COLORS.muted }]
              : []),
          ],
        },
        {
          width: 150,
          alignment: "right",
          stack: [
            {
              table: {
                widths: ["*"],
                body: [
                  [
                    {
                      text: `รหัส: ${detail.household.household_code}`,
                      bold: true,
                      fontSize: 10.5,
                      color: PDF_COLORS.primary,
                      fillColor: PDF_COLORS.primarySoft,
                      alignment: "center",
                      margin: [6, 3, 6, 3],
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
            {
              text: `พิมพ์วันที่ ${printDate}`,
              fontSize: 9.5,
              color: PDF_COLORS.muted,
              margin: [0, 5, 0, 0],
            },
          ],
        },
      ],
      margin: [0, 0, 0, 10],
    },
    buildAccentRule(523),
    {
      margin: [0, 12, 0, 14],
      table: {
        widths: ["*", "*", "*"],
        body: [
          [
            {
              stack: [
                { text: "บ้านเลขที่", fontSize: 9.5, color: PDF_COLORS.muted },
                { text: detail.household.house_no, fontSize: 14, bold: true, color: PDF_COLORS.ink },
              ],
              fillColor: PDF_COLORS.surface,
              margin: [6, 5, 6, 5],
            },
            {
              stack: [
                { text: "คุ้ม / โซน", fontSize: 9.5, color: PDF_COLORS.muted },
                {
                  text: `${detail.household.zone_name} (${detail.household.zone_code})`,
                  fontSize: 12,
                  bold: true,
                  color: PDF_COLORS.ink,
                },
              ],
              fillColor: PDF_COLORS.surface,
              margin: [6, 5, 6, 5],
            },
            {
              stack: [
                { text: "สรุปสมาชิกในครัวเรือน", fontSize: 9.5, color: PDF_COLORS.muted },
                {
                  text: [
                    { text: `อาศัยอยู่ ${activeCount}`, bold: true, color: PDF_COLORS.emerald },
                    { text: `  •  ย้ายออก ${movedOutCount}  •  เสียชีวิต ${deceasedCount}`, color: PDF_COLORS.inkSecondary },
                  ],
                  fontSize: 10.5,
                },
              ],
              fillColor: PDF_COLORS.surface,
              margin: [6, 5, 6, 5],
            },
          ],
          [
            {
              colSpan: 3,
              text: [
                { text: "ที่อยู่เพิ่มเติม / จุดสังเกต:  ", bold: true, color: PDF_COLORS.inkSecondary },
                { text: detail.household.address_detail || "-", color: PDF_COLORS.ink },
              ],
              fontSize: 10.5,
              fillColor: PDF_COLORS.white,
              margin: [6, 5, 6, 5],
            },
            {},
            {},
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
      text: "รายชื่อสมาชิกในครัวเรือน",
      fontSize: 12,
      bold: true,
      color: PDF_COLORS.ink,
      margin: [0, 0, 0, 6],
    },
    {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [30, 74, "*", 104, 62, 42, 54],
        body: bodyRows,
      },
      layout: {
        hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.5),
        vLineWidth: () => 0.5,
        hLineColor: (i) => (i === 0 || i === 1 ? PDF_COLORS.primary : PDF_COLORS.borderLight),
        vLineColor: () => PDF_COLORS.borderLight,
        paddingTop: () => 5,
        paddingBottom: () => 5,
        paddingLeft: () => 4,
        paddingRight: () => 4,
      },
    },
    {
      margin: [0, 10, 0, 26],
      text: [
        { text: "หมายเหตุ: ", bold: true, color: PDF_COLORS.inkSecondary },
        {
          text: `ข้อมูล ณ วันที่ ${printDate} รวมสมาชิกที่มีชื่อในครัวเรือนทั้งสิ้น ${detail.residents.length} คน (อาศัยอยู่ปัจจุบัน ${activeCount} คน) ข้อมูลเลขประจำตัวประชาชนแสดงตามสิทธิ์การเข้าถึง (PDPA)`,
          color: PDF_COLORS.muted,
        },
      ],
      fontSize: 9.5,
    },
    {
      unbreakable: true,
      columns: [
        {
          width: 210,
          stack: [
            { text: "ลงชื่อ ......................................................", alignment: "center", color: PDF_COLORS.inkSecondary },
            { text: "(......................................................)", alignment: "center", margin: [0, 4, 0, 0], color: PDF_COLORS.muted },
            { text: "ผู้จัดทำข้อมูล / เจ้าหน้าที่ทะเบียน", alignment: "center", fontSize: 10.5, color: PDF_COLORS.muted },
          ],
        },
        { width: "*", text: "" },
        {
          width: 220,
          stack: [
            { text: "ลงชื่อ ......................................................", alignment: "center", color: PDF_COLORS.inkSecondary },
            {
              text: `(${signerName || "............................................"})`,
              alignment: "center",
              bold: Boolean(signerName),
              margin: [0, 4, 0, 0],
            },
            {
              text: signerTitle || "ผู้ใหญ่บ้าน",
              alignment: "center",
              fontSize: 10.5,
              color: PDF_COLORS.inkSecondary,
            },
          ],
        },
      ],
    },
  ];

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [36, 38, 36, 44],
    defaultStyle: { font: "Sarabun", fontSize: 11, lineHeight: 1.32, color: PDF_COLORS.ink },
    footer: (currentPage, pageCount) => ({
      columns: [
        {
          text: `เอกสารทะเบียนราษฎร • ${village.fullLine}`,
          fontSize: 8.5,
          color: PDF_COLORS.subtle,
          margin: [36, 10, 0, 0],
        },
        {
          text: `หน้า ${currentPage} / ${pageCount}`,
          alignment: "right",
          fontSize: 8.5,
          color: PDF_COLORS.muted,
          margin: [0, 10, 36, 0],
        },
      ],
    }),
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
