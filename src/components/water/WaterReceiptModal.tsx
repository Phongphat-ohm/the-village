import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { Modal } from "../Modal";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { buildWaterReceiptPdfBytes } from "../../lib/pdfWaterReceipt";
import { swal } from "../../lib/swal";
import { isTauriRuntime } from "../../lib/transport/runtime";
import type { PublicBranding, WaterBillDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  bill: WaterBillDto | null;
  branding: PublicBranding | null;
}

export function WaterReceiptModal({ open, onClose, bill, branding }: Props) {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open || !bill) return;
    let active = true;
    let createdUrl: string | null = null;

    async function render() {
      setGenerating(true);
      try {
        const bytes = await buildWaterReceiptPdfBytes(bill!, branding);
        if (!active) return;
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(blob);
        setPdfBytes(bytes);
        setPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      } catch (err) {
        if (active) await swal.alertError("สร้างใบเสร็จ A5 ไม่สำเร็จ", extractErrorMessage(err));
      } finally {
        if (active) setGenerating(false);
      }
    }

    void render();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, bill, branding]);

  async function handleSave() {
    if (!pdfBytes || !bill) return;
    const filename = `${bill.bill_no}.pdf`;
    try {
      if (isTauriRuntime()) {
        const saved = await api.saveExportFile(filename, pdfBytes);
        await swal.toastSuccess("บันทึกไฟล์ PDF เรียบร้อยแล้ว");
        await api.openFileInOs(saved);
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }));
        a.download = filename;
        a.click();
      }
    } catch (err) {
      await swal.alertError("บันทึกไฟล์ไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        bill
          ? `${bill.status === "paid" ? "ใบเสร็จรับเงินค่าน้ำ" : "ใบแจ้งหนี้ค่าน้ำ"} (A5 แนวนอน) — ${bill.bill_no}`
          : "ตัวอย่างเอกสาร A5"
      }
      subtitle="แสดงตารางคำนวณรายขั้นบันได ค่ารักษามิเตอร์ ตัวอักษรไทย QR Code และตราประทับยาง"
      maxWidth="4xl"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={!pdfBytes || generating}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4" /> บันทึก PDF
          </button>
          <button
            type="button"
            onClick={() => {
              const frame = document.getElementById("water-receipt-a5-frame") as HTMLIFrameElement | null;
              frame?.contentWindow?.print();
            }}
            disabled={!pdfUrl || generating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Printer className="h-4 w-4" /> พิมพ์ A5 แนวนอน
          </button>
        </div>
      }
    >
      <div className="h-[66vh] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        {generating ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            กำลังสร้างเอกสาร A5 แนวนอน...
          </div>
        ) : pdfUrl ? (
          <iframe
            id="water-receipt-a5-frame"
            src={pdfUrl}
            title="A5 Water Receipt Preview"
            className="h-full w-full"
          />
        ) : null}
      </div>
    </Modal>
  );
}
