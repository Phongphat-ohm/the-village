import { useMemo, type PointerEvent as ReactPointerEvent } from "react";
import type { ShopProductDto } from "../../../types/shop";
import {
  computePriceTagGridMetrics,
  type PriceTagA4Config,
  type PriceTagTemplate,
} from "../../../types/priceTag";
import type { DragPayload, DropTargetSpec } from "../designer/useBlockDragDrop";
import { PriceTagRenderer } from "./PriceTagRenderer";

interface PriceTagA4PreviewProps {
  template: PriceTagTemplate;
  config: PriceTagA4Config;
  shopName: string;
  allProducts: ShopProductDto[];
  zoom: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  isDragging?: boolean;
  activeDropTarget?: DropTargetSpec | null;
  onStartPointerDrag?: (e: ReactPointerEvent, payload: DragPayload) => void;
}

/**
 * Continuous multi-sheet A4 Preview:
 * - Every A4 sheet has a strictly FIXED physical aspect/size (cannot stretch or expand).
 * - When rows exceed the printable height of an A4 sheet, remaining tags automatically
 *   flow onto the next A4 sheet with zero fixed cap.
 * - All sheets render stacked vertically so the user scrolls smoothly instead of paginating.
 */
export function PriceTagA4Preview({
  template,
  config,
  shopName,
  allProducts,
  zoom,
  selectedBlockId,
  onSelectBlock,
  isDragging = false,
  activeDropTarget = null,
  onStartPointerDrag,
}: PriceTagA4PreviewProps) {
  const metrics = useMemo(() => computePriceTagGridMetrics(config), [config]);

  // Split all tags into A4 sheets dynamically based on actual printable height / tagHeightMm
  const pages = useMemo(() => {
    const result: ShopProductDto[][] = [];
    if (allProducts.length === 0) return result;
    const perPage = Math.max(1, metrics.perPage);
    for (let i = 0; i < allProducts.length; i += perPage) {
      result.push(allProducts.slice(i, i + perPage));
    }
    return result;
  }, [allProducts, metrics.perPage]);

  // Fixed A4 paper scale (~2.8px per mm at 100%)
  const PX_PER_MM = 2.8;
  const sheetWidthPx = Math.round(metrics.pageW * PX_PER_MM);
  const sheetHeightPx = Math.round(metrics.pageH * PX_PER_MM);
  const marginPx = Math.round(config.pageMarginMm * PX_PER_MM);
  const tagHeightPx = Math.max(24, Math.floor(config.tagHeightMm * PX_PER_MM));
  const borderCss =
    config.cutLineStyle === "none"
      ? "none"
      : `1px ${config.cutLineStyle} ${config.cutLineColor || "#94a3b8"}`;

  return (
    <div
      style={{
        transform: `scale(${zoom / 100})`,
        transformOrigin: "top center",
      }}
      className="flex flex-col items-center gap-6 pb-10 transition-transform duration-100"
    >
      {pages.map((pageSlice, pageIdx) => (
        <div key={pageIdx} className="flex flex-col items-center gap-1.5 shrink-0">
          <div className="flex w-full items-center justify-between px-1 text-xs font-semibold text-slate-600">
            <span className="font-mono-num">
              แผ่นที่ {pageIdx + 1} / {pages.length} ({pageSlice.length} ป้าย)
            </span>
            <span className="font-mono-num text-slate-500">
              A4 {metrics.pageW}×{metrics.pageH} mm (ล็อกขนาดกระดาษคงที่)
            </span>
          </div>

          {/* Strictly fixed A4 sheet — width & height are locked and cannot expand */}
          <div
            style={{
              width: `${sheetWidthPx}px`,
              height: `${sheetHeightPx}px`,
              padding: `${marginPx}px`,
              boxSizing: "border-box",
              overflow: "hidden",
            }}
            className="bg-white shadow-xl border border-slate-300 shrink-0"
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${config.columns}, minmax(0, 1fr))`,
                gridAutoRows: `${tagHeightPx}px`,
                gap: 0, // Strictly 0mm flush grid for straight cutting
                borderTop: borderCss,
                borderLeft: borderCss,
                width: "100%",
              }}
            >
              {pageSlice.map((prod, idx) => (
                <div
                  key={`${pageIdx}-${prod.id}-${idx}`}
                  style={{
                    height: `${tagHeightPx}px`,
                    borderRight: borderCss,
                    borderBottom: borderCss,
                    borderRadius: 0,
                    boxSizing: "border-box",
                  }}
                  className="overflow-hidden rounded-none"
                >
                  <PriceTagRenderer
                    template={template}
                    product={prod}
                    shopName={shopName}
                    selectedBlockId={selectedBlockId}
                    onSelectBlock={onSelectBlock}
                    isDragging={isDragging}
                    activeDropTarget={activeDropTarget}
                    onStartPointerDrag={onStartPointerDrag}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
