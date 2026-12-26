import type { TDocumentDefinitions } from "pdfmake/interfaces";
import type { ShopDividendPeriodDto, ShopSettings } from "../types/shop";
import { buildPageFooter, buildStandardTableLayout, createPdfMakeInstance, PDF_COLORS } from "./pdfEngine";
import { formatBaht } from "./pdfShopReceipt";
import { formatThaiDate, todayIsoDate } from "./format";

export async function generateShopDividendPdfBytes(
  period: ShopDividendPeriodDto,
  settings: ShopSettings
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();

  const tableBody: unknown[][] = [
    [
      { text: "รหัส", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ชื่อ-นามสกุลสมาชิก", bold: true, color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "หุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ทุนเรือนหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ยอดซื้อสุทธิ", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ปันผลหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "เฉลี่ยคืน", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "รวมรับสุทธิ", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ลงชื่อรับเงิน", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
    ],
  ];

  for (const row of period.payouts) {
    tableBody.push([
      { text: row.member_code_snapshot, alignment: "center", fontSize: 9 },
      { text: row.member_name_snapshot, fontSize: 9 },
      { text: row.share_units_snapshot.toLocaleString("th-TH"), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.share_capital_snapshot), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.eligible_purchase_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.share_dividend_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.patronage_refund_amount), alignment: "right", fontSize: 9 },
      { text: formatBaht(row.total_payout), bold: true, alignment: "right", fontSize: 9 },
      { text: row.status === "paid" ? "จ่ายแล้ว" : "", alignment: "center", fontSize: 9 },
    ]);
  }

  tableBody.push([
    { text: "รวมทั้งหมด", colSpan: 3, bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    {},
    {},
    { text: formatBaht(period.total_share_capital), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(period.total_eligible_purchases), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(period.total_share_dividend), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(period.total_patronage_refund), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(period.grand_total_payout), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: "", fillColor: PDF_COLORS.surfaceAlt },
  ]);

  const docDefinition: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [28, 28, 28, 36],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 10, color: PDF_COLORS.ink },
    footer: buildPageFooter(
      `${settings.shop_name} • ทะเบียนจ่ายเงินปันผล ${period.period_code}`,
      formatThaiDate(todayIsoDate(), true)
    ),
    content: [
      {
        text: `ทะเบียนจ่ายเงินปันผลและเฉลี่ยคืน ประจำปี พ.ศ. ${period.fiscal_year_be}`,
        fontSize: 15,
        bold: true,
        alignment: "center",
        color: PDF_COLORS.primary,
      },
      {
        text: `${settings.shop_name} | รอบบัญชี ${formatThaiDate(period.start_date)} – ${formatThaiDate(period.end_date)} | ปันผลหุ้น ${period.share_dividend_rate_pct}% | เฉลี่ยคืน ${period.patronage_refund_rate_pct}%`,
        fontSize: 10,
        alignment: "center",
        color: PDF_COLORS.muted,
        margin: [0, 4, 0, 12],
      },
      {
        table: {
          headerRows: 1,
          widths: [58, "*", 38, 68, 72, 62, 62, 70, 88],
          body: tableBody as never,
        },
        layout: buildStandardTableLayout(PDF_COLORS.primary),
      },
    ],
  };

  const buf = await pdfMake.createPdf(docDefinition).getBuffer();
  return new Uint8Array(buf);
}
