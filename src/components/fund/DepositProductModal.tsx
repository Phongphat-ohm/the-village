import { useEffect, useState, type FormEvent } from "react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { fundApi, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";

interface DepositProductModalProps {
  open: boolean;
  fundId: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export function DepositProductModal({ open, fundId, onClose, onSaved }: DepositProductModalProps) {
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [archetype, setArchetype] = useState<"savings" | "special_commitment">("savings");
  const [minOpening, setMinOpening] = useState("100");
  const [minBalance, setMinBalance] = useState("50");
  const [maxWithdrawals, setMaxWithdrawals] = useState("");
  const [lockDays, setLockDays] = useState("0");
  const [basis, setBasis] = useState<"actual_365" | "actual_actual">("actual_365");
  const [postingCycle, setPostingCycle] = useState<"monthly" | "semi_annual" | "annual">("annual");
  const [initialRate, setInitialRate] = useState("2.00");
  const [whtRate, setWhtRate] = useState("0");
  const [effectiveDate, setEffectiveDate] = useState(todayIsoDate());

  useEffect(() => {
    if (!open) return;
    setCode("");
    setName("");
    setArchetype("savings");
    setMinOpening("100");
    setMinBalance("50");
    setMaxWithdrawals("");
    setLockDays("0");
    setBasis("actual_365");
    setPostingCycle("annual");
    setInitialRate("2.00");
    setWhtRate("0");
    setEffectiveDate(todayIsoDate());
  }, [open]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId) return;
    const minOpenSatang = parseBahtToSatang(minOpening);
    const minBalSatang = parseBahtToSatang(minBalance);
    if (Number.isNaN(minOpenSatang) || Number.isNaN(minBalSatang)) {
      swal.toastError("กรุณากรอกยอดเงินขั้นต่ำให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      await fundApi.createDepositProduct({
        fund_id: fundId,
        code,
        name,
        archetype,
        min_opening_satang: minOpenSatang,
        min_balance_satang: minBalSatang,
        max_withdrawals_per_month: maxWithdrawals.trim() ? Number(maxWithdrawals) : null,
        lock_days: Number(lockDays) || 0,
        interest_basis: basis,
        posting_cycle: postingCycle,
        wht_rate_bps: Math.round(Number(whtRate || 0) * 100),
        dormant_after_days: 365,
        initial_rate_bps: Math.round(Number(initialRate || 0) * 100),
        rate_effective_date: effectiveDate,
      });
      swal.toastSuccess("สร้างประเภทบัญชีเงินฝากเรียบร้อยแล้ว");
      onSaved();
      onClose();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title="เพิ่มประเภทบัญชีเงินฝากใหม่"
      subtitle="กำหนดเงื่อนไขการเปิดบัญชี ข้อจำกัดการถอน และอัตราดอกเบี้ยเริ่มต้นตามวันที่มีผล"
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Section 1: General Info */}
        <section className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-4">
          <div className="text-xs font-bold tracking-wide text-slate-700">1. ข้อมูลทั่วไปของประเภทบัญชี</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                รหัสประเภทบัญชี *
              </label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="เช่น SAV-01"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                รูปแบบบัญชี
              </label>
              <select
                value={archetype}
                onChange={(e) => setArchetype(e.target.value as "savings" | "special_commitment")}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="savings">ออมทรัพย์ทั่วไป</option>
                <option value="special_commitment">ออมทรัพย์พิเศษ / สัจจะรายเดือน</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              ชื่อประเภทบัญชี *
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น เงินฝากออมทรัพย์ทั่วไป"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </section>

        {/* Section 2: Balance & Withdrawal Rules */}
        <section className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-4">
          <div className="text-xs font-bold tracking-wide text-slate-700">2. เงื่อนไขยอดเงินและการถอน</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ยอดฝากเปิดบัญชีขั้นต่ำ (บาท)
              </label>
              <input
                value={minOpening}
                onChange={(e) => setMinOpening(e.target.value)}
                placeholder="0.00"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ยอดคงเหลือขั้นต่ำในบัญชี (บาท)
              </label>
              <input
                value={minBalance}
                onChange={(e) => setMinBalance(e.target.value)}
                placeholder="0.00"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                จำกัดจำนวนครั้งถอนต่อเดือน
              </label>
              <input
                type="number"
                min={1}
                value={maxWithdrawals}
                onChange={(e) => setMaxWithdrawals(e.target.value)}
                placeholder="เว้นว่าง = ไม่จำกัด"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ระยะเวลาล็อกการถอน (วัน)
              </label>
              <input
                type="number"
                min={0}
                value={lockDays}
                onChange={(e) => setLockDays(e.target.value)}
                placeholder="0"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">0 = ถอนได้ทันทีหลังเปิดบัญชี</p>
            </div>
          </div>
        </section>

        {/* Section 3: Interest & Tax */}
        <section className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-4">
          <div className="text-xs font-bold tracking-wide text-slate-700">3. อัตราดอกเบี้ยและวิธีคำนวณ</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                อัตราดอกเบี้ยเริ่มต้น (% ต่อปี)
              </label>
              <input
                value={initialRate}
                onChange={(e) => setInitialRate(e.target.value)}
                placeholder="2.00"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ภาษีหัก ณ ที่จ่าย (%)
              </label>
              <input
                value={whtRate}
                onChange={(e) => setWhtRate(e.target.value)}
                placeholder="0"
                className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm focus:border-blue-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">ค่าเริ่มต้น 0% (กลุ่มออมทรัพย์ชุมชน)</p>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ฐานวันคำนวณดอกเบี้ย
              </label>
              <select
                value={basis}
                onChange={(e) => setBasis(e.target.value as "actual_365" | "actual_actual")}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="actual_365">Actual / 365 (365 วันคงที่)</option>
                <option value="actual_actual">Actual / Actual (ปีอธิกสุรทิน 366 วัน)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                รอบการจ่ายดอกเบี้ย
              </label>
              <select
                value={postingCycle}
                onChange={(e) => setPostingCycle(e.target.value as "monthly" | "semi_annual" | "annual")}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="annual">รายปี (ปีละ 1 ครั้ง)</option>
                <option value="semi_annual">ทุก 6 เดือน (ปีละ 2 ครั้ง)</option>
                <option value="monthly">รายเดือน (ทุกสิ้นเดือน)</option>
              </select>
            </div>
            <div className="sm:col-span-2 sm:max-w-[calc(50%-0.5rem)]">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                วันที่มีผลบังคับใช้อัตราดอกเบี้ย *
              </label>
              <ThaiDateInput value={effectiveDate} onChange={setEffectiveDate} />
            </div>
          </div>
        </section>

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving ? "กำลังบันทึก..." : "บันทึกประเภทบัญชี"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
