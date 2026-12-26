import { useEffect, useState } from "react";
import { Droplets, Ruler, Scale } from "lucide-react";
import type { ShopProductDto } from "../../types/shop";
import { formatBaht } from "../../lib/pdfShopReceipt";
import {
  convertMeasureQtyPreview,
  getUnitShortLabel,
  MEASURE_PRESETS,
  UNITS_BY_GROUP,
  type MeasureUnit,
} from "../../lib/shopMeasures";
import { Modal } from "../Modal";
import { ShopModalFooter } from "./ShopModalFooter";

interface ShopMeasureModalProps {
  product: ShopProductDto | null;
  onClose: () => void;
  onConfirm: (qtyInBaseUnit: number) => void;
}

export function ShopMeasureModal({ product, onClose, onConfirm }: ShopMeasureModalProps) {
  const [inputMode, setInputMode] = useState<"measure" | "amount">("measure");
  const [selectedUnit, setSelectedUnit] = useState<MeasureUnit>("kg");
  const [inputVal, setInputVal] = useState("1");
  const [tareVal, setTareVal] = useState("");

  useEffect(() => {
    if (!product) return;
    setInputMode("measure");
    setSelectedUnit(product.base_unit ?? "kg");
    setInputVal("1");
    setTareVal("");
  }, [product]);

  if (!product) return null;

  const group = product.measure_group ?? (product.sale_mode === "weight_kg" ? "weight" : "unit");
  const baseUnit: MeasureUnit = product.base_unit ?? (group === "weight" ? "kg" : "unit");
  const unitOptions = UNITS_BY_GROUP[group] ?? UNITS_BY_GROUP.weight;

  const num = Number(inputVal) || 0;
  const tareNum = group === "weight" && inputMode === "measure" ? Math.max(0, Number(tareVal) || 0) : 0;
  const netInputQty = Math.max(0, num - tareNum);

  const qtyInBaseUnit =
    inputMode === "measure"
      ? netInputQty > 0
        ? convertMeasureQtyPreview(netInputQty, selectedUnit, baseUnit)
        : 0
      : product.sale_price > 0 && num > 0
        ? Math.round((num / product.sale_price) * 1000) / 1000
        : 0;

  const computedTotal = Math.round(qtyInBaseUnit * product.sale_price * 100) / 100;
  const baseLabel = product.unit_name || getUnitShortLabel(baseUnit);

  const Icon = group === "volume" ? Droplets : group === "length" ? Ruler : Scale;
  const presets =
    inputMode === "amount"
      ? [10, 20, 50, 100, 200, 500]
      : MEASURE_PRESETS[selectedUnit] ?? [0.5, 1, 2];

  const handleConfirm = () => {
    if (qtyInBaseUnit > 0) {
      onConfirm(qtyInBaseUnit);
    }
  };

  return (
    <Modal
      open={!!product}
      title={`ชั่ง / ตวง / วัด — ${product.name}`}
      onClose={onClose}
      onSubmit={handleConfirm}
      footer={
        <ShopModalFooter
          onClose={onClose}
          onSubmit={handleConfirm}
          submitLabel={`เพิ่มลงตะกร้า (${formatBaht(computedTotal)} บ.)`}
        />
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-3 text-sm text-blue-900 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium">
            <Icon className="h-4 w-4 text-blue-700" /> ราคาต่อ {baseLabel}
          </span>
          <span className="font-mono-num font-bold text-base">
            {formatBaht(product.sale_price)} บ./{baseLabel}
          </span>
        </div>

        {/* Mode switch */}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setInputMode("measure");
              setInputVal("1");
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              inputMode === "measure" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
            }`}
          >
            กรอกตามปริมาณ ({unitOptions.map((u) => u.shortLabel).join(" / ")})
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode("amount");
              setInputVal("50");
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              inputMode === "amount" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
            }`}
          >
            กรอกตามจำนวนเงิน (บาท)
          </button>
        </div>

        {/* Unit selector pills in measure mode */}
        {inputMode === "measure" && unitOptions.length > 1 && (
          <div>
            <label className="text-xs font-medium text-slate-700">เลือกหน่วยที่ต้องการกรอก</label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {unitOptions.map((opt) => (
                <button
                  key={opt.unit}
                  type="button"
                  onClick={() => {
                    setSelectedUnit(opt.unit);
                    const nextDefault = MEASURE_PRESETS[opt.unit]?.[0] ?? 1;
                    setInputVal(String(nextDefault));
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    selectedUnit === opt.unit
                      ? "border-blue-700 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className={group === "weight" && inputMode === "measure" ? "" : "sm:col-span-2"}>
            <label className="text-xs font-medium text-slate-700">
              {inputMode === "measure"
                ? `ปริมาณ (${getUnitShortLabel(selectedUnit)})`
                : "จำนวนเงินที่ลูกค้าต้องการซื้อ (บาท)"}
            </label>
            <input
              type="number"
              step="any"
              min="0"
              autoFocus
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xl font-bold font-mono-num text-right focus:border-blue-600 focus:outline-none"
            />
          </div>

          {group === "weight" && inputMode === "measure" && (
            <div>
              <label className="text-xs font-medium text-slate-700">
                หักน้ำหนักภาชนะ / Tare ({getUnitShortLabel(selectedUnit)})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="0"
                value={tareVal}
                onChange={(e) => setTareVal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xl font-bold font-mono-num text-right focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Quick presets */}
        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setInputVal(String(preset))}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-mono-num font-semibold text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700"
            >
              {inputMode === "amount" ? `${preset} บ.` : `${preset} ${getUnitShortLabel(selectedUnit)}`}
            </button>
          ))}
        </div>

        {/* Formula summary */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-center justify-between font-mono-num">
          <div>
            <div className="text-[11px] text-slate-500">ปริมาณสุทธิที่ตัดสต็อก ({baseLabel})</div>
            <div className="text-lg font-bold text-slate-900">
              {qtyInBaseUnit.toFixed(3)} {baseLabel}
            </div>
            {tareNum > 0 && (
              <div className="text-[11px] text-amber-700">
                หักภาชนะ {tareNum} {getUnitShortLabel(selectedUnit)} แล้ว
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-500">ยอดเงินสุทธิ</div>
            <div className="text-2xl font-bold text-blue-700">{formatBaht(computedTotal)} บ.</div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
