/**
 * Client-side mirror of `crates/village-core/src/promptpay.rs` for PDF/preview rendering.
 * Server remains authoritative for scan/payment APIs.
 */

function tlv(tag: string, value: string): string {
  return `${tag}${String(value.length).padStart(2, "0")}${value}`;
}

export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildPromptPayEmvPayload(
  promptpayId: string | null | undefined,
  amountThb?: number | null
): string | null {
  if (!promptpayId) return null;
  const digits = promptpayId.replace(/\D/g, "");
  let subTag = "";
  let value = "";
  if (digits.length === 10 && digits.startsWith("0")) {
    subTag = "01";
    value = `0066${digits.slice(1)}`;
  } else if (digits.length === 13) {
    subTag = "02";
    value = digits;
  } else if (digits.length === 15) {
    subTag = "03";
    value = digits;
  } else {
    return null;
  }

  const merchantSub = `${tlv("00", "A000000677010111")}${tlv(subTag, value)}`;
  const hasAmount = typeof amountThb === "number" && Number.isFinite(amountThb) && amountThb > 0;
  let payload = "";
  payload += tlv("00", "01");
  payload += tlv("01", hasAmount ? "12" : "11");
  payload += tlv("29", merchantSub);
  payload += tlv("58", "TH");
  payload += tlv("53", "764");
  if (hasAmount) {
    payload += tlv("54", amountThb.toFixed(2));
  }
  payload += "6304";
  return `${payload}${crc16Ccitt(payload)}`;
}
