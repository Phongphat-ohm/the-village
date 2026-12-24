export const THAI_MONTHS_SHORT = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
] as const;

export const THAI_MONTHS_FULL = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
] as const;

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "0";
  return new Intl.NumberFormat("th-TH").format(n);
}

export function formatThaiDate(iso: string | null | undefined, fullMonth = false): string {
  if (!iso) return "-";
  const datePart = iso.slice(0, 10);
  const parts = datePart.split("-");
  if (parts.length !== 3) return iso;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return iso;
  const months = fullMonth ? THAI_MONTHS_FULL : THAI_MONTHS_SHORT;
  return `${day} ${months[month - 1]} ${year + 543}`;
}

export function formatThaiDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatThaiDate(iso);
  const day = d.getDate();
  const month = THAI_MONTHS_SHORT[d.getMonth()];
  const year = d.getFullYear() + 543;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${day} ${month} ${year} ${hh}:${mm} น.`;
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("th-TH", { hour12: false });
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "0.00";
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

export function currentBillingPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function formatThaiBillingPeriod(period: string | null | undefined): string {
  if (!period || period.length < 7) return period || "-";
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  if (!year || month < 1 || month > 12) return period;
  return `${THAI_MONTHS_FULL[month - 1]} ${year + 543}`;
}

export function thaiBahtText(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return "ศูนย์บาทถ้วน";
  const digits = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
  const positions = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน", "ล้าน"];

  const readInt = (num: number): string => {
    if (num === 0) return "";
    if (num >= 1_000_000) {
      return readInt(Math.floor(num / 1_000_000)) + "ล้าน" + readInt(num % 1_000_000);
    }
    const str = String(num);
    const len = str.length;
    let out = "";
    for (let i = 0; i < len; i++) {
      const d = Number(str[i]);
      const pos = len - i - 1;
      if (d === 0) continue;
      if (pos === 1 && d === 1) out += "สิบ";
      else if (pos === 1 && d === 2) out += "ยี่สิบ";
      else if (pos === 0 && d === 1 && len > 1) out += "เอ็ด";
      else out += digits[d] + positions[pos];
    }
    return out;
  };

  const totalSatang = Math.round(amount * 100);
  const baht = Math.floor(totalSatang / 100);
  const satang = totalSatang % 100;
  const bahtText = baht === 0 ? "ศูนย์บาท" : `${readInt(baht)}บาท`;
  const satangText = satang === 0 ? "ถ้วน" : `${readInt(satang)}สตางค์`;
  return bahtText + satangText;
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return "เกิดข้อผิดพลาดที่ไม่คาดคิด กรุณาลองใหม่อีกครั้ง";
}
