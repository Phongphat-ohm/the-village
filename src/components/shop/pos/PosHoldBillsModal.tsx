import { Clock, Play, Trash2 } from "lucide-react";
import { formatBaht } from "../../../lib/pdfShopReceipt";
import { Modal } from "../../Modal";

export interface HeldBillItem {
  productId: number;
  qty: number;
  discount_type: "none" | "fixed" | "percent";
  discount_value: number;
}

export interface HeldBillRecord {
  id: string;
  label: string;
  createdAt: string;
  memberId: number | null;
  memberName: string | null;
  itemCount: number;
  totalPreview: number;
  items: HeldBillItem[];
  billDiscountType: "none" | "fixed" | "percent";
  billDiscountValue: string;
  couponCode: string;
}

interface PosHoldBillsModalProps {
  open: boolean;
  heldBills: HeldBillRecord[];
  hasCurrentCart: boolean;
  onHoldCurrent: () => void;
  onRestore: (bill: HeldBillRecord) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function PosHoldBillsModal({
  open,
  heldBills,
  hasCurrentCart,
  onHoldCurrent,
  onRestore,
  onDelete,
  onClose,
}: PosHoldBillsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`บิลพักชั่วคราว (${heldBills.length} บิล)`}
      maxWidth="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {hasCurrentCart ? (
            <button
              type="button"
              onClick={onHoldCurrent}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              พักตะกร้าปัจจุบันเก็บไว้
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            ปิด (Esc)
          </button>
        </div>
      }
    >
      <div className="space-y-2.5">
        {heldBills.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            ยังไม่มีบิลที่พักไว้ชั่วคราว
          </div>
        ) : (
          heldBills.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
            >
              <div>
                <div className="font-semibold text-slate-900 text-sm">{b.label}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-num">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {b.createdAt}
                  </span>
                  <span>• {b.itemCount} รายการ</span>
                  <span>• สมาชิก: {b.memberName ?? "ลูกค้าทั่วไป"}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-num font-bold text-blue-700 text-sm">
                  {formatBaht(b.totalPreview)} บ.
                </span>
                <button
                  type="button"
                  onClick={() => onRestore(b)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <Play className="h-3.5 w-3.5" />
                  เรียกคืน
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(b.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  title="ลบบิลพัก"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
