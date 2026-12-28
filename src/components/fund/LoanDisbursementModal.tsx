import { useEffect, useState, type FormEvent } from "react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundCashAccountDto, FundDepositAccountDto, FundLoanContractDto } from "../../types/fund";

interface LoanDisbursementModalProps {
  open: boolean;
  contract: FundLoanContractDto | null;
  cashAccounts: FundCashAccountDto[];
  depositAccounts: FundDepositAccountDto[];
  onClose: () => void;
  onSaved: () => void;
}

export function LoanDisbursementModal({ open, contract, cashAccounts, depositAccounts, onClose, onSaved }: LoanDisbursementModalProps) {
  const [saving, setSaving] = useState(false);
  const [channel, setChannel] = useState<"cash" | "bank" | "deposit_account">("cash");
  const [cashAccountId, setCashAccountId] = useState("");
  const [depositAccountId, setDepositAccountId] = useState("");
  const [disbursedDate, setDisbursedDate] = useState(todayIsoDate());

  useEffect(() => {
    if (!open || !contract) return;
    setChannel("cash");
    setCashAccountId(cashAccounts[0] ? String(cashAccounts[0].id) : "");
    const memberDeps = depositAccounts.filter((d) => d.member_id === contract.member_id && d.status === "open");
    setDepositAccountId(memberDeps[0] ? String(memberDeps[0].id) : "");
    setDisbursedDate(todayIsoDate());
  }, [open, contract, cashAccounts, depositAccounts]);

  const memberDeps = depositAccounts.filter((d) => contract && d.member_id === contract.member_id && d.status === "open");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !contract) return;
    setSaving(true);
    try {
      const jvNo = await fundApi.disburseLoanContract({
        contract_id: contract.id,
        disbursed_date: disbursedDate,
        channel,
        cash_account_id: channel === "deposit_account" ? null : Number(cashAccountId),
        deposit_account_id: channel === "deposit_account" ? Number(depositAccountId) : null,
        idempotency_key: newIdempotencyKey("DSB"),
      });
      swal.toastSuccess(`เบิกจ่ายเงินกู้เรียบร้อยแล้ว (ใบสำคัญ ${jvNo})`);
      onSaved();
      onClose();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={`เบิกจ่ายเงินกู้ (เหตุการณ์ที่ 4) — ${contract?.contract_no ?? ""}`} subtitle={contract ? `${contract.member_name} — ยอดเบิกจ่าย ${formatSatang(contract.principal_satang)} บาท` : undefined} maxWidth="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">ช่องทางการเบิกจ่าย</label>
            <select value={channel} onChange={(e) => setChannel(e.target.value as "cash" | "bank" | "deposit_account")} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="cash">เงินสดจากลิ้นชักกองทุน</option>
              <option value="bank">โอนผ่านบัญชีธนาคารกองทุน</option>
              <option value="deposit_account">โอนเข้าบัญชีเงินฝากสมาชิก</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">วันที่เบิกจ่าย *</label>
            <ThaiDateInput value={disbursedDate} onChange={setDisbursedDate} />
          </div>
        </div>

        {channel === "deposit_account" ? (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีเงินฝากสมาชิกปลายทาง *</label>
            <select required value={depositAccountId} onChange={(e) => setDepositAccountId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
              {memberDeps.map((d) => (
                <option key={d.id} value={d.id}>{d.account_no} — {d.product_name} ({formatSatang(d.balance_satang)} บาท)</option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีเงินสด/ธนาคารกองทุน *</label>
            <select required value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
              {cashAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} — {a.name} ({formatSatang(a.balance_satang)} บาท)</option>
              ))}
            </select>
          </div>
        )}

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700">ยกเลิก</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
            {saving ? "กำลังเบิกจ่าย..." : "ยืนยันเบิกจ่ายเงินกู้"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
