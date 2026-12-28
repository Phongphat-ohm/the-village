import { useEffect, useState, type FormEvent } from "react";
import { Modal } from "../Modal";
import { fundApi } from "../../lib/fundApi";
import { swal } from "../../lib/swal";

interface CashAccountModalProps {
  open: boolean;
  fundId: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export function CashAccountModal({ open, fundId, onClose, onSaved }: CashAccountModalProps) {
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [accountType, setAccountType] = useState<"bank" | "cash">("bank");
  const [bankName, setBankName] = useState("");
  const [accountNo, setAccountNo] = useState("");

  useEffect(() => {
    if (!open) return;
    setCode("");
    setName("");
    setAccountType("bank");
    setBankName("");
    setAccountNo("");
  }, [open]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fundId) return;
    setSaving(true);
    try {
      await fundApi.createCashAccount({
        fund_id: fundId,
        code,
        name,
        account_type: accountType,
        bank_name: bankName,
        account_no: accountNo,
      });
      swal.toastSuccess("เพิ่มบัญชีเงินสด/ธนาคารเรียบร้อยแล้ว");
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
      title="เพิ่มบัญชีเงินสด / บัญชีธนาคารกองทุน"
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสบัญชี *</label>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="เช่น BANK-BAAC"
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ประเภท</label>
            <select
              value={accountType}
              onChange={(e) => setAccountType(e.target.value as "bank" | "cash")}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="bank">บัญชีธนาคาร</option>
              <option value="cash">เงินสดในมือ</option>
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อบัญชี *</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="เช่น บัญชีออมทรัพย์ ธ.ก.ส. สาขา..."
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
        {accountType === "bank" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อธนาคาร</label>
              <input
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="เช่น ธ.ก.ส. / กรุงไทย"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">เลขที่บัญชี</label>
              <input
                value={accountNo}
                onChange={(e) => setAccountNo(e.target.value)}
                placeholder="xxx-x-xxxxx-x"
                className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        )}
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
            {saving ? "กำลังบันทึก..." : "เพิ่มบัญชี"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
