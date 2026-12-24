import { useEffect, useMemo, useState } from "react";
import type { HouseholdDto, ResidentDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Autocomplete } from "../Autocomplete";
import { Spinner } from "../Loading";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";

interface ResidentMoveModalProps {
  resident: ResidentDto | null;
  households: HouseholdDto[];
  onClose: () => void;
  onSaved: () => void;
}

type MoveType = "transfer_house" | "change_head" | "move_out" | "deceased" | "move_in";

export function ResidentMoveModal({
  resident,
  households,
  onClose,
  onSaved,
}: ResidentMoveModalProps) {
  const [movementType, setMovementType] = useState<MoveType>("transfer_house");
  const [toHouseholdId, setToHouseholdId] = useState<number | null>(null);
  const [effectiveDate, setEffectiveDate] = useState(todayIsoDate());
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const householdOptions = useMemo(
    () =>
      households
        .filter((h) => h.is_active && h.id !== resident?.household_id)
        .map((h) => ({
          value: h.id,
          label: `บ้านเลขที่ ${h.house_no}`,
          sublabel: `${h.household_code} • ${h.zone_name}`,
          keywords: `${h.house_no} ${h.household_code} ${h.zone_name}`,
        })),
    [households, resident?.household_id]
  );

  useEffect(() => {
    if (!resident) return;
    setMovementType(resident.status === "active" ? "transfer_house" : "move_in");
    setToHouseholdId(null);
    setEffectiveDate(todayIsoDate());
    setReason("");
  }, [resident]);

  async function handleSave() {
    if (!resident || saving) return;
    if (movementType === "transfer_house" && !toHouseholdId) {
      swal.toastError("กรุณาเลือกบ้านเลขที่ปลายทาง");
      return;
    }
    if (!reason.trim()) {
      swal.toastError("กรุณาระบุเหตุผลในการบันทึกความเคลื่อนไหว");
      return;
    }
    setSaving(true);
    try {
      await api.recordResidentMovement({
        resident_id: resident.id,
        movement_type: movementType,
        to_household_id:
          movementType === "transfer_house" || movementType === "move_in"
            ? toHouseholdId
            : null,
        effective_date: effectiveDate,
        reason: reason.trim(),
      });
      swal.toastSuccess("บันทึกประวัติความเคลื่อนไหวเรียบร้อยแล้ว");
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
      open={resident !== null}
      onClose={onClose}
      title={resident ? `บันทึกย้ายเข้า-ออก / สถานะ — ${resident.full_name}` : ""}
      subtitle={
        resident
          ? `ปัจจุบัน: บ้านเลขที่ ${resident.house_no} (${resident.resident_code}) • บันทึกลงประวัติแบบถาวร (Append-Only)`
          : undefined
      }
      maxWidth="md"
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
            className={`inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-60 ${
              movementType === "deceased" || movementType === "move_out"
                ? "bg-red-600 hover:bg-red-700"
                : "bg-blue-700 hover:bg-blue-800"
            }`}
          >
            {saving && <Spinner className="h-3.5 w-3.5" />}
            <span>ยืนยันการบันทึก</span>
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ประเภทความเคลื่อนไหว
          </label>
          <select
            value={movementType}
            onChange={(e) => setMovementType(e.target.value as MoveType)}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="transfer_house">ย้ายบ้านเลขที่ภายในหมู่บ้าน</option>
            <option value="change_head">แต่งตั้งเป็นเจ้าบ้านของบ้านเลขที่ปัจจุบัน</option>
            <option value="move_out">แจ้งย้ายออกจากหมู่บ้าน</option>
            <option value="deceased">แจ้งเสียชีวิต</option>
            <option value="move_in">ย้ายกลับเข้ามาอาศัยใหม่ (เปิดสถานะปกติ)</option>
          </select>
        </div>

        {(movementType === "transfer_house" || movementType === "move_in") && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              บ้านเลขที่ปลายทาง {movementType === "transfer_house" && <span className="text-red-600">*</span>}
            </label>
            <Autocomplete
              options={householdOptions}
              value={toHouseholdId}
              onChange={(val) => setToHouseholdId(val ? Number(val) : null)}
              placeholder={
                movementType === "move_in"
                  ? "เว้นว่างเพื่อใช้บ้านเลขที่เดิม หรือเลือกบ้านใหม่..."
                  : "เลือกบ้านเลขที่ปลายทาง..."
              }
              ariaLabel="เลือกบ้านเลขที่ปลายทาง"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            วันที่มีผล (พ.ศ.) <span className="text-red-600">*</span>
          </label>
          <ThaiDateInput value={effectiveDate} onChange={setEffectiveDate} clearable={false} />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เหตุผล / รายละเอียด <span className="text-red-600">*</span>
          </label>
          <textarea
            rows={3}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="เช่น แต่งงานแยกครอบครัว, ย้ายไปทำงานต่างจังหวัด, เปลี่ยนเจ้าบ้านตามคำร้อง..."
            className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
