import { useEffect, useMemo, useState } from "react";
import type { CertificateDto, HouseholdDto, ResidentDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage, todayIsoDate } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Autocomplete } from "../Autocomplete";
import { Spinner } from "../Loading";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";

interface IssueCertificateModalProps {
  open: boolean;
  households: HouseholdDto[];
  residents: ResidentDto[];
  onClose: () => void;
  onIssued: (cert: CertificateDto) => void;
}

export function IssueCertificateModal({
  open,
  households,
  residents,
  onClose,
  onIssued,
}: IssueCertificateModalProps) {
  const [certType, setCertType] = useState<"residency" | "household_record">("residency");
  const [householdId, setHouseholdId] = useState<number | null>(null);
  const [residentId, setResidentId] = useState<number | null>(null);
  const [purpose, setPurpose] = useState("");
  const [issuedDate, setIssuedDate] = useState(todayIsoDate());
  const [saving, setSaving] = useState(false);

  const householdOptions = useMemo(
    () =>
      households
        .filter((h) => h.is_active)
        .map((h) => ({
          value: h.id,
          label: `บ้านเลขที่ ${h.house_no}`,
          sublabel: `${h.household_code} • ${h.zone_name}`,
          keywords: `${h.house_no} ${h.household_code} ${h.zone_name}`,
        })),
    [households]
  );

  const residentOptions = useMemo(
    () =>
      residents
        .filter((r) => r.status === "active" && (householdId === null || r.household_id === householdId))
        .map((r) => ({
          value: r.id,
          label: r.full_name,
          sublabel: `บ้านเลขที่ ${r.house_no} • ${r.resident_code}`,
          keywords: `${r.full_name} ${r.house_no} ${r.resident_code}`,
        })),
    [residents, householdId]
  );

  useEffect(() => {
    if (!open) return;
    setCertType("residency");
    setHouseholdId(householdOptions[0]?.value ?? null);
    setResidentId(null);
    setPurpose("");
    setIssuedDate(todayIsoDate());
  }, [open, householdOptions]);

  async function handleSave() {
    if (saving) return;
    if (!householdId) {
      swal.toastError("กรุณาเลือกบ้านเลขที่");
      return;
    }
    if (certType === "residency" && !residentId) {
      swal.toastError("กรุณาเลือกลูกบ้านสำหรับหนังสือรับรองการอยู่อาศัย");
      return;
    }
    if (!purpose.trim()) {
      swal.toastError("กรุณาระบุวัตถุประสงค์การขอหนังสือรับรอง");
      return;
    }
    setSaving(true);
    try {
      const cert = await api.issueCertificate({
        cert_type: certType,
        household_id: householdId,
        resident_id: certType === "residency" ? residentId : null,
        purpose: purpose.trim(),
        issued_date: issuedDate,
      });
      swal.toastSuccess(`ออกหนังสือรับรองเลขที่ ${cert.cert_no} เรียบร้อยแล้ว`);
      onIssued(cert);
      onClose();
    } catch (err) {
      swal.alertError("ออกหนังสือรับรองไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ออกหนังสือรับรองลูกบ้าน / ครัวเรือน"
      subtitle="ระบบจะออกเลขที่เอกสารอัตโนมัติและบันทึกชื่อผู้ลงนาม ณ วันที่ออกเอกสาร"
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
            <span>ออกหนังสือรับรองและดู PDF</span>
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ประเภทเอกสาร
            </label>
            <select
              value={certType}
              onChange={(e) => setCertType(e.target.value as "residency" | "household_record")}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="residency">หนังสือรับรองการอยู่อาศัย (รายบุคคล)</option>
              <option value="household_record">หนังสือรับรองทะเบียนครัวเรือน (รายบ้าน)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              วันที่ออกเอกสาร (พ.ศ.)
            </label>
            <ThaiDateInput value={issuedDate} onChange={setIssuedDate} clearable={false} />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            บ้านเลขที่ <span className="text-red-600">*</span>
          </label>
          <Autocomplete
            options={householdOptions}
            value={householdId}
            onChange={(val) => {
              setHouseholdId(val ? Number(val) : null);
              setResidentId(null);
            }}
            clearable={false}
            placeholder="เลือกบ้านเลขที่..."
            ariaLabel="เลือกบ้านเลขที่"
          />
        </div>

        {certType === "residency" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ชื่อลูกบ้านผู้ขอรับรอง <span className="text-red-600">*</span>
            </label>
            <Autocomplete
              options={residentOptions}
              value={residentId}
              onChange={(val) => setResidentId(val ? Number(val) : null)}
              placeholder="เลือกลูกบ้านในบ้านเลขที่นี้..."
              ariaLabel="เลือกลูกบ้าน"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            วัตถุประสงค์การขอหนังสือรับรอง <span className="text-red-600">*</span>
          </label>
          <textarea
            rows={3}
            required
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="เช่น เพื่อใช้ประกอบการยื่นขอสินเชื่อ, เพื่อยืนยันที่อยู่อาศัยกับหน่วยงานราชการ..."
            className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
