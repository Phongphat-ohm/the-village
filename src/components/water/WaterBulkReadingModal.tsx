import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { api } from "../../lib/api";
import { extractErrorMessage, formatCurrency, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import { previewWaterBill } from "../../lib/waterCalc";
import type {
  CreateWaterBillInput,
  WaterBillDto,
  WaterMeterDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  billingPeriod: string;
  meters: WaterMeterDto[];
  zones: ZoneDto[];
  ratePlans: WaterRatePlanDto[];
  existingBills: WaterBillDto[];
  onSaved: () => void;
}

export function WaterBulkReadingModal({
  open,
  onClose,
  billingPeriod,
  meters,
  zones,
  ratePlans,
  existingBills,
  onSaved,
}: Props) {
  const [zoneId, setZoneId] = useState("all");
  const [readingDate, setReadingDate] = useState(todayIsoDate());
  const [readings, setReadings] = useState<Record<number, string>>({});
  const [rollovers, setRollovers] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setReadingDate(todayIsoDate());
    setReadings({});
    setRollovers({});
  }, [open, billingPeriod]);

  const billedMeterIds = useMemo(() => {
    const s = new Set<number>();
    existingBills
      .filter((b) => b.billing_period === billingPeriod && b.status !== "voided")
      .forEach((b) => s.add(b.meter_id));
    return s;
  }, [existingBills, billingPeriod]);

  const rateMap = useMemo(() => {
    const map = new Map<number, WaterRatePlanDto>();
    ratePlans.forEach((r) => map.set(r.id, r));
    return map;
  }, [ratePlans]);

  // Exact same sort order as A4 Water Reading Sheet PDF!
  const sortedRows = useMemo(() => {
    return [...meters]
      .filter((m) => m.status === "active" && (zoneId === "all" || String(m.zone_id) === zoneId))
      .sort((a, b) => {
        const z = a.zone_code.localeCompare(b.zone_code);
        if (z !== 0) return z;
        const h = a.house_no.localeCompare(b.house_no, "th", { numeric: true });
        if (h !== 0) return h;
        return a.meter_code.localeCompare(b.meter_code);
      });
  }, [meters, zoneId]);

  const preparedCount = useMemo(() => {
    return sortedRows.filter((m) => {
      if (billedMeterIds.has(m.id)) return false;
      const raw = readings[m.id];
      return raw !== undefined && raw.trim() !== "";
    }).length;
  }, [sortedRows, readings, billedMeterIds]);

  async function handleSubmit() {
    if (saving) return;
    const inputs: CreateWaterBillInput[] = [];
    for (const m of sortedRows) {
      if (billedMeterIds.has(m.id)) continue;
      const raw = readings[m.id];
      if (raw === undefined || raw.trim() === "") continue;
      const curr = Number(raw);
      if (!Number.isInteger(curr) || curr < 0) {
        swal.toastError(`เลขมิเตอร์ไม่ถูกต้องสำหรับ ${m.meter_code}`);
        return;
      }
      const plan = rateMap.get(m.rate_plan_id);
      if (plan) {
        const pv = previewWaterBill({
          prevReading: m.last_reading,
          currReading: curr,
          isRollover: !!rollovers[m.id],
          pricingMode: plan.pricing_mode,
          flatRatePerUnit: plan.flat_rate_per_unit,
          fixedMonthlyAmount: plan.fixed_monthly_amount,
          minCharge: plan.min_charge,
          tiers: plan.tiers,
          maintenanceFee: m.meter_monthly_fee,
        });
        if (!pv.ok) {
          swal.toastError(`${m.meter_code} (บ้าน ${m.house_no}): ${pv.error}`);
          return;
        }
      }
      inputs.push({
        meter_id: m.id,
        billing_period: billingPeriod,
        reading_date: readingDate,
        curr_reading: curr,
        is_rollover: !!rollovers[m.id],
      });
    }

    if (inputs.length === 0) {
      swal.toastError("กรุณากรอกเลขมิเตอร์ที่อ่านได้อย่างน้อย 1 รายการ");
      return;
    }

    setSaving(true);
    try {
      await api.bulkCreateWaterBills(inputs);
      swal.toastSuccess(`บันทึกเลขมิเตอร์และออกใบแจ้งหนี้แล้ว ${inputs.length} รายการ`);
      onSaved();
      onClose();
    } catch (err) {
      await swal.alertError("บันทึกเลขมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`บันทึกเลขมิเตอร์รายคุ้ม — รอบ ${billingPeriod}`}
      subtitle="เรียงลำดับตามใบจดมิเตอร์ A4 (รหัสคุ้ม → บ้านเลขที่ → รหัสมิเตอร์) กด Enter เพื่อเลื่อนไปแถวถัดไป"
      maxWidth="4xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-slate-600">
            กรอกแล้วพร้อมออกบิล:{" "}
            <strong className="font-mono-num text-blue-700">{preparedCount}</strong> รายการ
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving || preparedCount === 0}
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {saving ? "กำลังออกบิล..." : `ออกใบแจ้งหนี้ (${preparedCount})`}
            </button>
          </div>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">เลือกคุ้ม</label>
          <select
            value={zoneId}
            onChange={(e) => setZoneId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="all">ทุกคุ้ม</option>
            {zones.map((z) => (
              <option key={z.id} value={String(z.id)}>
                {z.name}
              </option>
            ))}
          </select>
        </div>
        <div className="w-48">
          <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่จดมิเตอร์</label>
          <ThaiDateInput value={readingDate} onChange={setReadingDate} />
        </div>
      </div>

      <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-xs text-slate-700">
            <tr>
              <th className="border-b border-slate-200 px-2 py-2 text-center">#</th>
              <th className="border-b border-slate-200 px-2 py-2 text-left">บ้านเลขที่ / คุ้ม</th>
              <th className="border-b border-slate-200 px-2 py-2 text-left">รหัสมิเตอร์</th>
              <th className="border-b border-slate-200 px-2 py-2 text-right">ครั้งก่อน</th>
              <th className="border-b border-slate-200 px-2 py-2 text-center">เลขที่อ่านได้</th>
              <th className="border-b border-slate-200 px-2 py-2 text-center">ครบรอบ</th>
              <th className="border-b border-slate-200 px-2 py-2 text-right">หน่วย / ยอดรวม (ประมาณ)</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((m, idx) => {
              const alreadyBilled = billedMeterIds.has(m.id);
              const raw = readings[m.id] ?? "";
              const plan = rateMap.get(m.rate_plan_id);
              const preview =
                !alreadyBilled && raw.trim() !== "" && plan
                  ? previewWaterBill({
                      prevReading: m.last_reading,
                      currReading: Number(raw),
                      isRollover: !!rollovers[m.id],
                      pricingMode: plan.pricing_mode,
                      flatRatePerUnit: plan.flat_rate_per_unit,
                      fixedMonthlyAmount: plan.fixed_monthly_amount,
                      minCharge: plan.min_charge,
                      tiers: plan.tiers,
                      maintenanceFee: m.meter_monthly_fee,
                    })
                  : null;
              return (
                <tr key={m.id} className={alreadyBilled ? "bg-slate-50 text-slate-400" : "hover:bg-blue-50/40"}>
                  <td className="border-b border-slate-100 px-2 py-2 text-center font-mono-num text-xs">
                    {idx + 1}
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2">
                    <div className="font-semibold text-slate-800">{m.house_no}</div>
                    <div className="text-[11px] text-slate-500">{m.zone_name}</div>
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2">
                    <div className="font-mono-num font-bold text-blue-800">{m.meter_code}</div>
                    <div className="text-[11px] text-slate-500">{m.meter_size_label}</div>
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2 text-right font-mono-num font-semibold">
                    {m.last_reading.toLocaleString("th-TH")}
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2 text-center">
                    {alreadyBilled ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                        ออกบิลแล้ว
                      </span>
                    ) : (
                      <input
                        ref={(el) => {
                          inputRefs.current[idx] = el;
                        }}
                        type="number"
                        min={0}
                        step={1}
                        value={raw}
                        onChange={(e) =>
                          setReadings((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            inputRefs.current[idx + 1]?.focus();
                          }
                        }}
                        placeholder="กรอกเลขที่เห็น"
                        className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono-num text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    )}
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2 text-center">
                    {!alreadyBilled && (
                      <input
                        type="checkbox"
                        checked={!!rollovers[m.id]}
                        onChange={(e) =>
                          setRollovers((prev) => ({ ...prev, [m.id]: e.target.checked }))
                        }
                      />
                    )}
                  </td>
                  <td className="border-b border-slate-100 px-2 py-2 text-right">
                    {preview ? (
                      preview.ok ? (
                        <div>
                          <div className="font-mono-num text-xs text-slate-600">
                            {preview.unitsUsed} หน่วย
                          </div>
                          <div className="font-mono-num font-bold text-blue-800">
                            {formatCurrency(preview.totalAmount)} บ.
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] font-semibold text-red-600">{preview.error}</span>
                      )
                    ) : (
                      <span className="text-xs text-slate-400">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
