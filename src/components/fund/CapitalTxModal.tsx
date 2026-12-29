import { useEffect, useState, type FormEvent } from "react";
import { CurrencyInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { fundApi, newIdempotencyKey, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundCashAccountDto } from "../../types/fund";

export type CapitalTxMode = "inject" | "donation" | "transfer" | "withdraw_request";

interface CapitalTxModalProps {
  open: boolean;
  mode: CapitalTxMode;
  fundId: number | null;
  accounts: FundCashAccountDto[];
  onClose: () => void;
  onSaved: () => void;
}

const MODE_TITLES: Record<CapitalTxMode, string> = {
  inject: "เพิ่มทุนตั้งต้น / เงินสมทบกองทุน",
  donation: "รับเงินบริจาค / เงินอุดหนุนกองทุน",
  transfer: "โอนย้ายระหว่างเงินสดและบัญชีธนาคาร",
  withdraw_request: "ส่งคำขอลด/ถอนทุนกองทุน (Maker-Checker)",
};

export function CapitalTxModal({
  open,
  mode,
  fundId,
  accounts,
  onClose,
  onSaved,
}: CapitalTxModalProps) {
  const [saving, setSaving] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [toAccountId, setToAccountId] = useState("");
  const [amountBaht, setAmountBaht] = useState("");
  const [txDate, setTxDate] = useState(todayIsoDate());
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setAccountId(accounts[0] ? String(accounts[0].id) : "");
    setToAccountId(accounts[1] ? String(accounts[1].id) : "");
    setAmountBaht("");
    setTxDate(todayIsoDate());
    setNote("");
  }, [open, accounts]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId) return;
    const amountSatang = parseBahtToSatang(amountBaht);
    if (Number.isNaN(amountSatang) || amountSatang <= 0) {
      swal.toastError("กรุณากรอกจำนวนเงินให้มากกว่า 0.00 บาท");
      return;
    }

    setSaving(true);
    try {
      if (mode === "inject" || mode === "donation") {
        const entryNo = await fundApi.recordCapitalInjection({
          fund_id: fundId,
          cash_account_id: Number(accountId),
          amount_satang: amountSatang,
          is_donation: mode === "donation",
          tx_date: txDate,
          description: note,
          idempotency_key: newIdempotencyKey("CAP"),
        });
        swal.toastSuccess(`บันทึกรายการสำเร็จ (ใบสำคัญ ${entryNo})`);
      } else if (mode === "transfer") {
        const entryNo = await fundApi.transferCash({
          fund_id: fundId,
          from_cash_account_id: Number(accountId),
          to_cash_account_id: Number(toAccountId),
          amount_satang: amountSatang,
          tx_date: txDate,
          description: note,
          idempotency_key: newIdempotencyKey("TRF"),
        });
        swal.toastSuccess(`โอนย้ายเงินสำเร็จ (ใบสำคัญ ${entryNo})`);
      } else {
        const reqNo = await fundApi.requestCapitalWithdrawal({
          fund_id: fundId,
          cash_account_id: Number(accountId),
          amount_satang: amountSatang,
          tx_date: txDate,
          reason: note,
        });
        swal.toastSuccess(`ส่งคำขอลดทุนเข้าคิวอนุมัติแล้ว (${reqNo})`);
      }
      onSaved();
      onClose();
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={MODE_TITLES[mode]} maxWidth="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            {mode === "transfer" ? "บัญชีต้นทาง *" : "บัญชีเงินสด/ธนาคาร *"}
          </label>
          <select
            required
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </select>
        </div>

        {mode === "transfer" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">บัญชีปลายทาง *</label>
            <select
              required
              value={toAccountId}
              onChange={(e) => setToAccountId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">จำนวนเงิน (บาท) *</label>
            <CurrencyInput
              required
              value={amountBaht}
              onValueChange={setAmountBaht}
              placeholder="0.00"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่ทำรายการ *</label>
            <ThaiDateInput value={txDate} onChange={setTxDate} />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            {mode === "withdraw_request" ? "เหตุผลในการลดทุน (บังคับ) *" : "รายละเอียดรายการ *"}
          </label>
          <textarea
            required
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving ? "กำลังบันทึก..." : mode === "withdraw_request" ? "ส่งคำขออนุมัติ" : "บันทึกรายการ"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
