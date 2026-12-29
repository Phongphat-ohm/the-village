import { useEffect, useState, type FormEvent } from "react";
import { CurrencyInput, satangToBahtInput } from "../CurrencyInput";
import { Modal } from "../Modal";
import { fundApi, parseBahtToSatang } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundEntityDto } from "../../types/fund";

interface FundFormModalProps {
  open: boolean;
  editing: FundEntityDto | null;
  onClose: () => void;
  onSaved: () => void;
}

export function FundFormModal({ open, editing, onClose, onSaved }: FundFormModalProps) {
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [fiscalMonth, setFiscalMonth] = useState("1");
  const [fiscalDay, setFiscalDay] = useState("1");
  const [entryFeeBaht, setEntryFeeBaht] = useState("0");
  const [reserveType, setReserveType] = useState<"none" | "percent_of_deposits" | "fixed_amount">(
    "percent_of_deposits"
  );
  const [reserveValue, setReserveValue] = useState("20");
  const [thresholdBaht, setThresholdBaht] = useState("10000");
  const [nplDays, setNplDays] = useState("90");

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setCode(editing.code);
      setName(editing.name);
      setDescription(editing.description);
      setFiscalMonth(String(editing.fiscal_start_month));
      setFiscalDay(String(editing.fiscal_start_day));
      setEntryFeeBaht(satangToBahtInput(editing.entry_fee_satang));
      setReserveType(editing.reserve_policy_type);
      setReserveValue(
        editing.reserve_policy_type === "percent_of_deposits"
          ? String(editing.reserve_policy_value / 100)
          : satangToBahtInput(editing.reserve_policy_value)
      );
      setThresholdBaht(satangToBahtInput(editing.withdrawal_approval_threshold_satang));
      setNplDays(String(editing.npl_days_threshold));
    } else {
      setCode("");
      setName("");
      setDescription("");
      setFiscalMonth("1");
      setFiscalDay("1");
      setEntryFeeBaht("0");
      setReserveType("percent_of_deposits");
      setReserveValue("20");
      setThresholdBaht("10000");
      setNplDays("90");
    }
  }, [open, editing]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const entryFeeSatang = parseBahtToSatang(entryFeeBaht);
    const thresholdSatang = parseBahtToSatang(thresholdBaht);
    const resVal =
      reserveType === "none"
        ? 0
        : reserveType === "percent_of_deposits"
          ? Math.round(Number(reserveValue) * 100)
          : parseBahtToSatang(reserveValue);

    if (Number.isNaN(entryFeeSatang) || Number.isNaN(thresholdSatang) || Number.isNaN(resVal)) {
      swal.toastError("กรุณากรอกจำนวนเงินให้ถูกต้อง (ทศนิยมไม่เกิน 2 ตำแหน่ง)");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        code,
        name,
        description,
        fiscal_start_month: Number(fiscalMonth),
        fiscal_start_day: Number(fiscalDay),
        entry_fee_satang: entryFeeSatang,
        reserve_policy_type: reserveType,
        reserve_policy_value: resVal,
        withdrawal_approval_threshold_satang: thresholdSatang,
        npl_days_threshold: Number(nplDays),
      };
      if (editing) {
        await fundApi.updateFund(editing.id, payload);
        swal.toastSuccess("อัปเดตข้อมูลกองทุนเรียบร้อยแล้ว");
      } else {
        await fundApi.createFund(payload);
        swal.toastSuccess("สร้างกองทุนใหม่และบัญชีเงินสดเริ่มต้นเรียบร้อยแล้ว");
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
      title={editing ? "แก้ไขข้อมูลกองทุนชุมชน" : "สร้างกองทุนชุมชนใหม่"}
      subtitle="กำหนดรอบปีบัญชี นโยบายเงินสำรองสภาพคล่อง และเพดานอนุมัติ Maker-Checker"
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสกองทุน *</label>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="เช่น F01"
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อกองทุน *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น กลุ่มออมทรัพย์เพื่อการพัฒนาชุมชน"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">รายละเอียด/ข้อบังคับย่อ</label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">เดือนเริ่มรอบบัญชี</label>
            <select
              value={fiscalMonth}
              onChange={(e) => setFiscalMonth(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="1">มกราคม (ปีปฏิทิน)</option>
              <option value="10">ตุลาคม (ปีงบประมาณ)</option>
              <option value="4">เมษายน</option>
              <option value="7">กรกฎาคม</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">วันเริ่มรอบบัญชี</label>
            <input
              type="number"
              min={1}
              max={31}
              value={fiscalDay}
              onChange={(e) => setFiscalDay(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ค่าธรรมเนียมแรกเข้า (บาท)</label>
            <CurrencyInput
              value={entryFeeBaht}
              onValueChange={setEntryFeeBaht}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">นโยบายเงินสำรองขั้นต่ำ</label>
            <select
              value={reserveType}
              onChange={(e) =>
                setReserveType(e.target.value as "none" | "percent_of_deposits" | "fixed_amount")
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="percent_of_deposits">คิดเป็น % ของยอดเงินฝากรวม</option>
              <option value="fixed_amount">จำนวนเงินขั้นต่ำคงที่ (บาท)</option>
              <option value="none">ไม่บังคับเงินสำรองขั้นต่ำ</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {reserveType === "percent_of_deposits" ? "สัดส่วนเงินสำรอง (%)" : "จำนวนเงินสำรอง (บาท)"}
            </label>
            {reserveType === "fixed_amount" ? (
              <CurrencyInput
                value={reserveValue}
                onValueChange={setReserveValue}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            ) : (
              <input
                disabled={reserveType === "none"}
                value={reserveValue}
                onChange={(e) => setReserveValue(e.target.value)}
                className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-right disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
              />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              เพดานถอนเงินที่ต้องอนุมัติ Maker-Checker (บาท)
            </label>
            <CurrencyInput
              value={thresholdBaht}
              onValueChange={setThresholdBaht}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              เกณฑ์จัดชั้นผิดนัดชำระ / NPL (วันค้างชำระ)
            </label>
            <input
              type="number"
              min={1}
              value={nplDays}
              onChange={(e) => setNplDays(e.target.value)}
              className="font-mono-num w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-right focus:border-blue-600 focus:outline-none"
            />
          </div>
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
            {saving ? "กำลังบันทึก..." : editing ? "บันทึกการแก้ไข" : "สร้างกองทุน"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
