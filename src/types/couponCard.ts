import type { ShopCouponDto } from "./shop";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";

export interface BoxSpacing {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type BlockAlign = "left" | "center" | "right";
export type CardBlockKind =
  | "text"
  | "badge"
  | "image"
  | "barcode"
  | "divider"
  | "spacer"
  | "row";

export interface BaseBlockStyle {
  margin: BoxSpacing;
  padding: BoxSpacing;
  align: BlockAlign;
  backgroundColor: string; // "" or hex
  borderColor: string; // "" or hex
  borderWidth: number;
  borderRadius: number;
}

export interface TextCardBlock extends BaseBlockStyle {
  id: string;
  kind: "text";
  text: string;
  fontSize: number;
  fontWeight: "normal" | "bold";
  color: string;
}

export interface BadgeCardBlock extends BaseBlockStyle {
  id: string;
  kind: "badge";
  text: string;
  fontSize: number;
  color: string;
}

export interface ImageCardBlock extends BaseBlockStyle {
  id: string;
  kind: "image";
  dataUrl: string; // Base64 Data URL
  widthPx: number;
  heightPx: number;
  objectFit: "contain" | "cover";
}

export interface BarcodeCardBlock extends BaseBlockStyle {
  id: string;
  kind: "barcode";
  format: "code128" | "qr";
  heightPx: number;
  showCodeText: boolean;
  foregroundColor: string;
}

export interface DividerCardBlock extends BaseBlockStyle {
  id: string;
  kind: "divider";
  lineStyle: "solid" | "dashed";
  thickness: number;
  lineColor: string;
}

export interface SpacerCardBlock extends BaseBlockStyle {
  id: string;
  kind: "spacer";
  heightPx: number;
}

export type LeafCardBlock =
  | TextCardBlock
  | BadgeCardBlock
  | ImageCardBlock
  | BarcodeCardBlock
  | DividerCardBlock
  | SpacerCardBlock;

export interface RowCardBlock extends BaseBlockStyle {
  id: string;
  kind: "row";
  ratio: "50-50" | "35-65" | "65-35" | "30-70" | "70-30";
  gapPx: number;
  leftBlocks: LeafCardBlock[];
  rightBlocks: LeafCardBlock[];
}

export type CardBlock = LeafCardBlock | RowCardBlock;

export interface CardContainerStyle {
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: "solid" | "dashed" | "none";
  borderRadius: number;
  padding: BoxSpacing;
  accentBarColor: string; // "" for none, or top accent stripe color
  accentBarHeight: number;
}

export interface CouponCardTemplate {
  container: CardContainerStyle;
  blocks: CardBlock[];
}

export interface A4PrintConfig {
  columns: 1 | 2 | 3;
  orientation: "portrait" | "landscape";
  pageMarginMm: number;
  gapMm: number;
  cardHeightMm: number; // 0 = auto
  showCutLines: boolean;
}

export const TEMPLATE_VARIABLES: Array<{ token: string; label: string }> = [
  { token: "{{shop_name}}", label: "ชื่อร้านค้า" },
  { token: "{{name}}", label: "ชื่อแคมเปญ" },
  { token: "{{discount}}", label: "มูลค่าส่วนลด" },
  { token: "{{min_purchase}}", label: "ยอดซื้อขั้นต่ำ" },
  { token: "{{expire_date}}", label: "วันหมดอายุ" },
  { token: "{{code}}", label: "รหัสคูปอง" },
];

export function formatCouponDiscountText(coupon: Pick<ShopCouponDto, "discount_type" | "discount_value">): string {
  return coupon.discount_type === "fixed"
    ? `ลด ${formatBaht(coupon.discount_value)} บาท`
    : `ลด ${coupon.discount_value}%`;
}

export function resolveCouponTemplateText(
  raw: string,
  coupon: ShopCouponDto,
  shopName: string
): string {
  const minText =
    coupon.min_purchase > 0 ? `ขั้นต่ำ ${formatBaht(coupon.min_purchase)} บ.` : "ไม่มีขั้นต่ำ";
  const expText = coupon.end_date ? formatThaiDate(coupon.end_date) : "ไม่จำกัดวันหมดอายุ";
  const startText = coupon.start_date ? formatThaiDate(coupon.start_date) : "-";

  return raw
    .replaceAll("{{code}}", coupon.code)
    .replaceAll("{{name}}", coupon.name)
    .replaceAll("{{discount}}", formatCouponDiscountText(coupon))
    .replaceAll("{{min_purchase}}", minText)
    .replaceAll("{{start_date}}", startText)
    .replaceAll("{{expire_date}}", expText)
    .replaceAll("{{shop_name}}", shopName);
}

export function zeroBox(v = 0): BoxSpacing {
  return { top: v, right: v, bottom: v, left: v };
}

export function makeBlockId(): string {
  return `blk_${Math.random().toString(36).slice(2, 9)}`;
}

export function createNewLeafBlock(kind: LeafCardBlock["kind"]): LeafCardBlock {
  const id = makeBlockId();
  const base: BaseBlockStyle = {
    margin: { top: 4, right: 0, bottom: 4, left: 0 },
    padding: zeroBox(0),
    align: "center",
    backgroundColor: "",
    borderColor: "",
    borderWidth: 0,
    borderRadius: 6,
  };
  switch (kind) {
    case "text":
      return {
        ...base,
        id,
        kind: "text",
        text: "{{name}}",
        fontSize: 12,
        fontWeight: "normal",
        color: "#0f172a",
      };
    case "badge":
      return {
        ...base,
        id,
        kind: "badge",
        text: "{{discount}}",
        fontSize: 18,
        color: "#1e3a8a",
        backgroundColor: "#dbeafe",
        borderColor: "#93c5fd",
        borderWidth: 1,
        borderRadius: 8,
        padding: { top: 6, right: 14, bottom: 6, left: 14 },
      };
    case "image":
      return {
        ...base,
        id,
        kind: "image",
        dataUrl: "",
        widthPx: 72,
        heightPx: 48,
        objectFit: "contain",
      };
    case "barcode":
      return {
        ...base,
        id,
        kind: "barcode",
        format: "code128",
        heightPx: 38,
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
        margin: { top: 6, right: 0, bottom: 6, left: 0 },
      };
    case "spacer":
      return {
        ...base,
        id,
        kind: "spacer",
        heightPx: 10,
        margin: zeroBox(0),
      };
  }
}

export function createNewBlock(kind: CardBlockKind): CardBlock {
  if (kind === "row") {
    return {
      id: makeBlockId(),
      kind: "row",
      margin: { top: 4, right: 0, bottom: 4, left: 0 },
      padding: zeroBox(0),
      align: "left",
      backgroundColor: "",
      borderColor: "",
      borderWidth: 0,
      borderRadius: 6,
      ratio: "65-35",
      gapPx: 10,
      leftBlocks: [
        {
          ...createNewLeafBlock("text"),
          align: "left",
          fontWeight: "bold",
          fontSize: 13,
          text: "{{discount}}",
        } as TextCardBlock,
        {
          ...createNewLeafBlock("text"),
          align: "left",
          fontSize: 10,
          color: "#475569",
          text: "{{min_purchase}} • หมดอายุ {{expire_date}}",
        } as TextCardBlock,
      ],
      rightBlocks: [
        {
          ...createNewLeafBlock("barcode"),
          format: "qr",
          heightPx: 56,
        } as BarcodeCardBlock,
      ],
    };
  }
  return createNewLeafBlock(kind);
}

export const DEFAULT_A4_PRINT_CONFIG: A4PrintConfig = {
  columns: 2,
  orientation: "portrait",
  pageMarginMm: 10,
  gapMm: 6,
  cardHeightMm: 0,
  showCutLines: true,
};

export const STARTER_CARD_PRESETS: Record<
  "standard" | "minimal" | "promo_banner",
  { label: string; description: string; template: CouponCardTemplate; printConfig: A4PrintConfig }
> = {
  standard: {
    label: "บัตรส่วนลดมาตรฐาน",
    description: "หัวชื่อร้าน + ป้ายส่วนลดเด่น + เงื่อนไข + บาร์โค้ดสแกน POS",
    printConfig: { ...DEFAULT_A4_PRINT_CONFIG, columns: 2 },
    template: {
      container: {
        backgroundColor: "#ffffff",
        borderColor: "#1e3a8a",
        borderWidth: 1.5,
        borderStyle: "solid",
        borderRadius: 10,
        padding: { top: 10, right: 12, bottom: 10, left: 12 },
        accentBarColor: "#1d4ed8",
        accentBarHeight: 5,
      },
      blocks: [
        {
          id: "std_shop",
          kind: "text",
          text: "{{shop_name}}",
          fontSize: 10,
          fontWeight: "bold",
          color: "#1d4ed8",
          align: "center",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "std_title",
          kind: "text",
          text: "{{name}}",
          fontSize: 12,
          fontWeight: "bold",
          color: "#0f172a",
          align: "center",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "std_badge",
          kind: "badge",
          text: "{{discount}}",
          fontSize: 18,
          color: "#1e3a8a",
          align: "center",
          backgroundColor: "#eff6ff",
          borderColor: "#bfdbfe",
          borderWidth: 1,
          borderRadius: 8,
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: { top: 6, right: 14, bottom: 6, left: 14 },
        },
        {
          id: "std_meta",
          kind: "text",
          text: "{{min_purchase}} • ใช้ได้ถึง {{expire_date}}",
          fontSize: 9.5,
          fontWeight: "normal",
          color: "#475569",
          align: "center",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "std_div",
          kind: "divider",
          lineStyle: "dashed",
          thickness: 1,
          lineColor: "#cbd5e1",
          align: "center",
          margin: { top: 4, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "std_bar",
          kind: "barcode",
          format: "code128",
          heightPx: 34,
          showCodeText: true,
          foregroundColor: "#0f172a",
          align: "center",
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
      ],
    },
  },
  minimal: {
    label: "ตั๋วคูปองมินิมอล (2 คอลัมน์ในใบ)",
    description: "ประหยัดกระดาษ วางข้อความซ้าย + QR/บาร์โค้ดขวา พร้อมกรอบเส้นประ",
    printConfig: { ...DEFAULT_A4_PRINT_CONFIG, columns: 2 },
    template: {
      container: {
        backgroundColor: "#f8fafc",
        borderColor: "#64748b",
        borderWidth: 1,
        borderStyle: "dashed",
        borderRadius: 8,
        padding: { top: 10, right: 12, bottom: 10, left: 12 },
        accentBarColor: "",
        accentBarHeight: 0,
      },
      blocks: [
        {
          id: "min_row",
          kind: "row",
          ratio: "65-35",
          gapPx: 10,
          align: "left",
          margin: zeroBox(0),
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
          leftBlocks: [
            {
              id: "min_shop",
              kind: "text",
              text: "{{shop_name}} • {{name}}",
              fontSize: 9.5,
              fontWeight: "bold",
              color: "#334155",
              align: "left",
              margin: { top: 0, right: 0, bottom: 3, left: 0 },
              padding: zeroBox(0),
              backgroundColor: "",
              borderColor: "",
              borderWidth: 0,
              borderRadius: 0,
            },
            {
              id: "min_disc",
              kind: "text",
              text: "{{discount}}",
              fontSize: 16,
              fontWeight: "bold",
              color: "#047857",
              align: "left",
              margin: { top: 0, right: 0, bottom: 3, left: 0 },
              padding: zeroBox(0),
              backgroundColor: "",
              borderColor: "",
              borderWidth: 0,
              borderRadius: 0,
            },
            {
              id: "min_exp",
              kind: "text",
              text: "{{min_purchase}}\nหมดอายุ: {{expire_date}}",
              fontSize: 8.5,
              fontWeight: "normal",
              color: "#64748b",
              align: "left",
              margin: zeroBox(0),
              padding: zeroBox(0),
              backgroundColor: "",
              borderColor: "",
              borderWidth: 0,
              borderRadius: 0,
            },
          ],
          rightBlocks: [
            {
              id: "min_qr",
              kind: "barcode",
              format: "qr",
              heightPx: 58,
              showCodeText: true,
              foregroundColor: "#0f172a",
              align: "center",
              margin: zeroBox(0),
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
  },
  promo_banner: {
    label: "บัตรโปรโมชั่นพร้อมรูปภาพ",
    description: "มีบล็อกรูปภาพ/โลโก้ด้านบน + ป้ายส่วนลดสีทอง/เขียว + บาร์โค้ด",
    printConfig: { ...DEFAULT_A4_PRINT_CONFIG, columns: 2 },
    template: {
      container: {
        backgroundColor: "#ffffff",
        borderColor: "#059669",
        borderWidth: 1.5,
        borderStyle: "solid",
        borderRadius: 12,
        padding: { top: 12, right: 14, bottom: 12, left: 14 },
        accentBarColor: "#059669",
        accentBarHeight: 6,
      },
      blocks: [
        {
          id: "prm_img",
          kind: "image",
          dataUrl: "",
          widthPx: 84,
          heightPx: 48,
          objectFit: "contain",
          align: "center",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 8,
        },
        {
          id: "prm_title",
          kind: "text",
          text: "{{shop_name}} — {{name}}",
          fontSize: 11,
          fontWeight: "bold",
          color: "#065f46",
          align: "center",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "prm_badge",
          kind: "badge",
          text: "{{discount}}",
          fontSize: 19,
          color: "#065f46",
          align: "center",
          backgroundColor: "#ecfdf5",
          borderColor: "#6ee7b7",
          borderWidth: 1,
          borderRadius: 8,
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: { top: 6, right: 16, bottom: 6, left: 16 },
        },
        {
          id: "prm_meta",
          kind: "text",
          text: "เงื่อนไข: {{min_purchase}} | ถึง {{expire_date}}",
          fontSize: 9,
          fontWeight: "normal",
          color: "#475569",
          align: "center",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "prm_bar",
          kind: "barcode",
          format: "code128",
          heightPx: 34,
          showCodeText: true,
          foregroundColor: "#0f172a",
          align: "center",
          margin: zeroBox(0),
          padding: zeroBox(0),
          backgroundColor: "",
          borderColor: "",
          borderWidth: 0,
          borderRadius: 0,
        },
      ],
    },
  },
};
