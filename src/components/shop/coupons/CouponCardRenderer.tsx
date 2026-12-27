import { useEffect, useMemo, useState, type CSSProperties, type DragEvent } from "react";
import QRCode from "qrcode";
import { GripVertical, ImageIcon, PlusCircle } from "lucide-react";
import type { ShopCouponDto } from "../../../types/shop";
import {
  resolveCouponTemplateText,
  type CardBlock,
  type CardBlockKind,
  type CouponCardTemplate,
  type LeafCardBlock,
} from "../../../types/couponCard";
import { encodeCode128B } from "../../../lib/barcodeCode128";

export type DropTargetSpec =
  | { zone: "root"; index: number }
  | { zone: "column"; columnsBlockId: string; columnId: string; index: number };

export type DragPayload =
  | { mode: "new"; kind: CardBlockKind }
  | { mode: "move"; blockId: string; isColumnsContainer: boolean };

const DRAG_MIME = "application/x-village-card-block";

export function encodeDragPayload(e: DragEvent, payload: DragPayload) {
  e.dataTransfer.effectAllowed = payload.mode === "new" ? "copy" : "move";
  e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
  e.dataTransfer.setData("text/plain", JSON.stringify(payload));
}

export function decodeDragPayload(e: DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData(DRAG_MIME) || e.dataTransfer.getData("text/plain");
    if (!raw) return null;
    return JSON.parse(raw) as DragPayload;
  } catch {
    return null;
  }
}

interface CouponCardRendererProps {
  template: CouponCardTemplate;
  coupon: ShopCouponDto;
  shopName: string;
  fixedHeightMm?: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  isDragging?: boolean;
  onBlockDragStart?: (blockId: string, isColumnsContainer: boolean) => void;
  onBlockDragEnd?: () => void;
  onDropAtTarget?: (payload: DragPayload, target: DropTargetSpec) => void;
}

function Code128Svg({
  code,
  heightPx,
  color,
  showText,
}: {
  code: string;
  heightPx: number;
  color: string;
  showText: boolean;
}) {
  const encoded = useMemo(() => encodeCode128B(code), [code]);
  return (
    <div className="inline-flex flex-col items-center max-w-full">
      <svg
        viewBox={`0 0 ${encoded.totalModules} ${heightPx}`}
        style={{ height: `${heightPx}px`, width: "100%", maxWidth: "240px" }}
        preserveAspectRatio="none"
      >
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={0}
            width={bar.w}
            height={heightPx}
            fill={color || "#0f172a"}
          />
        ))}
      </svg>
      {showText && (
        <div
          className="mt-0.5 font-mono-num text-[10px] font-bold tracking-wider leading-tight"
          style={{ color: color || "#0f172a" }}
        >
          {encoded.sanitizedText}
        </div>
      )}
    </div>
  );
}

function QrCodeBox({
  code,
  sizePx,
  color,
  showText,
}: {
  code: string;
  sizePx: number;
  color: string;
  showText: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string>("");
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(code || "COUPON", {
      margin: 1,
      width: Math.max(64, sizePx * 2),
      color: { dark: color || "#0f172a", light: "#ffffff00" },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [code, color, sizePx]);

  return (
    <div className="inline-flex flex-col items-center">
      {dataUrl ? (
        <img src={dataUrl} alt={code} style={{ width: `${sizePx}px`, height: `${sizePx}px` }} />
      ) : (
        <div style={{ width: `${sizePx}px`, height: `${sizePx}px` }} className="bg-slate-100 rounded" />
      )}
      {showText && (
        <div
          className="mt-0.5 font-mono-num text-[9px] font-bold tracking-wide leading-tight"
          style={{ color: color || "#0f172a" }}
        >
          {code}
        </div>
      )}
    </div>
  );
}

function blockWrapperStyle(block: CardBlock): CSSProperties {
  const justify =
    block.align === "center" ? "center" : block.align === "right" ? "flex-end" : "flex-start";
  return {
    marginTop: `${block.margin.top}px`,
    marginRight: `${block.margin.right}px`,
    marginBottom: `${block.margin.bottom}px`,
    marginLeft: `${block.margin.left}px`,
    paddingTop: `${block.padding.top}px`,
    paddingRight: `${block.padding.right}px`,
    paddingBottom: `${block.padding.bottom}px`,
    paddingLeft: `${block.padding.left}px`,
    backgroundColor: block.backgroundColor || undefined,
    border:
      block.borderWidth > 0 && block.borderColor
        ? `${block.borderWidth}px solid ${block.borderColor}`
        : undefined,
    borderRadius: block.borderRadius ? `${block.borderRadius}px` : undefined,
    textAlign: block.align,
    display: "flex",
    flexDirection: "column",
    alignItems: justify,
  };
}

export function CouponCardRenderer({
  template,
  coupon,
  shopName,
  fixedHeightMm,
  selectedBlockId,
  onSelectBlock,
  isDragging = false,
  onBlockDragStart,
  onBlockDragEnd,
  onDropAtTarget,
}: CouponCardRendererProps) {
  const { container, blocks } = template;
  const [hoverDropKey, setHoverDropKey] = useState<string | null>(null);
  const interactive = Boolean(onSelectBlock);
  const dndEnabled = Boolean(onDropAtTarget);

  const makeDropHandlers = (key: string, target: DropTargetSpec) => ({
    onDragOver: (e: DragEvent) => {
      if (!dndEnabled) return;
      e.preventDefault();
      e.stopPropagation();
      setHoverDropKey(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!dndEnabled) return;
      e.stopPropagation();
      if (hoverDropKey === key) setHoverDropKey(null);
    },
    onDrop: (e: DragEvent) => {
      if (!dndEnabled || !onDropAtTarget) return;
      e.preventDefault();
      e.stopPropagation();
      setHoverDropKey(null);
      const payload = decodeDragPayload(e);
      if (payload) onDropAtTarget(payload, target);
    },
  });

  const renderLeaf = (blk: LeafCardBlock, dropTargetBefore?: { key: string; spec: DropTargetSpec }) => {
    const isSelected = selectedBlockId === blk.id;
    const isHoverBefore = dropTargetBefore && hoverDropKey === dropTargetBefore.key;
    const interactiveCls = interactive
      ? `group/blk relative cursor-pointer transition ${
          isSelected ? "ring-2 ring-blue-600 ring-offset-1 rounded" : "hover:ring-1 hover:ring-blue-400 rounded"
        }`
      : "";

    const dragProps = dndEnabled
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.stopPropagation();
            encodeDragPayload(e, { mode: "move", blockId: blk.id, isColumnsContainer: false });
            onBlockDragStart?.(blk.id, false);
          },
          onDragEnd: () => {
            setHoverDropKey(null);
            onBlockDragEnd?.();
          },
          ...(dropTargetBefore ? makeDropHandlers(dropTargetBefore.key, dropTargetBefore.spec) : {}),
        }
      : {};

    const dragHandleBadge = dndEnabled ? (
      <span
        title="ลากเพื่อย้ายตำแหน่งหรือลากเข้าคอลัมน์"
        className="pointer-events-none absolute -top-2 -left-2 z-10 hidden rounded bg-blue-700 p-0.5 text-white shadow group-hover/blk:inline-flex"
      >
        <GripVertical className="h-3 w-3" />
      </span>
    ) : null;

    const topIndicator = isHoverBefore ? (
      <div className="h-1 w-full rounded-full bg-blue-600 my-0.5 animate-pulse" />
    ) : null;

    let bodyNode = null;
    if (blk.kind === "spacer") {
      bodyNode = <div style={{ height: `${blk.heightPx}px`, width: "100%" }} />;
    } else if (blk.kind === "divider") {
      bodyNode = (
        <div
          style={{
            marginTop: `${blk.margin.top}px`,
            marginRight: `${blk.margin.right}px`,
            marginBottom: `${blk.margin.bottom}px`,
            marginLeft: `${blk.margin.left}px`,
          }}
        >
          <div
            style={{
              width: "100%",
              borderTop: `${blk.thickness}px ${blk.lineStyle} ${blk.lineColor || "#cbd5e1"}`,
            }}
          />
        </div>
      );
    } else if (blk.kind === "text") {
      const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
      bodyNode = (
        <div
          style={{
            ...blockWrapperStyle(blk),
            fontSize: `${blk.fontSize}px`,
            fontWeight: blk.fontWeight,
            color: blk.color || "#0f172a",
            whiteSpace: "pre-line",
            lineHeight: 1.35,
          }}
        >
          <div className="w-full">{resolved}</div>
        </div>
      );
    } else if (blk.kind === "badge") {
      const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
      bodyNode = (
        <div
          style={{
            marginTop: `${blk.margin.top}px`,
            marginRight: `${blk.margin.right}px`,
            marginBottom: `${blk.margin.bottom}px`,
            marginLeft: `${blk.margin.left}px`,
            display: "flex",
            justifyContent:
              blk.align === "center" ? "center" : blk.align === "right" ? "flex-end" : "flex-start",
          }}
        >
          <span
            style={{
              paddingTop: `${blk.padding.top}px`,
              paddingRight: `${blk.padding.right}px`,
              paddingBottom: `${blk.padding.bottom}px`,
              paddingLeft: `${blk.padding.left}px`,
              backgroundColor: blk.backgroundColor || "#eff6ff",
              color: blk.color || "#1e3a8a",
              border:
                blk.borderWidth > 0 && blk.borderColor
                  ? `${blk.borderWidth}px solid ${blk.borderColor}`
                  : undefined,
              borderRadius: `${blk.borderRadius}px`,
              fontSize: `${blk.fontSize}px`,
              fontWeight: 800,
              lineHeight: 1.2,
            }}
          >
            {resolved}
          </span>
        </div>
      );
    } else if (blk.kind === "image") {
      bodyNode = (
        <div style={blockWrapperStyle(blk)}>
          {blk.dataUrl ? (
            <img
              src={blk.dataUrl}
              alt="card-asset"
              style={{
                width: `${blk.widthPx}px`,
                height: `${blk.heightPx}px`,
                objectFit: blk.objectFit,
                borderRadius: `${blk.borderRadius}px`,
              }}
            />
          ) : (
            <div
              style={{
                width: `${blk.widthPx}px`,
                height: `${blk.heightPx}px`,
                borderRadius: `${blk.borderRadius}px`,
              }}
              className="border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[11px] text-slate-400"
            >
              <ImageIcon className="h-4 w-4 mb-0.5" />
              รูปภาพ
            </div>
          )}
        </div>
      );
    } else {
      bodyNode = (
        <div style={blockWrapperStyle(blk)}>
          {blk.format === "qr" ? (
            <QrCodeBox
              code={coupon.code}
              sizePx={blk.heightPx}
              color={blk.foregroundColor}
              showText={blk.showCodeText}
            />
          ) : (
            <Code128Svg
              code={coupon.code}
              heightPx={blk.heightPx}
              color={blk.foregroundColor}
              showText={blk.showCodeText}
            />
          )}
        </div>
      );
    }

    return (
      <div
        key={blk.id}
        onClick={(e) => {
          if (onSelectBlock) {
            e.stopPropagation();
            onSelectBlock(blk.id);
          }
        }}
        className={interactiveCls}
        {...dragProps}
      >
        {topIndicator}
        {dragHandleBadge}
        {bodyNode}
      </div>
    );
  };

  return (
    <div
      style={{
        backgroundColor: container.backgroundColor || "#ffffff",
        border:
          container.borderStyle !== "none" && container.borderWidth > 0
            ? `${container.borderWidth}px ${container.borderStyle} ${container.borderColor || "#cbd5e1"}`
            : undefined,
        borderRadius: `${container.borderRadius}px`,
        height: fixedHeightMm && fixedHeightMm > 0 ? `${fixedHeightMm}mm` : undefined,
        overflow: "hidden",
        boxSizing: "border-box",
      }}
      className="relative flex flex-col w-full select-none"
    >
      {container.accentBarColor && container.accentBarHeight > 0 && (
        <div
          style={{
            height: `${container.accentBarHeight}px`,
            backgroundColor: container.accentBarColor,
            width: "100%",
            flexShrink: 0,
          }}
        />
      )}

      <div
        style={{
          paddingTop: `${container.padding.top}px`,
          paddingRight: `${container.padding.right}px`,
          paddingBottom: `${container.padding.bottom}px`,
          paddingLeft: `${container.padding.left}px`,
        }}
        className="flex-1 flex flex-col justify-center"
      >
        {blocks.map((blk, rootIdx) => {
          const rootDropKey = `root_${rootIdx}`;
          const rootSpec: DropTargetSpec = { zone: "root", index: rootIdx };

          if (blk.kind !== "columns") {
            return renderLeaf(blk, { key: rootDropKey, spec: rootSpec });
          }

          const isColsSelected = selectedBlockId === blk.id;
          const isHoverCols = hoverDropKey === rootDropKey;
          const templateColsCss = blk.columns
            .map((c) => `minmax(0, ${Math.max(1, c.widthWeight || 1)}fr)`)
            .join(" ");

          return (
            <div
              key={blk.id}
              draggable={dndEnabled}
              onDragStart={(e) => {
                if (!dndEnabled) return;
                e.stopPropagation();
                encodeDragPayload(e, { mode: "move", blockId: blk.id, isColumnsContainer: true });
                onBlockDragStart?.(blk.id, true);
              }}
              onDragEnd={() => {
                setHoverDropKey(null);
                onBlockDragEnd?.();
              }}
              onClick={(e) => {
                if (onSelectBlock) {
                  e.stopPropagation();
                  onSelectBlock(blk.id);
                }
              }}
              className={
                interactive
                  ? `group/cols relative cursor-pointer transition rounded ${
                      isColsSelected
                        ? "ring-2 ring-blue-600 ring-offset-1"
                        : "hover:ring-1 hover:ring-blue-400"
                    }`
                  : ""
              }
              style={{
                marginTop: `${blk.margin.top}px`,
                marginRight: `${blk.margin.right}px`,
                marginBottom: `${blk.margin.bottom}px`,
                marginLeft: `${blk.margin.left}px`,
                paddingTop: `${blk.padding.top}px`,
                paddingRight: `${blk.padding.right}px`,
                paddingBottom: `${blk.padding.bottom}px`,
                paddingLeft: `${blk.padding.left}px`,
                backgroundColor: blk.backgroundColor || undefined,
                border:
                  blk.borderWidth > 0 && blk.borderColor
                    ? `${blk.borderWidth}px solid ${blk.borderColor}`
                    : undefined,
                borderRadius: blk.borderRadius ? `${blk.borderRadius}px` : undefined,
              }}
            >
              {isHoverCols && <div className="h-1 w-full rounded-full bg-blue-600 mb-1 animate-pulse" />}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: templateColsCss || "1fr",
                  gap: `${blk.gapPx}px`,
                }}
              >
                {blk.columns.map((col, colIdx) => {
                  const colEndKey = `col_end_${col.id}`;
                  const isColHover = hoverDropKey === colEndKey;
                  const alignItemsCss =
                    col.verticalAlign === "top"
                      ? "flex-start"
                      : col.verticalAlign === "bottom"
                        ? "flex-end"
                        : "center";

                  return (
                    <div
                      key={col.id}
                      {...makeDropHandlers(colEndKey, {
                        zone: "column",
                        columnsBlockId: blk.id,
                        columnId: col.id,
                        index: col.blocks.length,
                      })}
                      style={{
                        paddingTop: `${col.padding.top}px`,
                        paddingRight: `${col.padding.right}px`,
                        paddingBottom: `${col.padding.bottom}px`,
                        paddingLeft: `${col.padding.left}px`,
                        backgroundColor: col.backgroundColor || undefined,
                        border:
                          col.borderWidth > 0 && col.borderColor
                            ? `${col.borderWidth}px solid ${col.borderColor}`
                            : undefined,
                        borderRadius: col.borderRadius ? `${col.borderRadius}px` : undefined,
                        justifyContent: alignItemsCss,
                      }}
                      className={`min-w-0 flex flex-col transition ${
                        isColHover
                          ? "ring-2 ring-blue-600 bg-blue-50/70 rounded-lg"
                          : isDragging || (interactive && col.blocks.length === 0)
                            ? "outline-1 outline-dashed outline-blue-300 rounded-lg bg-blue-50/20"
                            : ""
                      }`}
                    >
                      {col.blocks.map((child, childIdx) =>
                        renderLeaf(child, {
                          key: `col_${col.id}_${childIdx}`,
                          spec: {
                            zone: "column",
                            columnsBlockId: blk.id,
                            columnId: col.id,
                            index: childIdx,
                          },
                        })
                      )}

                      {interactive && (col.blocks.length === 0 || isDragging) && (
                        <div className="my-1 flex items-center justify-center gap-1 rounded-md border border-dashed border-blue-300 bg-blue-50/60 px-2 py-2 text-[11px] font-semibold text-blue-700">
                          <PlusCircle className="h-3.5 w-3.5" />
                          วางบล็อกในคอลัมน์ {colIdx + 1}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        {dndEnabled && isDragging && (
          <div
            {...makeDropHandlers("root_append", { zone: "root", index: blocks.length })}
            className={`mt-2 flex items-center justify-center gap-1.5 rounded-lg border-2 border-dashed py-2.5 text-xs font-bold transition ${
              hoverDropKey === "root_append"
                ? "border-blue-600 bg-blue-100 text-blue-800"
                : "border-blue-300 bg-blue-50/50 text-blue-600"
            }`}
          >
            <PlusCircle className="h-4 w-4" />
            วางบล็อกต่อท้ายบัตร (ด้านนอกคอลัมน์)
          </div>
        )}
      </div>
    </div>
  );
}
