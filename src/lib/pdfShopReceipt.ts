import type { ShopSaleDto, ShopSettings } from "../types/shop";
import { formatThaiDate } from "./format";

export function formatBaht(n: number): string {
  return n.toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function paymentMethodLabel(method: string): string {
  if (method === "cash") return "เงินสด";
  if (method === "transfer") return "โอนเงิน/พร้อมเพย์";
  if (method === "credit") return "เงินเชื่อสมาชิก";
  return method;
}

/** สร้างข้อความใบเสร็จความร้อน 58mm / 80mm สำหรับ Direct Silent Print */
export function buildThermalReceiptText(
  sale: ShopSaleDto,
  settings: ShopSettings,
  isCopy = false
): string {
  const width = settings.receipt_paper_width === "58mm" ? 32 : 42;
  const line = "-".repeat(width);
  const out: string[] = [];

  out.push(settings.shop_name);
  if (settings.receipt_header) out.push(settings.receipt_header);
  if (isCopy) out.push("*** สำเนาใบเสร็จรับเงิน ***");
  if (sale.status === "voided") out.push("*** ยกเลิกแล้ว (VOID) ***");
  out.push(line);
  out.push(`เลขที่: ${sale.receipt_no}`);
  out.push(`วันที่: ${formatThaiDate(sale.sale_date)}`);
  out.push(`พนักงาน: ${sale.cashier_username}`);
  if (sale.member_name_snapshot) {
    out.push(`สมาชิก: ${sale.member_code_snapshot ?? ""} ${sale.member_name_snapshot}`.trim());
  }
  out.push(line);

  for (const item of sale.items) {
    out.push(item.product_name_snapshot);
    const qtyText =
      item.sale_mode_snapshot === "weight_kg"
        ? `${item.qty.toFixed(3)} ${item.unit_name_snapshot}`
        : `${item.qty} ${item.unit_name_snapshot}`;
    out.push(`  ${qtyText} x ${formatBaht(item.unit_price)} = ${formatBaht(item.line_total)}`);
    if (item.discount_amount > 0) {
      out.push(`    ส่วนลดรายการ: -${formatBaht(item.discount_amount)}`);
    }
  }

  out.push(line);
  out.push(`รวมเป็นเงิน: ${formatBaht(sale.subtotal)} บาท`);
  if (sale.item_discount_total > 0) {
    out.push(`ส่วนลดรายการ: -${formatBaht(sale.item_discount_total)} บาท`);
  }
  if (sale.bill_discount_amount > 0) {
    out.push(`ส่วนลดท้ายบิล: -${formatBaht(sale.bill_discount_amount)} บาท`);
  }
  if (sale.coupon_discount_amount > 0) {
    out.push(`คูปอง ${sale.coupon_code_snapshot ?? ""}: -${formatBaht(sale.coupon_discount_amount)} บาท`);
  }
  out.push(`ยอดสุทธิ: ${formatBaht(sale.total_amount)} บาท`);
  out.push(`ชำระโดย: ${paymentMethodLabel(sale.payment_method)}`);
  if (sale.payment_method === "cash") {
    out.push(`รับเงิน: ${formatBaht(sale.paid_amount)} บาท`);
    out.push(`เงินทอน: ${formatBaht(sale.change_amount)} บาท`);
  } else if (sale.payment_method === "transfer" && sale.transfer_ref) {
    out.push(`อ้างอิงโอน: ${sale.transfer_ref}`);
  }
  out.push(line);
  if (settings.receipt_footer) out.push(settings.receipt_footer);
  return out.join("\n");
}
