import type { TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterBillDto } from "../types/models";
import {
  formatCurrency,
  formatThaiBillingPeriod,
  formatThaiDate,
  thaiBahtText,
} from "./format";
import {
  buildAccentRule,
  createPdfMakeInstance,
  formatVillageHeader,
  PDF_COLORS,
} from "./pdfEngine";
import { buildExactQrNode } from "./pdfQr";
import { renderRubberStampDataUrlAsync } from "./pdfStamp";
import { buildPromptPayEmvPayload } from "./promptpay";

/**
 * Generates a crisp A5 Landscape (210×148 mm) Water Bill Notice (`unpaid`)
 * or Paid Water Receipt (`paid`) using IBMPlexSansThai (supports `→`, `฿`, tabular numerals),
 * vector-exact QR code, itemized tiers, Thai Baht text, and high-DPI rubber stamp.
 */
export async function buildWaterReceiptPdfBytes(
  bill: WaterBillDto,
  branding: PublicBranding | null,
  publicBaseUrl?: string | null
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(branding);

  const isPaid = bill.status === "paid";
  const isVoided = bill.status === "voided";
  const accentColor = isVoided
    ? PDF_COLORS.danger
    : isPaid
      ? PDF_COLORS.emerald
      : PDF_COLORS.primary;
  const badgeBg = isVoided
    ? PDF_COLORS.dangerSoft
    : isPaid
      ? PDF_COLORS.emeraldSoft
      : PDF_COLORS.primarySoft;
  const badgeBorder = isVoided
    ? PDF_COLORS.dangerBorder
    : isPaid
      ? PDF_COLORS.emeraldBorder
      : PDF_COLORS.primaryBorder;
  const statusLabel = isPaid ? "ชำระเงินแล้ว" : isVoided ? "ยกเลิกเอกสาร" : "รอชำระเงิน";

  const docTitle = isPaid
    ? "ใบเสร็จรับเงินค่าน้ำประปา"
    : isVoided
      ? "ใบแจ้งหนี้ / ใบเสร็จค่าน้ำ (ยกเลิก)"
      : "ใบแจ้งหนี้ค่าน้ำประปา";

  const cleanBase = publicBaseUrl?.trim().replace(/\/$/, "") || "";
  const billQrPayload = cleanBase
    ? `${cleanBase}/scan?b=${encodeURIComponent(bill.bill_no)}`
    : `WATER|${bill.bill_no}|${bill.meter_code}|${bill.billing_period}|${bill.total_amount.toFixed(2)}|${bill.status}`;

  const promptPayPayload =
    !isPaid && !isVoided
      ? buildPromptPayEmvPayload(branding?.promptpay_id, bill.total_amount)
      : null;

  const [stampDataUrl, qrNode, promptPayQrNode] = await Promise.all([
    isPaid || isVoided
      ? renderRubberStampDataUrlAsync({
          labelTh: isVoided ? "ยกเลิกเอกสาร" : "ชำระเงินแล้ว",
          labelEn: isVoided ? "VOIDED" : "PAID",
          dateIso: bill.paid_date || bill.voided_at?.slice(0, 10) || bill.reading_date,
          subtext:
            isPaid && bill.payment_method
              ? bill.payment_method === "transfer"
                ? "โอนเงิน"
                : "เงินสด"
              : undefined,
          color: isVoided ? "#dc2626" : "#059669",
        })
      : Promise.resolve(null),
    buildExactQrNode(billQrPayload, 56, {
      foreground: isVoided ? PDF_COLORS.danger : PDF_COLORS.ink,
      borderColor: PDF_COLORS.border,
    }),
    promptPayPayload
      ? buildExactQrNode(promptPayPayload, 56, {
          foreground: PDF_COLORS.primary,
          borderColor: PDF_COLORS.primaryBorder,
        })
      : Promise.resolve(null),
  ]);

  const breakdownRows: TableCell[][] = [
    [
      { text: "รายการคำนวณค่าน้ำ", bold: true, fillColor: PDF_COLORS.primary, color: PDF_COLORS.white, fontSize: 8.5 },
      { text: "จำนวน (หน่วย)", bold: true, alignment: "right", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white, fontSize: 8.5 },
      { text: "อัตรา/หน่วย (บาท)", bold: true, alignment: "right", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white, fontSize: 8.5 },
      { text: "จำนวนเงิน (บาท)", bold: true, alignment: "right", fillColor: PDF_COLORS.primary, color: PDF_COLORS.white, fontSize: 8.5 },
    ],
  ];

  bill.breakdown.forEach((b, idx) => {
    const fill = idx % 2 === 1 ? PDF_COLORS.surface : PDF_COLORS.white;
    breakdownRows.push([
      { text: b.label, fontSize: 8.5, fillColor: fill },
      {
        text: b.units > 0 ? b.units.toLocaleString("th-TH") : "-",
        alignment: "right",
        fontSize: 8.5,
        fillColor: fill,
      },
      { text: formatCurrency(b.rate_per_unit), alignment: "right", fontSize: 8.5, fillColor: fill },
      { text: formatCurrency(b.amount), alignment: "right", fontSize: 8.5, fillColor: fill },
    ]);
  });

  const feeFill = bill.breakdown.length % 2 === 1 ? PDF_COLORS.surface : PDF_COLORS.white;
  breakdownRows.push([
    { text: `ค่ารักษามิเตอร์ (ขนาด ${bill.meter_size_snapshot})`, fontSize: 8.5, fillColor: feeFill },
    { text: "-", alignment: "right", fontSize: 8.5, fillColor: feeFill },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 8.5, fillColor: feeFill },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 8.5, fillColor: feeFill },
  ]);

  breakdownRows.push([
    {
      text: `รวมเงินสุทธิทั้งสิ้น (${thaiBahtText(bill.total_amount)})`,
      colSpan: 3,
      bold: true,
      fillColor: badgeBg,
      color: accentColor,
      fontSize: 9,
      margin: [4, 3, 4, 3],
    },
    {},
    {},
    {
      text: formatCurrency(bill.total_amount),
      bold: true,
      alignment: "right",
      fillColor: badgeBg,
      color: accentColor,
      fontSize: 10.5,
      margin: [2, 3, 4, 3],
    },
  ]);

  // A5 Landscape printable width: 595.28 - 2*24 = 547.28 pt
  const docDef: TDocumentDefinitions = {
    pageSize: "A5",
    pageOrientation: "landscape",
    pageMargins: [24, 20, 24, 18],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9, lineHeight: 1.24, color: PDF_COLORS.ink },
    content: [
      {
        columns: [
          {
            width: "*",
            stack: [
              { text: docTitle, fontSize: 15, bold: true, color: accentColor },
              { text: village.fullLine, fontSize: 8.5, color: PDF_COLORS.muted, margin: [0, 1, 0, 0] },
            ],
          },
          {
            width: 190,
            alignment: "right",
            stack: [
              {
                columns: [
                  { width: "*", text: "" },
                  {
                    width: "auto",
                    table: {
                      widths: ["auto"],
                      body: [
                        [
                          {
                            text: statusLabel,
                            bold: true,
                            fontSize: 8,
                            color: accentColor,
                            fillColor: badgeBg,
                            margin: [6, 2, 6, 2],
                          },
                        ],
                      ],
                    },
                    layout: {
                      hLineWidth: () => 0.7,
                      vLineWidth: () => 0.7,
                      hLineColor: () => badgeBorder,
                      vLineColor: () => badgeBorder,
                    },
                  },
                ],
              },
              {
                text: `เลขที่: ${bill.bill_no}  •  รอบบิล: ${formatThaiBillingPeriod(bill.billing_period)}`,
                bold: true,
                fontSize: 8.5,
                color: PDF_COLORS.ink,
                margin: [0, 3, 0, 0],
              },
              {
                text: isPaid
                  ? `วันที่ชำระ: ${formatThaiDate(bill.paid_date, true)}`
                  : `วันที่จดมิเตอร์: ${formatThaiDate(bill.reading_date, true)}`,
                fontSize: 8,
                color: PDF_COLORS.muted,
              },
            ],
          },
        ],
        margin: [0, 0, 0, 6],
      },
      buildAccentRule(547, accentColor, PDF_COLORS.borderLight),
      {
        margin: [0, 7, 0, 7],
        table: {
          widths: ["*", "*", 165],
          body: [
            [
              {
                text: [
                  { text: "บ้านเลขที่: ", color: PDF_COLORS.muted },
                  { text: `${bill.house_no_snapshot} (${bill.zone_name_snapshot})`, bold: true },
                ],
                fontSize: 8.5,
                fillColor: PDF_COLORS.surface,
                margin: [5, 3, 5, 3],
              },
              {
                text: [
                  { text: "เจ้าบ้าน/ผู้ใช้น้ำ: ", color: PDF_COLORS.muted },
                  { text: bill.owner_name_snapshot, bold: true },
                ],
                fontSize: 8.5,
                fillColor: PDF_COLORS.surface,
                margin: [5, 3, 5, 3],
              },
              {
                text: [
                  { text: "รหัสมิเตอร์: ", color: PDF_COLORS.muted },
                  { text: bill.meter_code, bold: true, color: PDF_COLORS.primary },
                ],
                fontSize: 8.5,
                fillColor: PDF_COLORS.surface,
                margin: [5, 3, 5, 3],
              },
            ],
            [
              {
                colSpan: 2,
                text: [
                  { text: "แผนอัตราค่าน้ำ: ", color: PDF_COLORS.muted },
                  { text: bill.rate_plan_name_snapshot, color: PDF_COLORS.inkSecondary },
                ],
                fontSize: 8,
                fillColor: PDF_COLORS.white,
                margin: [5, 3, 5, 3],
              },
              {},
              {
                text: [
                  { text: "หน่วยน้ำ: ", color: PDF_COLORS.muted },
                  {
                    text: `${bill.prev_reading} → ${bill.curr_reading} (${bill.units_used} หน่วย)`,
                    bold: true,
                    color: PDF_COLORS.primaryAccent,
                  },
                ],
                fontSize: 8.5,
                fillColor: PDF_COLORS.white,
                margin: [5, 3, 5, 3],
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
          widths: ["*", 68, 76, 82],
          body: breakdownRows,
        },
        layout: {
          hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.7 : 0.45),
          vLineWidth: () => 0.45,
          hLineColor: (i) => (i === 0 || i === 1 ? PDF_COLORS.primary : PDF_COLORS.borderLight),
          vLineColor: () => PDF_COLORS.borderLight,
          paddingTop: () => 3,
          paddingBottom: () => 3,
          paddingLeft: () => 4,
          paddingRight: () => 4,
        },
        margin: [0, 0, 0, 10],
      },
      {
        unbreakable: true,
        columns: [
          {
            width: 72,
            stack: [
              qrNode,
              { text: cleanBase ? "สแกนรับชำระ" : bill.bill_no, fontSize: 6.5, color: PDF_COLORS.subtle, alignment: "center", margin: [0, 3, 12, 0] },
            ],
          },
          ...(promptPayQrNode
            ? [
                {
                  width: 76,
                  stack: [
                    promptPayQrNode,
                    {
                      text: "PromptPay โอนจ่าย",
                      fontSize: 6.5,
                      bold: true,
                      color: PDF_COLORS.primary,
                      alignment: "center" as const,
                      margin: [0, 3, 12, 0] as [number, number, number, number],
                    },
                  ],
                },
              ]
            : []),
          {
            width: "*",
            stack: [
              ...(isPaid
                ? [
                    {
                      text: `ชำระโดย: ${bill.payment_method === "transfer" ? "โอนเงินเข้าบัญชี" : "เงินสด"}${bill.payment_ref ? ` (อ้างอิง: ${bill.payment_ref})` : ""}`,
                      fontSize: 8.5,
                      bold: true,
                      color: PDF_COLORS.emerald,
                    },
                  ]
                : []),
              ...(isVoided && bill.void_reason
                ? [
                    {
                      text: `เหตุผลยกเลิก: ${bill.void_reason}`,
                      fontSize: 8.5,
                      bold: true,
                      color: PDF_COLORS.danger,
                    },
                  ]
                : []),
              ...(stampDataUrl
                ? [
                    {
                      image: stampDataUrl,
                      width: 118,
                      margin: [0, 3, 0, 0] as [number, number, number, number],
                    },
                  ]
                : [
                    {
                      text: "กรุณาชำระเงินภายในกำหนด ณ ที่ทำการหมู่บ้าน",
                      fontSize: 8.5,
                      bold: true,
                      color: PDF_COLORS.inkSecondary,
                      margin: [0, 10, 0, 0] as [number, number, number, number],
                    },
                    {
                      text: "แสดงใบแจ้งหนี้ฉบับนี้เมื่อติดต่อชำระเงิน",
                      fontSize: 7.5,
                      color: PDF_COLORS.muted,
                      margin: [0, 1, 0, 0] as [number, number, number, number],
                    },
                  ]),
            ],
          },
          {
            width: 185,
            alignment: "center",
            stack: [
              {
                text: "ลงชื่อ .......................................... ผู้รับเงิน",
                fontSize: 8.5,
                color: PDF_COLORS.inkSecondary,
                margin: [0, 10, 0, 2],
              },
              {
                text: `(${bill.paid_by || bill.created_by || "เจ้าหน้าที่"})`,
                fontSize: 8,
                color: PDF_COLORS.muted,
              },
              {
                text: "ลงชื่อ .......................................... ผู้จ่ายเงิน",
                fontSize: 8.5,
                color: PDF_COLORS.inkSecondary,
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
