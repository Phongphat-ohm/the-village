import { useEffect, useMemo, useState } from "react";
import type { HouseholdDto, ResidentDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Autocomplete } from "../Autocomplete";
import { Spinner } from "../Loading";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";

interface ResidentFormModalProps {
  open: boolean;
  editing: ResidentDto | null;
  households: HouseholdDto[];
  onClose: () => void;
  onSaved: () => void;
}

const VULNERABILITY_OPTIONS = [
  { key: "elderly", label: "ผู้สูงอายุที่ต้องดูแลพิเศษ" },
  { key: "disabled", label: "ผู้พิการ" },
  { key: "bedridden", label: "ผู้ป่วยติดเตียง" },
  { key: "low_income", label: "ผู้มีรายได้น้อย / บัตรสวัสดิการ" },
] as const;

export function ResidentFormModal({
  open,
  editing,
  households,
  onClose,
  onSaved,
}: ResidentFormModalProps) {
  const [householdId, setHouseholdId] = useState<number | null>(null);
  const [titleName, setTitleName] = useState("นาย");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [editingNid, setEditingNid] = useState(false);
  const [gender, setGender] = useState<"male" | "female" | "other">("male");
  const [birthDate, setBirthDate] = useState("");
  const [relation, setRelation] = useState<
    "head" | "spouse" | "child" | "parent" | "relative" | "other"
  >("relative");
  const [phone, setPhone] = useState("");
  const [occupation, setOccupation] = useState("");
  const [movedInDate, setMovedInDate] = useState(todayIsoDate());
  const [flags, setFlags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const householdOptions = useMemo(
    () =>
      households
        .filter((h) => h.is_active || h.id === editing?.household_id)
        .map((h) => ({
          value: h.id,
          label: `บ้านเลขที่ ${h.house_no}`,
          sublabel: `${h.household_code} • ${h.zone_name}${h.head_full_name ? ` • เจ้าบ้าน: ${h.head_full_name}` : ""}`,
          keywords: `${h.house_no} ${h.household_code} ${h.zone_name} ${h.head_full_name ?? ""}`,
        })),
    [households, editing?.household_id]
  );

  useEffect(() => {
    if (!open) return;
    setHouseholdId(editing?.household_id ?? (householdOptions[0]?.value ?? null));
    setTitleName(editing?.title_name ?? "นาย");
    setFirstName(editing?.first_name ?? "");
    setLastName(editing?.last_name ?? "");
    if (editing) {
      setNationalId(editing.national_id_masked ? "" : editing.has_national_id ? editing.national_id_display : "");
      setEditingNid(!editing.national_id_masked);
    } else {
      setNationalId("");
      setEditingNid(true);
    }
    setGender(editing?.gender ?? "male");
    setBirthDate(editing?.birth_date ?? "");
    setRelation(editing?.relation_to_head ?? "relative");
    setPhone(editing?.phone ?? "");
    setOccupation(editing?.occupation ?? "");
    setMovedInDate(editing?.moved_in_date ?? todayIsoDate());
    setFlags(editing?.vulnerability_flags ?? []);
    setNote(editing?.note ?? "");
  }, [open, editing, householdOptions]);

  function toggleFlag(key: string) {
    setFlags((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  async function handleSave() {
    if (saving) return;
    if (!householdId) {
      swal.toastError("กรุณาเลือกบ้านเลขที่");
      return;
    }
    if (!firstName.trim() || !lastName.trim()) {
      swal.toastError("กรุณาระบุชื่อและนามสกุล");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        household_id: householdId,
        title_name: titleName,
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        national_id: editingNid ? nationalId.trim() || undefined : undefined,
        update_national_id: editingNid,
        gender,
        birth_date: birthDate || undefined,
        relation_to_head: relation,
        phone: phone.trim(),
        occupation: occupation.trim(),
        vulnerability_flags: flags,
        moved_in_date: movedInDate || undefined,
        note: note.trim(),
      };
      if (editing) {
        await api.updateResident(editing.id, payload);
        swal.toastSuccess("อัปเดตข้อมูลประชากรเรียบร้อยแล้ว");
      } else {
        await api.createResident(payload);
        swal.toastSuccess("ลงทะเบียนประชากรใหม่เรียบร้อยแล้ว");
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
      title={editing ? `แก้ไขข้อมูลลูกบ้าน (${editing.resident_code})` : "เพิ่มข้อมูลลูกบ้านใหม่"}
      subtitle={
        editing
          ? `บ้านเลขที่ ${editing.house_no} (หากต้องการย้ายบ้านเลขที่ให้ใช้ปุ่ม 'ย้าย/สถานะ')`
          : "ระบบจะสร้างรหัสลูกบ้าน (RES-XXXXXX) และบันทึกประวัติย้ายเข้าให้อัตโนมัติ"
      }
      maxWidth="2xl"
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
            <span>{editing ? "บันทึกการแก้ไข" : "บันทึกข้อมูลลูกบ้าน"}</span>
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
        <div className="sm:col-span-4">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            บ้านเลขที่ / ครัวเรือน <span className="text-red-600">*</span>
          </label>
          <Autocomplete
            options={householdOptions}
            value={householdId}
            onChange={(val) => setHouseholdId(val ? Number(val) : null)}
            disabled={!!editing}
            clearable={false}
            placeholder="เลือกบ้านเลขที่..."
            ariaLabel="เลือกบ้านเลขที่"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ความสัมพันธ์ในครัวเรือน
          </label>
          <select
            value={relation}
            onChange={(e) =>
              setRelation(
                e.target.value as "head" | "spouse" | "child" | "parent" | "relative" | "other"
              )
            }
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="head">เจ้าบ้าน</option>
            <option value="spouse">คู่สมรส</option>
            <option value="child">บุตร</option>
            <option value="parent">บิดา / มารดา</option>
            <option value="relative">ญาติ</option>
            <option value="other">ผู้อาศัย</option>
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            คำนำหน้าชื่อ <span className="text-red-600">*</span>
          </label>
          <select
            value={titleName}
            onChange={(e) => setTitleName(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="นาย">นาย</option>
            <option value="นาง">นาง</option>
            <option value="นางสาว">นางสาว</option>
            <option value="เด็กชาย">เด็กชาย</option>
            <option value="เด็กหญิง">เด็กหญิง</option>
            <option value="พระ">พระ</option>
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            ชื่อ <span className="text-red-600">*</span>
          </label>
          <input
            type="text"
            required
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="ชื่อจริง"
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            นามสกุล <span className="text-red-600">*</span>
          </label>
          <input
            type="text"
            required
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="นามสกุล"
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-3">
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              เลขประจำตัวประชาชน 13 หลัก (ไม่บังคับ)
            </label>
            {editing && editing.national_id_masked && !editingNid && (
              <button
                type="button"
                onClick={() => setEditingNid(true)}
                className="text-[11px] font-semibold text-blue-700 hover:underline"
              >
                เปลี่ยนเลขบัตรใหม่
              </button>
            )}
          </div>
          {editingNid ? (
            <input
              type="text"
              value={nationalId}
              onChange={(e) => setNationalId(e.target.value)}
              placeholder="กรอกตัวเลข 13 หลัก (ตรวจ Checksum อัตโนมัติ)"
              className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          ) : (
            <div className="font-mono-num flex h-10 items-center rounded-xl border border-slate-200 bg-slate-100 px-3 text-sm text-slate-600">
              {editing?.national_id_display} (ปิดบังตาม PDPA)
            </div>
          )}
        </div>

        <div className="sm:col-span-1">
          <label className="mb-1 block text-xs font-semibold text-slate-700">เพศ</label>
          <select
            value={gender}
            onChange={(e) => setGender(e.target.value as "male" | "female" | "other")}
            className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="male">ชาย</option>
            <option value="female">หญิง</option>
            <option value="other">อื่น ๆ</option>
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">วันเกิด (พ.ศ.)</label>
          <ThaiDateInput value={birthDate} onChange={setBirthDate} placeholder="เลือกวันเกิด" />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">เบอร์โทรศัพท์</label>
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="08x-xxx-xxxx"
            className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">อาชีพ</label>
          <input
            type="text"
            value={occupation}
            onChange={(e) => setOccupation(e.target.value)}
            placeholder="เช่น เกษตรกร, ค้าขาย, นักเรียน"
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        {!editing && (
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่ย้ายเข้า</label>
            <ThaiDateInput
              value={movedInDate}
              onChange={setMovedInDate}
              clearable={false}
            />
          </div>
        )}

        <div className="sm:col-span-6">
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">
            สถานะกลุ่มเปราะบาง / สวัสดิการ (เลือกได้หลายข้อ)
          </label>
          <div className="flex flex-wrap gap-2">
            {VULNERABILITY_OPTIONS.map((opt) => {
              const checked = flags.includes(opt.key);
              return (
                <label
                  key={opt.key}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                    checked
                      ? "border-blue-500 bg-blue-50 text-blue-900"
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleFlag(opt.key)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="sm:col-span-6">
          <label className="mb-1 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="บันทึกเพิ่มเติม..."
            className="w-full rounded-xl border border-slate-300 p-2.5 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
