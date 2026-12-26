import type { CanvasElement, Column, Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { ShopCouponDto } from "../types/shop";
import {
  resolveCouponTemplateText,
  type A4PrintConfig,
  type CardBlock,
  type CouponCardTemplate,
  type LeafCardBlock,
} from "../types/couponCard";
import { encodeCode128B } from "./barcodeCode128";
import { createPdfMakeInstance, mmToPt, PDF_COLORS } from "./pdfEngine";
import { buildExactQrNode } from "./pdfQr";

const PX_TO_PT = 0.75;
const pxToPt = (px: number) => Math.max(0, px * PX_TO_PT);

function buildCode128VectorContent(
  code: string,
  maxWidthPt: number,
  heightPt: number,
  color: string,
  showText: boolean,
  align: "left" | "center" | "right"
): Content {
  const encoded = encodeCode128B(code);
  const targetWidth = Math.min(maxWidthPt, Math.max(70, encoded.totalModules * 0.95));
  const modulePt = targetWidth / encoded.totalModules;

  const rects: CanvasElement[] = encoded.bars.map((b) => ({
    type: "rect",
    x: b.x * modulePt,
    y: 0,
    w: b.w * modulePt,
    h: heightPt,
    color: color || "#0f172a",
  }));

  const stack: Content[] = [
    {
      canvas: rects,
      alignment: align,
    },
  ];
  if (showText) {
    stack.push({
      text: encoded.sanitizedText,
      fontSize: 7.5,
      bold: true,
      color: color || "#0f172a",
      alignment: align,
      margin: [0, 2, 0, 0],
    });
  }
  return { stack };
}

async function renderLeafToPdfContent(
  blk: LeafCardBlock,
  coupon: ShopCouponDto,
  shopName: string,
  availWidthPt: number
): Promise<Content> {
  const margin: [number, number, number, number] = [
    pxToPt(blk.margin.left),
    pxToPt(blk.margin.top),
    pxToPt(blk.margin.right),
    pxToPt(blk.margin.bottom),
  ];

  if (blk.kind === "spacer") {
    return { text: " ", fontSize: Math.max(2, pxToPt(blk.heightPx)), margin: [0, 0, 0, 0] };
  }

  if (blk.kind === "divider") {
    const lineW = Math.max(10, availWidthPt - margin[0] - margin[2]);
    return {
      margin,
      canvas: [
        {
          type: "line",
          x1: 0,
          y1: 0,
          x2: lineW,
          y2: 0,
          lineWidth: Math.max(0.5, pxToPt(blk.thickness)),
          lineColor: blk.lineColor || "#cbd5e1",
          ...(blk.lineStyle === "dashed" ? { dash: { length: 3, space: 2 } } : {}),
        },
      ],
    };
  }

  if (blk.kind === "text") {
    const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
    return {
      text: resolved,
      fontSize: Math.max(6, pxToPt(blk.fontSize)),
      bold: blk.fontWeight === "bold",
      color: blk.color || "#0f172a",
      alignment: blk.align,
      margin,
      ...(blk.backgroundColor ? { background: blk.backgroundColor } : {}),
    };
  }

  if (blk.kind === "badge") {
    const resolved = resolveCouponTemplateText(blk.text, coupon, shopName);
    const badgeTable: Content = {
      table: {
        widths: ["auto"],
        body: [
          [
            {
              text: resolved,
              bold: true,
              fontSize: Math.max(7, pxToPt(blk.fontSize)),
              color: blk.color || "#1e3a8a",
              fillColor: blk.backgroundColor || "#eff6ff",
              margin: [
                pxToPt(blk.padding.left),
                pxToPt(blk.padding.top),
                pxToPt(blk.padding.right),
                pxToPt(blk.padding.bottom),
              ],
            },
          ],
        ],
      },
      layout: {
        hLineWidth: () => (blk.borderWidth > 0 ? pxToPt(blk.borderWidth) : 0),
        vLineWidth: () => (blk.borderWidth > 0 ? pxToPt(blk.borderWidth) : 0),
        hLineColor: () => blk.borderColor || "#bfdbfe",
        vLineColor: () => blk.borderColor || "#bfdbfe",
      },
    };

    if (blk.align === "center") {
      return {
        margin,
        columns: [{ width: "*", text: "" }, { width: "auto", ...badgeTable }, { width: "*", text: "" }],
      };
    }
    if (blk.align === "right") {
      return {
        margin,
        columns: [{ width: "*", text: "" }, { width: "auto", ...badgeTable }],
      };
    }
    return { margin, ...badgeTable };
  }

  if (blk.kind === "image") {
    if (!blk.dataUrl) {
      return { text: "", margin: [0, 0, 0, 0] };
    }
    return {
      image: blk.dataUrl,
      fit: [Math.max(16, pxToPt(blk.widthPx)), Math.max(16, pxToPt(blk.heightPx))],
      alignment: blk.align,
      margin,
    };
  }

  // barcode / qr
  if (blk.format === "qr") {
    const sizePt = Math.max(28, pxToPt(blk.heightPx));
    const qrNode = await buildExactQrNode(coupon.code, sizePt, {
      foreground: blk.foregroundColor || "#0f172a",
      background: "#ffffff",
    });
    const qrStack: Content[] = [qrNode];
    if (blk.showCodeText) {
      qrStack.push({
        text: coupon.code,
        fontSize: 7,
        bold: true,
        alignment: "center",
        color: blk.foregroundColor || "#0f172a",
        margin: [0, 2, 0, 0],
      });
    }
    const qrWrap: Content = { stack: qrStack };
    if (blk.align === "center") {
      return {
        margin,
        columns: [{ width: "*", text: "" }, { width: sizePt + 4, ...qrWrap }, { width: "*", text: "" }],
      };
    }
    if (blk.align === "right") {
      return {
        margin,
        columns: [{ width: "*", text: "" }, { width: sizePt + 4, ...qrWrap }],
      };
    }
    return { margin, ...qrWrap };
  }

  const barHeightPt = Math.max(16, pxToPt(blk.heightPx));
  const barNode = buildCode128VectorContent(
    coupon.code,
    Math.max(60, availWidthPt - margin[0] - margin[2]),
    barHeightPt,
    blk.foregroundColor || "#0f172a",
    blk.showCodeText,
    blk.align
  );
  return { margin, ...(barNode as object) } as Content;
}

async function renderBlockToPdfContent(
  blk: CardBlock,
  coupon: ShopCouponDto,
  shopName: string,
  availWidthPt: number
): Promise<Content> {
  if (blk.kind !== "row") {
    return renderLeafToPdfContent(blk, coupon, shopName, availWidthPt);
  }

  const [leftPct, rightPct] = (() => {
    switch (blk.ratio) {
      case "35-65":
        return [0.35, 0.65];
      case "65-35":
        return [0.65, 0.35];
      case "30-70":
        return [0.3, 0.7];
      case "70-30":
        return [0.7, 0.3];
      default:
        return [0.5, 0.5];
    }
  })();

  const gapPt = pxToPt(blk.gapPx);
  const leftW = Math.max(40, (availWidthPt - gapPt) * leftPct);
  const rightW = Math.max(40, (availWidthPt - gapPt) * rightPct);

  const leftStack: Content[] = [];
  for (const child of blk.leftBlocks) {
    leftStack.push(await renderLeafToPdfContent(child, coupon, shopName, leftW));
  }
  const rightStack: Content[] = [];
  for (const child of blk.rightBlocks) {
    rightStack.push(await renderLeafToPdfContent(child, coupon, shopName, rightW));
  }

  return {
    margin: [
      pxToPt(blk.margin.left),
      pxToPt(blk.margin.top),
      pxToPt(blk.margin.right),
      pxToPt(blk.margin.bottom),
    ],
    columnGap: gapPt,
    columns: [
      { width: `${Math.round(leftPct * 100)}%`, stack: leftStack },
      { width: `${Math.round(rightPct * 100)}%`, stack: rightStack },
    ],
  };
}

async function renderSingleCouponCardCell(
  template: CouponCardTemplate,
  coupon: ShopCouponDto,
  shopName: string,
  cardWidthPt: number,
  printCfg: A4PrintConfig
): Promise<Content> {
  const { container } = template;
  const padL = pxToPt(container.padding.left);
  const padR = pxToPt(container.padding.right);
  const padT = pxToPt(container.padding.top);
  const padB = pxToPt(container.padding.bottom);
  const innerWidth = Math.max(60, cardWidthPt - padL - padR);

  const blockContents: Content[] = [];
  if (container.accentBarColor && container.accentBarHeight > 0) {
    blockContents.push({
      canvas: [
        {
          type: "rect",
          x: 0,
          y: 0,
          w: innerWidth,
          h: Math.max(2, pxToPt(container.accentBarHeight)),
          color: container.accentBarColor,
        },
      ],
      margin: [0, 0, 0, 4],
    });
  }

  for (const blk of template.blocks) {
    blockContents.push(await renderBlockToPdfContent(blk, coupon, shopName, innerWidth));
  }

  const borderW =
    container.borderStyle !== "none" && container.borderWidth > 0
      ? Math.max(0.6, pxToPt(container.borderWidth))
      : printCfg.showCutLines
        ? 0.5
        : 0;
  const borderCol =
    container.borderStyle !== "none" && container.borderWidth > 0
      ? container.borderColor || PDF_COLORS.border
      : "#94a3b8";
  const isDashed =
    container.borderStyle === "dashed" ||
    (container.borderStyle === "none" && printCfg.showCutLines);

  return {
    unbreakable: true,
    table: {
      widths: ["*"],
      ...(printCfg.cardHeightMm > 0 ? { heights: [mmToPt(printCfg.cardHeightMm)] } : {}),
      body: [
        [
          {
            stack: blockContents,
            fillColor: container.backgroundColor || "#ffffff",
            margin: [padL, padT, padR, padB],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => borderW,
      vLineWidth: () => borderW,
      hLineColor: () => borderCol,
      vLineColor: () => borderCol,
      ...(isDashed
        ? {
            hLineStyle: () => ({ dash: { length: 4, space: 3 } }),
            vLineStyle: () => ({ dash: { length: 4, space: 3 } }),
          }
        : {}),
    },
  };
}

/** Generates an A4 multi-column printable coupon sheet PDF as Uint8Array. */
export async function generateCouponSheetPdfBytes(
  coupons: ShopCouponDto[],
  template: CouponCardTemplate,
  printCfg: A4PrintConfig,
  shopName: string
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const pageWidthMm = printCfg.orientation === "landscape" ? 297 : 210;
  const marginPt = mmToPt(printCfg.pageMarginMm);
  const gapPt = mmToPt(printCfg.gapMm);
  const usableWidthPt = mmToPt(pageWidthMm) - marginPt * 2;
  const cols = printCfg.columns;
  const cardWidthPt = (usableWidthPt - gapPt * (cols - 1)) / cols;

  const rowsContent: Content[] = [];
  for (let i = 0; i < coupons.length; i += cols) {
    const slice = coupons.slice(i, i + cols);
    const rowCols: Column[] = [];
    for (let c = 0; c < cols; c++) {
      const item = slice[c];
      if (item) {
        const cell = await renderSingleCouponCardCell(template, item, shopName, cardWidthPt, printCfg);
        rowCols.push({ width: cardWidthPt, stack: [cell] });
      } else {
        rowCols.push({ width: cardWidthPt, text: "" });
      }
    }
    rowsContent.push({
      columns: rowCols,
      columnGap: gapPt,
      margin: [0, 0, 0, gapPt],
      unbreakable: true,
    });
  }

  const docDef: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: printCfg.orientation,
    pageMargins: [marginPt, marginPt, marginPt, marginPt],
    defaultStyle: {
      font: "IBMPlexSansThai",
      fontSize: 10,
      color: PDF_COLORS.ink,
    },
    content: rowsContent,
  };

  const buf = await pdfMake.createPdf(docDef).getBuffer();
  return new Uint8Array(buf);
}
