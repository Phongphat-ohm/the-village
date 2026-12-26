import type { TDocumentDefinitions } from "pdfmake/interfaces";
import type { ShopMemberDto, ShopSettings, ShopShareTxDto } from "../types/shop";
import {
  buildAccentRule,
  buildPageFooter,
  buildStandardTableLayout,
  createPdfMakeInstance,
  PDF_COLORS,
} from "./pdfEngine";
import { formatBaht } from "./pdfShopReceipt";
import { formatThaiDate, todayIsoDate } from "./format";

export async function generateShopMembersPdfBytes(
  members: ShopMemberDto[],
  settings: ShopSettings
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const totalShares = members.reduce((s, m) => s + m.share_units, 0);
  const totalCapital = members.reduce((s, m) => s + m.share_capital, 0);
  const totalCredit = members.reduce((s, m) => s + m.credit_balance, 0);

  const body: unknown[][] = [
    [
      { text: "รหัส", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ชื่อ-นามสกุล", bold: true, color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ประเภท", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "บ้านเลขที่ / คุ้ม", bold: true, color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "เบอร์โทร", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "วันที่สมัคร", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "จำนวนหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ทุนเรือนหุ้น (บ.)", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "เงินเชื่อคงค้าง", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
    ],
  ];

  for (const m of members) {
    body.push([
      { text: m.member_code, alignment: "center", fontSize: 9 },
      { text: m.full_name, fontSize: 9 },
      { text: m.resident_id ? "ลูกบ้าน" : "ภายนอก", alignment: "center", fontSize: 8.5 },
      { text: [m.house_no ? `บ้าน ${m.house_no}` : "", m.zone_name ?? ""].filter(Boolean).join(" ") || m.address_note || "-", fontSize: 8.5 },
      { text: m.phone || "-", alignment: "center", fontSize: 8.5 },
      { text: formatThaiDate(m.joined_date), alignment: "center", fontSize: 8.5 },
      { text: m.share_units.toLocaleString("th-TH"), alignment: "right", fontSize: 9 },
      { text: formatBaht(m.share_capital), alignment: "right", bold: true, fontSize: 9 },
      { text: formatBaht(m.credit_balance), alignment: "right", fontSize: 9 },
    ]);
  }

  body.push([
    { text: `รวมทั้งหมด (${members.length} ราย)`, colSpan: 6, bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    {},
    {},
    {},
    {},
    {},
    { text: totalShares.toLocaleString("th-TH"), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(totalCapital), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
    { text: formatBaht(totalCredit), bold: true, alignment: "right", fillColor: PDF_COLORS.surfaceAlt },
  ]);

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [28, 28, 28, 36],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 10, color: PDF_COLORS.ink },
    footer: buildPageFooter(`${settings.shop_name} • ทะเบียนสมาชิกร้านค้าและทุนเรือนหุ้น`, formatThaiDate(todayIsoDate(), true)),
    content: [
      {
        text: `ทะเบียนสมาชิกร้านค้าและทุนเรือนหุ้น — ${settings.shop_name}`,
        fontSize: 15,
        bold: true,
        alignment: "center",
        color: PDF_COLORS.primary,
      },
      {
        text: `ราคาต่อหุ้น ${formatBaht(settings.share_price)} บาท | สมาชิกทั้งหมด ${members.length} ราย | ทุนเรือนหุ้นรวม ${formatBaht(totalCapital)} บาท`,
        fontSize: 9.5,
        alignment: "center",
        color: PDF_COLORS.muted,
        margin: [0, 4, 0, 12],
      },
      {
        table: {
          headerRows: 1,
          widths: [56, "*", 48, 95, 68, 66, 48, 72, 68],
          body: body as never,
        },
        layout: buildStandardTableLayout(PDF_COLORS.primary),
      },
    ],
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}

export async function generateShopShareTxPdfBytes(
  transactions: ShopShareTxDto[],
  settings: ShopSettings
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const totalBuy = transactions.filter((t) => t.tx_type === "buy").reduce((s, t) => s + t.amount, 0);
  const totalWithdraw = transactions.filter((t) => t.tx_type === "withdraw").reduce((s, t) => s + t.amount, 0);

  const body: unknown[][] = [
    [
      { text: "เลขที่เอกสาร", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "วันที่", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ชื่อ-นามสกุลสมาชิก", bold: true, color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ประเภท", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "จำนวนหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "มูลค่า (บาท)", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
      { text: "ผู้บันทึก", bold: true, alignment: "center", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
    ],
  ];

  for (const t of transactions) {
    body.push([
      { text: t.tx_no, alignment: "center", fontSize: 9 },
      { text: formatThaiDate(t.tx_date), alignment: "center", fontSize: 9 },
      { text: t.member_name_snapshot, fontSize: 9 },
      {
        text: t.tx_type === "buy" ? "ซื้อหุ้นเพิ่ม" : "ถอนหุ้น",
        alignment: "center",
        fontSize: 9,
        color: t.tx_type === "buy" ? PDF_COLORS.emerald : PDF_COLORS.danger,
        bold: true,
      },
      { text: t.units.toLocaleString("th-TH"), alignment: "right", fontSize: 9 },
      { text: formatBaht(t.amount), alignment: "right", bold: true, fontSize: 9 },
      { text: t.recorded_by, alignment: "center", fontSize: 8.5 },
    ]);
  }

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [28, 28, 28, 36],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 10, color: PDF_COLORS.ink },
    footer: buildPageFooter(`${settings.shop_name} • ประวัติซื้อ-ถอนหุ้น`, formatThaiDate(todayIsoDate(), true)),
    content: [
      {
        text: `รายงานประวัติการซื้อ-ถอนหุ้น — ${settings.shop_name}`,
        fontSize: 14,
        bold: true,
        alignment: "center",
        color: PDF_COLORS.primary,
      },
      {
        text: `ซื้อหุ้นรวม ${formatBaht(totalBuy)} บาท | ถอนหุ้นรวม ${formatBaht(totalWithdraw)} บาท | คงเหลือสุทธิ ${formatBaht(totalBuy - totalWithdraw)} บาท`,
        fontSize: 9.5,
        alignment: "center",
        color: PDF_COLORS.muted,
        margin: [0, 4, 0, 12],
      },
      {
        table: {
          headerRows: 1,
          widths: [88, 66, "*", 60, 50, 72, 68],
          body: body as never,
        },
        layout: buildStandardTableLayout(PDF_COLORS.primary),
      },
    ],
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}

export async function generateShopShareReceiptPdfBytes(
  tx: ShopShareTxDto,
  settings: ShopSettings
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const isBuy = tx.tx_type === "buy";

  const docDef: TDocumentDefinitions = {
    pageSize: "A5",
    pageOrientation: "landscape",
    pageMargins: [28, 24, 28, 24],
    defaultStyle: { font: "IBMPlexSansThai", fontSize: 10.5, color: PDF_COLORS.ink },
    content: [
      {
        columns: [
          {
            width: "*",
            stack: [
              { text: settings.shop_name, fontSize: 14, bold: true, color: PDF_COLORS.primary },
              { text: isBuy ? "ใบเสร็จรับเงินค่าหุ้นสมาชิก" : "ใบสำคัญจ่ายคืนค่าหุ้นสมาชิก", fontSize: 12, bold: true },
            ],
          },
          {
            width: "auto",
            alignment: "right",
            stack: [
              { text: `เลขที่: ${tx.tx_no}`, bold: true, fontSize: 10.5 },
              { text: `วันที่: ${formatThaiDate(tx.tx_date, true)}`, fontSize: 9.5, color: PDF_COLORS.muted },
            ],
          },
        ],
        margin: [0, 0, 0, 8],
      },
      buildAccentRule(539, isBuy ? PDF_COLORS.emerald : PDF_COLORS.primary, PDF_COLORS.border),
      {
        margin: [0, 12, 0, 10],
        text: [
          { text: isBuy ? "ได้รับเงินจาก: " : "จ่ายเงินคืนให้แก่: ", bold: true },
          { text: tx.member_name_snapshot },
        ],
      },
      {
        table: {
          headerRows: 1,
          widths: ["*", 65, 85, 95],
          body: [
            [
              { text: "รายการ", bold: true, color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
              { text: "จำนวนหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
              { text: "ราคาต่อหุ้น", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
              { text: "จำนวนเงิน (บาท)", bold: true, alignment: "right", color: PDF_COLORS.white, fillColor: PDF_COLORS.primary },
            ],
            [
              { text: isBuy ? `ซื้อหุ้นกองทุนร้านค้าหมู่บ้าน${tx.note ? ` (${tx.note})` : ""}` : `ถอนหุ้นกองทุนร้านค้าหมู่บ้าน${tx.note ? ` (${tx.note})` : ""}` },
              { text: `${tx.units.toLocaleString("th-TH")} หุ้น`, alignment: "right" },
              { text: formatBaht(tx.price_per_unit), alignment: "right" },
              { text: formatBaht(tx.amount), alignment: "right", bold: true },
            ],
          ],
        },
        layout: buildStandardTableLayout(PDF_COLORS.primary),
      },
      {
        columns: [
          {
            width: "*",
            alignment: "center",
            margin: [0, 28, 0, 0],
            stack: [
              { text: "ลงชื่อ ....................................................", fontSize: 9.5 },
              { text: `(${tx.member_name_snapshot})`, fontSize: 9, color: PDF_COLORS.muted, margin: [0, 3, 0, 0] },
              { text: isBuy ? "ผู้ชำระเงิน / สมาชิก" : "ผู้รับเงิน / สมาชิก", fontSize: 8.5, color: PDF_COLORS.subtle },
            ],
          },
          {
            width: "*",
            alignment: "center",
            margin: [0, 28, 0, 0],
            stack: [
              { text: "ลงชื่อ ....................................................", fontSize: 9.5 },
              { text: `(${tx.recorded_by})`, fontSize: 9, color: PDF_COLORS.muted, margin: [0, 3, 0, 0] },
              { text: "เจ้าหน้าที่ผู้รับ/จ่ายเงิน", fontSize: 8.5, color: PDF_COLORS.subtle },
            ],
          },
        ],
      },
    ],
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
