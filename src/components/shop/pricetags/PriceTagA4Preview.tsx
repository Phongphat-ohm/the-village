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
  printMode?: boolean;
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
  printMode = false,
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

  // True 1:1 CSS millimeter scale (96 DPI = 3.7795px/mm, matching PDF 1px = 0.75pt = 0.26458mm)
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
          <div
            style={{ width: `${metrics.pageW}mm` }}
            className="flex items-center justify-between px-1 text-xs font-semibold text-slate-600"
          >
            <span className="font-mono-num">
              แผ่นที่ {pageIdx + 1} / {pages.length} ({pageSlice.length} ป้าย)
            </span>
            <span className="font-mono-num text-slate-500">
              A4 {metrics.pageW}×{metrics.pageH} mm (ขนาดกระดาษจริง 1:1)
            </span>
          </div>

          {/* Strictly fixed A4 sheet in exact CSS mm — cannot expand past A4 */}
          <div
            data-pdf-sheet="true"
            style={{
              width: `${metrics.pageW}mm`,
              height: `${metrics.pageH}mm`,
              padding: `${config.pageMarginMm}mm`,
              boxSizing: "border-box",
              overflow: "hidden",
            }}
            className={
              printMode
                ? "bg-white shrink-0"
                : "bg-white shadow-xl border border-slate-300 shrink-0"
            }
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${config.columns}, minmax(0, 1fr))`,
                gridAutoRows: `${config.tagHeightMm}mm`,
                gap: 0, // Strictly 0mm flush grid for straight cutting
                width: "100%",
              }}
            >
              {pageSlice.map((prod, idx) => (
                <div
                  key={`${pageIdx}-${prod.id}-${idx}`}
                  style={{
                    height: `${config.tagHeightMm}mm`,
                    backgroundColor: template.container.backgroundColor || "#ffffff",
                    borderTop: idx < config.columns ? borderCss : "none",
                    borderLeft: idx % config.columns === 0 ? borderCss : "none",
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
