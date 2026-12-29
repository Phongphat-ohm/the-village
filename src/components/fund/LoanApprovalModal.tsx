import { useEffect, useState, type FormEvent } from "react";
import { CurrencyInput, satangToBahtInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { formatSatang, fundApi, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundLoanApplicationDto } from "../../types/fund";

interface LoanApprovalModalProps {
  open: boolean;
  app: FundLoanApplicationDto | null;
  onClose: () => void;
  onSaved: () => void;
}

export function LoanApprovalModal({ open, app, onClose, onSaved }: LoanApprovalModalProps) {
  const [saving, setSaving] = useState(false);
  const [decision, setDecision] = useState<"approved" | "partially_approved" | "rejected">("approved");
  const [approvedBaht, setApprovedBaht] = useState("");
  const [approvedTerm, setApprovedTerm] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!open || !app) return;
    setDecision("approved");
    setApprovedBaht(satangToBahtInput(app.requested_amount_satang));
    setApprovedTerm(String(app.requested_term));
    setReason("");
  }, [open, app]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !app) return;
    setSaving(true);
    try {
      await fundApi.decideLoanApplication({
        application_id: app.id,
        decision,
        approved_amount_satang:
          decision === "partially_approved" ? parseBahtToSatang(approvedBaht) : undefined,
        approved_term: decision === "partially_approved" ? Number(approvedTerm) : undefined,
        reason,
      });
      swal.toastSuccess("บันทึกผลการพิจารณาอนุมัติเรียบร้อยแล้ว");
      onSaved();
      onClose();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={`พิจารณาคำขอกู้ ${app?.app_no ?? ""}`} subtitle={app ? `${app.member_name} — ขอกู้ ${formatSatang(app.requested_amount_satang)} บาท (${app.requested_term} งวด)` : undefined} maxWidth="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">ผลการพิจารณา (Maker-Checker)</label>
          <select value={decision} onChange={(e) => setDecision(e.target.value as "approved" | "partially_approved" | "rejected")} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="approved">อนุมัติเต็มวงเงินที่ขอ</option>
            <option value="partially_approved">อนุมัติบางส่วน (ปรับวงเงิน/จำนวนงวด)</option>
            <option value="rejected">ปฏิเสธคำขอกู้</option>
          </select>
        </div>

        {decision === "partially_approved" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วงเงินที่อนุมัติ (บาท)</label>
              <CurrencyInput value={approvedBaht} onValueChange={setApprovedBaht} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนงวดที่อนุมัติ</label>
              <input type="number" min={1} value={approvedTerm} onChange={(e) => setApprovedTerm(e.target.value)} className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-sm" />
            </div>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">
            เหตุผล / มติคณะกรรมการ {decision !== "approved" ? "*" : ""}
          </label>
          <textarea required={decision !== "approved"} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        </div>

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700">ยกเลิก</button>
          <button type="submit" disabled={saving} className={`rounded-xl px-5 py-2 text-sm font-semibold text-white ${decision === "rejected" ? "bg-red-600 hover:bg-red-700" : "bg-blue-700 hover:bg-blue-800"}`}>
            {saving ? "กำลังบันทึก..." : "ยืนยันผลการพิจารณา"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
