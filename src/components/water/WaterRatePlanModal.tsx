import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "../Modal";
import { api } from "../../lib/api";
import { extractErrorMessage, formatCurrency } from "../../lib/format";
import { swal } from "../../lib/swal";
import { previewWaterBill } from "../../lib/waterCalc";
import type { WaterPricingMode, WaterRatePlanDto, WaterTierRule } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  editing: WaterRatePlanDto | null;
  onSaved: () => void;
}

const DEFAULT_TIERS: WaterTierRule[] = [
  { from_unit: 0, to_unit: 10, rate_per_unit: 5 },
  { from_unit: 11, to_unit: 30, rate_per_unit: 7 },
  { from_unit: 31, to_unit: null, rate_per_unit: 10 },
];

export function WaterRatePlanModal({ open, onClose, editing, onSaved }: Props) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<WaterPricingMode>("tiered");
  const [flatRate, setFlatRate] = useState("5");
  const [fixedMonthly, setFixedMonthly] = useState("100");
  const [minCharge, setMinCharge] = useState("20");
  const [tiers, setTiers] = useState<WaterTierRule[]>(DEFAULT_TIERS);
  const [description, setDescription] = useState("");
  const [sampleUnits, setSampleUnits] = useState("25");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setCode(editing.code);
      setName(editing.name);
      setMode(editing.pricing_mode);
      setFlatRate(String(editing.flat_rate_per_unit));
      setFixedMonthly(String(editing.fixed_monthly_amount));
      setMinCharge(String(editing.min_charge));
      setTiers(editing.tiers.length > 0 ? editing.tiers.map((t) => ({ ...t })) : DEFAULT_TIERS);
      setDescription(editing.description);
    } else {
      setCode("");
      setName("");
      setMode("tiered");
      setFlatRate("5");
      setFixedMonthly("100");
      setMinCharge("20");
      setTiers(DEFAULT_TIERS.map((t) => ({ ...t })));
      setDescription("");
    }
  }, [open, editing]);

  const sim = useMemo(
    () =>
      previewWaterBill({
        prevReading: 0,
        currReading: Math.max(0, Number(sampleUnits || "0")),
        pricingMode: mode,
        flatRatePerUnit: Number(flatRate || "0"),
        fixedMonthlyAmount: Number(fixedMonthly || "0"),
        minCharge: Number(minCharge || "0"),
        tiers,
        maintenanceFee: 10,
      }),
    [sampleUnits, mode, flatRate, fixedMonthly, minCharge, tiers]
  );

  function addTier() {
    const prev = tiers[tiers.length - 1];
    const nextFrom = prev ? (prev.to_unit ?? prev.from_unit + 10) + 1 : 0;
    const updated = tiers.map((t, i) =>
      i === tiers.length - 1 && t.to_unit === null ? { ...t, to_unit: nextFrom - 1 } : t
    );
    setTiers([...updated, { from_unit: nextFrom, to_unit: null, rate_per_unit: 10 }]);
  }

  function removeTier(idx: number) {
    if (tiers.length <= 1) return;
    const next = tiers.filter((_, i) => i !== idx);
    next[next.length - 1] = { ...next[next.length - 1], to_unit: null };
    setTiers(next);
  }

  async function handleSubmit() {
    if (saving) return;
    if (!code.trim() || !name.trim()) {
      swal.toastError("กรุณากรอกรหัสและชื่อชุดอัตราค่าน้ำ");
      return;
    }
    setSaving(true);
    try {
      await api.saveWaterRatePlan(editing?.id ?? null, {
        code: code.trim(),
        name: name.trim(),
        pricing_mode: mode,
        flat_rate_per_unit: Number(flatRate || "0"),
        fixed_monthly_amount: Number(fixedMonthly || "0"),
        min_charge: Number(minCharge || "0"),
        tiers: mode === "tiered" ? tiers : [],
        description: description.trim() || undefined,
      });
      swal.toastSuccess("บันทึกชุดอัตราค่าน้ำเรียบร้อยแล้ว");
      onSaved();
      onClose();
    } catch (err) {
      await swal.alertError("บันทึกชุดอัตราค่าน้ำไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `แก้ไขชุดอัตรา ${editing.code}` : "เพิ่มชุดอัตราค่าน้ำใหม่"}
      subtitle="รองรับแบบอัตราคงที่ต่อหน่วย, เหมาจ่ายรายเดือน และขั้นบันได (Progressive)"
      maxWidth="2xl"
      onSubmit={handleSubmit}
      footer={
        <div className="flex justify-end gap-2">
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
            disabled={saving}
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "บันทึกอัตราค่าน้ำ"}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสชุดอัตรา *</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="เช่น RATE-HOME"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อชุดอัตราค่าน้ำ *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น อัตราขั้นบันไดครัวเรือนทั่วไป"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รูปแบบการคิดค่าน้ำ</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as WaterPricingMode)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="tiered">แบบขั้นบันได (Progressive Tiers)</option>
              <option value="flat_per_unit">แบบตายตัวต่อหน่วย (Flat per Unit)</option>
              <option value="fixed_monthly">แบบเหมาจ่ายรายเดือน (Fixed Monthly)</option>
            </select>
          </div>
          {mode !== "fixed_monthly" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                ค่าบริการขั้นต่ำ (บาท/เดือน, 0 = ไม่มี)
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={minCharge}
                onChange={(e) => setMinCharge(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        {mode === "flat_per_unit" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              อัตราค่าน้ำต่อหน่วย (บาท/หน่วย)
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={flatRate}
              onChange={(e) => setFlatRate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
            />
          </div>
        )}

        {mode === "fixed_monthly" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ค่าบริการเหมาจ่ายรายเดือน (บาท/เดือน)
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={fixedMonthly}
              onChange={(e) => setFixedMonthly(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
            />
          </div>
        )}

        {mode === "tiered" && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">ตารางขั้นบันได (เรียงต่อเนื่องกัน)</span>
              <button
                type="button"
                onClick={addTier}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5" /> เพิ่มขั้น
              </button>
            </div>
            <div className="space-y-2">
              {tiers.map((t, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2">
                  <div className="col-span-3">
                    <input
                      type="number"
                      value={t.from_unit}
                      onChange={(e) => {
                        const copy = [...tiers];
                        copy[idx] = { ...copy[idx], from_unit: Number(e.target.value) };
                        setTiers(copy);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-num"
                      placeholder="ตั้งแต่"
                    />
                  </div>
                  <div className="col-span-4">
                    <input
                      type="number"
                      value={t.to_unit ?? ""}
                      disabled={idx === tiers.length - 1}
                      onChange={(e) => {
                        const copy = [...tiers];
                        copy[idx] = {
                          ...copy[idx],
                          to_unit: e.target.value === "" ? null : Number(e.target.value),
                        };
                        setTiers(copy);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-num disabled:bg-slate-100"
                      placeholder={idx === tiers.length - 1 ? "ไม่จำกัด (+)" : "ถึงหน่วย"}
                    />
                  </div>
                  <div className="col-span-4">
                    <input
                      type="number"
                      step="0.01"
                      value={t.rate_per_unit}
                      onChange={(e) => {
                        const copy = [...tiers];
                        copy[idx] = { ...copy[idx], rate_per_unit: Number(e.target.value) };
                        setTiers(copy);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-num"
                      placeholder="บาท/หน่วย"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={tiers.length <= 1}
                      onClick={() => removeTier(idx)}
                      className="rounded-lg p-1 text-red-600 hover:bg-red-50 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">คำอธิบาย</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="รายละเอียดเพิ่มเติมสำหรับแสดงอ้างอิง"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-blue-900">
              จำลองคำนวณค่าน้ำ (รวมค่ารักษามิเตอร์ตัวอย่าง 10.00 บาท)
            </span>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-600">ทดลองหน่วยใช้:</span>
              <input
                type="number"
                min={0}
                value={sampleUnits}
                onChange={(e) => setSampleUnits(e.target.value)}
                className="w-20 rounded-lg border border-blue-200 bg-white px-2 py-1 text-right text-xs font-mono-num"
              />
            </div>
          </div>
          <div className="mt-2 space-y-1 text-xs text-slate-700">
            {sim.breakdown.map((b, i) => (
              <div key={i} className="flex justify-between">
                <span>{b.label}</span>
                <span className="font-mono-num font-semibold">{formatCurrency(b.amount)} บาท</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-blue-200 pt-1 font-bold text-blue-900">
              <span>รวมสุทธิ (ตัวอย่าง)</span>
              <span className="font-mono-num">{formatCurrency(sim.totalAmount)} บาท</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
