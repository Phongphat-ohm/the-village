import { useEffect, useMemo, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import QRCode from "qrcode";
import { GripVertical, ImageIcon, PlusCircle } from "lucide-react";
import type { ShopProductDto } from "../../../types/shop";
import type { CardBlock, LeafCardBlock } from "../../../types/couponCard";
import {
  resolvePriceTagTemplateText,
  resolveProductBarcodeValue,
  type PriceTagTemplate,
} from "../../../types/priceTag";
import { encodeCode128B } from "../../../lib/barcodeCode128";
import {
  encodeDropSpecAttr,
  isSameDropTarget,
  type DragPayload,
  type DropTargetSpec,
} from "../designer/useBlockDragDrop";
import { BackgroundImageLayers } from "../designer/BackgroundImageLayers";

interface PriceTagRendererProps {
  template: PriceTagTemplate;
  product: ShopProductDto;
  shopName: string;
  fixedHeightMm?: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  isDragging?: boolean;
  activeDropTarget?: DropTargetSpec | null;
  onStartPointerDrag?: (e: ReactPointerEvent, payload: DragPayload) => void;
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
        style={{ height: `${heightPx}px`, width: "100%", maxWidth: "220px" }}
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
          className="mt-0.5 font-mono-num text-[9px] font-bold tracking-wider leading-tight"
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
  const [dataUrl, setDataUrl] = useState("");
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(code || "00000000", {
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
        <div style={{ width: `${sizePx}px`, height: `${sizePx}px` }} className="bg-slate-100" />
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

export function PriceTagRenderer({
  template,
  product,
  shopName,
  fixedHeightMm,
  selectedBlockId,
  onSelectBlock,
  isDragging = false,
  activeDropTarget = null,
  onStartPointerDrag,
}: PriceTagRendererProps) {
  const { container, blocks } = template;
  const interactive = Boolean(onSelectBlock);
  const dndEnabled = Boolean(onStartPointerDrag);
  const barcodeValue = resolveProductBarcodeValue(product);

  const renderLeaf = (blk: LeafCardBlock, dropSpec?: DropTargetSpec) => {
    const isSelected = selectedBlockId === blk.id;
    const isHoverBefore = Boolean(dropSpec && isSameDropTarget(activeDropTarget, dropSpec));
    const interactiveCls = interactive
      ? `group/blk relative cursor-grab active:cursor-grabbing transition ${
          isSelected
            ? "ring-2 ring-blue-600 ring-offset-1"
            : "hover:ring-1 hover:ring-blue-400"
        }`
      : "";

    const dragProps = dndEnabled
      ? {
          onPointerDown: (e: ReactPointerEvent) => {
            if (onSelectBlock) {
              onSelectBlock(blk.id);
            }
            onStartPointerDrag?.(e, {
              mode: "move",
              blockId: blk.id,
              isColumnsContainer: false,
              label: `ย้ายบล็อก ${blk.kind}`,
            });
          },
          ...(dropSpec ? { "data-drop-spec": encodeDropSpecAttr(dropSpec) } : {}),
        }
      : {};

    const dragHandleBadge = dndEnabled ? (
      <span className="pointer-events-none absolute -top-2 -left-2 z-10 hidden rounded bg-blue-700 p-0.5 text-white shadow group-hover/blk:inline-flex">
        <GripVertical className="h-3 w-3" />
      </span>
    ) : null;

    const topIndicator = isHoverBefore ? (
      <div className="h-1.5 w-full bg-blue-600 my-0.5 animate-pulse" />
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
      const resolved = resolvePriceTagTemplateText(blk.text, product, shopName);
      const textWidthCss =
        blk.widthMode === "auto"
          ? "fit-content"
          : blk.widthMode === "custom"
            ? `${Math.max(20, Math.min(100, blk.widthPct ?? 100))}%`
            : "100%";
      const clampStyle: CSSProperties =
        blk.maxLines && blk.maxLines > 0
          ? {
              display: "-webkit-box",
              WebkitLineClamp: blk.maxLines,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }
          : {};
      const justify =
        blk.align === "center" ? "center" : blk.align === "right" ? "flex-end" : "flex-start";
      bodyNode = (
        <div
          style={{
            marginTop: `${blk.margin.top}px`,
            marginRight: `${blk.margin.right}px`,
            marginBottom: `${blk.margin.bottom}px`,
            marginLeft: `${blk.margin.left}px`,
            display: "flex",
            justifyContent: justify,
            width: "100%",
          }}
        >
          <div
            style={{
              ...blockWrapperStyle(blk),
              marginTop: 0,
              marginRight: 0,
              marginBottom: 0,
              marginLeft: 0,
              width: textWidthCss,
              maxWidth: "100%",
              fontSize: `${blk.fontSize}px`,
              fontWeight: blk.fontWeight,
              fontFamily: blk.fontFamily || undefined,
              color: blk.color || "#0f172a",
              whiteSpace: "pre-line",
              lineHeight: blk.lineHeight ?? 1.25,
              letterSpacing: blk.letterSpacing ? `${blk.letterSpacing}px` : undefined,
              boxSizing: "border-box",
            }}
          >
            <div className="w-full" style={clampStyle}>
              {resolved}
            </div>
          </div>
        </div>
      );
    } else if (blk.kind === "badge") {
      const resolved = resolvePriceTagTemplateText(blk.text, product, shopName);
      const badgeWidthCss =
        blk.widthMode === "full"
          ? "100%"
          : blk.widthMode === "custom"
            ? `${Math.max(20, Math.min(100, blk.widthPct ?? 100))}%`
            : undefined;
      const clampStyle: CSSProperties =
        blk.maxLines && blk.maxLines > 0
          ? {
              display: "-webkit-box",
              WebkitLineClamp: blk.maxLines,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }
          : {};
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
              width: badgeWidthCss,
              textAlign: blk.align,
              lineHeight: blk.lineHeight ?? 1.2,
              letterSpacing: blk.letterSpacing ? `${blk.letterSpacing}px` : undefined,
              ...clampStyle,
              paddingTop: `${blk.padding.top}px`,
              paddingRight: `${blk.padding.right}px`,
              paddingBottom: `${blk.padding.bottom}px`,
              paddingLeft: `${blk.padding.left}px`,
              backgroundColor: blk.backgroundColor || "#dc2626",
              color: blk.color || "#ffffff",
              border:
                blk.borderWidth > 0 && blk.borderColor
                  ? `${blk.borderWidth}px solid ${blk.borderColor}`
                  : undefined,
              borderRadius: `${blk.borderRadius}px`,
              fontSize: `${blk.fontSize}px`,
              fontFamily: blk.fontFamily || undefined,
              fontWeight: 800,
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
              alt="tag-asset"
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
              className="border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[10px] text-slate-400"
            >
              <ImageIcon className="h-3.5 w-3.5 mb-0.5" />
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
              code={barcodeValue}
              sizePx={blk.heightPx}
              color={blk.foregroundColor}
              showText={blk.showCodeText}
            />
          ) : (
            <Code128Svg
              code={barcodeValue}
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

  const renderAnyBlock = (blk: CardBlock, dropSpec: DropTargetSpec) => {
    if (blk.kind === "box") {
      const isBoxSelected = selectedBlockId === blk.id;
      const boxEndSpec: DropTargetSpec = {
        zone: "box",
        boxBlockId: blk.id,
        index: blk.blocks.length,
      };
      const isHoverBefore = isSameDropTarget(activeDropTarget, dropSpec);
      const isHoverBoxEnd = isSameDropTarget(activeDropTarget, boxEndSpec);
      const widthMode = blk.widthMode ?? "full";
      const sizeStyle: CSSProperties =
        widthMode === "grow"
          ? { flexGrow: Math.max(1, blk.flexGrow ?? 1), flexBasis: 0, minWidth: 0 }
          : widthMode === "auto"
            ? { width: "fit-content", maxWidth: "100%" }
            : { width: "100%" };

      return (
        <div
          key={blk.id}
          data-drop-spec={dndEnabled ? encodeDropSpecAttr(boxEndSpec) : undefined}
          onPointerDown={(e) => {
            if (onSelectBlock) onSelectBlock(blk.id);
            if (!dndEnabled) return;
            onStartPointerDrag?.(e, {
              mode: "move",
              blockId: blk.id,
              isColumnsContainer: false,
              label: `ย้าย: ${blk.label || "กล่อง (Box)"}`,
            });
          }}
          onClick={(e) => {
            if (onSelectBlock) {
              e.stopPropagation();
              onSelectBlock(blk.id);
            }
          }}
          className={
            interactive
              ? `group/box relative overflow-hidden cursor-grab active:cursor-grabbing transition [&>*:not([aria-hidden='true'])]:relative [&>*:not([aria-hidden='true'])]:z-[1] ${
                  isHoverBoxEnd
                    ? "ring-2 ring-blue-600 bg-blue-50/40"
                    : isBoxSelected
                      ? "ring-2 ring-blue-600 ring-offset-1"
                      : "hover:ring-1 hover:ring-blue-400"
                }`
              : "relative overflow-hidden [&>*:not([aria-hidden='true'])]:relative [&>*:not([aria-hidden='true'])]:z-[1]"
          }
          style={{
            ...sizeStyle,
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
                ? `${blk.borderWidth}px ${blk.borderStyle || "solid"} ${blk.borderColor}`
                : undefined,
            borderRadius: blk.borderRadius ? `${blk.borderRadius}px` : undefined,
            display: "flex",
            flexDirection: blk.flexDirection,
            justifyContent: blk.justifyContent,
            alignItems: blk.alignItems,
            flexWrap: blk.flexWrap || "nowrap",
            gap: `${blk.gapPx}px`,
            boxSizing: "border-box",
          }}
        >
          <BackgroundImageLayers bg={blk.backgroundImage} />
          {isHoverBefore && <div className="h-1.5 w-full bg-blue-600 mb-1 animate-pulse" />}
          {blk.blocks.map((child, childIdx) =>
            renderAnyBlock(child, {
              zone: "box",
              boxBlockId: blk.id,
              index: childIdx,
            })
          )}
          {interactive && (blk.blocks.length === 0 || isDragging) && (
            <div className="my-0.5 flex items-center justify-center gap-1 border border-dashed border-blue-300 bg-blue-50/60 px-2 py-1 text-[11px] font-semibold text-blue-700 pointer-events-none">
              <PlusCircle className="h-3.5 w-3.5" />
              วางบล็อกใน{blk.label || "กล่อง"}
            </div>
          )}
        </div>
      );
    }

    if (blk.kind !== "columns") {
      return renderLeaf(blk, dropSpec);
    }

    const isColsSelected = selectedBlockId === blk.id;
    const isHoverCols = isSameDropTarget(activeDropTarget, dropSpec);
    const templateColsCss = blk.columns
      .map((c) => `minmax(0, ${Math.max(1, c.widthWeight || 1)}fr)`)
      .join(" ");

    return (
      <div
        key={blk.id}
        data-drop-spec={dndEnabled ? encodeDropSpecAttr(dropSpec) : undefined}
        onPointerDown={(e) => {
          if (onSelectBlock) {
            onSelectBlock(blk.id);
          }
          if (!dndEnabled) return;
          onStartPointerDrag?.(e, {
            mode: "move",
            blockId: blk.id,
            isColumnsContainer: true,
            label: `ย้ายกล่อง ${blk.columns.length} คอลัมน์`,
          });
        }}
        onClick={(e) => {
          if (onSelectBlock) {
            e.stopPropagation();
            onSelectBlock(blk.id);
          }
        }}
        className={
          interactive
            ? `group/cols relative cursor-grab active:cursor-grabbing transition w-full ${
                isColsSelected
                  ? "ring-2 ring-blue-600 ring-offset-1"
                  : "hover:ring-1 hover:ring-blue-400"
              }`
            : "w-full"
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
        {isHoverCols && <div className="h-1.5 w-full bg-blue-600 mb-1 animate-pulse" />}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: templateColsCss || "1fr",
            gap: `${blk.gapPx}px`,
          }}
        >
          {blk.columns.map((col, colIdx) => {
            const colEndSpec: DropTargetSpec = {
              zone: "column",
              columnsBlockId: blk.id,
              columnId: col.id,
              index: col.blocks.length,
            };
            const isColHover = isSameDropTarget(activeDropTarget, colEndSpec);
            const alignItemsCss =
              col.verticalAlign === "top"
                ? "flex-start"
                : col.verticalAlign === "bottom"
                  ? "flex-end"
                  : "center";

            return (
              <div
                key={col.id}
                data-drop-spec={dndEnabled ? encodeDropSpecAttr(colEndSpec) : undefined}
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
                    ? "ring-2 ring-blue-600 bg-blue-50/70"
                    : isDragging || (interactive && col.blocks.length === 0)
                      ? "outline-1 outline-dashed outline-blue-300 bg-blue-50/20"
                      : ""
                }`}
              >
                {col.blocks.map((child, childIdx) =>
                  renderLeaf(child, {
                    zone: "column",
                    columnsBlockId: blk.id,
                    columnId: col.id,
                    index: childIdx,
                  })
                )}

                {interactive && (col.blocks.length === 0 || isDragging) && (
                  <div className="my-1 flex items-center justify-center gap-1 border border-dashed border-blue-300 bg-blue-50/60 px-2 py-1.5 text-[11px] font-semibold text-blue-700 pointer-events-none">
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
  };

  return (
    <div
      style={{
        backgroundColor: container.backgroundColor || "#ffffff",
        fontFamily: container.fontFamily || undefined,
        borderRadius: 0, // Strictly locked to 0px sharp rectangular corners for clean straight cutting
        height: fixedHeightMm && fixedHeightMm > 0 ? `${fixedHeightMm}mm` : "100%",
        overflow: "hidden",
        boxSizing: "border-box",
      }}
      className="relative flex flex-col w-full rounded-none select-none"
    >
      <BackgroundImageLayers bg={container.backgroundImage} />
      {container.accentBarColor && container.accentBarHeight > 0 && (
        <div
          style={{
            height: `${container.accentBarHeight}px`,
            backgroundColor: container.accentBarColor,
            width: "100%",
            flexShrink: 0,
          }}
          className="relative z-[1]"
        />
      )}

      <div
        style={{
          paddingTop: `${container.padding.top}px`,
          paddingRight: `${container.padding.right}px`,
          paddingBottom: `${container.padding.bottom}px`,
          paddingLeft: `${container.padding.left}px`,
        }}
        className="relative z-[1] flex-1 flex flex-col justify-center"
      >
        {blocks.length === 0 && interactive ? (
          <div
            data-drop-spec={dndEnabled ? encodeDropSpecAttr({ zone: "root", index: 0 }) : undefined}
            className={`flex min-h-[72px] items-center justify-center border-2 border-dashed px-3 py-4 text-center text-xs font-semibold transition ${
              isSameDropTarget(activeDropTarget, { zone: "root", index: 0 })
                ? "border-blue-600 bg-blue-50 text-blue-800"
                : "border-slate-300 bg-slate-50/70 text-slate-400"
            }`}
          >
            หน้าเปล่า — คลิกหรือลากคอมโพเนนต์จากด้านซ้ายมาวางที่นี่
          </div>
        ) : (
          blocks.map((blk, rootIdx) => renderAnyBlock(blk, { zone: "root", index: rootIdx }))
        )}

        {dndEnabled && isDragging && (
          <div
            data-drop-spec={encodeDropSpecAttr({ zone: "root", index: blocks.length })}
            className={`mt-2 flex items-center justify-center gap-1.5 border-2 border-dashed py-2 text-xs font-bold transition ${
              isSameDropTarget(activeDropTarget, { zone: "root", index: blocks.length })
                ? "border-blue-600 bg-blue-100 text-blue-800"
                : "border-blue-300 bg-blue-50/50 text-blue-600"
            }`}
          >
            <PlusCircle className="h-4 w-4" />
            วางบล็อกต่อท้ายป้าย (ด้านนอกคอลัมน์)
          </div>
        )}
      </div>
    </div>
  );
}
