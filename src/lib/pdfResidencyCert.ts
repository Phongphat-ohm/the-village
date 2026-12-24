import type { TDocumentDefinitions } from "pdfmake/interfaces";
import type { CertificateDto, PublicBranding } from "../types/models";
import { formatThaiDate } from "./format";
import { createPdfMakeInstance } from "./pdfHouseholdRecord";
import { renderRubberStampDataUrl } from "./pdfStamp";

export async function buildResidencyCertPdfBytes(
  cert: CertificateDto,
  branding: PublicBranding | null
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

  const isVoided = cert.status === "voided";
  const stampDataUrl = renderRubberStampDataUrl({
    labelTh: isVoided ? "ยกเลิกเอกสาร" : "รับรองถูกต้อง",
    labelEn: isVoided ? "VOIDED" : "CERTIFIED",
    dateIso: cert.issued_date,
    color: isVoided ? "#dc2626" : "#1d4ed8",
  });

  const docTitle =
    cert.cert_type === "household_record"
      ? "หนังสือรับรองทะเบียนครัวเรือน"
      : "หนังสือรับรองการอยู่อาศัย";

  const bodyText = cert.resident_name_snapshot
    ? `        หนังสือฉบับนี้ขอรับรองว่า ${cert.resident_name_snapshot} เป็นผู้มีชื่อและอาศัยอยู่จริง ณ บ้านเลขที่ ${cert.house_no_snapshot} ${villageLine} ตามฐานข้อมูลทะเบียนราษฎรของหมู่บ้าน`
    : `        หนังสือฉบับนี้ขอรับรองว่า บ้านเลขที่ ${cert.house_no_snapshot} ตั้งอยู่ภายในเขตพื้นที่ ${villageLine} ตามฐานข้อมูลทะเบียนบ้านของหมู่บ้าน`;

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [54, 52, 54, 54],
    defaultStyle: { font: "ThaiFont", fontSize: 12, lineHeight: 1.5 },
    content: [
      {
        columns: [
          { text: `เลขที่เอกสาร: ${cert.cert_no}`, bold: true, color: "#1e40af" },
          { text: `วันที่ ${formatThaiDate(cert.issued_date, true)}`, alignment: "right" },
        ],
        margin: [0, 0, 0, 18],
      },
      {
        text: docTitle,
        fontSize: 20,
        bold: true,
        alignment: "center",
        color: "#0f172a",
      },
      {
        text: villageLine,
        fontSize: 13,
        alignment: "center",
        color: "#475569",
        margin: [0, 2, 0, 24],
      },
      { text: bodyText, margin: [0, 0, 0, 14] },
      {
        text: [
          { text: "        วัตถุประสงค์ในการขอหนังสือรับรอง: ", bold: true },
          cert.purpose,
        ],
        margin: [0, 0, 0, 16],
      },
      {
        text: "        ขอรับรองว่าข้อความข้างต้นเป็นความจริงทุกประการ จึงออกหนังสือรับรองฉบับนี้ไว้เป็นหลักฐาน",
        margin: [0, 0, 0, 28],
      },
      ...(isVoided
        ? [
            {
              text: `หมายเหตุ: เอกสารฉบับนี้ถูกยกเลิกแล้ว (${cert.void_reason ?? "-"})`,
              color: "#dc2626",
              bold: true,
              margin: [0, 0, 0, 16] as [number, number, number, number],
            },
          ]
        : []),
      {
        columns: [
          stampDataUrl
            ? { image: stampDataUrl, width: 155, alignment: "left", margin: [0, 8, 0, 0] }
            : { text: "" },
          {
            width: 230,
            stack: [
              { text: "ลงชื่อ ......................................................", alignment: "center" },
              {
                text: `(${cert.signer_name_snapshot || "............................................"})`,
                alignment: "center",
                margin: [0, 6, 0, 0],
              },
              {
                text: cert.signer_title_snapshot || "ผู้ใหญ่บ้าน",
                alignment: "center",
                color: "#475569",
              },
              {
                text: `ออกโดย: ${cert.created_by}`,
                alignment: "center",
                fontSize: 9,
                color: "#94a3b8",
                margin: [0, 12, 0, 0],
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
