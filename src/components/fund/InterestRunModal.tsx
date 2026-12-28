import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundDepositProductDto, InterestPreviewDto } from "../../types/fund";

interface InterestRunModalProps {
  open: boolean;
  fundId: number | null;
  products: FundDepositProductDto[];
  onClose: () => void;
  onSubmitted: () => void;
}

export function InterestRunModal({
  open,
  fundId,
  products,
  onClose,
  onSubmitted,
}: InterestRunModalProps) {
  const [productId, setProductId] = useState("");
  const [periodStart, setPeriodStart] = useState(todayIsoDate());
  const [periodEnd, setPeriodEnd] = useState(todayIsoDate());
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<InterestPreviewDto | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProductId(products[0] ? String(products[0].id) : "");
    setPeriodStart(todayIsoDate());
    setPeriodEnd(todayIsoDate());
    setNote("");
    setPreview(null);
  }, [open, products]);

  async function handlePreview() {
    if (!fundId || !productId) return;
    setLoadingPreview(true);
    try {
      const res = await fundApi.previewDepositInterest({
        fund_id: fundId,
        product_id: Number(productId),
        period_start: periodStart,
        period_end: periodEnd,
      });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleSubmit() {
    if (saving || !fundId || !productId || !preview) return;
    setSaving(true);
    try {
      const reqNo = await fundApi.requestInterestRun({
        fund_id: fundId,
        product_id: Number(productId),
        period_start: periodStart,
        period_end: periodEnd,
        note,
      });
      swal.toastSuccess(`ส่งคำขอจ่ายดอกเบี้ยเข้าคิว Maker-Checker แล้ว (${reqNo})`);
      onSubmitted();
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
      title="คำนวณและส่งอนุมัติจ่ายดอกเบี้ยเงินฝาก"
      subtitle="คำนวณแบบ Daily Balance (6 ตำแหน่งปัด 2 ตำแหน่งตอนจ่าย) พร้อมส่งอนุมัติ Maker-Checker"
      maxWidth="2xl"
    >
      <div className="space-y-5">
        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                ประเภทบัญชีเงินฝาก *
              </label>
              <select
                value={productId}
                onChange={(e) => {
                  setProductId(e.target.value);
                  setPreview(null);
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({(p.current_rate_bps / 100).toFixed(2)}% / ปี)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                วันที่เริ่มต้นรอบคำนวณ *
              </label>
              <ThaiDateInput value={periodStart} onChange={(v) => { setPeriodStart(v); setPreview(null); }} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                วันที่สิ้นสุดรอบคำนวณ *
              </label>
              <ThaiDateInput value={periodEnd} onChange={(v) => { setPeriodEnd(v); setPreview(null); }} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="หมายเหตุรอบจ่ายดอกเบี้ย (ไม่บังคับ)"
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
            <button
              type="button"
              disabled={loadingPreview || !productId}
              onClick={handlePreview}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              <Calculator className="h-4 w-4" />
              {loadingPreview ? "กำลังคำนวณ..." : "พรีวิวดอกเบี้ย"}
            </button>
          </div>
        </section>

        {preview && (
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">ดอกเบี้ยรวม (Gross)</div>
                <div className="font-mono-num text-sm font-bold text-slate-900">
                  {formatSatang(preview.total_gross_satang)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">ภาษีหัก ณ ที่จ่าย</div>
                <div className="font-mono-num text-sm font-bold text-amber-700">
                  {formatSatang(preview.total_wht_satang)}
                </div>
              </div>
              <div className="rounded-lg bg-emerald-50 p-2.5">
                <div className="text-[11px] text-emerald-700">ดอกเบี้ยจ่ายสุทธิ (Net)</div>
                <div className="font-mono-num text-sm font-bold text-emerald-800">
                  {formatSatang(preview.total_net_satang)}
                </div>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">เลขที่บัญชี</th>
                    <th className="px-3 py-2 text-left">สมาชิก</th>
                    <th className="px-3 py-2 text-right">ช่วงวัน</th>
                    <th className="px-3 py-2 text-right">สุทธิ (บาท)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.accounts.map((a) => (
                    <tr key={a.account_id}>
                      <td className="font-mono-num px-3 py-2 text-blue-700">{a.account_no}</td>
                      <td className="px-3 py-2 text-slate-800">{a.member_name}</td>
                      <td className="font-mono-num px-3 py-2 text-right text-slate-500">
                        {a.segments_count} ช่วง
                      </td>
                      <td className="font-mono-num px-3 py-2 text-right font-semibold text-slate-900">
                        {formatSatang(a.net_satang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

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
            type="button"
            disabled={saving || !preview || preview.total_net_satang <= 0}
            onClick={handleSubmit}
            className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {saving ? "กำลังส่งคำขอ..." : "ส่งอนุมัติจ่ายดอกเบี้ย"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
