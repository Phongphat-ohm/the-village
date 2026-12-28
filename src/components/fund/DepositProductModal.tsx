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
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสประเภท *</label>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="เช่น SAV-01"
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อประเภทบัญชี *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น ออมทรัพย์ทั่วไป"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รูปแบบ</label>
            <select
              value={archetype}
              onChange={(e) => setArchetype(e.target.value as "savings" | "special_commitment")}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="savings">ออมทรัพย์ทั่วไป</option>
              <option value="special_commitment">ออมทรัพย์พิเศษ / สัจจะ</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ยอดเปิดขั้นต่ำ (บาท)</label>
            <input
              value={minOpening}
              onChange={(e) => setMinOpening(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ยอดคงเหลือขั้นต่ำ (บาท)</label>
            <input
              value={minBalance}
              onChange={(e) => setMinBalance(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              จำกัดจำนวนครั้งถอน/เดือน (เว้นว่าง = ไม่จำกัด)
            </label>
            <input
              type="number"
              min={1}
              value={maxWithdrawals}
              onChange={(e) => setMaxWithdrawals(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ระยะเวลาล็อกการถอน (วัน)</label>
            <input
              type="number"
              min={0}
              value={lockDays}
              onChange={(e) => setLockDays(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ดอกเบี้ยเริ่มต้น (%/ปี)</label>
            <input
              value={initialRate}
              onChange={(e) => setInitialRate(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ภาษีหัก ณ ที่จ่าย (%)</label>
            <input
              value={whtRate}
              onChange={(e) => setWhtRate(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ฐานวันคำนวณ</label>
            <select
              value={basis}
              onChange={(e) => setBasis(e.target.value as "actual_365" | "actual_actual")}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="actual_365">Actual/365</option>
              <option value="actual_actual">Actual/Actual</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รอบจ่ายดอกเบี้ย</label>
            <select
              value={postingCycle}
              onChange={(e) => setPostingCycle(e.target.value as "monthly" | "semi_annual" | "annual")}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="annual">รายปี</option>
              <option value="semi_annual">ทุก 6 เดือน</option>
              <option value="monthly">รายเดือน</option>
            </select>
          </div>
        </div>

        <div className="sm:w-1/2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่มีผลบังคับใช้อัตราดอกเบี้ย *</label>
          <ThaiDateInput value={effectiveDate} onChange={setEffectiveDate} />
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving ? "กำลังบันทึก..." : "บันทึกประเภทบัญชี"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
