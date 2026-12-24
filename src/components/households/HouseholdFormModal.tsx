import { useEffect, useMemo, useState } from "react";
import type { HouseholdDto, ZoneDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Autocomplete } from "../Autocomplete";
import { Spinner } from "../Loading";
import { Modal } from "../Modal";

interface HouseholdFormModalProps {
  open: boolean;
  editing: HouseholdDto | null;
  zones: ZoneDto[];
  onClose: () => void;
  onSaved: () => void;
}

export function HouseholdFormModal({
  open,
  editing,
  zones,
  onClose,
  onSaved,
}: HouseholdFormModalProps) {
  const [houseNo, setHouseNo] = useState("");
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [houseType, setHouseType] = useState<"owned" | "rented" | "official" | "other">("owned");
  const [addressDetail, setAddressDetail] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const zoneOptions = useMemo(
    () =>
      zones
        .filter((z) => z.is_active || z.id === editing?.zone_id)
        .map((z) => ({
          value: z.id,
          label: z.name,
          sublabel: `รหัส ${z.code}${z.leader_name ? ` • หัวหน้าคุ้ม: ${z.leader_name}` : ""}`,
          keywords: `${z.code} ${z.name} ${z.leader_name}`,
        })),
    [zones, editing?.zone_id]
  );

  useEffect(() => {
    if (!open) return;
    setHouseNo(editing?.house_no ?? "");
    setZoneId(editing?.zone_id ?? (zoneOptions[0]?.value ?? null));
    setHouseType(editing?.house_type ?? "owned");
    setAddressDetail(editing?.address_detail ?? "");
    setPhone(editing?.phone ?? "");
    setNote(editing?.note ?? "");
  }, [open, editing, zoneOptions]);

  async function handleSave() {
    if (saving) return;
    if (!houseNo.trim()) {
      swal.toastError("กรุณาระบุบ้านเลขที่");
      return;
    }
    if (!zoneId) {
      swal.toastError("กรุณาเลือกคุ้ม / โซน");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        house_no: houseNo.trim(),
        zone_id: zoneId,
        house_type: houseType,
        address_detail: addressDetail.trim(),
        phone: phone.trim(),
        note: note.trim(),
      };
      if (editing) {
        await api.updateHousehold(editing.id, payload);
        swal.toastSuccess("อัปเดตข้อมูลบ้านเลขที่เรียบร้อยแล้ว");
      } else {
        await api.createHousehold(payload);
        swal.toastSuccess("ลงทะเบียนบ้านเลขที่ใหม่เรียบร้อยแล้ว");
      }
      onSaved();
      onClose();
    } catch (err) {
      swal.alertError("บันทึกไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `แก้ไขบ้านเลขที่ ${editing.house_no}` : "เพิ่มบ้านเลขที่ / ครัวเรือนใหม่"}
      subtitle={
        editing
          ? `รหัสครัวเรือน ${editing.household_code}`
          : "ระบบจะสร้างรหัสครัวเรือน (HH-XXXX) ให้อัตโนมัติเมื่อบันทึก"
      }
      maxWidth="lg"
      onSubmit={handleSave}
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving && <Spinner className="h-3.5 w-3.5" />}
            <span>{editing ? "บันทึกการแก้ไข" : "บันทึกบ้านเลขที่"}</span>
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            บ้านเลขที่ <span className="text-red-600">*</span>
          </label>
          <input
            type="text"
            required
            value={houseNo}
            onChange={(e) => setHouseNo(e.target.value)}
            placeholder="เช่น 45/2 หรือ 108"
            className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            คุ้ม / โซน <span className="text-red-600">*</span>
          </label>
          <Autocomplete
            options={zoneOptions}
            value={zoneId}
            onChange={(val) => setZoneId(val ? Number(val) : null)}
            placeholder="เลือกคุ้ม / โซน..."
            ariaLabel="เลือกคุ้มหรือโซน"
            clearable={false}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ประเภทที่อยู่อาศัย
          </label>
          <select
            value={houseType}
            onChange={(e) =>
              setHouseType(e.target.value as "owned" | "rented" | "official" | "other")
            }
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="owned">บ้านส่วนตัว / เจ้าของบ้าน</option>
            <option value="rented">บ้านเช่า</option>
            <option value="official">บ้านพักราชการ / ส่วนกลาง</option>
            <option value="other">อื่น ๆ</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เบอร์โทรติดต่อบ้าน
          </label>
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="เช่น 081-234-5678"
            className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ซอย / ถนน / จุดสังเกตเพิ่มเติม
          </label>
          <input
            type="text"
            value={addressDetail}
            onChange={(e) => setAddressDetail(e.target.value)}
            placeholder="เช่น ซอยวัดป่า ข้างศาลาประชาคม"
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="บันทึกเพิ่มเติม..."
            className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
