import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Autocomplete } from "../Autocomplete";
import { CurrencyInput, satangToBahtInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundDepositAccountDto,
  FundDepositProductDto,
  FundMemberDto,
} from "../../types/fund";

export type DepositTxMode = "open" | "deposit" | "withdraw" | "close";

interface DepositTxModalProps {
  open: boolean;
  mode: DepositTxMode;
  fundId: number | null;
  targetAccount: FundDepositAccountDto | null;
  members: FundMemberDto[];
  products: FundDepositProductDto[];
  cashAccounts: FundCashAccountDto[];
  onClose: () => void;
  onSaved: () => void;
}

const TITLES: Record<DepositTxMode, string> = {
  open: "เปิดบัญชีเงินฝากสมาชิก",
  deposit: "ฝากเงินเข้าบัญชี",
  withdraw: "ถอนเงินจากบัญชี",
  close: "ส่งคำขอปิดบัญชีเงินฝาก (Maker-Checker)",
};

export function DepositTxModal({
  open,
  mode,
  fundId,
  targetAccount,
  members,
  products,
  cashAccounts,
  onClose,
  onSaved,
}: DepositTxModalProps) {
  const [saving, setSaving] = useState(false);
  const [memberId, setMemberId] = useState<number | null>(null);
  const [productId, setProductId] = useState("");
  const [cashAccountId, setCashAccountId] = useState("");
  const [amountBaht, setAmountBaht] = useState("");
  const [txDate, setTxDate] = useState(todayIsoDate());
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setMemberId(null);
    setProductId(products[0] ? String(products[0].id) : "");
    setCashAccountId(cashAccounts[0] ? String(cashAccounts[0].id) : "");
    setAmountBaht(
      mode === "close" && targetAccount ? satangToBahtInput(targetAccount.balance_satang) : ""
    );
    setTxDate(todayIsoDate());
    setNote("");
  }, [open, mode, targetAccount, products, cashAccounts]);

  const memberOptions = useMemo(
    () =>
      members
        .filter((m) => m.status === "active")
        .map((m) => ({
          value: m.id,
          label: `${m.full_name} (${m.member_no})`,
          sublabel: `บ้านเลขที่ ${m.house_no}`,
          keywords: `${m.member_no} ${m.full_name} ${m.house_no}`,
        })),
    [members]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId) return;
    const satang = parseBahtToSatang(amountBaht || "0");
    if (Number.isNaN(satang)) {
      swal.toastError("กรุณากรอกจำนวนเงินให้ถูกต้อง");
      return;
    }

    setSaving(true);
    try {
      if (mode === "open") {
        if (!memberId || !productId) {
          swal.toastError("กรุณาเลือกสมาชิกและประเภทบัญชี");
          setSaving(false);
          return;
        }
        const accNo = await fundApi.openDepositAccount({
          fund_id: fundId,
          member_id: memberId,
          product_id: Number(productId),
          opened_date: txDate,
          opening_amount_satang: satang,
          cash_account_id: satang > 0 ? Number(cashAccountId) : null,
          idempotency_key: satang > 0 ? newIdempotencyKey("OPEN") : undefined,
        });
        swal.toastSuccess(`เปิดบัญชีเรียบร้อยแล้ว (${accNo})`);
      } else if (mode === "deposit" && targetAccount) {
        const txNo = await fundApi.depositToAccount({
          fund_id: fundId,
          account_id: targetAccount.id,
          cash_account_id: Number(cashAccountId),
          amount_satang: satang,
          tx_date: txDate,
          note,
          idempotency_key: newIdempotencyKey("DEP"),
        });
        swal.toastSuccess(`ฝากเงินสำเร็จ (${txNo})`);
      } else if ((mode === "withdraw" || mode === "close") && targetAccount) {
        const res = await fundApi.withdrawFromAccount({
          fund_id: fundId,
          account_id: targetAccount.id,
          cash_account_id: Number(cashAccountId),
          amount_satang: satang,
          tx_date: txDate,
          is_closure: mode === "close",
          note,
          idempotency_key: newIdempotencyKey("WDR"),
        });
        if (res.requires_approval) {
          swal.toastSuccess(`ส่งคำขอเข้าคิวอนุมัติ Maker-Checker แล้ว (${res.reference_no})`);
        } else {
          swal.toastSuccess(`ถอนเงินสำเร็จ (${res.reference_no})`);
        }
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
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={TITLES[mode]}
      subtitle={
        targetAccount
          ? `${targetAccount.account_no} — ${targetAccount.member_name} (คงเหลือ ${formatSatang(targetAccount.balance_satang)} บาท)`
          : undefined
      }
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === "open" && (
          <>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">เลือกสมาชิก *</label>
              <Autocomplete
                options={memberOptions}
                value={memberId}
                onChange={(v) => setMemberId(v ? Number(v) : null)}
                placeholder="พิมพ์ชื่อหรือรหัสสมาชิก..."
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">ประเภทบัญชี *</label>
              <select
                required
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({(p.current_rate_bps / 100).toFixed(2)}%/ปี)
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ช่องทางเงินสด/บัญชีธนาคารกองทุน *
          </label>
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {mode === "open" ? "ยอดฝากเปิดบัญชี (บาท)" : "จำนวนเงิน (บาท) *"}
            </label>
            <CurrencyInput
              required={mode !== "open"}
              disabled={mode === "close"}
              value={amountBaht}
              onValueChange={setAmountBaht}
              placeholder="0.00"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่ทำรายการ *</label>
            <ThaiDateInput value={txDate} onChange={setTxDate} />
          </div>
        </div>

        {mode !== "open" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        )}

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
            {saving ? "กำลังบันทึก..." : "ยืนยันทำรายการ"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
