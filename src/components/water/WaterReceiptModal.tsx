import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Stamp } from "lucide-react";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { api } from "../../lib/api";
import {
  buildWaterPaidStampOnlyPdfBytes,
  buildWaterReceiptPdfBytes,
} from "../../lib/pdfWaterReceipt";
import type { PublicBranding, WaterBillDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  bill: WaterBillDto | null;
  branding: PublicBranding | null;
}

const STAMP_OFFSET_KEY = "the_village_water_stamp_offset_v1";

interface StampOffset {
  xMm: number;
  yMm: number;
  includeReceiver: boolean;
}

function loadSavedOffset(): StampOffset {
  try {
    const raw = localStorage.getItem(STAMP_OFFSET_KEY);
    if (!raw) return { xMm: 0, yMm: 0, includeReceiver: true };
    const parsed = JSON.parse(raw) as Partial<StampOffset>;
    return {
      xMm: typeof parsed.xMm === "number" && Number.isFinite(parsed.xMm) ? parsed.xMm : 0,
      yMm: typeof parsed.yMm === "number" && Number.isFinite(parsed.yMm) ? parsed.yMm : 0,
      includeReceiver: parsed.includeReceiver !== false,
    };
  } catch {
    return { xMm: 0, yMm: 0, includeReceiver: true };
  }
}

export function WaterReceiptModal({ open, onClose, bill, branding }: Props) {
  const isPaid = bill?.status === "paid";
  const isVoided = bill?.status === "voided";

  const [mode, setMode] = useState<"full" | "stamp_only">("full");
  const [offset, setOffset] = useState<StampOffset>(() => loadSavedOffset());

  useEffect(() => {
    if (!open) setMode("full");
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem(STAMP_OFFSET_KEY, JSON.stringify(offset));
    } catch {}
  }, [offset]);

  const effectiveMode = isPaid ? mode : "full";

  const generateBytes = useCallback(async () => {
    if (!bill) throw new Error("ไม่พบข้อมูลบิลค่าน้ำประปา");
    if (effectiveMode === "stamp_only") {
      return buildWaterPaidStampOnlyPdfBytes(bill, {
        offsetXMm: offset.xMm,
        offsetYMm: offset.yMm,
        includeReceiverLine: offset.includeReceiver,
      });
    }
    let effectiveBranding = branding;
    if (!effectiveBranding?.promptpay_id?.trim()) {
      try {
        const s = await api.getSettings();
        effectiveBranding = {
          village_name: effectiveBranding?.village_name || s.village_name,
          moo_no: effectiveBranding?.moo_no || s.moo_no,
          subdistrict: effectiveBranding?.subdistrict || s.subdistrict,
          district: effectiveBranding?.district || s.district,
          province: effectiveBranding?.province || s.province,
          promptpay_id: s.promptpay_id ?? "",
          promptpay_account_name:
            effectiveBranding?.promptpay_account_name || s.promptpay_account_name || "",
        };
      } catch {
        // fallback to existing branding if user cannot read settings
      }
    }
    return buildWaterReceiptPdfBytes(bill, effectiveBranding);
  }, [bill, branding, effectiveMode, offset]);

  const toolbarSlot = isPaid ? (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-xl bg-slate-200/80 p-0.5 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => setMode("full")}
          className={`rounded-lg px-2.5 py-1 transition-colors ${
            effectiveMode === "full" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
          }`}
        >
          ใบเสร็จฉบับเต็ม
        </button>
        <button
          type="button"
          onClick={() => setMode("stamp_only")}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors ${
            effectiveMode === "stamp_only"
              ? "bg-emerald-700 text-white shadow-2xs"
              : "text-slate-600"
          }`}
        >
          <Stamp className="h-3 w-3" />
          <span>พิมพ์เฉพาะตราประทับ</span>
        </button>
      </div>

      {effectiveMode === "stamp_only" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] text-emerald-900">
          <label className="inline-flex items-center gap-1 font-semibold">
            <span>X (มม.):</span>
            <input
              type="number"
              step={0.5}
              min={-40}
              max={40}
              value={offset.xMm}
              onChange={(e) => setOffset((p) => ({ ...p, xMm: Number(e.target.value) || 0 }))}
              className="font-mono-num h-6 w-14 rounded-md border border-emerald-300 bg-white px-1.5 text-center text-[11px] focus:border-emerald-600 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1 font-semibold">
            <span>Y (มม.):</span>
            <input
              type="number"
              step={0.5}
              min={-40}
              max={40}
              value={offset.yMm}
              onChange={(e) => setOffset((p) => ({ ...p, yMm: Number(e.target.value) || 0 }))}
              className="font-mono-num h-6 w-14 rounded-md border border-emerald-300 bg-white px-1.5 text-center text-[11px] focus:border-emerald-600 focus:outline-none"
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1 font-medium">
            <input
              type="checkbox"
              checked={offset.includeReceiver}
              onChange={(e) => setOffset((p) => ({ ...p, includeReceiver: e.target.checked }))}
              className="h-3.5 w-3.5 rounded accent-emerald-700"
            />
            <span>ชื่อผู้รับ</span>
          </label>
          <button
            type="button"
            title="รีเซ็ตระยะเป็น 0 มม."
            onClick={() => setOffset((p) => ({ ...p, xMm: 0, yMm: 0 }))}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            <span>รีเซ็ต</span>
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <PdfDocumentModal
      open={open && Boolean(bill)}
      onClose={onClose}
      title={
        bill
          ? effectiveMode === "stamp_only"
            ? `พิมพ์เฉพาะตราประทับ "ชำระแล้ว" (ทับ PromptPay QR) — ${bill.bill_no}`
            : `${isPaid ? "ใบเสร็จรับเงินค่าน้ำ" : isVoided ? "ใบแจ้งหนี้/ใบเสร็จ (ยกเลิก)" : "ใบแจ้งหนี้ค่าน้ำ"} (A5 แนวนอน) — ${bill.bill_no}`
          : "ตัวอย่างเอกสาร A5"
      }
      subtitle={
        effectiveMode === "stamp_only"
          ? "โหมดกระดาษว่าง พิมพ์เฉพาะตราประทับ 'ชำระแล้ว' ทับตำแหน่ง PromptPay QR ของใบแจ้งหนี้ A5 (ปรับ X/Y ได้ทีละ 0.5 มม.)"
          : "แสดงตารางคำนวณรายขั้นบันได ค่ารักษามิเตอร์ ตัวอักษรไทย QR Code และตราประทับยาง • กด Ctrl+P หรือ Ctrl+S"
      }
      filename={
        bill
          ? effectiveMode === "stamp_only"
            ? `${bill.bill_no}_PAID_STAMP.pdf`
            : `${bill.bill_no}.pdf`
          : "water_receipt.pdf"
      }
      generateBytes={generateBytes}
      refreshKey={`${effectiveMode}-${offset.xMm}-${offset.yMm}-${offset.includeReceiver}`}
      celebrateStamp={isPaid && effectiveMode === "full"}
      stampLabelTh="ชำระแล้ว"
      stampLabelEn="PAID"
      stampColor="emerald"
      toolbarSlot={toolbarSlot}
    />
  );
}
