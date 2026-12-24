import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { CertificateDto, PublicBranding } from "../types/models";
import { formatThaiDate } from "./format";
import {
  buildAccentRule,
  createPdfMakeInstance,
  formatVillageHeader,
  PDF_COLORS,
} from "./pdfEngine";
import { buildExactQrNode } from "./pdfQr";
import { renderRubberStampDataUrlAsync } from "./pdfStamp";

/**
 * Generates an official A4 Portrait Thai Certificate (`หนังสือรับรองการอยู่อาศัย` /
 * `หนังสือรับรองทะเบียนครัวเรือน`) with formal double-border frame, Sarabun typography,
 * proper paragraph indentation, vector-exact verification QR code, and high-DPI rubber stamp.
 */
export async function buildResidencyCertPdfBytes(
  cert: CertificateDto,
  branding: PublicBranding | null
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(branding);
  const isVoided = cert.status === "voided";

  const [stampDataUrl, qrNode] = await Promise.all([
    renderRubberStampDataUrlAsync({
      labelTh: isVoided ? "ยกเลิกเอกสาร" : "รับรองถูกต้อง",
      labelEn: isVoided ? "VOIDED" : "CERTIFIED",
      dateIso: cert.issued_date,
      color: isVoided ? PDF_COLORS.danger : PDF_COLORS.primaryAccent,
    }),
    buildExactQrNode(
      `CERT|${cert.cert_no}|${cert.cert_type}|${cert.issued_date}|${cert.status}`,
      54,
      {
        foreground: isVoided ? PDF_COLORS.danger : PDF_COLORS.ink,
        borderColor: PDF_COLORS.border,
      }
    ),
  ]);

  const docTitle =
    cert.cert_type === "household_record"
      ? "หนังสือรับรองทะเบียนครัวเรือน"
      : "หนังสือรับรองการอยู่อาศัย";

  const docSubtitle =
    cert.cert_type === "household_record"
      ? "HOUSEHOLD RECORD CERTIFICATE"
      : "CERTIFICATE OF RESIDENCY";

  const bodyText = cert.resident_name_snapshot
    ? `หนังสือฉบับนี้ขอรับรองว่า ${cert.resident_name_snapshot} เป็นผู้มีชื่อในทะเบียนราษฎรและอาศัยอยู่จริง ณ บ้านเลขที่ ${cert.house_no_snapshot} ${village.fullLine} ตามฐานข้อมูลทะเบียนบ้านและประชากรของหมู่บ้าน`
    : `หนังสือฉบับนี้ขอรับรองว่า บ้านเลขที่ ${cert.house_no_snapshot} ตั้งอยู่ภายในเขตพื้นที่รับผิดชอบของ ${village.fullLine} ตามฐานข้อมูลทะเบียนบ้านและประชากรของหมู่บ้าน`;

  const content: Content[] = [
    {
      columns: [
        {
          width: "*",
          text: [
            { text: "เลขที่เอกสาร  ", color: PDF_COLORS.muted, fontSize: 11 },
            { text: cert.cert_no, bold: true, color: isVoided ? PDF_COLORS.danger : PDF_COLORS.primary, fontSize: 12.5 },
          ],
        },
        {
          width: "auto",
          text: `วันที่ ${formatThaiDate(cert.issued_date, true)}`,
          alignment: "right",
          fontSize: 11.5,
          color: PDF_COLORS.inkSecondary,
        },
      ],
      margin: [0, 0, 0, 20],
    },
    {
      stack: [
        {
          text: docTitle,
          fontSize: 22,
          bold: true,
          alignment: "center",
          color: isVoided ? PDF_COLORS.danger : PDF_COLORS.primary,
        },
        {
          text: docSubtitle,
          fontSize: 9,
          bold: true,
          alignment: "center",
          color: PDF_COLORS.subtle,
          characterSpacing: 1.5,
          margin: [0, 1, 0, 6],
        },
        {
          text: village.fullLine,
          fontSize: 13.5,
          bold: true,
          alignment: "center",
          color: PDF_COLORS.ink,
          margin: [0, 0, 0, 12],
        },
      ],
    },
    buildAccentRule(491, isVoided ? PDF_COLORS.danger : PDF_COLORS.primary, PDF_COLORS.border),
    {
      text: bodyText,
      fontSize: 13.5,
      lineHeight: 1.65,
      alignment: "justify",
      leadingIndent: 38,
      margin: [0, 26, 0, 18],
    },
    {
      table: {
        widths: ["*"],
        body: [
          [
            {
              stack: [
                {
                  text: "วัตถุประสงค์ในการขอหนังสือรับรอง",
                  fontSize: 10.5,
                  bold: true,
                  color: PDF_COLORS.primary,
                },
                {
                  text: cert.purpose,
                  fontSize: 13,
                  color: PDF_COLORS.ink,
                  margin: [0, 3, 0, 0],
                },
              ],
              fillColor: PDF_COLORS.surface,
              margin: [12, 9, 12, 9],
            },
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0.6,
        vLineWidth: (i) => (i === 0 ? 3 : 0.6),
        hLineColor: () => PDF_COLORS.borderLight,
        vLineColor: (i) => (i === 0 ? (isVoided ? PDF_COLORS.danger : PDF_COLORS.primary) : PDF_COLORS.borderLight),
      },
      margin: [0, 0, 0, 18],
    },
    {
      text: "ขอรับรองว่าข้อความข้างต้นเป็นความจริงทุกประการ จึงออกหนังสือรับรองฉบับนี้ให้ไว้เป็นหลักฐานเพื่อใช้ประกอบการดำเนินการตามวัตถุประสงค์ที่ระบุไว้",
      fontSize: 13.5,
      lineHeight: 1.65,
      alignment: "justify",
      leadingIndent: 38,
      margin: [0, 0, 0, 22],
    },
    ...(isVoided
      ? [
          {
            table: {
              widths: ["*"],
              body: [
                [
                  {
                    text: [
                      { text: "เอกสารฉบับนี้ถูกยกเลิกแล้ว: ", bold: true, color: PDF_COLORS.danger },
                      { text: cert.void_reason || "ไม่ระบุเหตุผล", color: PDF_COLORS.ink },
                    ],
                    fillColor: PDF_COLORS.dangerSoft,
                    fontSize: 11.5,
                    margin: [10, 7, 10, 7] as [number, number, number, number],
                  },
                ],
              ],
            },
            layout: {
              hLineWidth: () => 0.8,
              vLineWidth: () => 0.8,
              hLineColor: () => PDF_COLORS.dangerBorder,
              vLineColor: () => PDF_COLORS.dangerBorder,
            },
            margin: [0, 0, 0, 20] as [number, number, number, number],
          } as Content,
        ]
      : []),
    {
      margin: [0, 14, 0, 0],
      columns: [
        {
          width: 170,
          stack: stampDataUrl
            ? [{ image: stampDataUrl, width: 152, alignment: "left", margin: [0, 10, 0, 0] }]
            : [{ text: "" }],
        },
        { width: "*", text: "" },
        {
          width: 235,
          stack: [
            { text: "ลงชื่อ ......................................................", alignment: "center", fontSize: 13, color: PDF_COLORS.inkSecondary },
            {
              text: `(${cert.signer_name_snapshot || "............................................"})`,
              alignment: "center",
              fontSize: 13,
              bold: Boolean(cert.signer_name_snapshot),
              margin: [0, 6, 0, 0],
            },
            {
              text: cert.signer_title_snapshot || "ผู้ใหญ่บ้าน",
              alignment: "center",
              fontSize: 12,
              color: PDF_COLORS.inkSecondary,
              margin: [0, 1, 0, 0],
            },
          ],
        },
      ],
    },
    {
      margin: [0, 48, 0, 0],
      columns: [
        {
          width: 68,
          stack: [qrNode],
        },
        {
          width: "*",
          margin: [6, 4, 0, 0],
          stack: [
            { text: "รหัสตรวจสอบความถูกต้องของเอกสาร", fontSize: 9.5, bold: true, color: PDF_COLORS.inkSecondary },
            { text: `อ้างอิงเลขที่: ${cert.cert_no} • ออกเมื่อ: ${formatThaiDate(cert.issued_date, true)}`, fontSize: 9, color: PDF_COLORS.muted, margin: [0, 1, 0, 0] },
            { text: `ผู้บันทึกเอกสาร: ${cert.created_by}`, fontSize: 9, color: PDF_COLORS.muted },
            ...(isVoided
              ? [{ text: "สถานะ: ยกเลิก (ไม่สามารถใช้อ้างอิงได้)", fontSize: 9, bold: true, color: PDF_COLORS.danger, margin: [0, 1, 0, 0] as [number, number, number, number] }]
              : [{ text: "สถานะ: ออกให้โดยระบบบริหารจัดการหมู่บ้าน", fontSize: 9, color: PDF_COLORS.emerald, margin: [0, 1, 0, 0] as [number, number, number, number] }]),
          ],
        },
      ],
    },
  ];

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "portrait",
    pageMargins: [52, 54, 52, 48],
    defaultStyle: { font: "Sarabun", fontSize: 12.5, lineHeight: 1.4, color: PDF_COLORS.ink },
    background: () => ({
      canvas: [
        {
          type: "rect",
          x: 24,
          y: 24,
          w: 547.28,
          h: 793.89,
          lineWidth: 1.6,
          lineColor: isVoided ? PDF_COLORS.dangerBorder : PDF_COLORS.primary,
        },
        {
          type: "rect",
          x: 28,
          y: 28,
          w: 539.28,
          h: 785.89,
          lineWidth: 0.5,
          lineColor: PDF_COLORS.border,
        },
      ],
    }),
    footer: () => ({
      text: `${village.fullLine} • เอกสารรับรองฉบับนี้จัดทำโดยระบบบริหารจัดการหมู่บ้าน`,
      alignment: "center",
      fontSize: 8.5,
      color: PDF_COLORS.subtle,
      margin: [0, 6, 0, 0],
    }),
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
