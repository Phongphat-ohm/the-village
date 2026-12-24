import { useEffect, useState } from "react";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { api } from "../../lib/api";
import { extractErrorMessage, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import type { WaterMeterDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  meter: WaterMeterDto | null;
  onSaved: () => void;
}

export function WaterMeterReplaceModal({ open, onClose, meter, onSaved }: Props) {
  const [oldFinal, setOldFinal] = useState("0");
  const [newSerial, setNewSerial] = useState("");
  const [newInitial, setNewInitial] = useState("0");
  const [replacedDate, setReplacedDate] = useState(todayIsoDate());
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !meter) return;
    setOldFinal(String(meter.last_reading));
    setNewSerial("");
    setNewInitial("0");
    setReplacedDate(todayIsoDate());
    setReason("");
  }, [open, meter]);

  async function handleSubmit() {
    if (saving || !meter) return;
    if (!reason.trim()) {
      swal.toastError("กรุณาระบุเหตุผลการเปลี่ยนมิเตอร์");
      return;
    }

    setSaving(true);
    try {
      await api.replaceWaterMeter({
        meter_id: meter.id,
        old_final_reading: Number(oldFinal || "0"),
        new_serial_no: newSerial.trim() || undefined,
        new_initial_reading: Number(newInitial || "0"),
        replaced_date: replacedDate,
        reason: reason.trim(),
      });
      swal.toastSuccess("บันทึกการเปลี่ยนมิเตอร์เรียบร้อยแล้ว");
      onSaved();
      onClose();
    } catch (err) {
      await swal.alertError("เปลี่ยนมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={meter ? `เปลี่ยนมิเตอร์ ${meter.meter_code}` : "เปลี่ยนมิเตอร์"}
      subtitle={
        meter
          ? `บ้านเลขที่ ${meter.house_no} • เก็บประวัติมิเตอร์เดิมไว้ในระบบแบบ Append-Only`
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
            className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "ยืนยันเปลี่ยนมิเตอร์"}
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เลขสุดท้ายมิเตอร์เดิม *
          </label>
          <input
            type="number"
            min={0}
            value={oldFinal}
            onChange={(e) => setOldFinal(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เลขเริ่มต้นมิเตอร์ใหม่ *
          </label>
          <input
            type="number"
            min={0}
            value={newInitial}
            onChange={(e) => setNewInitial(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Serial No. มิเตอร์ใหม่
          </label>
          <input
            type="text"
            value={newSerial}
            onChange={(e) => setNewSerial(e.target.value)}
            placeholder="เช่น SN-NEW-001"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            วันที่เปลี่ยน *
          </label>
          <ThaiDateInput value={replacedDate} onChange={setReplacedDate} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เหตุผลการเปลี่ยนมิเตอร์ *
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="เช่น มิเตอร์เดิมชำรุด / หน้าปัดมัว / อัปเกรดขนาดท่อ"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
