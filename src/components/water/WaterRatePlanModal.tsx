import { useEffect, useMemo, useState } from "react";
import { Calculator, Layers, Plus, Repeat, Tag, Trash2 } from "lucide-react";
import { Modal } from "../Modal";
import { api } from "../../lib/api";
import { extractErrorMessage, formatCurrency, thaiBahtText } from "../../lib/format";
import { swal } from "../../lib/swal";
import { previewWaterBill } from "../../lib/waterCalc";
import type { WaterPricingMode, WaterRatePlanDto, WaterTierRule } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  editing: WaterRatePlanDto | null;
  onSaved: () => void;
  onDeleted?: () => void;
}

const DEFAULT_TIERS: WaterTierRule[] = [
  { from_unit: 0, to_unit: 10, rate_per_unit: 5 },
  { from_unit: 11, to_unit: 30, rate_per_unit: 7 },
  { from_unit: 31, to_unit: null, rate_per_unit: 10 },
];

const PRICING_MODE_CARDS: Array<{
  mode: WaterPricingMode;
  title: string;
  desc: string;
  Icon: typeof Layers;
}> = [
  {
    mode: "tiered",
    title: "แบบขั้นบันได",
    desc: "คิดอัตราเพิ่มตามช่วงหน่วยที่ใช้น้ำ",
    Icon: Layers,
  },
  {
    mode: "flat_per_unit",
    title: "แบบตายตัวต่อหน่วย",
    desc: "คิดราคาเดียวกันทุกหน่วยที่ใช้งาน",
    Icon: Tag,
  },
  {
    mode: "fixed_monthly",
    title: "แบบเหมาจ่ายรายเดือน",
    desc: "จ่ายราคาคงที่เท่ากันทุกเดือน",
    Icon: Repeat,
  },
];

export function WaterRatePlanModal({ open, onClose, editing, onSaved, onDeleted }: Props) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<WaterPricingMode>("tiered");
  const [flatRate, setFlatRate] = useState("5");
  const [fixedMonthly, setFixedMonthly] = useState("100");
  const [minCharge, setMinCharge] = useState("20");
  const [tiers, setTiers] = useState<WaterTierRule[]>(DEFAULT_TIERS);
  const [description, setDescription] = useState("");
  const [sampleUnits, setSampleUnits] = useState("25");
  const [sampleMaintFee, setSampleMaintFee] = useState("10");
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
      setTiers(editing.tiers.length > 0 ? editing.tiers.map((t) => ({ ...t })) : DEFAULT_TIERS.map((t) => ({ ...t })));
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
    setSampleUnits("25");
    setSampleMaintFee("10");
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
        maintenanceFee: Math.max(0, Number(sampleMaintFee || "0")),
      }),
    [sampleUnits, sampleMaintFee, mode, flatRate, fixedMonthly, minCharge, tiers]
  );

  function updateTierTo(idx: number, raw: string) {
    const copy = tiers.map((t) => ({ ...t }));
    const parsed = raw.trim() === "" ? null : Math.max(copy[idx].from_unit, Number(raw));
    copy[idx].to_unit = parsed;
    // Auto-cascade next row's from_unit so there are never accidental gaps
    if (parsed !== null && idx + 1 < copy.length) {
      copy[idx + 1].from_unit = parsed + 1;
      for (let i = idx + 1; i < copy.length - 1; i++) {
        if (copy[i].to_unit !== null && copy[i].to_unit! < copy[i].from_unit) {
          copy[i].to_unit = copy[i].from_unit;
        }
        if (copy[i].to_unit !== null) {
          copy[i + 1].from_unit = copy[i].to_unit! + 1;
        }
      }
    }
    setTiers(copy);
  }

  function updateTierRate(idx: number, raw: string) {
    const copy = tiers.map((t) => ({ ...t }));
    copy[idx].rate_per_unit = Math.max(0, Number(raw || "0"));
    setTiers(copy);
  }

  function addTier() {
    const copy = tiers.map((t) => ({ ...t }));
    const last = copy[copy.length - 1];
    const splitEnd = last ? (last.to_unit ?? last.from_unit + 19) : 10;
    if (last && last.to_unit === null) {
      last.to_unit = splitEnd;
    }
    copy.push({
      from_unit: splitEnd + 1,
      to_unit: null,
      rate_per_unit: last ? last.rate_per_unit + 2 : 10,
    });
    setTiers(copy);
  }

  function removeTier(idx: number) {
    if (tiers.length <= 1) return;
    const next = tiers.filter((_, i) => i !== idx).map((t) => ({ ...t }));
    // Re-normalize continuity from first row
    for (let i = 1; i < next.length; i++) {
      const prevTo = next[i - 1].to_unit;
      next[i].from_unit = prevTo !== null ? prevTo + 1 : next[i - 1].from_unit + 1;
    }
    next[next.length - 1].to_unit = null;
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
        code: code.trim().toUpperCase(),
        name: name.trim(),
        pricing_mode: mode,
        flat_rate_per_unit: Number(flatRate || "0"),
        fixed_monthly_amount: Number(fixedMonthly || "0"),
        min_charge: Number(minCharge || "0"),
        tiers: mode === "tiered" ? tiers : [],
        description: description.trim() || undefined,
      });
      swal.toastSuccess(editing ? "แก้ไขชุดอัตราค่าน้ำแล้ว (บันทึก Audit Log)" : "เพิ่มชุดอัตราค่าน้ำใหม่แล้ว");
      onSaved();
      onClose();
    } catch (err) {
      await swal.alertError("บันทึกชุดอัตราค่าน้ำไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (saving || !editing) return;
    const ok = await swal.confirm({
      title: `ลบชุดอัตราค่าน้ำ "${editing.name}"?`,
      text: `รหัส ${editing.code} — ระบบจะตรวจสอบก่อนว่าไม่มีมิเตอร์อ้างอิงอยู่ และจะบันทึกประวัติการลบลง Audit Log`,
      confirmText: "ยืนยันลบข้อมูล",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.deleteWaterRatePlan(editing.id);
      swal.toastSuccess(`ลบชุดอัตรา ${editing.code} เรียบร้อยแล้ว`);
      onSaved();
      onDeleted?.();
      onClose();
    } catch (err) {
      await swal.alertError("ไม่สามารถลบชุดอัตราค่าน้ำได้", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `แก้ไขชุดอัตราค่าน้ำ — ${editing.code}` : "เพิ่มชุดอัตราค่าน้ำใหม่"}
      subtitle="กำหนดข้อมูลพื้นฐาน เลือกรูปแบบการคิดค่าน้ำ และทดลองคำนวณยอดก่อนบันทึก (เก็บ Audit Log ทุกครั้ง)"
      maxWidth="2xl"
      onSubmit={handleSubmit}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {editing && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> ลบชุดอัตรา
              </button>
            )}
          </div>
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
              disabled={saving}
              className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก..." : editing ? "บันทึกการแก้ไข" : "สร้างชุดอัตราค่าน้ำ"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Step 1: Basic Info */}
        <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="mb-3 text-xs font-bold text-slate-700">1. ข้อมูลพื้นฐานของชุดอัตรา</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสชุดอัตรา *</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="เช่น RATE-HOME"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อชุดอัตราค่าน้ำ *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="เช่น อัตราครัวเรือนทั่วไป / อัตราร้านค้า"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-slate-700">คำอธิบายเพิ่มเติม</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="หมายเหตุหรือมติคณะกรรมการหมู่บ้าน (ไม่บังคับ)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>
        </section>

        {/* Step 2: Pricing Mode Cards */}
        <section className="space-y-3">
          <div className="text-xs font-bold text-slate-700">2. เลือกรูปแบบการคิดค่าน้ำ</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {PRICING_MODE_CARDS.map(({ mode: m, title, desc, Icon }) => {
              const active = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition ${
                    active
                      ? "border-blue-600 bg-blue-50/80 ring-2 ring-blue-600/15"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-lg p-1.5 ${
                        active ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className={`text-sm font-bold ${active ? "text-blue-900" : "text-slate-900"}`}>
                      {title}
                    </span>
                  </div>
                  <span className="mt-1.5 text-xs text-slate-500">{desc}</span>
                </button>
              );
            })}
          </div>

          {/* Mode-Specific Inputs */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            {mode === "flat_per_unit" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ราคาต่อหน่วย (บาท/หน่วย) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={flatRate}
                    onChange={(e) => setFlatRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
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
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>
            )}

            {mode === "fixed_monthly" && (
              <div className="max-w-sm">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  ยอดเหมาจ่ายรายเดือน (บาท/เดือน) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={fixedMonthly}
                  onChange={(e) => setFixedMonthly(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                <p className="mt-1 text-xs text-slate-500">
                  ระบบจะยังคงบันทึกหน่วยน้ำที่จดได้จริงไว้ในบิล แต่จะคิดค่าน้ำเป็นยอดเหมาจ่ายคงที่
                </p>
              </div>
            )}

            {mode === "tiered" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="max-w-xs">
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      ค่าบริการขั้นต่ำ (บาท/เดือน, 0 = ไม่มี)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={minCharge}
                      onChange={(e) => setMinCharge(e.target.value)}
                      className="w-40 rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addTier}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> เพิ่มช่วงขั้นบันได
                  </button>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-600">
                      <tr>
                        <th className="px-2.5 py-2 text-center">ขั้น</th>
                        <th className="px-2.5 py-2 text-right">ตั้งแต่หน่วย</th>
                        <th className="px-2.5 py-2 text-right">ถึงหน่วย</th>
                        <th className="px-2.5 py-2 text-right">อัตรา (บาท/หน่วย)</th>
                        <th className="px-2.5 py-2 text-center">ลบ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tiers.map((t, idx) => {
                        const isLast = idx === tiers.length - 1;
                        return (
                          <tr key={idx} className="border-t border-slate-100">
                            <td className="px-2.5 py-2 text-center font-mono-num font-bold text-slate-700">
                              {idx + 1}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              <input
                                type="number"
                                min={0}
                                value={t.from_unit}
                                disabled={idx > 0}
                                onChange={(e) => {
                                  const copy = tiers.map((x) => ({ ...x }));
                                  copy[idx].from_unit = Math.max(0, Number(e.target.value));
                                  setTiers(copy);
                                }}
                                className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono-num disabled:bg-slate-100 disabled:text-slate-500"
                              />
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {isLast ? (
                                <span className="inline-flex rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600 font-medium">
                                  ขึ้นไป (+)
                                </span>
                              ) : (
                                <input
                                  type="number"
                                  min={t.from_unit}
                                  value={t.to_unit ?? ""}
                                  onChange={(e) => updateTierTo(idx, e.target.value)}
                                  className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono-num focus:border-blue-600 focus:outline-none"
                                />
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={t.rate_per_unit}
                                onChange={(e) => updateTierRate(idx, e.target.value)}
                                className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono-num focus:border-blue-600 focus:outline-none"
                              />
                            </td>
                            <td className="px-2.5 py-2 text-center">
                              <button
                                type="button"
                                disabled={tiers.length <= 1}
                                onClick={() => removeTier(idx)}
                                className="rounded-lg p-1 text-red-600 hover:bg-red-50 disabled:opacity-30"
                                title="ลบขั้นนี้"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-slate-500">
                  เมื่อแก้ไขช่อง &quot;ถึงหน่วย&quot; ระบบจะปรับหน่วยเริ่มต้นของขั้นถัดไปให้อัตโนมัติเพื่อป้องกันช่วงหน่วยขาดหาย
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Step 3: Live Calculator Preview */}
        <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900">
              <Calculator className="h-4 w-4 text-blue-700" />
              3. ทดลองคำนวณค่าน้ำแบบทันที
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5 text-slate-700">
                <span>หน่วยใช้:</span>
                <input
                  type="number"
                  min={0}
                  value={sampleUnits}
                  onChange={(e) => setSampleUnits(e.target.value)}
                  className="w-20 rounded-lg border border-blue-200 bg-white px-2 py-1 text-right font-mono-num"
                />
              </label>
              <label className="flex items-center gap-1.5 text-slate-700">
                <span>ค่ารักษามิเตอร์:</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={sampleMaintFee}
                  onChange={(e) => setSampleMaintFee(e.target.value)}
                  className="w-20 rounded-lg border border-blue-200 bg-white px-2 py-1 text-right font-mono-num"
                />
              </label>
            </div>
          </div>
          <div className="mt-3 space-y-1 text-xs text-slate-700">
            {sim.breakdown.map((b, i) => (
              <div key={i} className="flex justify-between">
                <span>{b.label}</span>
                <span className="font-mono-num font-semibold">{formatCurrency(b.amount)} บาท</span>
              </div>
            ))}
            <div className="flex justify-between">
              <span>ค่ารักษามิเตอร์ (ตัวอย่าง)</span>
              <span className="font-mono-num font-semibold">{formatCurrency(sim.maintenanceFee)} บาท</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between border-t border-blue-200 pt-2 text-blue-950">
              <div>
                <span className="text-sm font-bold">ยอดรวมสุทธิ</span>
                <span className="ml-2 text-[11px] text-blue-700">({thaiBahtText(sim.totalAmount)})</span>
              </div>
              <span className="font-mono-num text-lg font-bold">{formatCurrency(sim.totalAmount)} บาท</span>
            </div>
          </div>
        </section>
      </div>
    </Modal>
  );
}
