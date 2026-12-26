import { useState } from "react";
import { Scale } from "lucide-react";
import type { ShopProductDto } from "../../types/shop";
import { formatBaht } from "../../lib/pdfShopReceipt";
import { Modal } from "../Modal";
import { ShopModalFooter } from "./ShopModalFooter";

interface ShopWeightModalProps {
  product: ShopProductDto | null;
  onClose: () => void;
  onConfirm: (weightKg: number) => void;
}

export function ShopWeightModal({ product, onClose, onConfirm }: ShopWeightModalProps) {
  const [mode, setMode] = useState<"weight" | "amount">("weight");
  const [inputVal, setInputVal] = useState("1");

  if (!product) return null;

  const num = Number(inputVal) || 0;
  const computedWeight =
    mode === "weight"
      ? Math.round(num * 1000) / 1000
      : product.sale_price > 0
        ? Math.round((num / product.sale_price) * 1000) / 1000
        : 0;
  const computedTotal = Math.round(computedWeight * product.sale_price * 100) / 100;

  return (
    <Modal
      open={!!product}
      title={`ชั่งน้ำหนัก — ${product.name}`}
      onClose={onClose}
      onSubmit={() => {
        if (computedWeight > 0) onConfirm(computedWeight);
      }}
      footer={
        <ShopModalFooter
          onClose={onClose}
          onSubmit={() => {
            if (computedWeight > 0) onConfirm(computedWeight);
          }}
          submitLabel="เพิ่มลงตะกร้า"
        />
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium"><Scale className="h-4 w-4" /> ราคาต่อกิโลกรัม</span>
          <span className="font-mono-num font-bold text-base">{formatBaht(product.sale_price)} บ./กก.</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => { setMode("weight"); setInputVal("1"); }}
            className={`rounded-lg border px-3 py-2 text-sm font-medium ${mode === "weight" ? "border-blue-700 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`}
          >
            กรอกน้ำหนัก (กก.)
          </button>
          <button
            type="button"
            onClick={() => { setMode("amount"); setInputVal("50"); }}
            className={`rounded-lg border px-3 py-2 text-sm font-medium ${mode === "amount" ? "border-blue-700 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`}
          >
            กรอกยอดเงิน (บาท)
          </button>
        </div>

        <div>
          <label className="text-xs font-medium text-slate-700">
            {mode === "weight" ? "น้ำหนัก (กิโลกรัม เช่น 0.500 หรือ 1.250)" : "จำนวนเงินที่ต้องการซื้อ (บาท)"}
          </label>
          <input
            type="number"
            step={mode === "weight" ? "0.001" : "1"}
            min="0"
            autoFocus
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-lg font-bold font-mono-num text-right"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(mode === "weight" ? [0.25, 0.5, 1, 1.5, 2, 5] : [20, 50, 100, 200, 500]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setInputVal(String(preset))}
              className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-mono-num font-medium text-slate-700 hover:bg-slate-200"
            >
              {mode === "weight" ? `${preset} กก.` : `${preset} บ.`}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between font-mono-num">
          <div>
            <div className="text-xs text-slate-500">น้ำหนักสุทธิ</div>
            <div className="text-lg font-bold text-slate-900">{computedWeight.toFixed(3)} กก.</div>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500">เป็นเงิน</div>
            <div className="text-lg font-bold text-blue-700">{formatBaht(computedTotal)} บ.</div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
