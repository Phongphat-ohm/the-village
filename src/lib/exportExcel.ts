import type { HouseholdDto, ResidentDto, WaterBillDto } from "../types/models";
import { api } from "./api";
import { formatThaiDate, todayIsoDate } from "./format";
import { isTauriRuntime } from "./transport/runtime";

const RELATION_LABEL: Record<string, string> = {
  head: "เจ้าบ้าน",
  spouse: "คู่สมรส",
  child: "บุตร",
  parent: "บิดา/มารดา",
  relative: "ญาติ",
  other: "ผู้อาศัย",
};

const STATUS_LABEL: Record<string, string> = {
  active: "อาศัยอยู่",
  moved_out: "ย้ายออก",
  deceased: "เสียชีวิต",
};

async function saveWorkbookOrCsv(
  rows: Record<string, string | number>[],
  sheetName: string,
  baseFilename: string,
  format: "xlsx" | "csv"
): Promise<string | null> {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const filename = `${baseFilename}_${todayIsoDate()}.${format}`;
  const bytes: Uint8Array =
    format === "csv"
      ? new TextEncoder().encode("\uFEFF" + XLSX.utils.sheet_to_csv(ws))
      : new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));

  if (isTauriRuntime()) {
    const savedPath = await api.saveExportFile(filename, bytes);
    return savedPath;
  }

  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type:
      format === "csv"
        ? "text/csv;charset=utf-8;"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

export async function exportHouseholds(households: HouseholdDto[], format: "xlsx" | "csv") {
  const rows = households.map((h) => ({
    รหัสครัวเรือน: h.household_code,
    บ้านเลขที่: h.house_no,
    รหัสคุ้ม: h.zone_code,
    ชื่อคุ้ม: h.zone_name,
    เจ้าบ้าน: h.head_full_name ?? "-",
    จำนวนสมาชิก: h.active_resident_count,
    เบอร์โทร: h.phone || "-",
    รายละเอียดที่อยู่: h.address_detail || "-",
    สถานะ: h.is_active ? "ใช้งาน" : "ปิดใช้งาน",
  }));
  return saveWorkbookOrCsv(rows, "ทะเบียนบ้านเลขที่", "households", format);
}

export async function exportResidents(
  residents: ResidentDto[],
  format: "xlsx" | "csv",
  filenamePrefix = "residents"
) {
  const rows = residents.map((r) => ({
    รหัสลูกบ้าน: r.resident_code,
    บ้านเลขที่: r.house_no,
    คุ้ม: r.zone_name,
    ชื่อนามสกุล: r.full_name,
    เลขบัตรประชาชน: r.national_id_display,
    เพศ: r.gender === "male" ? "ชาย" : r.gender === "female" ? "หญิง" : "อื่น ๆ",
    วันเกิด: formatThaiDate(r.birth_date),
    อายุปี: r.age_years ?? "",
    ความสัมพันธ์: RELATION_LABEL[r.relation_to_head] ?? r.relation_to_head,
    อาชีพ: r.occupation || "-",
    เบอร์โทร: r.phone || "-",
    สถานะ: STATUS_LABEL[r.status] ?? r.status,
  }));
  return saveWorkbookOrCsv(rows, "ทะเบียนประชากร", filenamePrefix, format);
}

export async function exportWaterBills(
  bills: WaterBillDto[],
  billingPeriod: string,
  format: "xlsx" | "csv",
  filenamePrefix = `water_bills_${billingPeriod}`
) {
  const BILL_STATUS: Record<string, string> = {
    unpaid: "รอชำระ",
    paid: "ชำระแล้ว",
    voided: "ยกเลิก",
  };
  const PAY_METHOD: Record<string, string> = {
    cash: "เงินสด",
    transfer: "โอนเงิน",
  };
  const rows = bills.map((b) => ({
    เลขที่บิล: b.bill_no,
    รอบบิล: b.billing_period,
    รหัสมิเตอร์: b.meter_code,
    บ้านเลขที่: b.house_no_snapshot,
    คุ้ม: b.zone_name_snapshot,
    เจ้าบ้าน: b.owner_name_snapshot,
    ขนาดมิเตอร์: b.meter_size_snapshot,
    เลขครั้งก่อน: b.prev_reading,
    เลขครั้งนี้: b.curr_reading,
    หน่วยที่ใช้: b.units_used,
    ค่าน้ำ: b.water_charge,
    ค่ารักษามิเตอร์: b.maintenance_fee,
    รวมสุทธิ: b.total_amount,
    สถานะ: BILL_STATUS[b.status] ?? b.status,
    วิธีชำระ: b.payment_method ? (PAY_METHOD[b.payment_method] ?? b.payment_method) : "-",
    วันที่ชำระ: b.paid_date ? formatThaiDate(b.paid_date) : "-",
    ผู้รับเงิน: b.paid_by ?? "-",
  }));
  return saveWorkbookOrCsv(rows, "บิลค่าน้ำประปา", filenamePrefix, format);
}
