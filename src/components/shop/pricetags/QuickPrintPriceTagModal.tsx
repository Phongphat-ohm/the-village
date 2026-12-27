import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckSquare, Minus, Plus, Printer, Search, Square, Star, Tag } from "lucide-react";
import type { ShopCardTemplateDto, ShopCategoryDto, ShopProductDto } from "../../../types/shop";
import {
  computePriceTagGridMetrics,
  createSampleProduct,
  DEFAULT_PRICE_TAG_A4_CONFIG,
  expandPriceTagItems,
  normalizePriceTagTemplate,
  resolveEffectiveTagHeightMm,
  STARTER_PRICE_TAG_PRESETS,
  type PriceTagA4Config,
  type PriceTagTemplate,
} from "../../../types/priceTag";
import { shopApi } from "../../../lib/shopApi";
import { formatBaht } from "../../../lib/pdfShopReceipt";
import { getAllDesignerFonts } from "../../../lib/designerFonts";
import { renderReactSheetsToA4PdfBytes } from "../../../lib/pdfDomSnapshot";
import { Modal } from "../../Modal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import { PriceTagRenderer } from "./PriceTagRenderer";
import { PriceTagA4Preview } from "./PriceTagA4Preview";

interface QuickPrintPriceTagModalProps {
  open: boolean;
  products: ShopProductDto[];
  categories: ShopCategoryDto[];
  initialProduct?: ShopProductDto | null;
  shopName: string;
  onClose: () => void;
}

export function QuickPrintPriceTagModal({
  open,
  products,
  categories,
  initialProduct = null,
  shopName,
  onClose,
}: QuickPrintPriceTagModalProps) {
  const [templates, setTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("all");
  const [qtyById, setQtyById] = useState<Record<number, number>>({});
  const [pdfOpen, setPdfOpen] = useState(false);

  const loadTemplates = useCallback(async () => {
    getAllDesignerFonts();
    try {
      const list = await shopApi.listPriceTagTemplates();
      setTemplates(list);
      const def = list.find((t) => t.is_default) ?? list[0];
      setSelectedTplId(def ? def.id : null);
    } catch {
      setTemplates([]);
      setSelectedTplId(null);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadTemplates();
    if (initialProduct) {
      setQtyById({ [initialProduct.id]: 4 });
    } else {
      const init: Record<number, number> = {};
      products
        .filter((p) => p.is_active)
        .slice(0, 6)
        .forEach((p) => {
          init[p.id] = 2;
        });
      setQtyById(init);
    }
  }, [open, initialProduct, products, loadTemplates]);

  const activeTemplateData: { template: PriceTagTemplate; config: PriceTagA4Config; name: string } =
    useMemo(() => {
      const found = templates.find((t) => t.id === selectedTplId);
      if (found) {
        try {
          const tpl = normalizePriceTagTemplate(JSON.parse(found.template_json));
          const cfg: PriceTagA4Config = {
            ...DEFAULT_PRICE_TAG_A4_CONFIG,
            ...JSON.parse(found.print_config_json),
          };
          const effH = resolveEffectiveTagHeightMm(tpl, cfg);
          return { template: tpl, config: { ...cfg, tagHeightMm: effH }, name: found.name };
        } catch {
          // fallback below
        }
      }
      return {
        template: structuredClone(STARTER_PRICE_TAG_PRESETS.classic.template),
        config: structuredClone(STARTER_PRICE_TAG_PRESETS.classic.printConfig),
        name: "แม่แบบมาตรฐาน (ยังไม่มีแม่แบบที่บันทึกไว้)",
      };
    }, [templates, selectedTplId]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== "all" && String(p.category_id) !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? "").toLowerCase().includes(q)
      );
    });
  }, [products, search, catFilter]);

  const expandedProducts = useMemo(() => {
    const items = products
      .filter((p) => (qtyById[p.id] ?? 0) > 0)
      .map((p) => ({ product: p, qty: qtyById[p.id] ?? 0 }));
    return expandPriceTagItems(items);
  }, [products, qtyById]);

  const sampleProduct = useMemo(
    () => expandedProducts[0] ?? initialProduct ?? products[0] ?? createSampleProduct(),
    [expandedProducts, initialProduct, products]
  );

  const metrics = useMemo(
    () => computePriceTagGridMetrics(activeTemplateData.config),
    [activeTemplateData.config]
  );
  const totalPages = Math.max(1, Math.ceil(expandedProducts.length / metrics.perPage));

  const setQty = (id: number, qty: number) =>
    setQtyById((prev) => ({ ...prev, [id]: Math.max(0, Math.min(2000, Math.floor(qty) || 0)) }));

  const setAllFilteredQty = (qty: number) =>
    setQtyById((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) next[p.id] = qty;
      return next;
    });

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="พิมพ์ป้ายราคาสินค้า (เลือกแม่แบบ & กำหนดจำนวน)"
        maxWidth="4xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="text-xs font-mono-num text-slate-600">
              รวม <b className="text-blue-700">{expandedProducts.length}</b> ป้าย •{" "}
              <b>{totalPages}</b> แผ่น A4 ({activeTemplateData.config.columns} คอลัมน์ชิดกัน 0mm)
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                ปิด
              </button>
              <button
                type="button"
                disabled={expandedProducts.length === 0}
                onClick={() => setPdfOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-40"
              >
                <Printer className="h-4 w-4" />
                พิมพ์ / บันทึก PDF A4 ({expandedProducts.length} ป้าย)
              </button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Template Picker + Live Preview */}
          <div className="lg:col-span-5 space-y-3">
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-emerald-600" />
                เลือกแม่แบบป้ายราคา (สร้าง/แก้ไขได้ที่เมนู สตูดิโอออกแบบ)
              </label>
              <select
                value={selectedTplId ?? ""}
                onChange={(e) => setSelectedTplId(e.target.value ? Number(e.target.value) : null)}
                className="mt-1.5 h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
              >
                {templates.length === 0 ? (
                  <option value="">แม่แบบมาตรฐาน (ยังไม่มีแม่แบบที่บันทึกไว้)</option>
                ) : (
                  templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.is_default ? "★ " : ""}
                      {t.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-4 flex flex-col items-center gap-2">
              <div className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-600">
                <span className="inline-flex items-center gap-1">
                  {templates.find((t) => t.id === selectedTplId)?.is_default && (
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                  )}
                  ตัวอย่างป้ายที่จะพิมพ์
                </span>
                <span className="font-mono-num text-blue-700">
                  {metrics.tagWidthMm.toFixed(1)} × {activeTemplateData.config.tagHeightMm.toFixed(1)} mm
                </span>
              </div>
              {(() => {
                const MM_TO_PX = 96 / 25.4;
                const realW = metrics.tagWidthMm * MM_TO_PX;
                const realH = activeTemplateData.config.tagHeightMm * MM_TO_PX;
                const scale = Math.min(1, 290 / realW, 210 / realH);
                return (
                  <div
                    style={{
                      width: `${realW * scale}px`,
                      height: `${realH * scale}px`,
                    }}
                    className="relative shrink-0"
                  >
                    <div
                      style={{
                        width: `${metrics.tagWidthMm}mm`,
                        height: `${activeTemplateData.config.tagHeightMm}mm`,
                        transform: `scale(${scale})`,
                        transformOrigin: "top left",
                        position: "absolute",
                        top: 0,
                        left: 0,
                        border:
                          activeTemplateData.config.cutLineStyle === "none"
                            ? "1px dashed #cbd5e1"
                            : `1px ${activeTemplateData.config.cutLineStyle} ${
                                activeTemplateData.config.cutLineColor || "#94a3b8"
                              }`,
                        borderRadius: 0,
                        backgroundColor:
                          activeTemplateData.template.container.backgroundColor || "#ffffff",
                      }}
                      className="overflow-hidden shadow-sm"
                    >
                      <PriceTagRenderer
                        template={activeTemplateData.template}
                        product={sampleProduct}
                        shopName={shopName}
                        fixedHeightMm={activeTemplateData.config.tagHeightMm}
                      />
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Right: Product & Quantity Picker */}
          <div className="lg:col-span-7 flex flex-col space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อสินค้า, SKU, บาร์โค้ด..."
                  className="h-10 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="all">ทุกหมวดหมู่ ({products.length})</option>
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.product_count})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-500">ตั้งจำนวนทั้งหมดที่แสดง:</span>
              {[1, 2, 4, 8].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setAllFilteredQty(q)}
                  className="h-7 rounded-lg border border-blue-200 bg-blue-50 px-2.5 font-mono-num text-xs font-bold text-blue-700 hover:bg-blue-100"
                >
                  ×{q} ป้าย
                </button>
              ))}
              <button
                type="button"
                onClick={() => setQtyById({})}
                className="h-7 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 ml-auto"
              >
                ล้างทั้งหมด
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {filteredProducts.map((p) => {
                const qty = qtyById[p.id] ?? 0;
                const checked = qty > 0;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 ${
                      checked ? "bg-blue-50/40" : "bg-white"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setQty(p.id, checked ? 0 : 1)}
                      className="flex items-center gap-2 text-left min-w-0 flex-1"
                    >
                      {checked ? (
                        <CheckSquare className="h-4 w-4 text-blue-700 shrink-0" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-800 truncate">{p.name}</div>
                        <div className="font-mono-num text-xs text-slate-500">
                          ฿{formatBaht(p.sale_price)}/{p.unit_name} • {p.sku}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setQty(p.id, qty - 1)}
                        className="flex h-8 w-7 items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={2000}
                        value={qty}
                        onChange={(e) => setQty(p.id, Number(e.target.value))}
                        className="h-8 w-14 rounded-md border border-slate-300 text-center font-mono-num text-sm font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setQty(p.id, qty + 1)}
                        className="flex h-8 w-7 items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Modal>

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์ป้ายราคาสินค้า A4 (${expandedProducts.length} ป้าย • ${activeTemplateData.config.columns} คอลัมน์)`}
        subtitle={`${shopName} • แม่แบบ: ${activeTemplateData.name}`}
        filename="shop_price_tags_a4.pdf"
        generateBytes={() =>
          renderReactSheetsToA4PdfBytes(
            <PriceTagA4Preview
              template={activeTemplateData.template}
              config={activeTemplateData.config}
              shopName={shopName}
              allProducts={expandedProducts}
              zoom={100}
              printMode
            />,
            activeTemplateData.config.orientation
          )
        }
        onClose={() => setPdfOpen(false)}
      />
    </>
  );
}
