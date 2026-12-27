import type { PointerEvent as ReactPointerEvent } from "react";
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
  pageSlice: ShopProductDto[];
  zoom: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  isDragging?: boolean;
  activeDropTarget?: DropTargetSpec | null;
  onStartPointerDrag?: (e: ReactPointerEvent, payload: DragPayload) => void;
}

export function PriceTagA4Preview({
  template,
  config,
  shopName,
  pageSlice,
  zoom,
  selectedBlockId,
  onSelectBlock,
  isDragging = false,
  activeDropTarget = null,
  onStartPointerDrag,
}: PriceTagA4PreviewProps) {
  const metrics = computePriceTagGridMetrics(config);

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
  );
}
