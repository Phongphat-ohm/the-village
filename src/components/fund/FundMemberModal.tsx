import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Autocomplete } from "../Autocomplete";
import { Modal } from "../Modal";
import { ThaiDateInput } from "../ThaiDateInput";
import { todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi, newIdempotencyKey } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundEntityDto,
  FundResidentCandidateDto,
} from "../../types/fund";

interface FundMemberModalProps {
  open: boolean;
  fund: FundEntityDto | null;
  cashAccounts: FundCashAccountDto[];
  candidates: FundResidentCandidateDto[];
  onClose: () => void;
  onSaved: () => void;
}

export function FundMemberModal({
  open,
  fund,
  cashAccounts,
  candidates,
  onClose,
  onSaved,
}: FundMemberModalProps) {
  const [saving, setSaving] = useState(false);
  const [residentId, setResidentId] = useState<number | null>(null);
  const [joinedDate, setJoinedDate] = useState(todayIsoDate());
  const [cashAccountId, setCashAccountId] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setResidentId(null);
    setJoinedDate(todayIsoDate());
    setCashAccountId(cashAccounts[0] ? String(cashAccounts[0].id) : "");
    setNote("");
  }, [open, cashAccounts]);

  const options = useMemo(
    () =>
      candidates.map((c) => ({
        value: c.resident_id,
        label: `${c.full_name} (${c.resident_code})`,
        sublabel: `บ้านเลขที่ ${c.house_no} • ${c.national_id_masked || "-"}`,
        keywords: `${c.resident_code} ${c.full_name} ${c.house_no} ${c.phone}`,
      })),
    [candidates]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !fund) return;
    if (!residentId) {
      swal.toastError("กรุณาเลือกลูกบ้านจากทะเบียนประชากร");
      return;
    }

    setSaving(true);
    try {
      const hasFee = fund.entry_fee_satang > 0;
      const memberNo = await fundApi.enrollMember({
        fund_id: fund.id,
        resident_id: residentId,
        joined_date: joinedDate,
        cash_account_id: hasFee ? Number(cashAccountId) : null,
        note,
        idempotency_key: hasFee ? newIdempotencyKey("FEE") : undefined,
      });
      swal.toastSuccess(`รับสมัครสมาชิกเรียบร้อยแล้ว (รหัส ${memberNo})`);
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
      title="รับสมัครสมาชิกกองทุนใหม่"
      subtitle="บังคับเลือกจากลูกบ้านในทะเบียนประชากร (residents) และใช้การเข้ารหัส PDPA ร่วมกัน"
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            เลือกลูกบ้าน (ที่ยังไม่เป็นสมาชิกกองทุนนี้) *
          </label>
          <Autocomplete
            options={options}
            value={residentId}
            onChange={(val) => setResidentId(val ? Number(val) : null)}
            placeholder="พิมพ์ชื่อ, รหัสลูกบ้าน หรือบ้านเลขที่..."
            emptyText="ไม่พบลูกบ้านที่พร้อมสมัครเข้ากองทุนนี้"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              วันที่สมัครสมาชิก *
            </label>
            <ThaiDateInput value={joinedDate} onChange={setJoinedDate} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ค่าธรรมเนียมแรกเข้า (บาท)
            </label>
            <div className="font-mono-num rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-right text-sm font-semibold text-slate-800">
              {formatSatang(fund?.entry_fee_satang ?? 0)}
            </div>
          </div>
        </div>

        {(fund?.entry_fee_satang ?? 0) > 0 && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              บัญชีเงินสด/ธนาคารที่รับค่าธรรมเนียม *
            </label>
            <select
              required
              value={cashAccountId}
              onChange={(e) => setCashAccountId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              {cashAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">หมายเหตุ</label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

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
            {saving ? "กำลังบันทึก..." : "ยืนยันรับสมัครสมาชิก"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
