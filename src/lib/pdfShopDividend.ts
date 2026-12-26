import type { ShopDividendPeriodDto, ShopSettings } from "../types/shop";
import { createPdfMakeInstance } from "./pdfEngine";
import { formatBaht } from "./pdfShopReceipt";
import { formatThaiDate } from "./format";

export async function exportShopDividendPdf(
  period: ShopDividendPeriodDto,
  settings: ShopSettings
) {
  const pdfMake = await createPdfMakeInstance();

  const tableBody: unknown[][] = [
    [
      { text: "รหัส", bold: true, alignment: "center" },
      { text: "ชื่อ-นามสกุลสมาชิก", bold: true },
      { text: "หุ้น", bold: true, alignment: "right" },
      { text: "ทุนเรือนหุ้น", bold: true, alignment: "right" },
      { text: "ยอดซื้อสุทธิ", bold: true, alignment: "right" },
      { text: "ปันผลหุ้น", bold: true, alignment: "right" },
      { text: "เฉลี่ยคืน", bold: true, alignment: "right" },
      { text: "รวมรับสุทธิ", bold: true, alignment: "right" },
      { text: "ลงชื่อรับเงิน", bold: true, alignment: "center" },
    ],
  ];

  for (const row of period.payouts) {
    tableBody.push([
      { text: row.member_code_snapshot, alignment: "center", fontSize: 9 },
      { text: row.member_name_snapshot, fontSize: 9 },
      { text: String(row.share_units_snapshot), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.share_capital_snapshot), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.eligible_purchase_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.share_dividend_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.patronage_refund_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.total_payout), bold: true, alignment: "right", fontSize: 9 },
      { text: row.status === "paid" ? "จ่ายแล้ว" : "", alignment: "center", fontSize: 9 },
    ]);
  }

  tableBody.push([
    { text: "รวมทั้งหมด", colSpan: 3, bold: true, alignment: "right", fillColor: "#f1f5f9" },
    {},
    {},
    { text: formatBaht(period.total_share_capital), bold: true, alignment: "right", fillColor: "#f1f5f9" },
    { text: formatBaht(period.total_eligible_purchases), bold: true, alignment: "right", fillColor: "#f1f5f9" },
    { text: formatBaht(period.total_share_dividend), bold: true, alignment: "right", fillColor: "#f1f5f9" },
    { text: formatBaht(period.total_patronage_refund), bold: true, alignment: "right", fillColor: "#f1f5f9" },
    { text: formatBaht(period.grand_total_payout), bold: true, alignment: "right", fillColor: "#f1f5f9" },
    { text: "", fillColor: "#f1f5f9" },
  ]);

  const docDefinition = {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [28, 28, 28, 28],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 10 },
    content: [
      {
        text: `ทะเบียนจ่ายเงินปันผลและเฉลี่ยคืน ประจำปี พ.ศ. ${period.fiscal_year_be}`,
        fontSize: 15,
        bold: true,
        alignment: "center",
      },
      {
        text: `${settings.shop_name} | รอบบัญชี ${formatThaiDate(period.start_date)} – ${formatThaiDate(period.end_date)} | ปันผลหุ้น ${period.share_dividend_rate_pct}% | เฉลี่ยคืน ${period.patronage_refund_rate_pct}%`,
        fontSize: 10,
        alignment: "center",
        margin: [0, 4, 0, 12],
      },
      {
        table: {
          headerRows: 1,
          widths: [58, "*", 38, 68, 72, 62, 62, 70, 88],
          body: tableBody,
        },
        layout: "lightHorizontalLines",
      },
    ],
  };

  pdfMake.createPdf(docDefinition as never).open();
}
