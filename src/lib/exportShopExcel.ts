import type * as XlsxType from "xlsx";
import type {
  ShopDividendPeriodDto,
  ShopMemberDto,
  ShopReportSummary,
  ShopSaleDto,
  ShopShareTxDto,
} from "../types/shop";
import { api } from "./api";
import { todayIsoDate } from "./format";
import { isTauriRuntime } from "./transport/runtime";
import { swal } from "./swal";

let xlsxPromise: Promise<typeof XlsxType> | null = null;
function loadXlsx(): Promise<typeof XlsxType> {
  if (!xlsxPromise) xlsxPromise = import("xlsx");
  return xlsxPromise;
}

async function saveShopWorkbook(wb: XlsxType.WorkBook, baseFilename: string): Promise<string | null> {
  const XLSX = await loadXlsx();
  const filename = `${baseFilename}_${todayIsoDate()}.xlsx`;
  const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));

  if (isTauriRuntime()) {
    const savedPath = await api.saveExportFile(filename, bytes);
    const openNow = await swal.confirm({
      title: "ส่งออกไฟล์ Excel สำเร็จ",
      text: `บันทึกไฟล์ไว้ที่: ${savedPath}`,
      confirmText: "เปิดไฟล์ทันที",
      cancelText: "ปิด",
    });
    if (openNow) {
      await api.openFileInOs(savedPath).catch((err) => {
        swal.toastError(`ไม่สามารถเปิดไฟล์ได้: ${String(err)}`);
      });
    }
    return savedPath;
  }

  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  swal.toastSuccess(`ดาวน์โหลด ${filename} เรียบร้อยแล้ว`);
  return null;
}

export async function exportShopMembersExcel(members: ShopMemberDto[]) {
  const XLSX = await loadXlsx();
  const rows = members.map((m) => ({
    รหัสสมาชิก: m.member_code,
    ประเภท: m.resident_id ? "ลูกบ้านในทะเบียน" : "สมาชิกภายนอก",
    รหัสประชากร: m.resident_code ?? "-",
    "ชื่อ-นามสกุล": m.full_name,
    บ้านเลขที่: m.house_no ?? "-",
    คุ้ม: m.zone_name ?? "-",
    เบอร์โทร: m.phone || "-",
    วันที่สมัคร: m.joined_date,
    ค่าสมัครแรกเข้า: m.registration_fee_paid,
    จำนวนหุ้น: m.share_units,
    "ทุนเรือนหุ้น (บาท)": m.share_capital,
    "วงเงินเชื่อ (บาท)": m.credit_limit,
    "เงินเชื่อคงค้าง (บาท)": m.credit_balance,
    สถานะ: m.status === "active" ? "ปกติ" : m.status === "inactive" ? "พักใช้งาน" : "ลาออก",
    หมายเหตุ: m.note || "",
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "ทะเบียนสมาชิกและหุ้น");
  return saveShopWorkbook(wb, "shop_members_shares");
}

export async function exportShopShareTxExcel(transactions: ShopShareTxDto[]) {
  const XLSX = await loadXlsx();
  const rows = transactions.map((t) => ({
    เลขที่เอกสาร: t.tx_no,
    วันที่: t.tx_date,
    "ชื่อ-นามสกุลสมาชิก": t.member_name_snapshot,
    ประเภทรายการ: t.tx_type === "buy" ? "ซื้อหุ้นเพิ่ม" : "ถอนหุ้น",
    จำนวนหุ้น: t.units,
    "ราคาต่อหุ้น (บาท)": t.price_per_unit,
    "มูลค่ารวม (บาท)": t.amount,
    ผู้บันทึก: t.recorded_by,
    หมายเหตุ: t.note || "",
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "ประวัติซื้อถอนหุ้น");
  return saveShopWorkbook(wb, "shop_share_transactions");
}

export async function exportShopSalesExcel(sales: ShopSaleDto[], baseFilename = "shop_sales_report") {
  const XLSX = await loadXlsx();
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
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "ประวัติการขาย");
  return saveShopWorkbook(wb, baseFilename);
}

export async function exportShopReportExcel(
  summary: ShopReportSummary,
  baseFilename = "shop_analytics_report"
) {
  const XLSX = await loadXlsx();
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
  return saveShopWorkbook(wb, baseFilename);
}

export async function exportShopDividendExcel(period: ShopDividendPeriodDto) {
  const XLSX = await loadXlsx();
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
  return saveShopWorkbook(wb, `shop_dividend_${period.fiscal_year_be}`);
}
