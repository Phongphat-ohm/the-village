import { useEffect, useState, type FormEvent } from "react";
import { CurrencyInput, satangToBahtInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type {
  EarlySettlementQuote,
  FundCashAccountDto,
  FundDepositAccountDto,
  FundLoanContractDto,
} from "../../types/fund";

interface LoanRepaymentModalProps {
  open: boolean;
  contract: FundLoanContractDto | null;
  cashAccounts: FundCashAccountDto[];
  depositAccounts: FundDepositAccountDto[];
  onClose: () => void;
  onSaved: () => void;
}

export function LoanRepaymentModal({
  open,
  contract,
  cashAccounts,
  depositAccounts,
  onClose,
  onSaved,
}: LoanRepaymentModalProps) {
  const [saving, setSaving] = useState(false);
  const [channel, setChannel] = useState<"cash" | "bank" | "deposit_account">("cash");
  const [cashAccountId, setCashAccountId] = useState("");
  const [depositAccountId, setDepositAccountId] = useState("");
  const [amountBaht, setAmountBaht] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayIsoDate());
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<EarlySettlementQuote | null>(null);

  useEffect(() => {
    if (!open || !contract) return;
    setChannel("cash");
    setCashAccountId(cashAccounts[0] ? String(cashAccounts[0].id) : "");
    const memberDeps = depositAccounts.filter((d) => d.member_id === contract.member_id && d.status === "open");
    setDepositAccountId(memberDeps[0] ? String(memberDeps[0].id) : "");
    setAmountBaht("");
    setPaymentDate(todayIsoDate());
    setNote("");
    setQuote(null);
  }, [open, contract, cashAccounts, depositAccounts]);

  const memberDeps = depositAccounts.filter(
    (d) => contract && d.member_id === contract.member_id && d.status === "open"
  );

  async function handleQuoteEarly() {
    if (!contract) return;
    try {
      const q = await fundApi.quoteEarlySettlement(contract.id, paymentDate);
      setQuote(q);
      setAmountBaht(satangToBahtInput(q.net_payoff_satang, true));
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !contract) return;
    const satang = parseBahtToSatang(amountBaht);
    if (Number.isNaN(satang) || satang <= 0) {
      swal.toastError("กรุณากรอกยอดรับชำระให้ถูกต้อง");
      return;
    }
    setSaving(true);
    try {
      const receiptNo = await fundApi.recordLoanRepayment({
        contract_id: contract.id,
        payment_date: paymentDate,
        channel,
        cash_account_id: channel === "deposit_account" ? null : Number(cashAccountId),
        source_deposit_account_id: channel === "deposit_account" ? Number(depositAccountId) : null,
        amount_satang: satang,
        note,
        idempotency_key: newIdempotencyKey("LRC"),
      });
      swal.toastSuccess(`บันทึกรับชำระสำเร็จ (ใบเสร็จ ${receiptNo})`);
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
      title={`รับชำระค่างวด — ${contract?.contract_no ?? ""}`}
      subtitle={
        contract
          ? `${contract.member_name} • เงินต้นคงเหลือ ${formatSatang(contract.outstanding_principal_satang)} บาท • ยอดชำระล่วงหน้า ${formatSatang(contract.advance_credit_satang)} บาท`
          : undefined
      }
      maxWidth="xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-900">
          ลำดับการตัดยอด: <strong>1. ค่าปรับ → 2. ดอกเบี้ย → 3. เงินต้น</strong> (ยอดที่จ่ายเกินจะถูกพักไว้ตัดงวดถัดไปเป็น Advance Installment)
        </div>

        <section className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">ช่องทางการรับชำระ</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as "cash" | "bank" | "deposit_account")}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="cash">เงินสด</option>
                <option value="bank">โอนผ่านบัญชีธนาคารกองทุน</option>
                <option value="deposit_account">หักจากบัญชีเงินฝากสมาชิก</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">วันที่รับชำระ *</label>
              <ThaiDateInput value={paymentDate} onChange={(v) => { setPaymentDate(v); setQuote(null); }} />
            </div>
          </div>

          {channel === "deposit_account" ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีเงินฝากสมาชิก *</label>
              <select
                required
                value={depositAccountId}
                onChange={(e) => setDepositAccountId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {memberDeps.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.account_no} — คงเหลือ {formatSatang(d.balance_satang)} บาท
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">บัญชีรับเงินกองทุน *</label>
              <select
                required
                value={cashAccountId}
                onChange={(e) => setCashAccountId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">จำนวนเงินที่รับชำระ (บาท) *</label>
              <CurrencyInput
                required
                value={amountBaht}
                onValueChange={setAmountBaht}
                placeholder="0.00"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleQuoteEarly}
                className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                คำนวณยอดปิดบัญชีก่อนกำหนด
              </button>
            </div>
          </div>

          {quote && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
              <div className="font-semibold">สรุปยอดปิดบัญชีก่อนกำหนด ณ {paymentDate}:</div>
              <div className="font-mono-num mt-1">
                เงินต้น {formatSatang(quote.principal_satang)} + ดอกเบี้ย {formatSatang(quote.accrued_interest_satang)} + ค่าปรับ {formatSatang(quote.penalty_satang)} - หักยอดล่วงหน้า {formatSatang(quote.advance_credit_applied_satang)} = <strong>{formatSatang(quote.net_payoff_satang)} บาท</strong>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
          </div>
        </section>

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-300 px-5 py-2 text-sm font-medium text-slate-700">ยกเลิก</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">
            {saving ? "กำลังบันทึก..." : "ยืนยันรับชำระเงิน"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
