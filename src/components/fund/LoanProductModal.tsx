import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { CurrencyInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { fundApi, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";

interface LoanProductModalProps {
  open: boolean;
  fundId: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export function LoanProductModal({ open, fundId, onClose, onSaved }: LoanProductModalProps) {
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [method, setMethod] = useState<"reducing_pmt" | "reducing_equal_principal" | "flat_rate">("reducing_pmt");
  const [ratePct, setRatePct] = useState("12.00");
  const [basis, setBasis] = useState<"actual_365" | "actual_actual">("actual_365");
  const [minAmt, setMinAmt] = useState("1000");
  const [maxAmt, setMaxAmt] = useState("50000");
  const [minTerm, setMinTerm] = useState("1");
  const [maxTerm, setMaxTerm] = useState("36");
  const [minDays, setMinDays] = useState("0");
  const [depMult, setDepMult] = useState("");
  const [maxActive, setMaxActive] = useState("1");
  const [reqGuar, setReqGuar] = useState("1");
  const [maxGuarPer, setMaxGuarPer] = useState("2");
  const [grace, setGrace] = useState("5");
  const [penType, setPenType] = useState<"none" | "percent_per_annum" | "fixed_per_installment">("none");
  const [penVal, setPenVal] = useState("0");

  useEffect(() => {
    if (!open) return;
    setCode("");
    setName("");
    setMethod("reducing_pmt");
    setRatePct("12.00");
    setBasis("actual_365");
    setMinAmt("1000");
    setMaxAmt("50000");
    setMinTerm("1");
    setMaxTerm("36");
    setMinDays("0");
    setDepMult("");
    setMaxActive("1");
    setReqGuar("1");
    setMaxGuarPer("2");
    setGrace("5");
    setPenType("none");
    setPenVal("0");
  }, [open]);

  const overLegalCap = Number(ratePct || 0) > 15;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId) return;
    const minSatang = parseBahtToSatang(minAmt);
    const maxSatang = parseBahtToSatang(maxAmt);
    if (Number.isNaN(minSatang) || Number.isNaN(maxSatang)) {
      swal.toastError("กรุณากรอกวงเงินกู้ให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      await fundApi.createLoanProduct({
        fund_id: fundId,
        code,
        name,
        interest_method: method,
        annual_rate_bps: Math.round(Number(ratePct || 0) * 100),
        interest_basis: basis,
        min_amount_satang: minSatang,
        max_amount_satang: maxSatang,
        min_term: Number(minTerm),
        max_term: Number(maxTerm),
        min_membership_days: Number(minDays) || 0,
        max_deposit_multiplier_bps: depMult.trim() ? Math.round(Number(depMult) * 10000) : null,
        max_active_contracts_per_member: Number(maxActive) || 1,
        required_guarantors: Number(reqGuar) || 0,
        max_guarantees_per_member: Number(maxGuarPer) || 2,
        grace_period_days: Number(grace) || 0,
        penalty_type: penType,
        penalty_value:
          penType === "percent_per_annum"
            ? Math.round(Number(penVal || 0) * 100)
            : penType === "fixed_per_installment"
              ? parseBahtToSatang(penVal || "0")
              : 0,
        early_rebate_bps: 0,
      });
      swal.toastSuccess("สร้างผลิตภัณฑ์สินเชื่อเรียบร้อยแล้ว");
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
      title="สร้างผลิตภัณฑ์สินเชื่อใหม่"
      subtitle="กำหนดวิธีคำนวณดอกเบี้ย วงเงิน เกณฑ์ผู้ค้ำประกัน และค่าปรับชำระล่าช้า"
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="text-xs font-bold text-slate-700">1. ข้อมูลทั่วไปและดอกเบี้ย</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">รหัสผลิตภัณฑ์ *</label>
              <input required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="เช่น LN-GEN" className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">ชื่อผลิตภัณฑ์สินเชื่อ *</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น เงินกู้สามัญ" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วิธีคำนวณดอกเบี้ย</label>
              <select value={method} onChange={(e) => setMethod(e.target.value as "reducing_pmt" | "reducing_equal_principal" | "flat_rate")} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="reducing_pmt">ลดต้นลดดอก (ค่างวดเท่ากัน PMT)</option>
                <option value="reducing_equal_principal">ลดต้นลดดอก (เงินต้นเท่ากันรายงวด)</option>
                <option value="flat_rate">อัตราดอกเบี้ยคงที่ (Flat Rate)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">อัตราดอกเบี้ย (% ต่อปี)</label>
              <input value={ratePct} onChange={(e) => setRatePct(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">ฐานวันคำนวณ</label>
              <select value={basis} onChange={(e) => setBasis(e.target.value as "actual_365" | "actual_actual")} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="actual_365">Actual / 365</option>
                <option value="actual_actual">Actual / Actual (ปีอธิกสุรทิน)</option>
              </select>
            </div>
          </div>
          {overLegalCap && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>คำเตือนทางกฎหมาย: อัตราดอกเบี้ยสูงกว่า 15.00% ต่อปี (เพดาน ป.พ.พ. มาตรา 654) กรุณาตรวจสอบข้อบังคับก่อนใช้งานจริง</span>
            </div>
          )}
        </section>

        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="text-xs font-bold text-slate-700">2. วงเงิน ระยะเวลา และคุณสมบัติผู้กู้</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วงเงินขั้นต่ำ (บาท)</label>
              <CurrencyInput value={minAmt} onValueChange={setMinAmt} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วงเงินสูงสุด (บาท)</label>
              <CurrencyInput value={maxAmt} onValueChange={setMaxAmt} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนงวด (ต่ำสุด / สูงสุด)</label>
              <div className="flex gap-2">
                <input type="number" min={1} value={minTerm} onChange={(e) => setMinTerm(e.target.value)} className="font-mono-num w-1/2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
                <input type="number" min={1} value={maxTerm} onChange={(e) => setMaxTerm(e.target.value)} className="font-mono-num w-1/2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">อายุสมาชิกขั้นต่ำ (วัน)</label>
              <input type="number" min={0} value={minDays} onChange={(e) => setMinDays(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">สัดส่วนวงเงินต่อเงินฝาก (เท่า)</label>
              <input value={depMult} onChange={(e) => setDepMult(e.target.value)} placeholder="เว้นว่าง = ไม่จำกัด" className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">โควตาสัญญาพร้อมกัน / คน</label>
              <input type="number" min={1} value={maxActive} onChange={(e) => setMaxActive(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="text-xs font-bold text-slate-700">3. ผู้ค้ำประกันและค่าปรับล่าช้า</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนผู้ค้ำประกันที่ต้องการ (คน)</label>
              <input type="number" min={0} value={reqGuar} onChange={(e) => setReqGuar(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">โควตาค้ำประกันสูงสุดต่อคน (สัญญา)</label>
              <input type="number" min={1} value={maxGuarPer} onChange={(e) => setMaxGuarPer(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วันผ่อนผัน (Grace Period / วัน)</label>
              <input type="number" min={0} value={grace} onChange={(e) => setGrace(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">รูปแบบค่าปรับล่าช้า</label>
              <select value={penType} onChange={(e) => setPenType(e.target.value as "none" | "percent_per_annum" | "fixed_per_installment")} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="none">ไม่คิดค่าปรับ</option>
                <option value="percent_per_annum">% ต่อปีของยอดค้างชำระ</option>
                <option value="fixed_per_installment">ค่าปรับคงที่ต่องวด (บาท)</option>
              </select>
            </div>
            {penType !== "none" && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {penType === "percent_per_annum" ? "อัตราค่าปรับ (%/ปี)" : "ค่าปรับคงที่ (บาท/งวด)"}
                </label>
                {penType === "fixed_per_installment" ? (
                  <CurrencyInput value={penVal} onValueChange={setPenVal} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
                ) : (
                  <input value={penVal} onChange={(e) => setPenVal(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
                )}
              </div>
            )}
          </div>
        </section>

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">ยกเลิก</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">
            {saving ? "กำลังบันทึก..." : "บันทึกผลิตภัณฑ์สินเชื่อ"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
