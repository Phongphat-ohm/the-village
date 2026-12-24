import { useCallback } from "react";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { buildWaterReceiptPdfBytes } from "../../lib/pdfWaterReceipt";
import type { PublicBranding, WaterBillDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  bill: WaterBillDto | null;
  branding: PublicBranding | null;
}

export function WaterReceiptModal({ open, onClose, bill, branding }: Props) {
  const generateBytes = useCallback(async () => {
    if (!bill) throw new Error("ไม่พบข้อมูลบิลค่าน้ำประปา");
    return buildWaterReceiptPdfBytes(bill, branding);
  }, [bill, branding]);

  const isPaid = bill?.status === "paid";
  const isVoided = bill?.status === "voided";

  return (
    <PdfDocumentModal
      open={open && Boolean(bill)}
      onClose={onClose}
      title={
        bill
          ? `${isPaid ? "ใบเสร็จรับเงินค่าน้ำ" : isVoided ? "ใบแจ้งหนี้/ใบเสร็จ (ยกเลิก)" : "ใบแจ้งหนี้ค่าน้ำ"} (A5 แนวนอน) — ${bill.bill_no}`
          : "ตัวอย่างเอกสาร A5"
      }
      subtitle="แสดงตารางคำนวณรายขั้นบันได ค่ารักษามิเตอร์ ตัวอักษรไทย QR Code และตราประทับยาง • กด Ctrl+P หรือ Ctrl+S"
      filename={bill ? `${bill.bill_no}.pdf` : "water_receipt.pdf"}
      generateBytes={generateBytes}
      celebrateStamp={isPaid}
      stampLabelTh="ชำระเงินแล้ว"
      stampLabelEn="PAID"
      stampColor="emerald"
    />
  );
}
