import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Autocomplete } from "../Autocomplete";
import { CurrencyInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundLoanProductDto, FundMemberDto } from "../../types/fund";

interface LoanApplicationModalProps {
  open: boolean;
  fundId: number | null;
  members: FundMemberDto[];
  products: FundLoanProductDto[];
  onClose: () => void;
  onSaved: () => void;
}

export function LoanApplicationModal({ open, fundId, members, products, onClose, onSaved }: LoanApplicationModalProps) {
  const [saving, setSaving] = useState(false);
  const [memberId, setMemberId] = useState<number | null>(null);
  const [productId, setProductId] = useState("");
  const [amountBaht, setAmountBaht] = useState("");
  const [term, setTerm] = useState("12");
  const [freq, setFreq] = useState("monthly");
  const [purpose, setPurpose] = useState("");
  const [guarantorIds, setGuarantorIds] = useState<number[]>([]);
  const [asOfDate, setAsOfDate] = useState(todayIsoDate());

  useEffect(() => {
    if (!open) return;
    setMemberId(null);
    setProductId(products[0] ? String(products[0].id) : "");
    setAmountBaht("");
    setTerm("12");
    setFreq("monthly");
    setPurpose("");
    setGuarantorIds([]);
    setAsOfDate(todayIsoDate());
  }, [open, products]);

  const selectedProduct = products.find((p) => String(p.id) === productId);
  const memberOptions = useMemo(
    () => members.filter((m) => m.status === "active").map((m) => ({
      value: m.id,
      label: `${m.full_name} (${m.member_no})`,
      sublabel: `เงินฝาก ${formatSatang(m.total_deposit_satang)} บาท`,
      keywords: `${m.member_no} ${m.full_name}`,
    })),
    [members]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId || !memberId || !productId) return;
    const satang = parseBahtToSatang(amountBaht);
    if (Number.isNaN(satang) || satang <= 0) {
      swal.toastError("กรุณากรอกวงเงินขอกู้ให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      const [appNo, warnings] = await fundApi.submitLoanApplication({
        fund_id: fundId,
        member_id: memberId,
        product_id: Number(productId),
        requested_amount_satang: satang,
        requested_term: Number(term),
        repayment_frequency: freq,
        purpose,
        guarantor_member_ids: guarantorIds,
        as_of_date: asOfDate,
      });
      swal.toastSuccess(
        warnings.length > 0
          ? `ยื่นคำขอกู้สำเร็จ (${appNo}) — โปรดตรวจสอบคำเตือนทางกฎหมาย`
          : `ยื่นคำขอกู้เรียบร้อยแล้ว (${appNo})`
      );
      onSaved();
      onClose();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title="ยื่นคำขอกู้ใหม่ (เหตุการณ์ที่ 1)" subtitle="ระบบจะตรวจคุณสมบัติสมาชิกและโควตาผู้ค้ำประกันอัตโนมัติ (ยังไม่เกิดผลทางการเงิน)" maxWidth="2xl">
      <form onSubmit={handleSubmit} className="space-y-5">
        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">ผู้ขอกู้ *</label>
              <Autocomplete options={memberOptions} value={memberId} onChange={(v) => setMemberId(v ? Number(v) : null)} placeholder="ค้นหาสมาชิก..." />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">ผลิตภัณฑ์สินเชื่อ *</label>
              <select required value={productId} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name} ({(p.annual_rate_bps / 100).toFixed(2)}%/ปี)</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วงเงินที่ขอกู้ (บาท) *</label>
              <CurrencyInput required value={amountBaht} onValueChange={setAmountBaht} placeholder="0.00" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนงวด *</label>
              <input required type="number" min={1} value={term} onChange={(e) => setTerm(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">รูปแบบการผ่อนชำระ</label>
              <select value={freq} onChange={(e) => setFreq(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="monthly">รายเดือน</option>
                <option value="quarterly">รายไตรมาส (ทุก 3 เดือน)</option>
                <option value="semi_annual">ทุก 6 เดือน</option>
                <option value="annual">รายปี</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วันที่ยื่นคำขอ *</label>
              <ThaiDateInput value={asOfDate} onChange={setAsOfDate} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">วัตถุประสงค์การขอกู้ *</label>
            <textarea required rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="เช่น ลงทุนค้าขาย / ซ่อมแซมบ้าน / การศึกษาบุตร" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
          </div>
        </section>

        {selectedProduct && selectedProduct.required_guarantors > 0 && (
          <section className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
            <div className="text-xs font-bold text-slate-700">ผู้ค้ำประกัน (ต้องการอย่างน้อย {selectedProduct.required_guarantors} คน)</div>
            {Array.from({ length: selectedProduct.required_guarantors }).map((_, idx) => (
              <Autocomplete
                key={idx}
                options={memberOptions.filter((o) => o.value !== memberId)}
                value={guarantorIds[idx] ?? null}
                onChange={(v) => {
                  const next = [...guarantorIds];
                  if (v) next[idx] = Number(v);
                  else next.splice(idx, 1);
                  setGuarantorIds(next);
                }}
                placeholder={`เลือกผู้ค้ำประกันคนที่ ${idx + 1}...`}
              />
            ))}
          </section>
        )}

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-700">ยกเลิก</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">
            {saving ? "กำลังตรวจสอบ..." : "ยื่นคำขอกู้"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
