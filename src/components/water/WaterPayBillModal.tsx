import { useEffect, useState } from "react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { api } from "../../lib/api";
import { extractErrorMessage, formatCurrency, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import type { WaterBillDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  bill: WaterBillDto | null;
  onPaid: (paidBill: WaterBillDto) => void;
}

export function WaterPayBillModal({ open, onClose, bill, onPaid }: Props) {
  const [method, setMethod] = useState<"cash" | "transfer">("cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [paidDate, setPaidDate] = useState(todayIsoDate());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMethod("cash");
    setPaymentRef("");
    setPaidDate(todayIsoDate());
  }, [open, bill]);

  async function handleSubmit() {
    if (saving || !bill) return;
    setSaving(true);
    try {
      const updated = await api.payWaterBill({
        bill_id: bill.id,
        payment_method: method,
        payment_ref: paymentRef.trim() || undefined,
        paid_date: paidDate,
      });
      swal.toastSuccess(`รับชำระเงินบิล ${updated.bill_no} เรียบร้อยแล้ว`);
      onPaid(updated);
      onClose();
    } catch (err) {
      await swal.alertError("บันทึกรับชำระเงินไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={bill ? `รับชำระค่าน้ำ — ${bill.bill_no}` : "รับชำระค่าน้ำ"}
      subtitle={
        bill
          ? `บ้านเลขที่ ${bill.house_no_snapshot} • รหัสมิเตอร์ ${bill.meter_code}`
          : undefined
      }
      maxWidth="md"
      onSubmit={handleSubmit}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "ยืนยันรับชำระ & พิมพ์ใบเสร็จ A5"}
          </button>
        </div>
      }
    >
      {bill && (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
            <div className="text-xs font-medium text-emerald-800">ยอดชำระเต็มจำนวน</div>
            <div className="font-mono-num text-2xl font-bold text-emerald-900">
              {formatCurrency(bill.total_amount)} บาท
            </div>
            <div className="mt-1 text-xs text-emerald-700">
              ใช้น้ำ {bill.units_used} หน่วย (ค่าน้ำ {formatCurrency(bill.water_charge)} + ค่ารักษา {formatCurrency(bill.maintenance_fee)})
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">วิธีรับชำระ</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as "cash" | "transfer")}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="cash">เงินสด</option>
                <option value="transfer">โอนเงิน / พร้อมเพย์</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่รับชำระ</label>
              <ThaiDateInput value={paidDate} onChange={setPaidDate} />
            </div>
          </div>

          {method === "transfer" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                เลขอ้างอิงการโอน / หมายเหตุสลิป
              </label>
              <input
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="เช่น เลขท้ายสลิป / เวลาโอน"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
