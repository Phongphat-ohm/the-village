import { useMemo } from "react";
import { ChevronLeft, ChevronRight, Layers, Scissors } from "lucide-react";
import type { ShopProductDto } from "../../../types/shop";
import {
  computePriceTagGridMetrics,
  createSampleProduct,
  type PriceTagA4Config,
  type PriceTagTemplate,
} from "../../../types/priceTag";
import { PriceTagRenderer } from "./PriceTagRenderer";

interface PriceTagA4PreviewProps {
  template: PriceTagTemplate;
  config: PriceTagA4Config;
  shopName: string;
  expandedSelectedProducts: ShopProductDto[];
  previewCountMode: "actual" | "custom";
  customPreviewCount: number;
  onChangePreviewCountMode: (mode: "actual" | "custom") => void;
  onChangeCustomPreviewCount: (count: number) => void;
  a4PageIdx: number;
  onChangeA4PageIdx: (idx: number) => void;
  zoom: number;
}

export function PriceTagA4Preview({
  template,
  config,
  shopName,
  expandedSelectedProducts,
  previewCountMode,
  customPreviewCount,
  onChangePreviewCountMode,
  onChangeCustomPreviewCount,
  a4PageIdx,
  onChangeA4PageIdx,
  zoom,
}: PriceTagA4PreviewProps) {
  const metrics = useMemo(() => computePriceTagGridMetrics(config), [config]);

  const previewList: ShopProductDto[] = useMemo(() => {
    const base =
      expandedSelectedProducts.length > 0 ? expandedSelectedProducts : [createSampleProduct()];
    if (previewCountMode === "actual") {
      return base;
    }
    const count = Math.max(1, Math.min(200, Math.floor(customPreviewCount) || 1));
    const list: ShopProductDto[] = [];
    for (let i = 0; i < count; i++) {
      list.push(base[i % base.length]);
    }
    return list;
  }, [expandedSelectedProducts, previewCountMode, customPreviewCount]);

  const totalPages = Math.max(1, Math.ceil(previewList.length / metrics.perPage));
  const safePageIdx = Math.min(a4PageIdx, totalPages - 1);
  const pageSlice = previewList.slice(
    safePageIdx * metrics.perPage,
    (safePageIdx + 1) * metrics.perPage
  );

  // Scale A4 preview cleanly (~2.8px per mm at 100%)
  const PX_PER_MM = 2.8;
  const sheetWidthPx = Math.round(metrics.pageW * PX_PER_MM);
  const sheetHeightPx = Math.round(metrics.pageH * PX_PER_MM);
  const marginPx = Math.round(config.pageMarginMm * PX_PER_MM);
  const borderCss =
    config.cutLineStyle === "none"
      ? "none"
      : `1px ${config.cutLineStyle} ${config.cutLineColor || "#94a3b8"}`;

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {/* Interactive Preview Count Bar */}
      <div className="w-full max-w-3xl rounded-xl border border-slate-300 bg-white px-4 py-3 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Layers className="h-4 w-4 text-blue-700" />
            กำหนดจำนวนป้ายในหน้าพรีวิว A4 (วางชิดกัน 0mm)
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => onChangePreviewCountMode("actual")}
              className={`rounded-md px-3 py-1.5 transition ${
                previewCountMode === "actual"
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              ตามรายการที่เลือก ({expandedSelectedProducts.length} ป้าย)
            </button>
            <button
              type="button"
              onClick={() => onChangePreviewCountMode("custom")}
              className={`rounded-md px-3 py-1.5 transition ${
                previewCountMode === "custom"
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              กำหนดจำนวนจำลองเอง
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
          {previewCountMode === "custom" ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-slate-600">จำนวนป้ายที่แสดง:</label>
              <input
                type="number"
                min={1}
                max={200}
                value={customPreviewCount}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(200, Number(e.target.value) || 1));
                  onChangeCustomPreviewCount(val);
                  onChangeA4PageIdx(0);
                }}
                className="h-9 w-20 rounded-lg border border-slate-300 px-2.5 text-center font-mono-num text-sm font-bold"
              />
              <span className="text-xs text-slate-500">ป้าย</span>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { label: `เต็ม 1 แผ่น (${metrics.perPage})`, count: metrics.perPage },
                  { label: "12 ป้าย", count: 12 },
                  { label: "24 ป้าย", count: 24 },
                  { label: "36 ป้าย", count: 36 },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => {
                      onChangeCustomPreviewCount(btn.count);
                      onChangeA4PageIdx(0);
                    }}
                    className={`h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                      customPreviewCount === btn.count
                        ? "border-blue-700 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-400"
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <Scissors className="h-3.5 w-3.5 text-blue-600" />
              ป้ายทุกใบวางชิดกันสนิท (0mm) •{" "}
              <span className="font-mono-num font-bold text-slate-800">
                {config.columns} คอลัมน์ × {metrics.rowsPerPage} แถว = {metrics.perPage} ป้าย/แผ่น
              </span>
            </div>
          )}

          <div className="flex items-center gap-1.5 font-mono-num text-xs font-bold text-slate-700">
            <button
              type="button"
              disabled={safePageIdx <= 0}
              onClick={() => onChangeA4PageIdx(Math.max(0, safePageIdx - 1))}
              className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              แผ่นที่ {safePageIdx + 1} / {totalPages} (รวม {previewList.length} ป้าย)
            </span>
            <button
              type="button"
              disabled={safePageIdx >= totalPages - 1}
              onClick={() => onChangeA4PageIdx(Math.min(totalPages - 1, safePageIdx + 1))}
              className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Zoomable Flush-Grid A4 Sheet */}
      <div
        style={{
          transform: `scale(${zoom / 100})`,
          transformOrigin: "top center",
          width: `${sheetWidthPx}px`,
          minHeight: `${sheetHeightPx}px`,
          padding: `${marginPx}px`,
        }}
        className="bg-white shadow-xl border border-slate-300 shrink-0 transition-transform duration-100"
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${config.columns}, minmax(0, 1fr))`,
            gap: 0, // Strictly 0mm flush grid so cards touch edge-to-edge for straight cutting
            borderTop: borderCss,
            borderLeft: borderCss,
          }}
        >
          {pageSlice.map((prod, idx) => (
            <div
              key={`${prod.id}-${idx}`}
              style={{
                borderRight: borderCss,
                borderBottom: borderCss,
                borderRadius: 0,
              }}
              className="overflow-hidden rounded-none"
            >
              <PriceTagRenderer
                template={template}
                product={prod}
                shopName={shopName}
                fixedHeightMm={config.tagHeightMm}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
