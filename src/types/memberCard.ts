import type { ShopMemberDto } from "./shop";
import type { CouponCardTemplate } from "./couponCard";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";

export type MemberCardSide = "front" | "back";
export type MemberCardPrintMode = "front_and_back" | "front_only" | "back_only";

export interface MemberCardTemplate {
  enableBackSide: boolean;
  front: CouponCardTemplate;
  back: CouponCardTemplate;
}

export interface MemberCardA4Config {
  cardWidthMm: number;
  cardHeightMm: number;
  columns: 1 | 2 | 3;
  orientation: "portrait" | "landscape";
  pageMarginMm: number;
  gapMm: number;
  showCutLines: boolean;
  mirrorBackSide: boolean;
}

export const DEFAULT_MEMBER_CARD_A4_CONFIG: MemberCardA4Config = {
  cardWidthMm: 85.6, // CR80 standard ID card width
  cardHeightMm: 54,  // CR80 standard ID card height
  columns: 2,
  orientation: "portrait",
  pageMarginMm: 8,
  gapMm: 4,
  showCutLines: true,
  mirrorBackSide: true,
};

export const MEMBER_CARD_SIZE_PRESETS: Array<{
  label: string;
  widthMm: number;
  heightMm: number;
  columns: 1 | 2 | 3;
}> = [
  { label: "CR80 บัตรประชาชน (85.6×54 มม.)", widthMm: 85.6, heightMm: 54, columns: 2 },
  { label: "นามบัตร (90×55 มม.)", widthMm: 90, heightMm: 55, columns: 2 },
  { label: "บัตรขนาดใหญ่ (100×65 มม.)", widthMm: 100, heightMm: 65, columns: 2 },
];

export const MEMBER_CARD_VARIABLES: Array<{ token: string; label: string }> = [
  { token: "{{shop_name}}", label: "ชื่อร้านค้า" },
  { token: "{{member_code}}", label: "รหัสสมาชิก" },
  { token: "{{full_name}}", label: "ชื่อ-นามสกุล" },
  { token: "{{house_no}}", label: "บ้านเลขที่" },
  { token: "{{zone_name}}", label: "คุ้ม/โซน" },
  { token: "{{address}}", label: "ที่อยู่รวม" },
  { token: "{{phone}}", label: "เบอร์โทร" },
  { token: "{{joined_date}}", label: "วันที่สมัคร" },
  { token: "{{share_units}}", label: "จำนวนหุ้น" },
  { token: "{{share_capital}}", label: "ทุนเรือนหุ้น" },
  { token: "{{credit_limit}}", label: "วงเงินเชื่อ" },
  { token: "{{status}}", label: "สถานะสมาชิก" },
];

function memberStatusLabel(status: ShopMemberDto["status"]): string {
  switch (status) {
    case "active":
      return "ใช้งานปกติ";
    case "inactive":
      return "พักใช้งาน";
    case "resigned":
      return "ลาออก";
    default:
      return status;
  }
}

export function interpolateMemberText(
  raw: string,
  member: ShopMemberDto,
  shopName: string
): string {
  const address =
    member.house_no && member.zone_name
      ? `บ้านเลขที่ ${member.house_no} ${member.zone_name}`
      : member.house_no
        ? `บ้านเลขที่ ${member.house_no}`
        : member.address_note || member.zone_name || "-";

  return raw
    .replaceAll("{{shop_name}}", shopName || "ร้านค้ากองทุนหมู่บ้าน")
    .replaceAll("{{member_code}}", member.member_code || "-")
    .replaceAll("{{full_name}}", member.full_name || "-")
    .replaceAll("{{house_no}}", member.house_no || "-")
    .replaceAll("{{zone_name}}", member.zone_name || "-")
    .replaceAll("{{address}}", address)
    .replaceAll("{{phone}}", member.phone || "-")
    .replaceAll("{{joined_date}}", member.joined_date ? formatThaiDate(member.joined_date) : "-")
    .replaceAll("{{share_units}}", `${member.share_units.toLocaleString("th-TH")} หุ้น`)
    .replaceAll("{{share_capital}}", `${formatBaht(member.share_capital)} บาท`)
    .replaceAll("{{credit_limit}}", member.credit_limit > 0 ? `${formatBaht(member.credit_limit)} บาท` : "ไม่มีวงเงินเชื่อ")
    .replaceAll("{{status}}", memberStatusLabel(member.status));
}

export function createSampleMember(): ShopMemberDto {
  return {
    id: 0,
    uuid: "sample-member",
    member_code: "SHM-0001",
    resident_id: null,
    resident_code: "RES-000001",
    house_no: "12/3",
    zone_name: "คุ้มเหนือ",
    full_name: "นายสมชาย ใจดี",
    phone: "081-234-5678",
    address_note: "บ้านเลขที่ 12/3 คุ้มเหนือ",
    joined_date: "2026-01-15",
    registration_fee_paid: 50,
    share_units: 10,
    share_capital: 1000,
    credit_limit: 2000,
    credit_balance: 0,
    status: "active",
    note: "",
    created_at: "",
    updated_at: "",
  };
}

const ZERO_SPACING = { top: 0, right: 0, bottom: 0, left: 0 };

function makeFaceBase(accentColor: string): CouponCardTemplate {
  return {
    container: {
      backgroundColor: "#ffffff",
      backgroundImage: null,
      borderColor: "#cbd5e1",
      borderWidth: 1,
      borderStyle: "solid",
      borderRadius: 8,
      padding: { top: 10, right: 12, bottom: 10, left: 12 },
      accentBarColor: accentColor,
      accentBarHeight: 6,
      fontFamily: "IBM Plex Sans Thai",
    },
    blocks: [],
  };
}

export function createBlankMemberCardTemplate(): MemberCardTemplate {
  return {
    enableBackSide: true,
    front: makeFaceBase("#1d4ed8"),
    back: makeFaceBase("#1e293b"),
  };
}

export function createDefaultMemberCardTemplate(): MemberCardTemplate {
  return {
    enableBackSide: true,
    front: {
      container: {
        backgroundColor: "#ffffff",
        backgroundImage: null,
        borderColor: "#bfdbfe",
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 10,
        padding: { top: 10, right: 12, bottom: 8, left: 12 },
        accentBarColor: "#1d4ed8",
        accentBarHeight: 6,
        fontFamily: "IBM Plex Sans Thai",
      },
      blocks: [
        {
          id: "mc_f_header",
          kind: "box",
          label: "ส่วนหัวบัตร",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "nowrap",
          gapPx: 6,
          widthMode: "full",
          borderStyle: "solid",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: ZERO_SPACING,
          align: "left",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
          blocks: [
            {
              id: "mc_f_shop",
              kind: "text",
              label: "ชื่อร้านค้า",
              text: "{{shop_name}}",
              fontSize: 11,
              fontWeight: "bold",
              color: "#1e3a8a",
              margin: ZERO_SPACING,
              padding: ZERO_SPACING,
              align: "left",
              backgroundColor: "transparent",
              borderColor: "transparent",
              borderWidth: 0,
              borderRadius: 0,
            },
            {
              id: "mc_f_badge",
              kind: "badge",
              label: "ป้ายบัตรสมาชิก",
              text: "บัตรสมาชิก",
              fontSize: 9,
              color: "#1d4ed8",
              widthMode: "auto",
              margin: ZERO_SPACING,
              padding: { top: 2, right: 7, bottom: 2, left: 7 },
              align: "right",
              backgroundColor: "#dbeafe",
              borderColor: "#93c5fd",
              borderWidth: 1,
              borderRadius: 99,
            },
          ],
        },
        {
          id: "mc_f_div",
          kind: "divider",
          label: "เส้นคั่นหัวบัตร",
          lineStyle: "solid",
          thickness: 1,
          lineColor: "#e2e8f0",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: ZERO_SPACING,
          align: "center",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_f_name",
          kind: "text",
          label: "ชื่อสมาชิก",
          text: "{{full_name}}",
          fontSize: 16,
          fontWeight: "bold",
          color: "#0f172a",
          margin: { top: 0, right: 0, bottom: 2, left: 0 },
          padding: ZERO_SPACING,
          align: "left",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_f_addr",
          kind: "text",
          label: "ที่อยู่ / บ้านเลขที่",
          text: "{{address}}  •  โทร {{phone}}",
          fontSize: 9.5,
          fontWeight: "normal",
          color: "#475569",
          margin: { top: 0, right: 0, bottom: 4, left: 0 },
          padding: ZERO_SPACING,
          align: "left",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_f_meta",
          kind: "text",
          label: "รหัสสมาชิก / วันที่สมัคร",
          text: "รหัส: {{member_code}}  |  สมัครเมื่อ: {{joined_date}}",
          fontSize: 9,
          fontWeight: "bold",
          color: "#1d4ed8",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: ZERO_SPACING,
          align: "left",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_f_barcode",
          kind: "barcode",
          label: "บาร์โค้ดสแกน POS",
          format: "code128",
          heightPx: 34,
          showCodeText: true,
          foregroundColor: "#0f172a",
          margin: { top: 2, right: 0, bottom: 0, left: 0 },
          padding: { top: 3, right: 4, bottom: 2, left: 4 },
          align: "center",
          backgroundColor: "#f8fafc",
          borderColor: "#e2e8f0",
          borderWidth: 1,
          borderRadius: 6,
        },
      ],
    },
    back: {
      container: {
        backgroundColor: "#f8fafc",
        backgroundImage: null,
        borderColor: "#cbd5e1",
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 10,
        padding: { top: 10, right: 12, bottom: 10, left: 12 },
        accentBarColor: "#1e293b",
        accentBarHeight: 6,
        fontFamily: "IBM Plex Sans Thai",
      },
      blocks: [
        {
          id: "mc_b_title",
          kind: "text",
          label: "หัวข้อด้านหลัง",
          text: "เงื่อนไขการใช้บัตรสมาชิก",
          fontSize: 11,
          fontWeight: "bold",
          color: "#0f172a",
          margin: { top: 0, right: 0, bottom: 4, left: 0 },
          padding: ZERO_SPACING,
          align: "center",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_b_div",
          kind: "divider",
          label: "เส้นคั่น",
          lineStyle: "dashed",
          thickness: 1,
          lineColor: "#cbd5e1",
          margin: { top: 0, right: 0, bottom: 6, left: 0 },
          padding: ZERO_SPACING,
          align: "center",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
        {
          id: "mc_b_row",
          kind: "box",
          label: "เงื่อนไข + QR",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "nowrap",
          gapPx: 8,
          widthMode: "full",
          borderStyle: "solid",
          margin: ZERO_SPACING,
          padding: ZERO_SPACING,
          align: "left",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
          blocks: [
            {
              id: "mc_b_rules",
              kind: "text",
              label: "ข้อความเงื่อนไข",
              text: "1. โปรดแสดงบัตรทุกครั้งเมื่อซื้อสินค้าเพื่อสะสมยอดเฉลี่ยคืน\n2. บัตรนี้เป็นสิทธิ์เฉพาะสมาชิก ไม่สามารถโอนสิทธิ์ให้ผู้อื่น\n3. หากบัตรชำรุดหรือสูญหาย โปรดแจ้ง {{shop_name}}\n4. ข้อมูลหุ้น/วงเงิน ณ วันที่พิมพ์: {{share_units}} ({{share_capital}})",
              fontSize: 8.5,
              fontWeight: "normal",
              color: "#334155",
              lineHeight: 1.45,
              margin: ZERO_SPACING,
              padding: ZERO_SPACING,
              align: "left",
              backgroundColor: "transparent",
              borderColor: "transparent",
              borderWidth: 0,
              borderRadius: 0,
            },
            {
              id: "mc_b_qr",
              kind: "barcode",
              label: "QR รหัสสมาชิก",
              format: "qr",
              heightPx: 54,
              showCodeText: true,
              foregroundColor: "#0f172a",
              margin: ZERO_SPACING,
              padding: { top: 3, right: 3, bottom: 2, left: 3 },
              align: "center",
              backgroundColor: "#ffffff",
              borderColor: "#cbd5e1",
              borderWidth: 1,
              borderRadius: 6,
            },
          ],
        },
        {
          id: "mc_b_footer",
          kind: "text",
          label: "ข้อความท้ายบัตร",
          text: "สแกนเพื่อผูกสมาชิกที่หน้าขาย POS • {{shop_name}}",
          fontSize: 8,
          fontWeight: "normal",
          color: "#64748b",
          margin: { top: 8, right: 0, bottom: 0, left: 0 },
          padding: ZERO_SPACING,
          align: "center",
          backgroundColor: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
        },
      ],
    },
  };
}

export function normalizeMemberCardTemplate(rawJson: string | null | undefined): MemberCardTemplate {
  if (!rawJson) return createDefaultMemberCardTemplate();
  try {
    const parsed = JSON.parse(rawJson) as Partial<MemberCardTemplate>;
    const def = createDefaultMemberCardTemplate();
    return {
      enableBackSide: typeof parsed.enableBackSide === "boolean" ? parsed.enableBackSide : true,
      front: parsed.front && Array.isArray(parsed.front.blocks) ? parsed.front : def.front,
      back: parsed.back && Array.isArray(parsed.back.blocks) ? parsed.back : def.back,
    };
  } catch {
    return createDefaultMemberCardTemplate();
  }
}

export function normalizeMemberCardA4Config(
  rawJson: string | null | undefined
): MemberCardA4Config {
  if (!rawJson) return { ...DEFAULT_MEMBER_CARD_A4_CONFIG };
  try {
    const parsed = JSON.parse(rawJson) as Partial<MemberCardA4Config>;
    return {
      cardWidthMm: Number(parsed.cardWidthMm) > 30 ? Number(parsed.cardWidthMm) : 85.6,
      cardHeightMm: Number(parsed.cardHeightMm) > 20 ? Number(parsed.cardHeightMm) : 54,
      columns: parsed.columns === 1 || parsed.columns === 3 ? parsed.columns : 2,
      orientation: parsed.orientation === "landscape" ? "landscape" : "portrait",
      pageMarginMm: Number.isFinite(parsed.pageMarginMm) ? Number(parsed.pageMarginMm) : 8,
      gapMm: Number.isFinite(parsed.gapMm) ? Number(parsed.gapMm) : 4,
      showCutLines: typeof parsed.showCutLines === "boolean" ? parsed.showCutLines : true,
      mirrorBackSide: typeof parsed.mirrorBackSide === "boolean" ? parsed.mirrorBackSide : true,
    };
  } catch {
    return { ...DEFAULT_MEMBER_CARD_A4_CONFIG };
  }
}
