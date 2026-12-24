import { useEffect, useState } from "react";
import { Autocomplete } from "../Autocomplete";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { api } from "../../lib/api";
import { extractErrorMessage, formatCurrency, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import type {
  HouseholdDto,
  WaterMeterDto,
  WaterMeterSizeDto,
  WaterRatePlanDto,
} from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  editing: WaterMeterDto | null;
  households: HouseholdDto[];
  sizes: WaterMeterSizeDto[];
  ratePlans: WaterRatePlanDto[];
  onSaved: () => void;
}

export function WaterMeterFormModal({
  open,
  onClose,
  editing,
  households,
  sizes,
  ratePlans,
  onSaved,
}: Props) {
  const [householdId, setHouseholdId] = useState<string>("");
  const [sizeId, setSizeId] = useState<string>("");
  const [rateId, setRateId] = useState<string>("");
  const [serialNo, setSerialNo] = useState("");
  const [initialReading, setInitialReading] = useState("0");
  const [installedDate, setInstalledDate] = useState(todayIsoDate());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setHouseholdId(String(editing.household_id));
      setSizeId(String(editing.meter_size_id));
      setRateId(String(editing.rate_plan_id));
      setSerialNo(editing.serial_no);
      setInitialReading(String(editing.last_reading));
      setInstalledDate(editing.installed_date ?? todayIsoDate());
      setNote(editing.note);
    } else {
      setHouseholdId("");
      setSizeId(sizes.find((s) => s.is_active)?.id.toString() ?? "");
      setRateId(ratePlans.find((r) => r.is_active)?.id.toString() ?? "");
      setSerialNo("");
      setInitialReading("0");
      setInstalledDate(todayIsoDate());
      setNote("");
    }
  }, [open, editing, sizes, ratePlans]);

  async function handleSubmit() {
    if (saving) return;
    if (!householdId) {
      swal.toastError("กรุณาเลือกบ้านเลขที่");
      return;
    }
    if (!sizeId) {
      swal.toastError("กรุณาเลือกขนาดมิเตอร์");
      return;
    }
    if (!rateId) {
      swal.toastError("กรุณาเลือกชุดอัตราค่าน้ำ");
      return;
    }
    const initVal = Number(initialReading || "0");
    if (!Number.isInteger(initVal) || initVal < 0) {
      swal.toastError("เลขเริ่มต้นมิเตอร์ต้องเป็นจำนวนเต็มที่ไม่ติดลบ");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        household_id: Number(householdId),
        meter_size_id: Number(sizeId),
        rate_plan_id: Number(rateId),
        serial_no: serialNo.trim() || undefined,
        initial_reading: initVal,
        installed_date: installedDate || undefined,
        note: note.trim() || undefined,
      };
      if (editing) {
        await api.updateWaterMeter(editing.id, payload);
        swal.toastSuccess("แก้ไขข้อมูลมิเตอร์เรียบร้อยแล้ว");
      } else {
        await api.createWaterMeter(payload);
        swal.toastSuccess("ลงทะเบียนมิเตอร์ใหม่เรียบร้อยแล้ว");
      }
      onSaved();
      onClose();
    } catch (err) {
      await swal.alertError("บันทึกข้อมูลมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `แก้ไขมิเตอร์ ${editing.meter_code}` : "ลงทะเบียนมิเตอร์ประปาใหม่"}
      subtitle="1 บ้านเลขที่สามารถลงทะเบียนได้หลายมิเตอร์ (เช่น บ้านพักอาศัย, สวน, ร้านค้า)"
      maxWidth="lg"
      onSubmit={handleSubmit}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving}
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "บันทึกมิเตอร์"}
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            บ้านเลขที่ *
          </label>
          <Autocomplete
            value={householdId}
            onChange={(v) => setHouseholdId(v == null ? "" : String(v))}
            placeholder="ค้นหาบ้านเลขที่, คุ้ม หรือชื่อเจ้าบ้าน..."
            options={households
              .filter((h) => h.is_active || String(h.id) === householdId)
              .map((h) => ({
                value: String(h.id),
                label: `บ้านเลขที่ ${h.house_no} (${h.zone_name})`,
                sublabel: h.head_full_name ? `เจ้าบ้าน: ${h.head_full_name}` : h.household_code,
                keywords: `${h.house_no} ${h.household_code} ${h.zone_name} ${h.head_full_name ?? ""}`,
              }))}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ขนาดมิเตอร์ / ท่อ *
          </label>
          <Autocomplete
            value={sizeId}
            onChange={(v) => setSizeId(v == null ? "" : String(v))}
            placeholder="เลือกขนาดมิเตอร์..."
            options={sizes
              .filter((s) => s.is_active || String(s.id) === sizeId)
              .map((s) => ({
                value: String(s.id),
                label: s.label,
                sublabel: `ค่ารักษา ${formatCurrency(s.monthly_fee)} บาท/เดือน`,
                keywords: `${s.code} ${s.label}`,
              }))}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ชุดอัตราค่าน้ำ *
          </label>
          <Autocomplete
            value={rateId}
            onChange={(v) => setRateId(v == null ? "" : String(v))}
            placeholder="เลือกสูตรคำนวณค่าน้ำ..."
            options={ratePlans
              .filter((r) => r.is_active || String(r.id) === rateId)
              .map((r) => ({
                value: String(r.id),
                label: r.name,
                sublabel:
                  r.pricing_mode === "tiered"
                    ? "แบบขั้นบันได"
                    : r.pricing_mode === "fixed_monthly"
                      ? `เหมาจ่าย ${formatCurrency(r.fixed_monthly_amount)} บ.`
                      : `คงที่ ${formatCurrency(r.flat_rate_per_unit)} บ./หน่วย`,
                keywords: `${r.code} ${r.name}`,
              }))}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เลขตัวถังมิเตอร์ (Serial No.)
          </label>
          <input
            type="text"
            value={serialNo}
            onChange={(e) => setSerialNo(e.target.value)}
            placeholder="เช่น SN-2026-00451"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            {editing ? "เลขมิเตอร์ล่าสุด (แก้ผ่านเปลี่ยนมิเตอร์)" : "เลขเริ่มต้นมิเตอร์ *"}
          </label>
          <input
            type="number"
            min={0}
            step={1}
            disabled={!!editing}
            value={initialReading}
            onChange={(e) => setInitialReading(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num disabled:bg-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            วันที่ติดตั้ง
          </label>
          <ThaiDateInput value={installedDate} onChange={setInstalledDate} />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            หมายเหตุ / จุดติดตั้ง
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="เช่น หน้าบ้านหลัก, มิเตอร์สวนหลังบ้าน"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
      </div>
    </Modal>
  );
}
