import { Keyboard } from "lucide-react";
import { Modal } from "../../Modal";

interface PosShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string, string]> = [
  ["F1", "คู่มือคีย์ลัด", "เปิด/ปิดหน้าต่างแสดงคีย์ลัดทั้งหมด"],
  ["F2", "โหมดสแกนสินค้า", "โฟกัสช่องสแกนหลักในโหมดยิงบาร์โค้ด/SKU สินค้า"],
  ["F3", "ค้นหาสินค้า", "โฟกัสช่องค้นหาชื่อสินค้าในรายการสินค้า"],
  ["F4", "โหมดสแกนสมาชิก", "สลับช่องสแกนเป็นโหมดยิงรหัสสมาชิก (SHM-xxxx) หรือพิมพ์ชื่อ"],
  ["F6", "ส่วนลดท้ายบิล", "โฟกัสช่องกรอกส่วนลดท้ายบิล (บาท / %)"],
  ["F7", "โหมดสแกนคูปอง", "สลับช่องสแกนเป็นโหมดยิงบาร์โค้ด/กรอกรหัสบัตรส่วนลด"],
  ["F8", "พักบิล / เรียกบิลพัก", "พักตะกร้าปัจจุบันไว้ชั่วคราว หรือเรียกบิลที่พักไว้กลับมาคิดต่อ"],
  ["F9", "รับชำระเงิน", "เปิดหน้าต่างรับชำระเงิน (กด 1 เงินสด, 2 โอน, 3 เงินเชื่อ, Enter ยืนยัน)"],
  ["F10", "โหมดเต็มหน้าจอ POS", "สลับเปิด/ปิดโหมดเต็มหน้าจอ ซ่อนแถบเมนูด้านข้าง (ไม่ชนกับ F11 ของระบบ)"],
  ["↑ / ↓", "เลือกรายการในตะกร้า", "เลื่อนเลือกสินค้าในตะกร้าเพื่อแก้ไขจำนวน"],
  ["+ / -", "เพิ่ม / ลดจำนวน", "เพิ่มหรือลดจำนวนรายการสินค้าที่เลือกในตะกร้า"],
  ["Delete", "ลบรายการในตะกร้า", "ลบรายการสินค้าที่เลือกออกจากตะกร้า"],
  ["Esc", "ล้าง / ปิดหน้าต่าง", "ปิดหน้าต่างที่เปิดอยู่ หรือล้างช่องสแกนและกลับโหมดสินค้า"],
];

export function PosShortcutsModal({ open, onClose }: PosShortcutsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="คีย์ลัดหน้าจอขายสินค้า (POS Keyboard Shortcuts)"
      maxWidth="2xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
        >
          รับทราบ (Esc)
        </button>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">
          <Keyboard className="h-4 w-4 shrink-0" />
          <span>
            สามารถใช้งานร่วมกับเครื่องสแกนบาร์โค้ด USB ได้ทันที — กด <b>F2 / F4 / F7</b> เพื่อเปลี่ยนโหมดช่องสแกนก่อนยิงบาร์โค้ด
          </span>
        </div>
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
          {SHORTCUTS.map(([key, title, desc]) => (
            <div key={key} className="flex items-center gap-3 px-3.5 py-2 text-sm bg-white">
              <kbd className="inline-flex min-w-[64px] justify-center rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono-num text-xs font-bold text-slate-800 shadow-2xs">
                {key}
              </kbd>
              <div className="w-40 shrink-0 font-semibold text-slate-900">{title}</div>
              <div className="text-xs text-slate-500">{desc}</div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
