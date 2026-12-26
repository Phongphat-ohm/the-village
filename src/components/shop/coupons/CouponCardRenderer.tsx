import { useEffect, useMemo, useState, type CSSProperties } from "react";
import QRCode from "qrcode";
import { ImageIcon } from "lucide-react";
import type { ShopCouponDto } from "../../../types/shop";
import {
  resolveCouponTemplateText,
  type CardBlock,
  type CouponCardTemplate,
  type LeafCardBlock,
} from "../../../types/couponCard";
import { encodeCode128B } from "../../../lib/barcodeCode128";

interface CouponCardRendererProps {
  template: CouponCardTemplate;
  coupon: ShopCouponDto;
  shopName: string;
  fixedHeightMm?: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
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
}: CouponCardRendererProps) {
  const { container, blocks } = template;

  const renderLeaf = (blk: LeafCardBlock) => {
    const isSelected = selectedBlockId === blk.id;
    const interactiveCls = onSelectBlock
      ? `cursor-pointer transition ${isSelected ? "ring-2 ring-blue-600 ring-offset-1" : "hover:ring-1 hover:ring-blue-300"}`
      : "";

    if (blk.kind === "spacer") {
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
          style={{ height: `${blk.heightPx}px` }}
        />
      );
    }

    if (blk.kind === "divider") {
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
    }

    if (blk.kind === "text") {
      const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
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
    }

    if (blk.kind === "badge") {
      const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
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
    }

    if (blk.kind === "image") {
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
          style={blockWrapperStyle(blk)}
        >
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
              className="border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[10px] text-slate-400"
            >
              <ImageIcon className="h-4 w-4 mb-0.5" />
              รูปภาพ
            </div>
          )}
        </div>
      );
    }

    // barcode / qr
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
        style={blockWrapperStyle(blk)}
      >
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
  };

  const ratioToFr = (ratio: string): [string, string] => {
    switch (ratio) {
      case "35-65":
        return ["35fr", "65fr"];
      case "65-35":
        return ["65fr", "35fr"];
      case "30-70":
        return ["30fr", "70fr"];
      case "70-30":
        return ["70fr", "30fr"];
      default:
        return ["1fr", "1fr"];
    }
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
        {blocks.map((blk) => {
          if (blk.kind !== "row") {
            return renderLeaf(blk);
          }
          const [leftFr, rightFr] = ratioToFr(blk.ratio);
          const isRowSelected = selectedBlockId === blk.id;
          return (
            <div
              key={blk.id}
              onClick={(e) => {
                if (onSelectBlock) {
                  e.stopPropagation();
                  onSelectBlock(blk.id);
                }
              }}
              className={
                onSelectBlock
                  ? `cursor-pointer transition ${isRowSelected ? "ring-2 ring-blue-600 ring-offset-1" : "hover:ring-1 hover:ring-blue-300"}`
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
                display: "grid",
                gridTemplateColumns: `${leftFr} ${rightFr}`,
                gap: `${blk.gapPx}px`,
                alignItems: "center",
              }}
            >
              <div className="min-w-0">{blk.leftBlocks.map(renderLeaf)}</div>
              <div className="min-w-0">{blk.rightBlocks.map(renderLeaf)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
