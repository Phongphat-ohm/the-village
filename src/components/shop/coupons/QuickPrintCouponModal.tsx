import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckSquare, Printer, Search, Square, Star, TicketPercent } from "lucide-react";
import type {
  ShopCardTemplateDto,
  ShopCouponBatchDto,
  ShopCouponDto,
} from "../../../types/shop";
import {
  DEFAULT_A4_PRINT_CONFIG,
  formatCouponDiscountText,
  normalizeCardTemplate,
  STARTER_CARD_PRESETS,
  type A4PrintConfig,
  type CouponCardTemplate,
} from "../../../types/couponCard";
import { shopApi } from "../../../lib/shopApi";
import { getAllDesignerFonts } from "../../../lib/designerFonts";
import {
  computeCouponSheetLayout,
  measureCouponCardHeightMm,
  renderCouponSheetsToA4PdfBytes,
} from "../../../lib/pdfCouponDomSheet";
import { Modal } from "../../Modal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import { CouponCardRenderer } from "./CouponCardRenderer";

const MM_TO_PX = 96 / 25.4;

interface QuickPrintCouponModalProps {
  open: boolean;
  allCoupons: ShopCouponDto[];
  batches?: ShopCouponBatchDto[];
  initialSelectedIds?: number[];
  initialBatchFilter?: string;
  shopName: string;
  onClose: () => void;
}

export function QuickPrintCouponModal({
  open,
  allCoupons,
  batches = [],
  initialSelectedIds,
  initialBatchFilter = "all",
  shopName,
  onClose,
}: QuickPrintCouponModalProps) {
  const [templates, setTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [batchFilter, setBatchFilter] = useState<string>("all");
  const [onlyActive, setOnlyActive] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [pdfOpen, setPdfOpen] = useState(false);

  const [measuredAutoHeightMm, setMeasuredAutoHeightMm] = useState<number>(65);

  const loadTemplates = useCallback(async () => {
    getAllDesignerFonts();
    try {
      const list = await shopApi.listCardTemplates();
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
    setSearch("");
    setBatchFilter(initialBatchFilter || "all");
    if (initialSelectedIds && initialSelectedIds.length > 0) {
      setSelectedIds(new Set(initialSelectedIds));
      const includesInactive = allCoupons.some(
        (c) => initialSelectedIds.includes(c.id) && !c.is_active
      );
      setOnlyActive(!includesInactive);
    } else {
      setOnlyActive(true);
      setSelectedIds(new Set(allCoupons.filter((c) => c.is_active).map((c) => c.id)));
    }
  }, [open, initialSelectedIds, initialBatchFilter, allCoupons, loadTemplates]);

  const activeTemplateData: { template: CouponCardTemplate; config: A4PrintConfig; name: string } =
    useMemo(() => {
      const found = templates.find((t) => t.id === selectedTplId);
      if (found) {
        try {
          return {
            template: normalizeCardTemplate(JSON.parse(found.template_json)),
            config: { ...DEFAULT_A4_PRINT_CONFIG, ...JSON.parse(found.print_config_json) },
            name: found.name,
          };
        } catch {
          // fallback
        }
      }
      return {
        template: structuredClone(STARTER_CARD_PRESETS.standard.template),
        config: structuredClone(DEFAULT_A4_PRINT_CONFIG),
        name: "แม่แบบมาตรฐาน (ยังไม่มีแม่แบบที่บันทึกไว้)",
      };
    }, [templates, selectedTplId]);

  const filteredCoupons = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCoupons.filter((c) => {
      if (onlyActive && !c.is_active) return false;
      if (batchFilter === "single" && c.batch_id) return false;
      if (batchFilter !== "all" && batchFilter !== "single" && String(c.batch_id) !== batchFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.batch_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [allCoupons, onlyActive, batchFilter, search]);

  const selectedCoupons = useMemo(
    () => allCoupons.filter((c) => selectedIds.has(c.id)),
    [allCoupons, selectedIds]
  );

  const toggleOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of filteredCoupons) next.add(c.id);
      return next;
    });
  };

  const deselectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of filteredCoupons) next.delete(c.id);
      return next;
    });
  };

  const sampleCoupon = selectedCoupons[0] ??
    filteredCoupons[0] ?? {
      id: 0,
      uuid: "sample",
      code: "SALE-7K9M2X",
      name: "คูปองส่วนลดพิเศษ",
      discount_type: "fixed" as const,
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

  // Measure actual card height at its TRUE 1:1 mm width (never squished by modal width)
  useEffect(() => {
    if (!open) return;
    if (activeTemplateData.config.cardHeightMm > 0) {
      setMeasuredAutoHeightMm(activeTemplateData.config.cardHeightMm);
      return;
    }
    let cancelled = false;
    measureCouponCardHeightMm(
      activeTemplateData.template,
      activeTemplateData.config,
      sampleCoupon,
      shopName
    )
      .then((h) => {
        if (!cancelled) setMeasuredAutoHeightMm(h);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, activeTemplateData, sampleCoupon.code, shopName]);

  const effectiveCardHeightMm =
    activeTemplateData.config.cardHeightMm > 0
      ? activeTemplateData.config.cardHeightMm
      : measuredAutoHeightMm;

  const layout = computeCouponSheetLayout(activeTemplateData.config, effectiveCardHeightMm);
  const totalPages = Math.max(1, Math.ceil(selectedCoupons.length / layout.perSheet));

  const allFilteredSelected =
    filteredCoupons.length > 0 && filteredCoupons.every((c) => selectedIds.has(c.id));

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="พิมพ์บัตรคูปองส่วนลด A4"
        maxWidth="4xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-xs text-slate-500">
              สร้างหรือแก้ไขแม่แบบได้ที่เมนู <b>สตูดิโอออกแบบ & แม่แบบ</b>
            </span>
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
                disabled={selectedCoupons.length === 0}
                onClick={() => setPdfOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-40"
              >
                <Printer className="h-4 w-4" />
                พิมพ์ / บันทึก PDF A4 ({selectedCoupons.length} ใบ • {totalPages} หน้า)
              </button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Filter & Select Coupons */}
          <div className="lg:col-span-7 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหารหัสคูปอง, ชื่อแคมเปญ..."
                  className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs"
                />
              </div>
              <select
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium"
              >
                <option value="all">ทุกชุดคูปอง</option>
                <option value="single">คูปองเดี่ยว</option>
                {batches.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    ชุด: {b.batch_name} ({b.total_generated})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyActive}
                  onChange={(e) => setOnlyActive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                เฉพาะคูปองที่เปิดใช้งาน
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={allFilteredSelected ? deselectAllFiltered : selectAllFiltered}
                  className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                >
                  {allFilteredSelected
                    ? `ยกเลิกที่กรอง (${filteredCoupons.length})`
                    : `เลือกทั้งหมดที่กรอง (${filteredCoupons.length})`}
                </button>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    ล้างทั้งหมด
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
              {filteredCoupons.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  ไม่พบคูปองตามเงื่อนไขที่กรอง
                </div>
              ) : (
                filteredCoupons.map((c) => {
                  const checked = selectedIds.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleOne(c.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition ${
                        checked ? "bg-blue-50/70" : "hover:bg-slate-50"
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="h-4 w-4 text-blue-700 shrink-0" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-300 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-num text-xs font-bold text-blue-800">
                            {c.code}
                          </span>
                          {c.batch_name && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 truncate max-w-[120px]">
                              {c.batch_name}
                            </span>
                          )}
                          {!c.is_active && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                              ปิดใช้งาน
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 truncate">{c.name}</div>
                      </div>
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono-num text-[11px] font-bold text-emerald-700 shrink-0">
                        {formatCouponDiscountText(c)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500 px-0.5">
              <span>แสดง {filteredCoupons.length} จาก {allCoupons.length} ใบ</span>
              <span className="font-bold text-blue-700 font-mono-num">
                เลือกพิมพ์แล้ว {selectedCoupons.length} ใบ
              </span>
            </div>
          </div>

          {/* Right: Template Selector + Live Preview */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <TicketPercent className="h-4 w-4 text-blue-700" />
                เลือกแม่แบบบัตรคูปอง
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

            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 space-y-1">
              <div className="flex items-center justify-between font-bold">
                <span>สรุปการจัดหน้า A4 อัตโนมัติ</span>
                <span className="font-mono-num text-blue-700">
                  {totalPages} แผ่น A4
                </span>
              </div>
              <div className="font-mono-num text-[11px] text-blue-800/90">
                {activeTemplateData.config.columns} คอลัมน์ × {layout.rowsPerSheet} แถว ={" "}
                <b>{layout.perSheet} ใบ/แผ่น</b> • ขนาด {layout.cardWidthMm.toFixed(0)} ×{" "}
                {layout.cardH.toFixed(0)} mm
              </div>
            </div>

            <div className="flex-1 rounded-xl border border-slate-200 bg-slate-100/80 p-4 flex flex-col items-center justify-center gap-2 overflow-hidden min-h-[220px]">
              <div className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-600">
                <span className="inline-flex items-center gap-1 truncate">
                  {templates.find((t) => t.id === selectedTplId)?.is_default && (
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500 shrink-0" />
                  )}
                  ตัวอย่าง: {sampleCoupon.code}
                </span>
                <span className="font-mono-num text-[10px] text-slate-500 shrink-0">
                  {layout.cardWidthMm.toFixed(0)} × {layout.cardH.toFixed(0)} mm
                </span>
              </div>
              {(() => {
                const realW = layout.cardWidthMm * MM_TO_PX;
                const realH = layout.cardH * MM_TO_PX;
                const scale = Math.min(1, 290 / realW, 240 / realH);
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
                        width: `${layout.cardWidthMm}mm`,
                        height: `${layout.cardH}mm`,
                        transform: `scale(${scale})`,
                        transformOrigin: "top left",
                        position: "absolute",
                        top: 0,
                        left: 0,
                      }}
                    >
                      <CouponCardRenderer
                        template={activeTemplateData.template}
                        coupon={sampleCoupon}
                        shopName={shopName}
                        fixedHeightMm={layout.cardH}
                      />
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </Modal>

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์บัตรส่วนลด A4 (${selectedCoupons.length} ใบ • ${totalPages} หน้า)`}
        subtitle={`${shopName} • แม่แบบ: ${activeTemplateData.name}`}
        filename="shop_coupon_cards_a4.pdf"
        generateBytes={() =>
          renderCouponSheetsToA4PdfBytes(
            activeTemplateData.template,
            activeTemplateData.config,
            selectedCoupons,
            shopName
          )
        }
        onClose={() => setPdfOpen(false)}
      />
    </>
  );
}
