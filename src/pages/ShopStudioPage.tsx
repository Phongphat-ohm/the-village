import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  CreditCard,
  Edit3,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Star,
  Tag,
  TicketPercent,
  Trash2,
} from "lucide-react";
import type {
  ShopCardTemplateDto,
  ShopCategoryDto,
  ShopCouponDto,
  ShopMemberDto,
  ShopProductDto,
  ShopSettings,
} from "../types/shop";
import {
  createSampleMember,
  DEFAULT_MEMBER_CARD_A4_CONFIG,
  normalizeMemberCardA4Config,
  normalizeMemberCardTemplate,
  type MemberCardA4Config,
  type MemberCardTemplate,
} from "../types/memberCard";
import {
  DEFAULT_A4_PRINT_CONFIG,
  normalizeCardTemplate,
  type A4PrintConfig,
  type CouponCardTemplate,
} from "../types/couponCard";
import {
  computePriceTagGridMetrics,
  createSampleProduct,
  DEFAULT_PRICE_TAG_A4_CONFIG,
  normalizePriceTagTemplate,
  resolveEffectiveTagHeightMm,
  type PriceTagA4Config,
  type PriceTagTemplate,
} from "../types/priceTag";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { formatThaiDate } from "../lib/format";
import { getAllDesignerFonts } from "../lib/designerFonts";
import { swal } from "../lib/swal";
import { PriceTagRenderer } from "../components/shop/pricetags/PriceTagRenderer";
import { CouponCardRenderer } from "../components/shop/coupons/CouponCardRenderer";
import { MemberCardRenderer } from "../components/shop/members/MemberCardRenderer";

const PriceTagDesignerModal = lazy(() =>
  import("../components/shop/pricetags/PriceTagDesignerModal").then((m) => ({
    default: m.PriceTagDesignerModal,
  }))
);
const CouponCardDesignerModal = lazy(() =>
  import("../components/shop/coupons/CouponCardDesignerModal").then((m) => ({
    default: m.CouponCardDesignerModal,
  }))
);
const MemberCardDesignerModal = lazy(() =>
  import("../components/shop/members/MemberCardDesignerModal").then((m) => ({
    default: m.MemberCardDesignerModal,
  }))
);

type TemplateKind = "price_tag" | "coupon" | "member_card";
type FilterKind = "all" | TemplateKind;

interface UnifiedTemplateItem {
  kind: TemplateKind;
  dto: ShopCardTemplateDto;
  parsedPriceTag?: PriceTagTemplate;
  parsedPriceTagCfg?: PriceTagA4Config;
  parsedCoupon?: CouponCardTemplate;
  parsedCouponCfg?: A4PrintConfig;
  parsedMemberCard?: MemberCardTemplate;
  parsedMemberCardCfg?: MemberCardA4Config;
}

const SAMPLE_COUPON: ShopCouponDto = {
  id: 0,
  uuid: "sample-coupon",
  code: "SALE-7K9M2X",
  name: "คูปองส่วนลดพิเศษร้านค้าชุมชน",
  discount_type: "fixed",
  discount_value: 20,
  max_discount_amount: null,
  min_purchase: 100,
  start_date: null,
  end_date: "2026-12-31",
  max_uses: 1,
  max_uses_per_member: 1,
  used_count: 0,
  stackable: false,
  is_active: true,
  updated_at: "",
};

export default function ShopStudioPage() {
  const [priceTagTemplates, setPriceTagTemplates] = useState<ShopCardTemplateDto[]>(
    () => getShopCache<ShopCardTemplateDto[]>("price_tag_templates") ?? []
  );
  const [couponTemplates, setCouponTemplates] = useState<ShopCardTemplateDto[]>(
    () => getShopCache<ShopCardTemplateDto[]>("card_templates") ?? []
  );
  const [memberCardTemplates, setMemberCardTemplates] = useState<ShopCardTemplateDto[]>(
    () => getShopCache<ShopCardTemplateDto[]>("member_card_templates") ?? []
  );
  const [members, setMembers] = useState<ShopMemberDto[]>(
    () => getShopCache<ShopMemberDto[]>("members") ?? []
  );
  const [products, setProducts] = useState<ShopProductDto[]>(
    () => getShopCache<ShopProductDto[]>("products_all") ?? []
  );
  const [categories, setCategories] = useState<ShopCategoryDto[]>(
    () => getShopCache<ShopCategoryDto[]>("categories") ?? []
  );
  const [coupons, setCoupons] = useState<ShopCouponDto[]>(
    () => getShopCache<ShopCouponDto[]>("coupons") ?? []
  );
  const [shopName, setShopName] = useState(
    () => getShopCache<ShopSettings>("settings")?.shop_name ?? "ร้านค้าประจำหมู่บ้าน"
  );
  const [loading, setLoading] = useState(
    () =>
      getShopCache<ShopCardTemplateDto[]>("price_tag_templates") === null &&
      getShopCache<ShopCardTemplateDto[]>("card_templates") === null
  );

  const [filterKind, setFilterKind] = useState<FilterKind>("all");
  const [search, setSearch] = useState("");

  // Active Designer Modal state
  const [priceTagModal, setPriceTagModal] = useState<{
    open: boolean;
    templateId: number | null;
    startAsNew: boolean;
  }>({ open: false, templateId: null, startAsNew: false });

  const [couponModal, setCouponModal] = useState<{
    open: boolean;
    templateId: number | null;
    startAsNew: boolean;
  }>({ open: false, templateId: null, startAsNew: false });

  const [memberCardModal, setMemberCardModal] = useState<{
    open: boolean;
    templateId: number | null;
    startAsNew: boolean;
  }>({ open: false, templateId: null, startAsNew: false });

  const loadAll = useCallback(async () => {
    const hasCache =
      getShopCache<ShopCardTemplateDto[]>("price_tag_templates") !== null ||
      getShopCache<ShopCardTemplateDto[]>("card_templates") !== null ||
      getShopCache<ShopCardTemplateDto[]>("member_card_templates") !== null;
    if (!hasCache) setLoading(true);
    try {
      // Ensure uploaded custom fonts are synced into <head> so live preview cards render them
      getAllDesignerFonts();
      const [ptTpls, cpnTpls, mcTpls, settings] = await Promise.all([
        shopApi.listPriceTagTemplates().catch(() => [] as ShopCardTemplateDto[]),
        shopApi.listCardTemplates().catch(() => [] as ShopCardTemplateDto[]),
        shopApi.listMemberCardTemplates().catch(() => [] as ShopCardTemplateDto[]),
        shopApi.getSettings().catch(() => null),
      ]);
      setPriceTagTemplates(ptTpls);
      setCouponTemplates(cpnTpls);
      setMemberCardTemplates(mcTpls);
      if (settings?.shop_name) setShopName(settings.shop_name);
    } catch (err) {
      swal.alertError("โหลดข้อมูลไม่สำเร็จ", String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Lazy-load products & categories only when the Price Tag Designer modal is actually opened
  useEffect(() => {
    if (!priceTagModal.open) return;
    if (products.length > 0 && categories.length > 0) return;
    Promise.all([
      shopApi.listProducts(true).catch(() => [] as ShopProductDto[]),
      shopApi.listCategories().catch(() => [] as ShopCategoryDto[]),
    ]).then(([prods, cats]) => {
      setProducts(prods);
      setCategories(cats);
    });
  }, [priceTagModal.open, products.length, categories.length]);

  // Lazy-load coupons only when the Coupon Card Designer modal is actually opened
  useEffect(() => {
    if (!couponModal.open) return;
    if (coupons.length > 0) return;
    shopApi
      .listCoupons()
      .then(setCoupons)
      .catch(() => {});
  }, [couponModal.open, coupons.length]);

  // Lazy-load members only when the Member Card Designer modal is opened
  useEffect(() => {
    if (!memberCardModal.open) return;
    if (members.length > 0) return;
    shopApi
      .listMembers()
      .then(setMembers)
      .catch(() => {});
  }, [memberCardModal.open, members.length]);

  const sampleMember = useMemo(
    () => members.find((m) => m.status === "active") ?? members[0] ?? createSampleMember(),
    [members]
  );

  const sampleProduct = useMemo(
    () => products.find((p) => p.is_active) ?? products[0] ?? createSampleProduct(),
    [products]
  );

  const sampleCoupon = useMemo(
    () => coupons.find((c) => c.is_active) ?? coupons[0] ?? SAMPLE_COUPON,
    [coupons]
  );

  const unifiedList: UnifiedTemplateItem[] = useMemo(() => {
    const items: UnifiedTemplateItem[] = [];

    for (const dto of priceTagTemplates) {
      try {
        items.push({
          kind: "price_tag",
          dto,
          parsedPriceTag: normalizePriceTagTemplate(JSON.parse(dto.template_json)),
          parsedPriceTagCfg: {
            ...DEFAULT_PRICE_TAG_A4_CONFIG,
            ...JSON.parse(dto.print_config_json),
          },
        });
      } catch {
        // skip corrupted JSON
      }
    }

    for (const dto of couponTemplates) {
      try {
        items.push({
          kind: "coupon",
          dto,
          parsedCoupon: normalizeCardTemplate(JSON.parse(dto.template_json)),
          parsedCouponCfg: {
            ...DEFAULT_A4_PRINT_CONFIG,
            ...JSON.parse(dto.print_config_json),
          },
        });
      } catch {
        // skip corrupted JSON
      }
    }

    for (const dto of memberCardTemplates) {
      try {
        items.push({
          kind: "member_card",
          dto,
          parsedMemberCard: normalizeMemberCardTemplate(dto.template_json),
          parsedMemberCardCfg: {
            ...DEFAULT_MEMBER_CARD_A4_CONFIG,
            ...normalizeMemberCardA4Config(dto.print_config_json),
          },
        });
      } catch {
        // skip corrupted JSON
      }
    }

    return items.sort((a, b) => {
      if (a.dto.is_default !== b.dto.is_default) return a.dto.is_default ? -1 : 1;
      return (b.dto.updated_at || "").localeCompare(a.dto.updated_at || "");
    });
  }, [priceTagTemplates, couponTemplates, memberCardTemplates]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedList.filter((item) => {
      if (filterKind !== "all" && item.kind !== filterKind) return false;
      if (!q) return true;
      return (
        item.dto.name.toLowerCase().includes(q) ||
        item.dto.description.toLowerCase().includes(q)
      );
    });
  }, [unifiedList, filterKind, search]);

  const handleSetDefault = async (item: UnifiedTemplateItem) => {
    try {
      if (item.kind === "price_tag") {
        await shopApi.savePriceTagTemplate({
          id: item.dto.id,
          name: item.dto.name,
          description: item.dto.description,
          template_json: item.dto.template_json,
          print_config_json: item.dto.print_config_json,
          is_default: true,
        });
      } else if (item.kind === "member_card") {
        await shopApi.saveMemberCardTemplate({
          id: item.dto.id,
          name: item.dto.name,
          description: item.dto.description,
          template_json: item.dto.template_json,
          print_config_json: item.dto.print_config_json,
          is_default: true,
        });
      } else {
        await shopApi.saveCardTemplate({
          id: item.dto.id,
          name: item.dto.name,
          description: item.dto.description,
          template_json: item.dto.template_json,
          print_config_json: item.dto.print_config_json,
          is_default: true,
        });
      }
      swal.toastSuccess(`ตั้ง "${item.dto.name}" เป็นค่าเริ่มต้นแล้ว`);
      await loadAll();
    } catch (err) {
      swal.alertError("ตั้งค่าเริ่มต้นไม่สำเร็จ", String(err));
    }
  };

  const handleDelete = async (item: UnifiedTemplateItem) => {
    const ok = await swal.confirm({
      title: "ยืนยันลบแม่แบบ",
      text: `ต้องการลบแม่แบบ "${item.dto.name}" ใช่หรือไม่?`,
      confirmText: "ลบแม่แบบ",
      danger: true,
    });
    if (!ok) return;
    try {
      if (item.kind === "price_tag") {
        await shopApi.deletePriceTagTemplate(item.dto.id);
      } else if (item.kind === "member_card") {
        await shopApi.deleteMemberCardTemplate(item.dto.id);
      } else {
        await shopApi.deleteCardTemplate(item.dto.id);
      }
      swal.toastSuccess(`ลบแม่แบบ "${item.dto.name}" แล้ว`);
      await loadAll();
    } catch (err) {
      swal.alertError("ลบแม่แบบไม่สำเร็จ", String(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Palette className="h-5 w-5 text-blue-700" />
            สตูดิโอออกแบบ & แม่แบบทั้งหมด
          </h1>
          <p className="text-sm text-slate-500">
            รวมแม่แบบป้ายราคาสินค้า บัตรคูปองส่วนลด และบัตรสมาชิกทั้งหมดพร้อมตัวอย่างจริง คลิกสร้างใหม่หรือแก้ไขได้ทันที
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPriceTagModal({ open: true, templateId: null, startAsNew: true })
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white shadow-xs hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            สร้างแม่แบบป้ายราคาใหม่
          </button>
          <button
            type="button"
            onClick={() =>
              setCouponModal({ open: true, templateId: null, startAsNew: true })
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-xs hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            สร้างแม่แบบบัตรคูปองใหม่
          </button>
          <button
            type="button"
            onClick={() =>
              setMemberCardModal({ open: true, templateId: null, startAsNew: true })
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white shadow-xs hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            สร้างบัตรสมาชิก
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 text-sm font-bold">
          {(
            [
              ["all", `ทั้งหมด (${unifiedList.length})`],
              ["price_tag", `ป้ายราคาสินค้า (${priceTagTemplates.length})`],
              ["coupon", `บัตรคูปองส่วนลด (${couponTemplates.length})`],
              ["member_card", `บัตรสมาชิก (${memberCardTemplates.length})`],
            ] as Array<[FilterKind, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterKind(id)}
              className={`rounded-lg px-3.5 py-1.5 transition ${
                filterKind === id
                  ? "bg-white text-blue-700 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial">
          <div className="relative flex-1 sm:w-64">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อแม่แบบ..."
              className="h-10 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            title="รีเฟรชรายการแม่แบบ"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Template Card Gallery */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-72 rounded-2xl border border-slate-200 bg-white p-4 animate-pulse space-y-3"
            >
              <div className="h-40 rounded-xl bg-slate-100" />
              <div className="h-4 w-2/3 rounded bg-slate-100" />
              <div className="h-8 w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-12 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
            <Palette className="h-7 w-7" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {search.trim()
                ? "ไม่พบแม่แบบที่ตรงกับคำค้นหา"
                : filterKind === "member_card"
                  ? "ยังไม่มีแม่แบบบัตรสมาชิกที่บันทึกไว้"
                  : filterKind === "price_tag"
                    ? "ยังไม่มีแม่แบบป้ายราคาสินค้าที่บันทึกไว้"
                    : filterKind === "coupon"
                      ? "ยังไม่มีแม่แบบบัตรคูปองที่บันทึกไว้"
                      : "ยังไม่มีแม่แบบที่บันทึกไว้ในระบบ"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              เริ่มสร้างแม่แบบป้ายราคาสินค้า บัตรคูปองส่วนลด หรือบัตรสมาชิกใบแรกของคุณได้เลย
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                setPriceTagModal({ open: true, templateId: null, startAsNew: true })
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700"
            >
              <Tag className="h-4 w-4" />
              สร้างแม่แบบป้ายราคา
            </button>
            <button
              type="button"
              onClick={() =>
                setCouponModal({ open: true, templateId: null, startAsNew: true })
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800"
            >
              <TicketPercent className="h-4 w-4" />
              สร้างแม่แบบบัตรคูปอง
            </button>
            <button
              type="button"
              onClick={() =>
                setMemberCardModal({ open: true, templateId: null, startAsNew: true })
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800"
            >
              <CreditCard className="h-4 w-4" />
              สร้างบัตรสมาชิก
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleItems.map((item) => {
            const isPriceTag = item.kind === "price_tag";
            const isMemberCard = item.kind === "member_card";
            const colsLabel = isPriceTag
              ? `${item.parsedPriceTagCfg?.columns ?? 3} คอลัมน์ • A4 ${
                  item.parsedPriceTagCfg?.orientation === "landscape" ? "แนวนอน" : "แนวตั้ง"
                }`
              : isMemberCard
                ? `CR80 ${item.parsedMemberCardCfg?.cardWidthMm ?? 85.6}×${
                    item.parsedMemberCardCfg?.cardHeightMm ?? 54
                  } mm • ${item.parsedMemberCard?.enableBackSide ? "2 หน้า" : "1 หน้า"}`
                : `${item.parsedCouponCfg?.columns ?? 2} คอลัมน์ • A4 ${
                    item.parsedCouponCfg?.orientation === "landscape" ? "แนวนอน" : "แนวตั้ง"
                  }`;

            return (
              <div
                key={`${item.kind}-${item.dto.id}`}
                className="group flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xs hover:border-blue-400 hover:shadow-md transition overflow-hidden"
              >
                {/* Live Visual Preview Canvas */}
                <div
                  onClick={() => {
                    if (isPriceTag) {
                      setPriceTagModal({
                        open: true,
                        templateId: item.dto.id,
                        startAsNew: false,
                      });
                    } else if (isMemberCard) {
                      setMemberCardModal({
                        open: true,
                        templateId: item.dto.id,
                        startAsNew: false,
                      });
                    } else {
                      setCouponModal({
                        open: true,
                        templateId: item.dto.id,
                        startAsNew: false,
                      });
                    }
                  }}
                  className="relative flex h-52 items-center justify-center overflow-hidden border-b border-slate-200 bg-slate-100/90 p-4 cursor-pointer"
                >
                  {/* Top Badges */}
                  <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-2xs ${
                        isPriceTag
                          ? "bg-emerald-600 text-white"
                          : isMemberCard
                            ? "bg-slate-900 text-white"
                            : "bg-blue-700 text-white"
                      }`}
                    >
                      {isPriceTag ? (
                        <Tag className="h-3 w-3" />
                      ) : isMemberCard ? (
                        <CreditCard className="h-3 w-3" />
                      ) : (
                        <TicketPercent className="h-3 w-3" />
                      )}
                      {isPriceTag
                        ? "ป้ายราคาสินค้า"
                        : isMemberCard
                          ? "บัตรสมาชิก (CR80)"
                          : "บัตรคูปองส่วนลด"}
                    </span>
                    {item.dto.is_default && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        ค่าเริ่มต้น
                      </span>
                    )}
                  </div>

                  {/* Proportionally Scaled 1:1 mm Live Card Preview */}
                  {(() => {
                    const MM_TO_PX = 96 / 25.4;
                    const maxBoxW = 290;
                    const maxBoxH = 152;

                    if (isPriceTag && item.parsedPriceTag && item.parsedPriceTagCfg) {
                      const effH = resolveEffectiveTagHeightMm(
                        item.parsedPriceTag,
                        item.parsedPriceTagCfg
                      );
                      const metrics = computePriceTagGridMetrics({
                        ...item.parsedPriceTagCfg,
                        tagHeightMm: effH,
                      });
                      const realW = metrics.tagWidthMm * MM_TO_PX;
                      const realH = effH * MM_TO_PX;
                      const scale = Math.min(1, maxBoxW / realW, maxBoxH / realH);
                      return (
                        <>
                          <div
                            style={{
                              width: `${realW * scale}px`,
                              height: `${realH * scale}px`,
                            }}
                            className="relative flex items-center justify-center pointer-events-none transition-transform duration-200 group-hover:scale-[1.03]"
                          >
                            <div
                              style={{
                                width: `${metrics.tagWidthMm}mm`,
                                height: `${effH}mm`,
                                transform: `scale(${scale})`,
                                transformOrigin: "top left",
                                position: "absolute",
                                top: 0,
                                left: 0,
                              }}
                              className="border border-slate-300 shadow-sm bg-white rounded-none overflow-hidden"
                            >
                              <PriceTagRenderer
                                template={item.parsedPriceTag}
                                product={sampleProduct}
                                shopName={shopName}
                                fixedHeightMm={effH}
                              />
                            </div>
                          </div>
                          <span className="absolute bottom-2 right-2.5 rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-slate-600 shadow-2xs">
                            {metrics.tagWidthMm.toFixed(0)} × {effH.toFixed(0)} mm
                          </span>
                        </>
                      );
                    }

                    if (item.parsedCoupon && item.parsedCouponCfg) {
                      const cfg = item.parsedCouponCfg;
                      const pageW = cfg.orientation === "landscape" ? 297 : 210;
                      const cardWidthMm = Math.max(
                        40,
                        (pageW - cfg.pageMarginMm * 2 - cfg.gapMm * (cfg.columns - 1)) / cfg.columns
                      );
                      const estCardH = cfg.cardHeightMm > 0 ? cfg.cardHeightMm : 65;
                      const realW = cardWidthMm * MM_TO_PX;
                      const realH = estCardH * MM_TO_PX;
                      const scale = Math.min(1, maxBoxW / realW, maxBoxH / realH);
                      return (
                        <>
                          <div
                            style={{
                              width: `${realW * scale}px`,
                              height: `${realH * scale}px`,
                            }}
                            className="relative flex items-center justify-center pointer-events-none transition-transform duration-200 group-hover:scale-[1.03]"
                          >
                            <div
                              style={{
                                width: `${cardWidthMm}mm`,
                                height: cfg.cardHeightMm > 0 ? `${cfg.cardHeightMm}mm` : undefined,
                                transform: `scale(${scale})`,
                                transformOrigin: "top left",
                                position: "absolute",
                                top: 0,
                                left: 0,
                              }}
                              className="shadow-sm"
                            >
                              <CouponCardRenderer
                                template={item.parsedCoupon}
                                coupon={sampleCoupon}
                                shopName={shopName}
                                fixedHeightMm={cfg.cardHeightMm > 0 ? cfg.cardHeightMm : undefined}
                              />
                            </div>
                          </div>
                          <span className="absolute bottom-2 right-2.5 rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-slate-600 shadow-2xs">
                            {cardWidthMm.toFixed(0)} × {cfg.cardHeightMm > 0 ? `${cfg.cardHeightMm} mm` : "อัตโนมัติ"}
                          </span>
                        </>
                      );
                    }
                    if (isMemberCard && item.parsedMemberCard && item.parsedMemberCardCfg) {
                      const cfg = item.parsedMemberCardCfg;
                      const realW = cfg.cardWidthMm * MM_TO_PX;
                      const realH = cfg.cardHeightMm * MM_TO_PX;
                      const scale = Math.min(1, maxBoxW / realW, maxBoxH / realH);
                      return (
                        <>
                          <div
                            style={{
                              width: `${realW * scale}px`,
                              height: `${realH * scale}px`,
                            }}
                            className="relative flex items-center justify-center pointer-events-none transition-transform duration-200 group-hover:scale-[1.03]"
                          >
                            <div
                              style={{
                                width: `${cfg.cardWidthMm}mm`,
                                height: `${cfg.cardHeightMm}mm`,
                                transform: `scale(${scale})`,
                                transformOrigin: "top left",
                                position: "absolute",
                                top: 0,
                                left: 0,
                              }}
                              className="shadow-sm overflow-hidden rounded-lg"
                            >
                              <MemberCardRenderer
                                template={item.parsedMemberCard}
                                side="front"
                                member={sampleMember}
                                shopName={shopName}
                                fixedHeightMm={cfg.cardHeightMm}
                              />
                            </div>
                          </div>
                          <span className="absolute bottom-2 right-2.5 rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-slate-600 shadow-2xs">
                            {cfg.cardWidthMm} × {cfg.cardHeightMm} mm
                          </span>
                        </>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Card Footer & Actions */}
                <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 truncate">
                      {item.dto.name}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-slate-500 font-mono-num">
                      <span>{colsLabel}</span>
                      <span>
                        อัปเดต{" "}
                        {item.dto.updated_at
                          ? formatThaiDate(item.dto.updated_at.slice(0, 10))
                          : "-"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        if (isPriceTag) {
                          setPriceTagModal({
                            open: true,
                            templateId: item.dto.id,
                            startAsNew: false,
                          });
                        } else if (isMemberCard) {
                          setMemberCardModal({
                            open: true,
                            templateId: item.dto.id,
                            startAsNew: false,
                          });
                        } else {
                          setCouponModal({
                            open: true,
                            templateId: item.dto.id,
                            startAsNew: false,
                          });
                        }
                      }}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-bold text-white hover:bg-blue-800"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      เปิดแก้ไข / พิมพ์
                    </button>

                    {!item.dto.is_default && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(item)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-100"
                        title="ตั้งเป็นค่าเริ่มต้น"
                      >
                        <Star className="h-4 w-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
                      title="ลบแม่แบบนี้"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Price Tag Studio Modal */}
      {priceTagModal.open && (
        <Suspense fallback={null}>
          <PriceTagDesignerModal
            open={priceTagModal.open}
            products={products}
            categories={categories}
            initialTemplateId={priceTagModal.templateId}
            startAsNew={priceTagModal.startAsNew}
            shopName={shopName}
            onClose={() => {
              setPriceTagModal({ open: false, templateId: null, startAsNew: false });
              loadAll();
            }}
          />
        </Suspense>
      )}

      {/* Coupon Card Studio Modal */}
      {couponModal.open && (
        <Suspense fallback={null}>
          <CouponCardDesignerModal
            open={couponModal.open}
            couponsToPrint={coupons.length > 0 ? coupons : [SAMPLE_COUPON]}
            initialTemplateId={couponModal.templateId}
            startAsNew={couponModal.startAsNew}
            shopName={shopName}
            onClose={() => {
              setCouponModal({ open: false, templateId: null, startAsNew: false });
              loadAll();
            }}
          />
        </Suspense>
      )}

      {/* Member Card Studio Modal */}
      {memberCardModal.open && (
        <Suspense fallback={null}>
          <MemberCardDesignerModal
            open={memberCardModal.open}
            members={members}
            shopName={shopName}
            initialTemplateId={memberCardModal.templateId}
            startAsNew={memberCardModal.startAsNew}
            onClose={() => {
              setMemberCardModal({ open: false, templateId: null, startAsNew: false });
              loadAll();
            }}
            onTemplatesChanged={loadAll}
          />
        </Suspense>
      )}
    </div>
  );
}
