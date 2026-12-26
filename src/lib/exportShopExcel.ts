import * as XLSX from "xlsx";
import type { ShopDividendPeriodDto, ShopReportSummary, ShopSaleDto } from "../types/shop";

export function exportShopSalesExcel(sales: ShopSaleDto[], filename = "shop_sales_report.xlsx") {
  const rows = sales.map((s) => ({
    เลขที่ใบเสร็จ: s.receipt_no,
    วันที่: s.sale_date,
    สมาชิก: s.member_name_snapshot ?? "ลูกค้าทั่วไป",
    ยอดรวมก่อนลด: s.subtotal,
    ส่วนลดรายการ: s.item_discount_total,
    ส่วนลดท้ายบิล: s.bill_discount_amount,
    ส่วนลดคูปอง: s.coupon_discount_amount,
    ยอดสุทธิ: s.total_amount,
    ยอดคืนสินค้า: s.returned_amount,
    ต้นทุน: s.total_cost,
    กำไรขั้นต้น: Number((s.total_amount - s.returned_amount - s.total_cost).toFixed(2)),
    ช่องทางชำระ: s.payment_method,
    สถานะชำระ: s.payment_status,
    สถานะบิล: s.status,
    พนักงานขาย: s.cashier_username,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "ประวัติการขาย");
  XLSX.writeFile(wb, filename);
}

export function exportShopReportExcel(
  summary: ShopReportSummary,
  filename = "shop_analytics_report.xlsx"
) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.daily_sales.map((d) => ({
        วันที่: d.date,
        ยอดขายสุทธิ: d.revenue,
        ต้นทุน: d.cost,
        กำไรขั้นต้น: d.profit,
        จำนวนบิล: d.bill_count,
      }))
    ),
    "ยอดขายรายวัน"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.top_products.map((p) => ({
        สินค้า: p.product_name,
        หน่วย: p.unit_name,
        จำนวนที่ขาย: p.qty_sold,
        ยอดขาย: p.revenue,
        กำไรขั้นต้น: p.profit,
      }))
    ),
    "สินค้าขายดี"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summary.by_category.map((c) => ({
        หมวดหมู่: c.category_name,
        จำนวนที่ขาย: c.qty_sold,
        ยอดขาย: c.revenue,
      }))
    ),
    "ตามหมวดหมู่"
  );
  XLSX.writeFile(wb, filename);
}

export function exportShopDividendExcel(period: ShopDividendPeriodDto) {
  const rows = period.payouts.map((p) => ({
    รหัสสมาชิก: p.member_code_snapshot,
    ชื่อสมาชิก: p.member_name_snapshot,
    จำนวนหุ้น: p.share_units_snapshot,
    มูลค่าหุ้น: p.share_capital_snapshot,
    ยอดซื้อสุทธิ: p.eligible_purchase_amount,
    เงินปันผลตามหุ้น: p.share_dividend_amount,
    เงินเฉลี่ยคืนตามยอดซื้อ: p.patronage_refund_amount,
    รวมรับสุทธิ: p.total_payout,
    สถานะจ่าย: p.status === "paid" ? "จ่ายแล้ว" : "รอจ่าย",
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), `ปันผล_${period.fiscal_year_be}`);
  XLSX.writeFile(wb, `shop_dividend_${period.fiscal_year_be}.xlsx`);
}
