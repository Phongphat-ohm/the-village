import type { WaterPricingMode, WaterTierBreakdown, WaterTierRule } from "../types/models";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Preview mirror of `crates/village-core/src/water.rs::calculate_water_bill`.
 * Used strictly for live UI preview; Rust backend always computes and persists authoritative totals.
 */
export function previewWaterBill(params: {
  prevReading: number;
  currReading: number;
  isRollover?: boolean;
  dialMax?: number;
  pricingMode: WaterPricingMode;
  flatRatePerUnit: number;
  fixedMonthlyAmount: number;
  minCharge: number;
  tiers: WaterTierRule[];
  maintenanceFee: number;
}): {
  ok: boolean;
  error?: string;
  unitsUsed: number;
  waterCharge: number;
  maintenanceFee: number;
  totalAmount: number;
  breakdown: WaterTierBreakdown[];
} {
  const {
    prevReading,
    currReading,
    isRollover = false,
    dialMax,
    pricingMode,
    flatRatePerUnit,
    fixedMonthlyAmount,
    minCharge,
    tiers,
    maintenanceFee,
  } = params;

  if (!Number.isFinite(currReading) || currReading < 0 || prevReading < 0) {
    return {
      ok: false,
      error: "เลขมิเตอร์ต้องเป็นตัวเลขที่ไม่ติดลบ",
      unitsUsed: 0,
      waterCharge: 0,
      maintenanceFee: 0,
      totalAmount: 0,
      breakdown: [],
    };
  }

  let unitsUsed = 0;
  if (currReading >= prevReading) {
    unitsUsed = currReading - prevReading;
  } else if (isRollover) {
    const maxVal = dialMax ?? (prevReading <= 9999 ? 9999 : 99999);
    unitsUsed = maxVal - prevReading + 1 + currReading;
  } else {
    return {
      ok: false,
      error: `เลขครั้งนี้ (${currReading}) น้อยกว่าครั้งก่อน (${prevReading})`,
      unitsUsed: 0,
      waterCharge: 0,
      maintenanceFee: 0,
      totalAmount: 0,
      breakdown: [],
    };
  }

  let waterCharge = 0;
  const breakdown: WaterTierBreakdown[] = [];

  if (pricingMode === "flat_per_unit") {
    const amt = round2(unitsUsed * flatRatePerUnit);
    waterCharge = amt;
    breakdown.push({
      label: `ค่าน้ำอัตราคงที่ (${unitsUsed} หน่วย)`,
      units: unitsUsed,
      rate_per_unit: round2(flatRatePerUnit),
      amount: amt,
    });
  } else if (pricingMode === "fixed_monthly") {
    const amt = round2(fixedMonthlyAmount);
    waterCharge = amt;
    breakdown.push({
      label: "ค่าน้ำเหมาจ่ายรายเดือน",
      units: unitsUsed,
      rate_per_unit: amt,
      amount: amt,
    });
  } else {
    let remaining = unitsUsed;
    tiers.forEach((t, idx) => {
      if (remaining <= 0) return;
      const cap =
        t.to_unit === null
          ? remaining
          : idx === 0 && t.from_unit === 0
            ? t.to_unit - t.from_unit
            : t.to_unit - t.from_unit + 1;
      const used = Math.min(remaining, Math.max(0, cap));
      if (used <= 0) return;
      const amt = round2(used * t.rate_per_unit);
      breakdown.push({
        label:
          t.to_unit === null
            ? `ขั้นที่ ${idx + 1} (${t.from_unit}+ หน่วย)`
            : `ขั้นที่ ${idx + 1} (${t.from_unit}-${t.to_unit} หน่วย)`,
        units: used,
        rate_per_unit: round2(t.rate_per_unit),
        amount: amt,
      });
      waterCharge = round2(waterCharge + amt);
      remaining -= used;
    });
  }

  if (minCharge > 0 && waterCharge < minCharge && pricingMode !== "fixed_monthly") {
    const diff = round2(minCharge - waterCharge);
    breakdown.push({
      label: `ปรับเพิ่มขั้นต่ำ (${minCharge.toFixed(2)} บาท)`,
      units: 0,
      rate_per_unit: diff,
      amount: diff,
    });
    waterCharge = round2(minCharge);
  }

  const maint = round2(maintenanceFee || 0);
  return {
    ok: true,
    unitsUsed,
    waterCharge,
    maintenanceFee: maint,
    totalAmount: round2(waterCharge + maint),
    breakdown,
  };
}
