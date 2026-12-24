import type { TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { PublicBranding, WaterBillDto } from "../types/models";
import {
  formatCurrency,
  formatThaiBillingPeriod,
  formatThaiDate,
  thaiBahtText,
} from "./format";
import { createPdfMakeInstance } from "./pdfHouseholdRecord";
import { renderRubberStampDataUrl } from "./pdfStamp";

/**
 * Generates an A5 Landscape (210×148 mm) Water Bill Notice (`unpaid`)
 * or Paid Water Receipt (`paid` with rubber stamp, QR code, itemized tiers & signatures).
 */
export async function buildWaterReceiptPdfBytes(
  bill: WaterBillDto,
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

  const isPaid = bill.status === "paid";
  const isVoided = bill.status === "voided";
  const docTitle = isPaid
    ? "ใบเสร็จรับเงินค่าน้ำประปา"
    : isVoided
      ? "ใบแจ้งหนี้ / ใบเสร็จค่าน้ำ (ยกเลิก)"
      : "ใบแจ้งหนี้ค่าน้ำประปา";

  const stampDataUrl =
    isPaid || isVoided
      ? renderRubberStampDataUrl({
          labelTh: isVoided ? "ยกเลิกเอกสาร" : "ชำระเงินแล้ว",
          labelEn: isVoided ? "VOIDED" : "PAID",
          dateIso: bill.paid_date || bill.voided_at?.slice(0, 10) || bill.reading_date,
          color: isVoided ? "#dc2626" : "#059669",
        })
      : null;

  const breakdownRows: TableCell[][] = [
    [
      { text: "รายการ", bold: true, fillColor: "#f1f5f9", color: "#0f172a" },
      { text: "จำนวน (หน่วย)", bold: true, alignment: "right", fillColor: "#f1f5f9", color: "#0f172a" },
      { text: "อัตรา/หน่วย", bold: true, alignment: "right", fillColor: "#f1f5f9", color: "#0f172a" },
      { text: "จำนวนเงิน (บาท)", bold: true, alignment: "right", fillColor: "#f1f5f9", color: "#0f172a" },
    ],
  ];

  bill.breakdown.forEach((b) => {
    breakdownRows.push([
      { text: b.label, fontSize: 9 },
      { text: b.units > 0 ? b.units.toLocaleString("th-TH") : "-", alignment: "right", fontSize: 9 },
      { text: formatCurrency(b.rate_per_unit), alignment: "right", fontSize: 9 },
      { text: formatCurrency(b.amount), alignment: "right", fontSize: 9 },
    ]);
  });

  breakdownRows.push([
    { text: `ค่ารักษามิเตอร์ (ขนาด ${bill.meter_size_snapshot})`, fontSize: 9 },
    { text: "-", alignment: "right", fontSize: 9 },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 9 },
    { text: formatCurrency(bill.maintenance_fee), alignment: "right", fontSize: 9 },
  ]);

  breakdownRows.push([
    {
      text: `รวมสุทธิ (${thaiBahtText(bill.total_amount)})`,
      colSpan: 3,
      bold: true,
      fillColor: "#eff6ff",
      color: "#1e3a8a",
      fontSize: 9.5,
    },
    {},
    {},
    {
      text: formatCurrency(bill.total_amount),
      bold: true,
      alignment: "right",
      fillColor: "#eff6ff",
      color: "#1e3a8a",
      fontSize: 10.5,
    },
  ]);

  const docDef: TDocumentDefinitions = {
    pageSize: "A5",
    pageOrientation: "landscape",
    pageMargins: [26, 22, 26, 22],
    defaultStyle: { font: "ThaiFont", fontSize: 9.5, lineHeight: 1.25 },
    content: [
      {
        columns: [
          {
            stack: [
              { text: docTitle, fontSize: 15, bold: true, color: isVoided ? "#b91c1c" : "#1e3a8a" },
              { text: villageLine, fontSize: 9, color: "#475569" },
            ],
          },
          {
            alignment: "right",
            stack: [
              { text: `เลขที่: ${bill.bill_no}`, bold: true, fontSize: 10.5, color: "#0f172a" },
              { text: `รอบบิล: ${formatThaiBillingPeriod(bill.billing_period)}`, fontSize: 9, color: "#334155" },
              {
                text: isPaid
                  ? `วันที่ชำระ: ${formatThaiDate(bill.paid_date, true)}`
                  : `วันที่จด: ${formatThaiDate(bill.reading_date, true)}`,
                fontSize: 8.5,
                color: "#64748b",
              },
            ],
          },
        ],
        margin: [0, 0, 0, 8],
      },
      {
        table: {
          widths: ["*", "*", "*"],
          body: [
            [
              { text: `บ้านเลขที่: ${bill.house_no_snapshot} (${bill.zone_name_snapshot})`, fontSize: 9 },
              { text: `เจ้าบ้าน/ผู้ใช้น้ำ: ${bill.owner_name_snapshot}`, fontSize: 9 },
              { text: `รหัสมิเตอร์: ${bill.meter_code}`, bold: true, fontSize: 9 },
            ],
            [
              { text: `อัตราค่าน้ำ: ${bill.rate_plan_name_snapshot}`, colSpan: 2, fontSize: 8.5, color: "#334155" },
              {},
              {
                text: `มิเตอร์: ${bill.prev_reading} → ${bill.curr_reading} (${bill.units_used} หน่วย)`,
                bold: true,
                fontSize: 9,
                color: "#1e40af",
              },
            ],
          ],
        },
        layout: "lightHorizontalLines",
        margin: [0, 0, 0, 8],
      },
      {
        table: {
          headerRows: 1,
          widths: ["*", 66, 68, 76],
          body: breakdownRows,
        },
        layout: {
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
          hLineColor: () => "#cbd5e1",
          vLineColor: () => "#cbd5e1",
        },
        margin: [0, 0, 0, 10],
      },
      {
        columns: [
          {
            width: 72,
            stack: [
              {
                qr: `WATER|${bill.bill_no}|${bill.meter_code}|${bill.billing_period}|${bill.total_amount.toFixed(2)}|${bill.status}`,
                fit: 64,
              },
              { text: bill.bill_no, fontSize: 6.5, color: "#64748b", margin: [0, 2, 0, 0] },
            ],
          },
          {
            width: "*",
            stack: [
              ...(isPaid
                ? [
                    {
                      text: `ชำระโดย: ${bill.payment_method === "transfer" ? "โอนเงิน" : "เงินสด"}${bill.payment_ref ? ` (อ้างอิง: ${bill.payment_ref})` : ""}`,
                      fontSize: 8.5,
                      color: "#065f46",
                    },
                  ]
                : []),
              ...(isVoided && bill.void_reason
                ? [
                    {
                      text: `เหตุผลยกเลิก: ${bill.void_reason}`,
                      fontSize: 8.5,
                      color: "#b91c1c",
                    },
                  ]
                : []),
              ...(stampDataUrl
                ? [
                    {
                      image: stampDataUrl,
                      width: 118,
                      margin: [0, 4, 0, 0] as [number, number, number, number],
                    },
                  ]
                : [
                    {
                      text: "กรุณาชำระเงินภายในกำหนด ณ ที่ทำการหมู่บ้าน",
                      fontSize: 8.5,
                      color: "#64748b",
                      margin: [0, 8, 0, 0] as [number, number, number, number],
                    },
                  ]),
            ],
          },
          {
            width: 170,
            alignment: "center",
            stack: [
              { text: "ลงชื่อ ............................................. ผู้รับเงิน", fontSize: 8.5, margin: [0, 12, 0, 2] },
              {
                text: `(${bill.paid_by || bill.created_by || "เจ้าหน้าที่"})`,
                fontSize: 8,
                color: "#475569",
              },
              { text: "ลงชื่อ ............................................. ผู้จ่ายเงิน", fontSize: 8.5, margin: [0, 10, 0, 0] },
            ],
          },
        ],
      },
    ],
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
