import type { TDocumentDefinitions } from "pdfmake/interfaces";
import type { HouseholdDetailDto, PublicBranding } from "../types/models";
import { formatThaiDate, todayIsoDate } from "./format";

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

export async function createPdfMakeInstance() {
  const [{ default: pdfMake }, fonts] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("./thaiPdfFonts"),
  ]);
  const pm = pdfMake as unknown as {
    addVirtualFileSystem?: (vfs: Record<string, string>) => void;
    vfs?: Record<string, string>;
    fonts?: Record<string, unknown>;
    addFonts?: (fonts: Record<string, unknown>) => void;
    createPdf: typeof pdfMake.createPdf;
  };
  const vfsData = {
    "ThaiFont-Regular.ttf": fonts.THAI_FONT_REGULAR_B64,
    "ThaiFont-Bold.ttf": fonts.THAI_FONT_BOLD_B64,
  };
  if (pm.addVirtualFileSystem) {
    pm.addVirtualFileSystem(vfsData);
  } else {
    pm.vfs = vfsData;
  }
  const fontMap = {
    ThaiFont: {
      normal: "ThaiFont-Regular.ttf",
      bold: "ThaiFont-Bold.ttf",
      italics: "ThaiFont-Regular.ttf",
      bolditalics: "ThaiFont-Bold.ttf",
    },
  };
  if (pm.addFonts) {
    pm.addFonts(fontMap);
  } else {
    pm.fonts = fontMap;
  }
  return pdfMake;
}

export async function buildHouseholdRecordPdfBytes(
  detail: HouseholdDetailDto,
  branding: PublicBranding | null,
  signerName: string,
  signerTitle: string
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const villageLine = [
    branding?.village_name || "หมู่บ้าน",
    branding?.moo_no ? `หมู่ที่ ${branding.moo_no}` : "",
    branding?.subdistrict,
    branding?.district,
    branding?.province,
  ]
    .filter(Boolean)
    .join(" ");

  const tableBody: unknown[][] = [
    [
      { text: "ลำดับ", bold: true, alignment: "center", fillColor: "#f1f5f9" },
      { text: "รหัสลูกบ้าน", bold: true, fillColor: "#f1f5f9" },
      { text: "ชื่อ-นามสกุล", bold: true, fillColor: "#f1f5f9" },
      { text: "เลขประจำตัวประชาชน", bold: true, fillColor: "#f1f5f9" },
      { text: "ความสัมพันธ์", bold: true, alignment: "center", fillColor: "#f1f5f9" },
      { text: "อายุ (ปี)", bold: true, alignment: "right", fillColor: "#f1f5f9" },
      { text: "สถานะ", bold: true, alignment: "center", fillColor: "#f1f5f9" },
    ],
    ...detail.residents.map((r, idx) => [
      { text: String(idx + 1), alignment: "center" },
      { text: r.resident_code, fontSize: 10 },
      { text: r.full_name },
      { text: r.national_id_display, fontSize: 10 },
      { text: RELATION_LABEL[r.relation_to_head] ?? r.relation_to_head, alignment: "center" },
      { text: r.age_years !== null ? String(r.age_years) : "-", alignment: "right" },
      { text: STATUS_LABEL[r.status] ?? r.status, alignment: "center" },
    ]),
  ];

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [40, 42, 40, 48],
    defaultStyle: { font: "ThaiFont", fontSize: 11, lineHeight: 1.3 },
    content: [
      {
        text: "ใบทะเบียนประวัติครัวเรือน",
        fontSize: 18,
        bold: true,
        alignment: "center",
        color: "#0f172a",
      },
      {
        text: villageLine,
        fontSize: 12,
        alignment: "center",
        color: "#475569",
        margin: [0, 2, 0, 14],
      },
      {
        columns: [
          {
            text: [
              { text: "บ้านเลขที่: ", bold: true },
              `${detail.household.house_no}   `,
              { text: "รหัสครัวเรือน: ", bold: true },
              detail.household.household_code,
            ],
          },
          {
            text: [
              { text: "คุ้ม / โซน: ", bold: true },
              `${detail.household.zone_name} (${detail.household.zone_code})`,
            ],
            alignment: "right",
          },
        ],
        margin: [0, 0, 0, 6],
      },
      {
        columns: [
          {
            text: [
              { text: "ที่อยู่เพิ่มเติม: ", bold: true },
              detail.household.address_detail || "-",
            ],
          },
          {
            text: [
              { text: "พิมพ์วันที่: ", bold: true },
              formatThaiDate(todayIsoDate(), true),
            ],
            alignment: "right",
          },
        ],
        margin: [0, 0, 0, 14],
      },
      {
        table: {
          headerRows: 1,
          widths: [30, 74, "*", 104, 62, 42, 54],
          body: tableBody as never,
        },
        layout: {
          hLineColor: () => "#cbd5e1",
          vLineColor: () => "#cbd5e1",
          paddingTop: () => 5,
          paddingBottom: () => 5,
        },
      },
      {
        text: `จำนวนสมาชิกที่อาศัยอยู่ปัจจุบันทั้งหมด ${detail.household.active_resident_count} คน`,
        bold: true,
        margin: [0, 10, 0, 28],
      },
      {
        columns: [
          { text: "" },
          {
            width: 220,
            stack: [
              { text: "ลงชื่อ ......................................................", alignment: "center" },
              {
                text: `(${signerName || "............................................"})`,
                alignment: "center",
                margin: [0, 4, 0, 0],
              },
              {
                text: signerTitle || "ผู้ใหญ่บ้าน",
                alignment: "center",
                color: "#475569",
              },
            ],
          },
        ],
      },
    ],
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
