import type { CanvasElement, Column, Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { ShopProductDto } from "../types/shop";
import type { CardBlock, LeafCardBlock } from "../types/couponCard";
import {
  computePriceTagGridMetrics,
  resolvePriceTagTemplateText,
  resolveProductBarcodeValue,
  type PriceTagA4Config,
  type PriceTagTemplate,
} from "../types/priceTag";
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
  const targetWidth = Math.min(maxWidthPt, Math.max(54, encoded.totalModules * 0.85));
  const modulePt = targetWidth / encoded.totalModules;

  const rects: CanvasElement[] = encoded.bars.map((b) => ({
    type: "rect",
    x: b.x * modulePt,
    y: 0,
    w: b.w * modulePt,
    h: heightPt,
    color: color || "#0f172a",
  }));

  const stack: Content[] = [{ canvas: rects, alignment: align }];
  if (showText) {
    stack.push({
      text: encoded.sanitizedText,
      fontSize: 6.5,
      bold: true,
      color: color || "#0f172a",
      alignment: align,
      margin: [0, 1.5, 0, 0],
    });
  }
  return { stack };
}

async function renderLeafToPdfContent(
  blk: LeafCardBlock,
  product: ShopProductDto,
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
    const resolved = resolvePriceTagTemplateText(blk.text, product, shopName);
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
    const resolved = resolvePriceTagTemplateText(blk.text, product, shopName);
    const badgeTable: Content = {
      table: {
        widths: ["auto"],
        body: [
          [
            {
              text: resolved,
              bold: true,
              fontSize: Math.max(7, pxToPt(blk.fontSize)),
              color: blk.color || "#ffffff",
              fillColor: blk.backgroundColor || "#dc2626",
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
        hLineWidth: () => (blk.borderWidth > 0 ? Math.max(0.5, pxToPt(blk.borderWidth)) : 0),
        vLineWidth: () => (blk.borderWidth > 0 ? Math.max(0.5, pxToPt(blk.borderWidth)) : 0),
        hLineColor: () => blk.borderColor || "transparent",
        vLineColor: () => blk.borderColor || "transparent",
        paddingLeft: () => 0,
        paddingRight: () => 0,
        paddingTop: () => 0,
        paddingBottom: () => 0,
      },
    };
    if (blk.align === "center") {
      return { columns: [{ width: "*", text: "" }, { width: "auto", ...badgeTable }, { width: "*", text: "" }], margin };
    }
    if (blk.align === "right") {
      return { columns: [{ width: "*", text: "" }, { width: "auto", ...badgeTable }], margin };
    }
    return { columns: [{ width: "auto", ...badgeTable }, { width: "*", text: "" }], margin };
  }

  if (blk.kind === "image") {
    if (!blk.dataUrl) return { text: "", margin: [0, 0, 0, 0] };
    return {
      image: blk.dataUrl,
      fit: [
        Math.min(availWidthPt, Math.max(12, pxToPt(blk.widthPx))),
        Math.max(12, pxToPt(blk.heightPx)),
      ],
      alignment: blk.align,
      margin,
    };
  }

  // barcode / qr
  const codeValue = resolveProductBarcodeValue(product);
  const maxW = Math.max(36, availWidthPt - margin[0] - margin[2]);
  if (blk.format === "qr") {
    const qrSize = Math.min(maxW, Math.max(20, pxToPt(blk.heightPx)));
    const qrNode = await buildExactQrNode(codeValue, qrSize, {
      foreground: blk.foregroundColor || "#0f172a",
      background: "#ffffff",
    });
    const qrStack: Content[] = [qrNode];
    if (blk.showCodeText) {
      qrStack.push({
        text: codeValue,
        fontSize: 6.5,
        bold: true,
        color: blk.foregroundColor || "#0f172a",
        alignment: "center",
        margin: [0, 1.5, 0, 0],
      });
    }
    const qrWrap: Content = { stack: qrStack };
    if (blk.align === "center") {
      return {
        margin,
        columns: [
          { width: "*", text: "" },
          { width: qrSize + 4, ...qrWrap },
          { width: "*", text: "" },
        ],
      };
    }
    if (blk.align === "right") {
      return {
        margin,
        columns: [
          { width: "*", text: "" },
          { width: qrSize + 4, ...qrWrap },
        ],
      };
    }
    return { margin, ...qrWrap };
  }

  return {
    stack: [
      buildCode128VectorContent(
        codeValue,
        maxW,
        Math.max(14, pxToPt(blk.heightPx)),
        blk.foregroundColor || "#0f172a",
        blk.showCodeText,
        blk.align
      ),
    ],
    margin,
  };
}

async function renderBlockToPdfContent(
  blk: CardBlock,
  product: ShopProductDto,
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
        const node = await renderBlockToPdfContent(child, product, shopName, colW);
        rowCols.push({ width: "*", stack: [node] });
      }
      innerContent = { columns: rowCols, columnGap: gapPt };
    } else {
      const stackNodes: Content[] = [];
      for (const child of blk.blocks) {
        stackNodes.push(await renderBlockToPdfContent(child, product, shopName, innerW));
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
    return renderLeafToPdfContent(blk, product, shopName, availWidthPt);
  }

  const gapPt = pxToPt(blk.gapPx);
  const totalWeight = blk.columns.reduce((sum, c) => sum + Math.max(1, c.widthWeight || 1), 0) || 1;
  const usableWidth = Math.max(24, availWidthPt - gapPt * Math.max(0, blk.columns.length - 1));

  const cols: Column[] = [];
  for (const col of blk.columns) {
    const ratio = Math.max(1, col.widthWeight || 1) / totalWeight;
    const colW = Math.max(18, usableWidth * ratio);
    const padX = pxToPt(col.padding.left + col.padding.right);
    const childNodes: Content[] = [];
    for (const child of col.blocks) {
      childNodes.push(
        await renderLeafToPdfContent(child, product, shopName, Math.max(14, colW - padX))
      );
    }

    const colContent: Content =
      col.backgroundColor || col.borderWidth > 0
        ? {
            table: {
              widths: ["*"],
              body: [
                [
                  {
                    stack: childNodes.length > 0 ? childNodes : [{ text: " " }],
                    fillColor: col.backgroundColor || undefined,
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
              hLineWidth: () => (col.borderWidth > 0 ? Math.max(0.5, pxToPt(col.borderWidth)) : 0),
              vLineWidth: () => (col.borderWidth > 0 ? Math.max(0.5, pxToPt(col.borderWidth)) : 0),
              hLineColor: () => col.borderColor || "transparent",
              vLineColor: () => col.borderColor || "transparent",
              paddingLeft: () => 0,
              paddingRight: () => 0,
              paddingTop: () => 0,
              paddingBottom: () => 0,
            },
          }
        : {
            stack: childNodes.length > 0 ? childNodes : [{ text: " " }],
            margin: [
              pxToPt(col.padding.left),
              pxToPt(col.padding.top),
              pxToPt(col.padding.right),
              pxToPt(col.padding.bottom),
            ],
          };

    cols.push({
      width: colW,
      stack: [colContent],
    });
  }

  return {
    columns: cols,
    columnGap: gapPt,
    margin: [
      pxToPt(blk.margin.left),
      pxToPt(blk.margin.top),
      pxToPt(blk.margin.right),
      pxToPt(blk.margin.bottom),
    ],
  };
}

async function buildSingleTagCellContent(
  product: ShopProductDto,
  template: PriceTagTemplate,
  shopName: string,
  tagWidthPt: number
): Promise<Content> {
  const { container, blocks } = template;
  const padL = pxToPt(container.padding.left);
  const padR = pxToPt(container.padding.right);
  const padT = pxToPt(container.padding.top);
  const padB = pxToPt(container.padding.bottom);
  const innerWidth = Math.max(24, tagWidthPt - padL - padR);

  const stack: Content[] = [];

  // Optional sharp top accent bar (0px radius)
  if (container.accentBarColor && container.accentBarHeight > 0) {
    stack.push({
      canvas: [
        {
          type: "rect",
          x: 0,
          y: 0,
          w: tagWidthPt,
          h: pxToPt(container.accentBarHeight),
          color: container.accentBarColor,
        },
      ],
      margin: [0, 0, 0, 0],
    });
  }

  const bodyBlocks: Content[] = [];
  for (const blk of blocks) {
    bodyBlocks.push(await renderBlockToPdfContent(blk, product, shopName, innerWidth));
  }

  stack.push({
    stack: bodyBlocks.length > 0 ? bodyBlocks : [{ text: " " }],
    margin: [padL, padT, padR, padB],
  });

  return { stack };
}

/**
 * Generates a vector-exact A4 PDF sheet of Product Price Tags arranged in a
 * zero-gap flush grid (0mm gap, 0px border-radius) with shared cutting hairlines.
 */
export async function generatePriceTagSheetPdfBytes(
  products: ShopProductDto[],
  template: PriceTagTemplate,
  config: PriceTagA4Config,
  shopName: string
): Promise<Uint8Array> {
  const pdfMake = await createPdfMakeInstance();
  const metrics = computePriceTagGridMetrics(config);

  const marginPt = mmToPt(config.pageMarginMm);
  const tagWidthPt = mmToPt(metrics.tagWidthMm);
  const tagHeightPt = mmToPt(config.tagHeightMm);

  const content: Content[] = [];
  const totalPages = Math.max(1, Math.ceil(products.length / metrics.perPage));

  const lineW = config.cutLineStyle === "none" ? 0 : 0.5;
  const lineColor = config.cutLineColor || "#94a3b8";

  for (let p = 0; p < totalPages; p++) {
    const slice = products.slice(p * metrics.perPage, (p + 1) * metrics.perPage);
    const totalRows = Math.ceil(slice.length / config.columns);
    const tableBody: Content[][] = [];

    for (let r = 0; r < totalRows; r++) {
      const rowCells: Content[] = [];
      for (let c = 0; c < config.columns; c++) {
        const idx = r * config.columns + c;
        const prod = slice[idx];
        if (!prod) {
          rowCells.push({ text: "" });
        } else {
          const cellContent = await buildSingleTagCellContent(
            prod,
            template,
            shopName,
            tagWidthPt
          );
          rowCells.push({
            stack: [cellContent],
            fillColor: template.container.backgroundColor || "#ffffff",
          });
        }
      }
      tableBody.push(rowCells);
    }

    content.push({
      table: {
        widths: Array.from({ length: config.columns }, () => tagWidthPt),
        heights: () => tagHeightPt,
        dontBreakRows: true,
        body: tableBody,
      },
      layout: {
        hLineWidth: () => lineW,
        vLineWidth: () => lineW,
        hLineColor: () => lineColor,
        vLineColor: () => lineColor,
        hLineStyle: () =>
          config.cutLineStyle === "dashed" ? { dash: { length: 3, space: 2 } } : null,
        vLineStyle: () =>
          config.cutLineStyle === "dashed" ? { dash: { length: 3, space: 2 } } : null,
        paddingLeft: () => 0,
        paddingRight: () => 0,
        paddingTop: () => 0,
        paddingBottom: () => 0,
      },
      ...(p < totalPages - 1 ? { pageBreak: "after" as const } : {}),
    });
  }

  const docDefinition: TDocumentDefinitions = {
    pageSize: "A4",
    pageOrientation: config.orientation,
    pageMargins: [marginPt, marginPt, marginPt, marginPt],
    defaultStyle: {
      font: "IBMPlexSansThai",
      fontSize: 9,
      color: PDF_COLORS.ink,
    },
    content,
  };

  const buf = await pdfMake.createPdf(docDefinition).getBuffer();
  return new Uint8Array(buf);
}
