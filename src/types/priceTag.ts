import type { ShopProductDto } from "./shop";
import {
  zeroBox,
  type BoxSpacing,
  type CardBlock,
  type ColumnsCardBlock,
  type LeafCardBlock,
} from "./couponCard";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";
import { getUnitShortLabel } from "../lib/shopMeasures";

/**
 * Price tag container deliberately has NO borderRadius property:
 * all price tags are strictly 0px sharp rectangular corners for clean straight cutting.
 */
export interface PriceTagContainerStyle {
  backgroundColor: string;
  padding: BoxSpacing;
  accentBarColor: string;
  accentBarHeight: number;
}

export interface PriceTagTemplate {
  container: PriceTagContainerStyle;
  blocks: CardBlock[];
}

export type PriceTagHeightMode = "manual" | "auto_content" | "auto_rows";

/**
 * Flush-grid A4 print configuration: gap is always 0mm so adjacent tags touch edge-to-edge
 * and can be sliced cleanly with a straight ruler/guillotine cutter.
 */
export interface PriceTagA4Config {
  columns: 1 | 2 | 3 | 4 | 5;
  orientation: "portrait" | "landscape";
  pageMarginMm: number;
  tagHeightMm: number;
  heightMode?: PriceTagHeightMode;
  targetRowsPerPage?: number;
  cutLineStyle: "solid" | "dashed" | "none";
  cutLineColor: string;
}

export interface PriceTagPrintItem {
  product: ShopProductDto;
  qty: number;
}

export const PRICE_TAG_VARIABLES: Array<{ token: string; label: string }> = [
  { token: "{{shop_name}}", label: "ชื่อร้านค้า" },
  { token: "{{name}}", label: "ชื่อสินค้า" },
  { token: "{{price}}", label: "ราคาขาย" },
  { token: "{{price_unit}}", label: "ราคา/หน่วย" },
  { token: "{{unit}}", label: "หน่วยขาย" },
  { token: "{{sku}}", label: "รหัส SKU" },
  { token: "{{barcode}}", label: "บาร์โค้ด" },
  { token: "{{category}}", label: "หมวดหมู่" },
  { token: "{{print_date}}", label: "วันที่พิมพ์ (พ.ศ.)" },
];

export function resolveProductUnitLabel(product: ShopProductDto): string {
  if (product.unit_name && product.unit_name.trim()) return product.unit_name.trim();
  return getUnitShortLabel(product.base_unit);
}

export function resolveProductBarcodeValue(product: ShopProductDto): string {
  const bc = (product.barcode ?? "").trim();
  return bc || product.sku || "00000000";
}

export function resolvePriceTagTemplateText(
  raw: string,
  product: ShopProductDto,
  shopName: string
): string {
  const unit = resolveProductUnitLabel(product);
  const priceStr = formatBaht(product.sale_price);
  const priceUnitStr = `${priceStr} บ./${unit}`;
  const todayIso = new Date().toISOString().slice(0, 10);
  const printDate = formatThaiDate(todayIso);
  const barcode = resolveProductBarcodeValue(product);

  return raw
    .replaceAll("{{shop_name}}", shopName)
    .replaceAll("{{name}}", product.name)
    .replaceAll("{{price}}", priceStr)
    .replaceAll("{{price_unit}}", priceUnitStr)
    .replaceAll("{{unit}}", unit)
    .replaceAll("{{sku}}", product.sku)
    .replaceAll("{{barcode}}", barcode)
    .replaceAll("{{category}}", product.category_name || "-")
    .replaceAll("{{print_date}}", printDate);
}

export function expandPriceTagItems(items: PriceTagPrintItem[]): ShopProductDto[] {
  const result: ShopProductDto[] = [];
  for (const it of items) {
    const count = Math.max(0, Math.min(2000, Math.floor(it.qty)));
    for (let i = 0; i < count; i++) {
      result.push(it.product);
    }
  }
  return result;
}

const PX_TO_MM = 0.264583;
const MM_TO_PX = 1 / PX_TO_MM;

/**
 * Replaces template tokens with realistic worst-case Thai sample text
 * so line-wrapping estimation never underestimates height and clips content.
 */
function expandTokensForMeasure(raw: string): string {
  return raw
    .replaceAll("{{shop_name}}", "ร้านค้าสหกรณ์ประจำหมู่บ้าน")
    .replaceAll("{{name}}", "สินค้าตัวอย่างชื่อยาวปานกลาง ขนาด 600 มล.")
    .replaceAll("{{price}}", "1,250.00")
    .replaceAll("{{price_unit}}", "1,250.00 บ./ชิ้น")
    .replaceAll("{{unit}}", "ชิ้น")
    .replaceAll("{{sku}}", "SKU-000123")
    .replaceAll("{{barcode}}", "8850123456789")
    .replaceAll("{{category}}", "เครื่องดื่มและอาหาร")
    .replaceAll("{{print_date}}", "27 ธ.ค. 2569");
}

function estimateWrappedLineCount(rawText: string, fontSize: number, availWidthPx: number): number {
  const expanded = expandTokensForMeasure(rawText);
  const safeWidth = Math.max(48, availWidthPx);
  // Thai glyphs + tone marks average ~0.58 * fontSize width
  const charsPerLine = Math.max(4, Math.floor(safeWidth / Math.max(5, fontSize * 0.58)));
  let totalLines = 0;
  for (const para of expanded.split("\n")) {
    totalLines += Math.max(1, Math.ceil(para.length / charsPerLine));
  }
  return Math.max(1, totalLines);
}

function estimateLeafHeightPx(blk: LeafCardBlock, availWidthPx: number): number {
  const mY = blk.margin.top + blk.margin.bottom;
  const pY = blk.padding.top + blk.padding.bottom;
  const bY = blk.borderWidth > 0 ? blk.borderWidth * 2 : 0;
  const innerW = Math.max(40, availWidthPx - blk.margin.left - blk.margin.right - blk.padding.left - blk.padding.right);

  switch (blk.kind) {
    case "spacer":
      return blk.heightPx;
    case "divider":
      return mY + Math.max(2, blk.thickness);
    case "text": {
      const lines = estimateWrappedLineCount(blk.text, blk.fontSize, innerW);
      // Thai vowels/tone marks require generous ~1.55x line height to never clip
      return mY + pY + bY + Math.ceil(lines * blk.fontSize * 1.55) + 2;
    }
    case "badge": {
      const lines = estimateWrappedLineCount(blk.text, blk.fontSize, innerW);
      return mY + pY + bY + Math.ceil(lines * blk.fontSize * 1.45) + 4;
    }
    case "image":
      return mY + pY + bY + blk.heightPx + 2;
    case "barcode": {
      const textH = blk.showCodeText ? 18 : 0;
      return mY + pY + bY + blk.heightPx + textH + 4;
    }
  }
}

/**
 * Estimates the vertical height (in mm) required to comfortably fit all
 * blocks, wrapped Thai text, padding, and accent bar without clipping.
 */
export function estimatePriceTagContentHeightMm(
  template: PriceTagTemplate,
  config?: Pick<PriceTagA4Config, "columns" | "orientation" | "pageMarginMm">
): number {
  const { container, blocks } = template;
  const pageW = (config?.orientation ?? "portrait") === "landscape" ? 297 : 210;
  const pageMargin = config?.pageMarginMm ?? 8;
  const cols = config?.columns ?? 3;
  const tagWidthMm = Math.max(30, (pageW - pageMargin * 2) / cols);
  const tagInnerWidthPx = Math.max(
    60,
    tagWidthMm * MM_TO_PX - container.padding.left - container.padding.right
  );

  let totalPx =
    (container.accentBarColor && container.accentBarHeight > 0 ? container.accentBarHeight : 0) +
    container.padding.top +
    container.padding.bottom;

  for (const blk of blocks) {
    if (blk.kind !== "columns") {
      totalPx += estimateLeafHeightPx(blk, tagInnerWidthPx);
    } else {
      const mY = blk.margin.top + blk.margin.bottom;
      const pY = blk.padding.top + blk.padding.bottom;
      const bY = blk.borderWidth > 0 ? blk.borderWidth * 2 : 0;
      const rowInnerW = Math.max(
        50,
        tagInnerWidthPx -
          blk.margin.left -
          blk.margin.right -
          blk.padding.left -
          blk.padding.right -
          blk.gapPx * Math.max(0, blk.columns.length - 1)
      );
      const totalWeight =
        blk.columns.reduce((sum, c) => sum + Math.max(1, c.widthWeight || 1), 0) || 1;
      let maxColPx = 0;
      for (const col of blk.columns) {
        const colW = Math.max(
          36,
          (rowInnerW * Math.max(1, col.widthWeight || 1)) / totalWeight -
            col.padding.left -
            col.padding.right
        );
        const colPad =
          col.padding.top + col.padding.bottom + (col.borderWidth > 0 ? col.borderWidth * 2 : 0);
        const colBlocksPx = col.blocks.reduce(
          (sum, child) => sum + estimateLeafHeightPx(child, colW),
          0
        );
        maxColPx = Math.max(maxColPx, colPad + colBlocksPx);
      }
      totalPx += mY + pY + bY + maxColPx;
    }
  }

  // Convert CSS px to mm + generous 7mm safety buffer (rounded up) so content never clips
  const mm = Math.ceil(totalPx * PX_TO_MM + 7);
  return Math.max(22, Math.min(150, mm));
}

/**
 * Resolves the effective tag height (mm) according to heightMode:
 * - "auto_content": fits all blocks automatically (width-aware + Thai safety margin)
 * - "auto_rows": divides printable A4 height evenly by targetRowsPerPage (zero wasted bottom strip)
 * - "manual": uses config.tagHeightMm directly
 */
export function resolveEffectiveTagHeightMm(
  template: PriceTagTemplate,
  config: PriceTagA4Config
): number {
  const mode = config.heightMode ?? "manual";
  if (mode === "auto_content") {
    return estimatePriceTagContentHeightMm(template, config);
  }
  if (mode === "auto_rows") {
    const pageH = config.orientation === "landscape" ? 210 : 297;
    const printableH = Math.max(40, pageH - config.pageMarginMm * 2);
    const rows = Math.max(1, Math.min(16, Math.floor(config.targetRowsPerPage ?? 8)));
    return Math.max(15, Math.floor((printableH / rows) * 10) / 10);
  }
  return Math.max(15, config.tagHeightMm || 35);
}

export function computePriceTagGridMetrics(config: PriceTagA4Config) {
  const pageW = config.orientation === "landscape" ? 297 : 210;
  const pageH = config.orientation === "landscape" ? 210 : 297;
  const printableW = Math.max(40, pageW - config.pageMarginMm * 2);
  const printableH = Math.max(40, pageH - config.pageMarginMm * 2);
  const tagWidthMm = printableW / config.columns;
  const rowsPerPage = Math.max(1, Math.floor(printableH / Math.max(12, config.tagHeightMm)));
  const perPage = rowsPerPage * config.columns;
  return { pageW, pageH, printableW, printableH, tagWidthMm, rowsPerPage, perPage };
}

export const DEFAULT_PRICE_TAG_A4_CONFIG: PriceTagA4Config = {
  columns: 3,
  orientation: "portrait",
  pageMarginMm: 8,
  tagHeightMm: 35,
  heightMode: "auto_content",
  targetRowsPerPage: 8,
  cutLineStyle: "solid",
  cutLineColor: "#94a3b8",
};

export const PRICE_TAG_SIZE_PRESETS: Array<{
  id: string;
  label: string;
  desc: string;
  config: Partial<PriceTagA4Config>;
}> = [
  {
    id: "shelf_3col",
    label: "3 คอลัมน์มาตรฐาน",
    desc: "สูง 35mm (~24 ป้าย/แผ่น)",
    config: { columns: 3, orientation: "portrait", pageMarginMm: 8, tagHeightMm: 35 },
  },
  {
    id: "compact_4col",
    label: "4 คอลัมน์ประหยัด",
    desc: "สูง 30mm (~36 ป้าย/แผ่น)",
    config: { columns: 4, orientation: "portrait", pageMarginMm: 6, tagHeightMm: 30 },
  },
  {
    id: "large_2col",
    label: "2 คอลัมน์ป้ายใหญ่",
    desc: "สูง 50mm (~10 ป้าย/แผ่น)",
    config: { columns: 2, orientation: "portrait", pageMarginMm: 8, tagHeightMm: 50 },
  },
];

export function createSampleProduct(): ShopProductDto {
  return {
    id: 0,
    uuid: "sample-product",
    sku: "SKU-0001",
    barcode: "8850123456789",
    name: "น้ำดื่มชุมชน ขนาด 600 มล.",
    category_id: 1,
    category_name: "เครื่องดื่ม",
    sale_mode: "unit",
    measure_group: "unit",
    base_unit: "unit",
    unit_name: "ขวด",
    cost_price: 5,
    sale_price: 10,
    stock_qty: 120,
    min_stock: 10,
    stale_days_override: null,
    last_sold_at: null,
    alert_status: "normal",
    days_since_last_sale: null,
    is_active: true,
    updated_at: "",
  };
}

export function normalizePriceTagTemplate(raw: unknown): PriceTagTemplate {
  const fallback = structuredClone(STARTER_PRICE_TAG_PRESETS.classic.template);
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as { container?: Partial<PriceTagContainerStyle>; blocks?: CardBlock[] };
  return {
    container: {
      backgroundColor: obj.container?.backgroundColor || "#ffffff",
      padding: obj.container?.padding ?? zeroBox(8),
      accentBarColor: obj.container?.accentBarColor ?? "#1d4ed8",
      accentBarHeight: typeof obj.container?.accentBarHeight === "number" ? obj.container.accentBarHeight : 4,
    },
    blocks: Array.isArray(obj.blocks) ? obj.blocks : fallback.blocks,
  };
}

export function createNewPriceTagLeafBlock(kind: LeafCardBlock["kind"]): LeafCardBlock {
  const id = `pt_${Math.random().toString(36).slice(2, 9)}`;
  const base = {
    margin: { top: 2, right: 0, bottom: 2, left: 0 },
    padding: zeroBox(0),
    align: "center" as const,
    backgroundColor: "",
    borderColor: "",
    borderWidth: 0,
    borderRadius: 4,
  };
  switch (kind) {
    case "text":
      return {
        ...base,
        id,
        kind: "text",
        text: "{{name}}",
        fontSize: 12,
        fontWeight: "bold",
        color: "#0f172a",
      };
    case "badge":
      return {
        ...base,
        id,
        kind: "badge",
        text: "฿{{price}}",
        fontSize: 18,
        color: "#ffffff",
        backgroundColor: "#dc2626",
        borderColor: "",
        borderWidth: 0,
        borderRadius: 4,
        padding: { top: 3, right: 10, bottom: 3, left: 10 },
      };
    case "image":
      return {
        ...base,
        id,
        kind: "image",
        dataUrl: "",
        widthPx: 44,
        heightPx: 32,
        objectFit: "contain",
      };
    case "barcode":
      return {
        ...base,
        id,
        kind: "barcode",
        format: "code128",
        heightPx: 26,
        showCodeText: true,
        foregroundColor: "#0f172a",
      };
    case "divider":
      return {
        ...base,
        id,
        kind: "divider",
        lineStyle: "dashed",
        thickness: 1,
        lineColor: "#cbd5e1",
      };
    case "spacer":
      return {
        ...base,
        id,
        kind: "spacer",
        heightPx: 6,
      };
  }
}

export function createNewPriceTagBlock(kind: CardBlock["kind"]): CardBlock {
  if (kind === "columns") {
    const blk: ColumnsCardBlock = {
      id: `ptc_${Math.random().toString(36).slice(2, 9)}`,
      kind: "columns",
      margin: { top: 2, right: 0, bottom: 2, left: 0 },
      padding: zeroBox(0),
      align: "center",
      backgroundColor: "",
      borderColor: "",
      borderWidth: 0,
      borderRadius: 0,
      gapPx: 6,
      columns: [
        {
          id: `col_${Math.random().toString(36).slice(2, 8)}`,
          widthWeight: 3,
          verticalAlign: "center",
          padding: zeroBox(2),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
          blocks: [
            {
              ...createNewPriceTagLeafBlock("text"),
              text: "{{name}}",
              align: "left",
              fontSize: 11,
              fontWeight: "bold",
            } as LeafCardBlock,
          ],
        },
        {
          id: `col_${Math.random().toString(36).slice(2, 8)}`,
          widthWeight: 2,
          verticalAlign: "center",
          padding: zeroBox(2),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
          blocks: [
            {
              ...createNewPriceTagLeafBlock("badge"),
              text: "฿{{price}}",
              fontSize: 15,
            } as LeafCardBlock,
          ],
        },
      ],
    };
    return blk;
  }
  return createNewPriceTagLeafBlock(kind);
}

export const STARTER_PRICE_TAG_PRESETS: Record<
  "classic" | "bold_promo" | "two_col_barcode",
  { label: string; template: PriceTagTemplate; printConfig: PriceTagA4Config }
> = {
  classic: {
    label: "มินิมาร์ทคลาสสิก",
    printConfig: { ...DEFAULT_PRICE_TAG_A4_CONFIG, columns: 3, tagHeightMm: 35 },
    template: {
      container: {
        backgroundColor: "#ffffff",
        padding: { top: 6, right: 8, bottom: 6, left: 8 },
        accentBarColor: "#1d4ed8",
        accentBarHeight: 4,
      },
      blocks: [
        {
          id: "pt_classic_name",
          kind: "text",
          text: "{{name}}",
          fontSize: 12,
          fontWeight: "bold",
          color: "#0f172a",
          align: "left",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "pt_classic_price",
          kind: "text",
          text: "฿{{price}} / {{unit}}",
          fontSize: 18,
          fontWeight: "bold",
          color: "#1e3a8a",
          align: "right",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "pt_classic_bc",
          kind: "barcode",
          format: "code128",
          heightPx: 22,
          showCodeText: true,
          foregroundColor: "#0f172a",
          align: "center",
          margin: { top: 2, right: 0, bottom: 0, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
      ],
    },
  },
  bold_promo: {
    label: "ป้ายเหลือง-แดงตัวใหญ่",
    printConfig: { ...DEFAULT_PRICE_TAG_A4_CONFIG, columns: 3, tagHeightMm: 38 },
    template: {
      container: {
        backgroundColor: "#fefce8",
        padding: { top: 6, right: 8, bottom: 6, left: 8 },
        accentBarColor: "#dc2626",
        accentBarHeight: 6,
      },
      blocks: [
        {
          id: "pt_promo_shop",
          kind: "text",
          text: "{{shop_name}} • {{category}}",
          fontSize: 9,
          fontWeight: "bold",
          color: "#b91c1c",
          align: "center",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "pt_promo_name",
          kind: "text",
          text: "{{name}}",
          fontSize: 12,
          fontWeight: "bold",
          color: "#0f172a",
          align: "center",
          margin: { top: 0, right: 0, bottom: 4, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "pt_promo_badge",
          kind: "badge",
          text: "฿{{price}}",
          fontSize: 22,
          color: "#ffffff",
          backgroundColor: "#dc2626",
          borderColor: "#991b1b",
          borderWidth: 1,
          borderRadius: 6,
          align: "center",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: { top: 3, right: 14, bottom: 3, left: 14 },
        },
        {
          id: "pt_promo_unit",
          kind: "text",
          text: "ต่อ {{unit}} • รหัส {{sku}}",
          fontSize: 9,
          fontWeight: "normal",
          color: "#475569",
          align: "center",
          margin: { top: 2, right: 0, bottom: 0, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
      ],
    },
  },
  two_col_barcode: {
    label: "2 คอลัมน์ + บาร์โค้ด",
    printConfig: { ...DEFAULT_PRICE_TAG_A4_CONFIG, columns: 2, tagHeightMm: 36 },
    template: {
      container: {
        backgroundColor: "#ffffff",
        padding: { top: 6, right: 8, bottom: 6, left: 8 },
        accentBarColor: "#0f172a",
        accentBarHeight: 4,
      },
      blocks: [
        {
          id: "pt_2col_row",
          kind: "columns",
          gapPx: 8,
          margin: zeroBox(0),
          padding: zeroBox(0),
          align: "center",
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
          columns: [
            {
              id: "pt_2col_left",
              widthWeight: 3,
              verticalAlign: "center",
              padding: zeroBox(2),
              backgroundColor: "",
              borderColor: "",
              borderWidth: 0,
              borderRadius: 0,
              blocks: [
                {
                  id: "pt_2col_cat",
                  kind: "text",
                  text: "{{category}}",
                  fontSize: 9,
                  fontWeight: "bold",
                  color: "#1d4ed8",
                  align: "left",
                  margin: { top: 0, right: 0, bottom: 1, left: 0 },
                  padding: zeroBox(0),
                  backgroundColor: "",
                  borderColor: "",
                  borderWidth: 0,
                  borderRadius: 0,
                },
                {
                  id: "pt_2col_name",
                  kind: "text",
                  text: "{{name}}",
                  fontSize: 12,
                  fontWeight: "bold",
                  color: "#0f172a",
                  align: "left",
                  margin: { top: 0, right: 0, bottom: 3, left: 0 },
                  padding: zeroBox(0),
                  backgroundColor: "",
                  borderColor: "",
                  borderWidth: 0,
                  borderRadius: 0,
                },
                {
                  id: "pt_2col_bc",
                  kind: "barcode",
                  format: "code128",
                  heightPx: 22,
                  showCodeText: true,
                  foregroundColor: "#0f172a",
                  align: "left",
                  margin: zeroBox(0),
                  padding: zeroBox(0),
                  backgroundColor: "",
                  borderColor: "",
                  borderWidth: 0,
                  borderRadius: 0,
                },
              ],
            },
            {
              id: "pt_2col_right",
              widthWeight: 2,
              verticalAlign: "center",
              padding: { top: 4, right: 4, bottom: 4, left: 4 },
              backgroundColor: "#eff6ff",
              borderColor: "#bfdbfe",
              borderWidth: 1,
              borderRadius: 4,
              blocks: [
                {
                  id: "pt_2col_price",
                  kind: "text",
                  text: "฿{{price}}",
                  fontSize: 20,
                  fontWeight: "bold",
                  color: "#1e3a8a",
                  align: "center",
                  margin: zeroBox(0),
                  padding: zeroBox(0),
                  backgroundColor: "",
                  borderColor: "",
                  borderWidth: 0,
                  borderRadius: 0,
                },
                {
                  id: "pt_2col_unit",
                  kind: "text",
                  text: "ต่อ {{unit}}",
                  fontSize: 10,
                  fontWeight: "bold",
                  color: "#334155",
                  align: "center",
                  margin: { top: 2, right: 0, bottom: 0, left: 0 },
                  padding: zeroBox(0),
                  backgroundColor: "",
                  borderColor: "",
                  borderWidth: 0,
                  borderRadius: 0,
                },
              ],
            },
          ],
        },
      ],
    },
  },
};
