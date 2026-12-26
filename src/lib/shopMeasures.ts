export type MeasureGroup = "unit" | "weight" | "volume" | "length";
export type MeasureUnit = "unit" | "kg" | "kheed" | "g" | "l" | "ml" | "m" | "cm";

export interface UnitOption {
  unit: MeasureUnit;
  label: string;
  shortLabel: string;
  factor: number; // relative to smallest unit in group
}

export const MEASURE_GROUP_LABELS: Record<MeasureGroup, string> = {
  unit: "ขายเป็นชิ้น / หน่วย",
  weight: "ขายตามน้ำหนัก (กก./ขีด/กรัม)",
  volume: "ขายตามปริมาตร (ลิตร/มล.)",
  length: "ขายตามความยาว (เมตร/ซม.)",
};

export const UNITS_BY_GROUP: Record<MeasureGroup, UnitOption[]> = {
  unit: [{ unit: "unit", label: "ชิ้น / หน่วย", shortLabel: "ชิ้น", factor: 1 }],
  weight: [
    { unit: "kg", label: "กิโลกรัม (กก.)", shortLabel: "กก.", factor: 1000 },
    { unit: "kheed", label: "ขีด (100 กรัม)", shortLabel: "ขีด", factor: 100 },
    { unit: "g", label: "กรัม (ก.)", shortLabel: "กรัม", factor: 1 },
  ],
  volume: [
    { unit: "l", label: "ลิตร", shortLabel: "ลิตร", factor: 1000 },
    { unit: "ml", label: "มิลลิลิตร (มล.)", shortLabel: "มล.", factor: 1 },
  ],
  length: [
    { unit: "m", label: "เมตร (ม.)", shortLabel: "ม.", factor: 100 },
    { unit: "cm", label: "เซนติเมตร (ซม.)", shortLabel: "ซม.", factor: 1 },
  ],
};

export const MEASURE_PRESETS: Record<MeasureUnit, number[]> = {
  unit: [1, 2, 5, 10],
  kg: [0.25, 0.5, 1, 1.5, 2, 5],
  kheed: [1, 2, 3, 5, 8, 10],
  g: [100, 200, 250, 500, 750, 1000],
  l: [0.25, 0.5, 1, 1.5, 2, 5],
  ml: [100, 250, 350, 500, 750, 1000],
  m: [0.5, 1, 1.5, 2, 3, 5],
  cm: [20, 30, 50, 75, 100, 150],
};

export function getUnitShortLabel(unit: MeasureUnit): string {
  for (const opts of Object.values(UNITS_BY_GROUP)) {
    const found = opts.find((u) => u.unit === unit);
    if (found) return found.shortLabel;
  }
  return unit;
}

export function convertMeasureQtyPreview(
  qty: number,
  fromUnit: MeasureUnit,
  toBaseUnit: MeasureUnit
): number {
  let f1 = 1;
  let f2 = 1;
  for (const opts of Object.values(UNITS_BY_GROUP)) {
    const u1 = opts.find((u) => u.unit === fromUnit);
    if (u1) f1 = u1.factor;
    const u2 = opts.find((u) => u.unit === toBaseUnit);
    if (u2) f2 = u2.factor;
  }
  return Math.round(((qty * f1) / f2) * 1000) / 1000;
}
