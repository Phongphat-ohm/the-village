import { createPortal } from "react-dom";
import { Keyboard, X } from "lucide-react";

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}> = [
  {
    title: "แก้ไขและประวัติการทำงาน",
    items: [
      { keys: ["Ctrl", "Z"], label: "ย้อนกลับ (Undo)" },
      { keys: ["Ctrl", "Y"], label: "ทำซ้ำ (Redo) หรือ Ctrl + Shift + Z" },
      { keys: ["Ctrl", "S"], label: "บันทึกแม่แบบปัจจุบัน" },
      { keys: ["Ctrl", "P"], label: "เปิดพรีวิวและสั่งพิมพ์ PDF A4" },
    ],
  },
  {
    title: "จัดการคอมโพเนนต์ / บล็อก",
    items: [
      { keys: ["↑", "↓"], label: "เลือกบล็อกก่อนหน้า / ถัดไป" },
      { keys: ["Alt", "↑ / ↓"], label: "เลื่อนลำดับบล็อกขึ้น / ลง" },
      { keys: ["Ctrl", "D"], label: "ทำซ้ำบล็อกที่เลือก (Duplicate)" },
      { keys: ["Delete"], label: "ลบบล็อกที่เลือก (หรือ Backspace)" },
      { keys: ["Esc"], label: "ยกเลิกการเลือกบล็อก / ยกเลิกการลาก" },
    ],
  },
  {
    title: "การซูมและมุมมอง",
    items: [
      { keys: ["Ctrl", "+"], label: "ซูมเข้า (+10%)" },
      { keys: ["Ctrl", "-"], label: "ซูมออก (-10%)" },
      { keys: ["Ctrl", "0"], label: "รีเซ็ตขนาดซูม 100%" },
      { keys: ["Ctrl", "Scroll"], label: "ซูมเข้า-ออกด้วยล้อเมาส์" },
      { keys: ["V"], label: "สลับมุมมอง 1 ใบ ↔ พรีวิวแผ่น A4" },
      { keys: ["F1", "?"], label: "เปิด / ปิดหน้าต่างคู่มือคีย์ลัดนี้" },
    ],
  },
];

export function DesignerShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white">
              <Keyboard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                คู่มือคีย์ลัดสตูดิโอออกแบบ (Keyboard Shortcuts)
              </h3>
              <p className="text-xs text-slate-500">
                ใช้งานได้ทั้งในหน้าออกแบบป้ายราคาสินค้าและบัตรคูปองส่วนลด
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto p-5 space-y-5">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wide text-blue-700">
                {group.title}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2"
                  >
                    <span className="text-xs font-medium text-slate-700">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-mono-num text-[11px] font-bold text-slate-800 shadow-2xs"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800"
          >
            ปิด (Esc)
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
