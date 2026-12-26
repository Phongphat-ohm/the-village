import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterBillDto } from "../types/models";
import {
  formatCurrency,
  formatThaiBillingPeriod,
  formatThaiDate,
  thaiBahtText,
} from "./format";
import {
  buildAccentRule,
  buildStandardTableLayout,
  buildStatusBadge,
  createPdfMakeInstance,
  formatVillageHeader,
  mmToPt,
  PDF_COLORS,
} from "./pdfEngine";
import { buildExactQrNode } from "./pdfQr";
import { renderRubberStampDataUrlAsync } from "./pdfStamp";
import { buildPromptPayEmvPayload } from "./promptpay";
import { isTauriRuntime } from "./transport/runtime";
import { isPublicHttpsUrl } from "./waterScanClient";

export type WaterBatchPaperLayout = "a4_two_up" | "a5_landscape";

/**
 * Fixed A5 Landscape (595.28 × 419.53 pt) coordinate contract.
 * Used by BOTH standalone A5 receipts AND each half of A4 2-Up (`yOffset = 0` or `421`)
 * so Stamp-Only "ชำระแล้ว" prints land directly on top of the PromptPay QR card every time.
 */
export const WATER_BILL_COORDS = {
  pageWidth: 595.28,
  pageHeight: 419.53,
  marginX: 24,
  contentWidth: 547,
  topMargin: 18,
  footerTopY: 302,
  billQrX: 24,
  billQrY: 310,
  promptPayX: 100,
  promptPayY: 302,
  promptPayWidth: 92,
  noteX: 204,
  noteY: 310,
  sigX: 392,
  sigY: 310,
  sigWidth: 179,
  stampWidth: 112,
  stampOffsetXFromCard: -10,
  stampOffsetYFromCard: 24,
  a4SecondHalfY: 421,
} as const;

export interface WaterPaidStampOnlyOptions {
  offsetXMm?: number;
  offsetYMm?: number;
  includeReceiverLine?: boolean;
}

/**
 * Builds absolute-positioned content blocks for a single water bill/receipt inside an
 * A5-sized slot starting at vertical coordinate `yOffset` (`0` for A5 or top A4 half,
 * `421` for bottom A4 half).
 */
async function buildFixedWaterBillNodes(
  bill: WaterBillDto,
  villageFullLine: string,
  branding: PublicBranding | null,
  yOffset: number,
  publicBaseUrl?: string | null
): Promise<Content[]> {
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

  const autoOrigin =
    !isTauriRuntime() && typeof window !== "undefined" && isPublicHttpsUrl(window.location.origin)
      ? window.location.origin
      : "";
  const cleanBase = (publicBaseUrl?.trim() || autoOrigin).replace(/\/$/, "");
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
          labelTh: isVoided ? "ยกเลิกเอกสาร" : "ชำระแล้ว",
          labelEn: isVoided ? "VOIDED" : "PAID",
          dateIso: bill.paid_date || bill.voided_at?.slice(0, 10) || bill.reading_date,
          subtext:
            isPaid && bill.payment_method
              ? bill.payment_method === "transfer"
                ? "โอนเงิน"
                : "เงินสด"
              : undefined,
          color: isVoided ? "#dc2626" : "#059669",
          opaqueBacking: true,
        })
      : Promise.resolve(null),
    buildExactQrNode(billQrPayload, 56, {
      foreground: isVoided ? PDF_COLORS.danger : PDF_COLORS.ink,
      borderColor: PDF_COLORS.border,
    }),
    promptPayPayload
      ? buildExactQrNode(promptPayPayload, 60, {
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
      { text: b.label, fontSize: 8.2, fillColor: fill },
      {
        text: b.units > 0 ? b.units.toLocaleString("th-TH") : "-",
        alignment: "right",
        fontSize: 8.2,
        fillColor: fill,
      },
      { text: formatCurrency(b.rate_per_unit), alignment: "right", fontSize: 8.2, fillColor: fill },
      { text: formatCurrency(b.amount), alignment: "right", fontSize: 8.2, fillColor: fill },
    ]);
  });

  const feeFill = bill.breakdown.length % 2 === 1 ? PDF_COLORS.surface : PDF_COLORS.white;
  breakdownRows.push([
    { text: `ค่ารักษามิเตอร์ (ขนาด ${bill.meter_size_snapshot})`, fontSize: 8.2, fillColor: feeFill },
    { text: "-", alignment: "right", fontSize: 8.2, fillColor: feeFill },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 8.2, fillColor: feeFill },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 8.2, fillColor: feeFill },
  ]);

  breakdownRows.push([
    {
      text: `รวมเงินสุทธิทั้งสิ้น (${thaiBahtText(bill.total_amount)})`,
      colSpan: 3,
      bold: true,
      fillColor: badgeBg,
      color: accentColor,
      fontSize: 9,
      margin: [5, 3, 5, 3],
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
      margin: [2, 3, 5, 3],
    },
  ]);

  const C = WATER_BILL_COORDS;
  const nodes: Content[] = [
    // TOP SECTION (normal flow inside positioned container)
    {
      absolutePosition: { x: C.marginX, y: yOffset + C.topMargin },
      table: {
        widths: [C.contentWidth],
        body: [
          [
            {
              border: [false, false, false, false],
              margin: [0, 0, 0, 0],
              stack: [
                {
                  columns: [
                    {
                      width: "*",
                      stack: [
                        { text: docTitle, fontSize: 15, bold: true, color: accentColor },
                        { text: villageFullLine, fontSize: 8.5, color: PDF_COLORS.muted, margin: [0, 1, 0, 0] },
                      ],
                    },
                    {
                      width: 210,
                      alignment: "right",
                      stack: [
                        {
                          columns: [
                            { width: "*", text: "" },
                            {
                              width: "auto",
                              stack: [buildStatusBadge(statusLabel, accentColor, badgeBg, badgeBorder)],
                            },
                          ],
                        },
                        {
                          text: `เลขที่: ${bill.bill_no}  •  รอบบิล: ${formatThaiBillingPeriod(bill.billing_period)}`,
                          bold: true,
                          fontSize: 8.2,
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
                  margin: [0, 0, 0, 5],
                },
                buildAccentRule(C.contentWidth, accentColor, PDF_COLORS.borderLight),
                {
                  margin: [0, 6, 0, 6],
                  table: {
                    widths: ["*", "*", 162],
                    body: [
                      [
                        {
                          text: [
                            { text: "บ้านเลขที่: ", color: PDF_COLORS.muted },
                            { text: `${bill.house_no_snapshot} (${bill.zone_name_snapshot})`, bold: true },
                          ],
                          fontSize: 8.4,
                          fillColor: PDF_COLORS.surface,
                          margin: [6, 3, 6, 3],
                        },
                        {
                          text: [
                            { text: "เจ้าบ้าน/ผู้ใช้น้ำ: ", color: PDF_COLORS.muted },
                            { text: bill.owner_name_snapshot, bold: true },
                          ],
                          fontSize: 8.4,
                          fillColor: PDF_COLORS.surface,
                          margin: [6, 3, 6, 3],
                        },
                        {
                          text: [
                            { text: "รหัสมิเตอร์: ", color: PDF_COLORS.muted },
                            { text: bill.meter_code, bold: true, color: PDF_COLORS.primary },
                          ],
                          fontSize: 8.4,
                          fillColor: PDF_COLORS.surface,
                          margin: [6, 3, 6, 3],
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
                          margin: [6, 2.5, 6, 2.5],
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
                          fontSize: 8.2,
                          fillColor: PDF_COLORS.white,
                          margin: [6, 2.5, 6, 2.5],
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
                    widths: ["*", 66, 76, 82],
                    body: breakdownRows,
                  },
                  layout: {
                    ...buildStandardTableLayout(PDF_COLORS.primary),
                    paddingTop: () => 2.2,
                    paddingBottom: () => 2.2,
                    paddingLeft: () => 4,
                    paddingRight: () => 4,
                  },
                },
              ],
            },
          ],
        ],
      },
      layout: "noBorders",
    },

    // FIXED SEPARATOR LINE ABOVE FOOTER
    {
      absolutePosition: { x: C.marginX, y: yOffset + C.footerTopY - 8 },
      canvas: [
        {
          type: "line",
          x1: 0,
          y1: 0,
          x2: C.contentWidth,
          y2: 0,
          lineWidth: 0.6,
          lineColor: PDF_COLORS.borderLight,
        },
      ],
    },

    // FIXED 1: Bill QR Code
    {
      absolutePosition: { x: C.billQrX, y: yOffset + C.billQrY },
      table: {
        widths: [64],
        body: [
          [
            {
              border: [false, false, false, false],
              stack: [
                qrNode,
                {
                  text: cleanBase ? "สแกนรับชำระ" : bill.bill_no,
                  fontSize: 6.2,
                  color: PDF_COLORS.subtle,
                  alignment: "center",
                  margin: [0, 2, 0, 0],
                },
              ],
            },
          ],
        ],
      },
      layout: "noBorders",
    },
  ];

  // FIXED 2: PromptPay QR Card (unpaid) OR Rubber Stamp in the EXACT SAME slot (paid/voided)
  if (promptPayQrNode) {
    nodes.push({
      absolutePosition: { x: C.promptPayX, y: yOffset + C.promptPayY },
      table: {
        widths: [C.promptPayWidth],
        body: [
          [
            {
              text: "PromptPay โอนจ่าย",
              fontSize: 6.8,
              bold: true,
              color: PDF_COLORS.white,
              fillColor: PDF_COLORS.primary,
              alignment: "center",
              margin: [0, 2, 0, 2],
            },
          ],
          [
            {
              stack: [
                {
                  columns: [
                    { width: "*", text: "" },
                    { width: 64, stack: [promptPayQrNode] },
                    { width: "*", text: "" },
                  ],
                },
                ...(branding?.promptpay_account_name?.trim()
                  ? [
                      {
                        text: branding.promptpay_account_name.trim(),
                        fontSize: 5.8,
                        color: PDF_COLORS.muted,
                        alignment: "center" as const,
                        margin: [0, 1.5, 0, 0] as [number, number, number, number],
                      },
                    ]
                  : []),
              ],
              fillColor: PDF_COLORS.white,
              margin: [2, 3, 2, 3],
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
    });
  } else if (stampDataUrl) {
    nodes.push({
      absolutePosition: {
        x: C.promptPayX + C.stampOffsetXFromCard,
        y: yOffset + C.promptPayY + C.stampOffsetYFromCard,
      },
      image: stampDataUrl,
      width: C.stampWidth,
    });
  }

  // FIXED 3: Status / Payment Note
  nodes.push({
    absolutePosition: { x: C.noteX, y: yOffset + C.noteY + 6 },
    table: {
      widths: [176],
      body: [
        [
          {
            border: [false, false, false, false],
            stack: [
              ...(isPaid
                ? [
                    {
                      text: "สถานะ: ชำระเงินเรียบร้อยแล้ว",
                      fontSize: 8.5,
                      bold: true,
                      color: PDF_COLORS.emerald,
                    },
                    {
                      text: `ชำระโดย: ${bill.payment_method === "transfer" ? "โอนเงิน / PromptPay" : "เงินสด"}${bill.payment_ref ? ` (อ้างอิง: ${bill.payment_ref})` : ""}`,
                      fontSize: 7.8,
                      color: PDF_COLORS.inkSecondary,
                      margin: [0, 2, 0, 0] as [number, number, number, number],
                    },
                    {
                      text: `วันที่รับชำระ: ${formatThaiDate(bill.paid_date, true)}`,
                      fontSize: 7.5,
                      color: PDF_COLORS.muted,
                      margin: [0, 1, 0, 0] as [number, number, number, number],
                    },
                  ]
                : isVoided
                  ? [
                      {
                        text: "เอกสารถูกยกเลิกแล้ว",
                        fontSize: 8.5,
                        bold: true,
                        color: PDF_COLORS.danger,
                      },
                      ...(bill.void_reason
                        ? [
                            {
                              text: `เหตุผล: ${bill.void_reason}`,
                              fontSize: 7.8,
                              color: PDF_COLORS.inkSecondary,
                              margin: [0, 2, 0, 0] as [number, number, number, number],
                            },
                          ]
                        : []),
                    ]
                  : [
                      {
                        text: "กรุณาชำระเงินภายในกำหนด",
                        fontSize: 8.5,
                        bold: true,
                        color: PDF_COLORS.ink,
                      },
                      {
                        text: promptPayQrNode
                          ? "สแกน PromptPay ด้านซ้ายเพื่อโอนจ่าย\nหรือชำระ ณ ที่ทำการหมู่บ้าน"
                          : "แสดงใบแจ้งหนี้ฉบับนี้เมื่อติดต่อชำระเงิน\nณ ที่ทำการหมู่บ้าน",
                        fontSize: 7.5,
                        color: PDF_COLORS.muted,
                        lineHeight: 1.3,
                        margin: [0, 2, 0, 0] as [number, number, number, number],
                      },
                    ]),
            ],
          },
        ],
      ],
    },
    layout: "noBorders",
  });

  // FIXED 4: Signatures Block
  nodes.push({
    absolutePosition: { x: C.sigX, y: yOffset + C.sigY + 4 },
    table: {
      widths: [C.sigWidth],
      body: [
        [
          {
            border: [false, false, false, false],
            alignment: "center",
            stack: [
              {
                text: "ลงชื่อ ........................................ ผู้รับเงิน",
                fontSize: 8,
                color: PDF_COLORS.inkSecondary,
                margin: [0, 4, 0, 1],
              },
              {
                text: `(${bill.paid_by || bill.created_by || "เจ้าหน้าที่"})`,
                fontSize: 7.6,
                color: PDF_COLORS.muted,
              },
              {
                text: "ลงชื่อ ........................................ ผู้จ่ายเงิน",
                fontSize: 8,
                color: PDF_COLORS.inkSecondary,
                margin: [0, 14, 0, 0],
              },
            ],
          },
        ],
      ],
    },
    layout: "noBorders",
  });

  return nodes;
}

/**
 * Generates a single A5 Landscape (210×148 mm) Water Bill Notice or Paid Receipt PDF.
 */
export async function buildWaterReceiptPdfBytes(
  bill: WaterBillDto,
  branding: PublicBranding | null,
  publicBaseUrl?: string | null
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(branding);
  const content = await buildFixedWaterBillNodes(
    bill,
    village.fullLine,
    branding,
    0,
    publicBaseUrl
  );

  const docDef: TDocumentDefinitions = {
    pageSize: "A5",
    pageOrientation: "landscape",
    pageMargins: [0, 0, 0, 0],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9, lineHeight: 1.2, color: PDF_COLORS.ink },
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}

/**
 * Generates an A5 Landscape **Stamp-Only Overlay PDF** containing ONLY the "ชำระแล้ว / PAID"
 * rubber stamp positioned directly over the PromptPay QR card coordinates so operators can
 * re-feed a printed unpaid invoice and stamp it cleanly without reprinting the entire bill.
 */
export async function buildWaterPaidStampOnlyPdfBytes(
  bill: WaterBillDto,
  options?: WaterPaidStampOnlyOptions
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const C = WATER_BILL_COORDS;
  const offsetX = mmToPt(options?.offsetXMm ?? 0);
  const offsetY = mmToPt(options?.offsetYMm ?? 0);
  const includeReceiverLine = options?.includeReceiverLine ?? true;

  const stampDataUrl = await renderRubberStampDataUrlAsync({
    labelTh: "ชำระแล้ว",
    labelEn: "PAID",
    dateIso: bill.paid_date || bill.reading_date,
    subtext: bill.payment_method === "transfer" ? "โอนเงิน" : "เงินสด",
    color: "#059669",
    opaqueBacking: true,
  });

  const stampX = C.promptPayX + C.stampOffsetXFromCard + offsetX;
  const stampY = C.promptPayY + C.stampOffsetYFromCard + offsetY;

  const content: Content[] = [
    {
      absolutePosition: { x: stampX, y: stampY },
      image: stampDataUrl,
      width: C.stampWidth,
    },
  ];

  if (includeReceiverLine) {
    content.push({
      absolutePosition: { x: stampX - 8, y: stampY + 49 },
      table: {
        widths: [C.stampWidth + 16],
        body: [
          [
            {
              border: [false, false, false, false],
              text: `ผู้รับ: ${bill.paid_by || "เจ้าหน้าที่"} • ${bill.bill_no}`,
              fontSize: 6.2,
              bold: true,
              color: PDF_COLORS.emerald,
              alignment: "center",
            },
          ],
        ],
      },
      layout: "noBorders",
    });
  }

  const docDef: TDocumentDefinitions = {
    pageSize: "A5",
    pageOrientation: "landscape",
    pageMargins: [0, 0, 0, 0],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9, color: PDF_COLORS.ink },
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}

/**
 * Generates a multi-bill batch PDF sorted by zone -> house number -> bill number.
 * Supports `a4_two_up` (2 bills per A4 portrait page with exact A5 coordinates + dashed cut line)
 * and `a5_landscape` (1 bill per A5 landscape page).
 */
export async function buildWaterReceiptBatchPdfBytes(
  bills: WaterBillDto[],
  branding: PublicBranding | null,
  options?: {
    layout?: WaterBatchPaperLayout;
    publicBaseUrl?: string | null;
  }
): Promise<Uint8Array> {
  if (bills.length === 0) {
    throw new Error("กรุณาเลือกบิลค่าน้ำอย่างน้อย 1 รายการก่อนพิมพ์");
  }

  const layout = options?.layout ?? "a4_two_up";
  const pdfMake = await createPdfMakeInstance();
  const village = formatVillageHeader(branding);

  const sorted = [...bills].sort((a, b) => {
    const zCmp = a.zone_name_snapshot.localeCompare(b.zone_name_snapshot, "th");
    if (zCmp !== 0) return zCmp;
    const hCmp = a.house_no_snapshot.localeCompare(b.house_no_snapshot, "th", { numeric: true });
    if (hCmp !== 0) return hCmp;
    return a.bill_no.localeCompare(b.bill_no);
  });

  const content: Content[] = [];
  const C = WATER_BILL_COORDS;

  if (layout === "a5_landscape") {
    for (let i = 0; i < sorted.length; i += 1) {
      const nodes = await buildFixedWaterBillNodes(
        sorted[i],
        village.fullLine,
        branding,
        0,
        options?.publicBaseUrl
      );
      content.push(...nodes);
      if (i < sorted.length - 1) {
        content.push({ text: "", pageBreak: "after" });
      }
    }
  } else {
    for (let i = 0; i < sorted.length; i += 2) {
      const topNodes = await buildFixedWaterBillNodes(
        sorted[i],
        village.fullLine,
        branding,
        0,
        options?.publicBaseUrl
      );
      content.push(...topNodes);

      if (i + 1 < sorted.length) {
        content.push({
          absolutePosition: { x: C.marginX, y: C.a4SecondHalfY - 2 },
          canvas: [
            {
              type: "line",
              x1: 0,
              y1: 0,
              x2: C.contentWidth,
              y2: 0,
              lineWidth: 0.75,
              lineColor: PDF_COLORS.subtle,
              dash: { length: 5, space: 4 },
            },
          ],
        });
        content.push({
          absolutePosition: { x: 0, y: C.a4SecondHalfY - 6 },
          table: {
            widths: [C.pageWidth],
            body: [
              [
                {
                  border: [false, false, false, false],
                  text: "✂ ตัดตามแนวเส้นประ",
                  fontSize: 6.5,
                  color: PDF_COLORS.subtle,
                  alignment: "center",
                },
              ],
            ],
          },
          layout: "noBorders",
        });

        const bottomNodes = await buildFixedWaterBillNodes(
          sorted[i + 1],
          village.fullLine,
          branding,
          C.a4SecondHalfY,
          options?.publicBaseUrl
        );
        content.push(...bottomNodes);
      }

      if (i + 2 < sorted.length) {
        content.push({ text: "", pageBreak: "after" });
      }
    }
  }

  const docDef: TDocumentDefinitions = {
    pageSize: layout === "a5_landscape" ? "A5" : "A4",
    pageOrientation: layout === "a5_landscape" ? "landscape" : "portrait",
    pageMargins: [0, 0, 0, 0],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 9, lineHeight: 1.2, color: PDF_COLORS.ink },
    content,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
