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
  if (blk.kind === "box") {
    const padX = pxToPt(blk.padding.left + blk.padding.right);
    const innerW = Math.max(24, availWidthPt - pxToPt(blk.margin.left + blk.margin.right) - padX);
    const gapPt = pxToPt(blk.gapPx);

    let innerContent: Content;
    if (blk.flexDirection === "row" && blk.blocks.length > 0) {
      const colW = Math.max(
        18,
        (innerW - gapPt * Math.max(0, blk.blocks.length - 1)) / blk.blocks.length
      );
      const rowCols: Column[] = [];
      for (const child of blk.blocks) {
        const node = await renderBlockToPdfContent(child, coupon, shopName, colW);
        rowCols.push({ width: "*", stack: [node] });
      }
      innerContent = { columns: rowCols, columnGap: gapPt };
    } else {
      const stackNodes: Content[] = [];
      for (const child of blk.blocks) {
        stackNodes.push(await renderBlockToPdfContent(child, coupon, shopName, innerW));
      }
      innerContent = { stack: stackNodes.length > 0 ? stackNodes : [{ text: " " }] };
    }

    const boxMargin: [number, number, number, number] = [
      pxToPt(blk.margin.left),
      pxToPt(blk.margin.top),
      pxToPt(blk.margin.right),
      pxToPt(blk.margin.bottom),
    ];

    if (blk.backgroundColor || blk.borderWidth > 0) {
      const bw = blk.borderWidth > 0 ? Math.max(0.5, pxToPt(blk.borderWidth)) : 0;
      return {
        margin: boxMargin,
        table: {
          widths: ["*"],
          body: [
            [
              {
                stack: [innerContent],
                fillColor: blk.backgroundColor || undefined,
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
          hLineWidth: () => bw,
          vLineWidth: () => bw,
          hLineColor: () => blk.borderColor || "transparent",
          vLineColor: () => blk.borderColor || "transparent",
          hLineStyle: () =>
            blk.borderStyle === "dashed" ? { dash: { length: 3, space: 2 } } : null,
          vLineStyle: () =>
            blk.borderStyle === "dashed" ? { dash: { length: 3, space: 2 } } : null,
          paddingLeft: () => 0,
          paddingRight: () => 0,
          paddingTop: () => 0,
          paddingBottom: () => 0,
        },
      };
    }

    return {
      stack: [innerContent],
      margin: [
        boxMargin[0] + pxToPt(blk.padding.left),
        boxMargin[1] + pxToPt(blk.padding.top),
        boxMargin[2] + pxToPt(blk.padding.right),
        boxMargin[3] + pxToPt(blk.padding.bottom),
      ],
    };
  }

  if (blk.kind !== "columns") {
    return renderLeafToPdfContent(blk, coupon, shopName, availWidthPt);
  }

  const slots = blk.columns.length > 0 ? blk.columns : [];
  if (slots.length === 0) {
    return { text: "" };
  }
  const totalWeight = slots.reduce((s, col) => s + Math.max(1, col.widthWeight || 1), 0);
  const gapPt = pxToPt(blk.gapPx);
  const usableForCols = Math.max(40, availWidthPt - gapPt * Math.max(0, slots.length - 1));

  const pdfCols: Column[] = [];
  for (const col of slots) {
    const weight = Math.max(1, col.widthWeight || 1);
    const frac = weight / totalWeight;
    const colWidthPt = Math.max(24, usableForCols * frac);
    const innerColWidth = Math.max(
      18,
      colWidthPt - pxToPt(col.padding.left) - pxToPt(col.padding.right)
    );

    const childStack: Content[] = [];
    for (const child of col.blocks) {
      childStack.push(await renderLeafToPdfContent(child, coupon, shopName, innerColWidth));
    }
    if (childStack.length === 0) {
      childStack.push({ text: " " });
    }

    const hasColBox =
      Boolean(col.backgroundColor) ||
      col.borderWidth > 0 ||
      col.padding.top > 0 ||
      col.padding.bottom > 0 ||
      col.padding.left > 0 ||
      col.padding.right > 0;

    if (hasColBox) {
      pdfCols.push({
        width: `${(frac * 100).toFixed(2)}%`,
        table: {
          widths: ["*"],
          body: [
            [
              {
                stack: childStack,
                ...(col.backgroundColor ? { fillColor: col.backgroundColor } : {}),
                margin: [
                  pxToPt(col.padding.left),
                  pxToPt(col.padding.top),
                  pxToPt(col.padding.right),
                  pxToPt(col.padding.bottom),
                ],
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => (col.borderWidth > 0 ? pxToPt(col.borderWidth) : 0),
          vLineWidth: () => (col.borderWidth > 0 ? pxToPt(col.borderWidth) : 0),
          hLineColor: () => col.borderColor || "#cbd5e1",
          vLineColor: () => col.borderColor || "#cbd5e1",
        },
      });
    } else {
      pdfCols.push({
        width: `${(frac * 100).toFixed(2)}%`,
        stack: childStack,
      });
    }
  }

  return {
    margin: [
      pxToPt(blk.margin.left),
      pxToPt(blk.margin.top),
      pxToPt(blk.margin.right),
      pxToPt(blk.margin.bottom),
    ],
    columnGap: gapPt,
    columns: pdfCols,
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
