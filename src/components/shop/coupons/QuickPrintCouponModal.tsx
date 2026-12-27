import { useCallback, useEffect, useMemo, useState } from "react";
import { Printer, Star, TicketPercent } from "lucide-react";
import type { ShopCardTemplateDto, ShopCouponDto } from "../../../types/shop";
import {
  DEFAULT_A4_PRINT_CONFIG,
  normalizeCardTemplate,
  STARTER_CARD_PRESETS,
  type A4PrintConfig,
  type CouponCardTemplate,
} from "../../../types/couponCard";
import { shopApi } from "../../../lib/shopApi";
import { getAllDesignerFonts } from "../../../lib/designerFonts";
import { renderReactSheetsToA4PdfBytes } from "../../../lib/pdfDomSnapshot";
import { Modal } from "../../Modal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import { CouponCardRenderer } from "./CouponCardRenderer";

interface QuickPrintCouponModalProps {
  open: boolean;
  couponsToPrint: ShopCouponDto[];
  shopName: string;
  onClose: () => void;
}

export function QuickPrintCouponModal({
  open,
  couponsToPrint,
  shopName,
  onClose,
}: QuickPrintCouponModalProps) {
  const [templates, setTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<number | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);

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
    if (open) loadTemplates();
  }, [open, loadTemplates]);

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

  const sampleCoupon = couponsToPrint[0] ?? {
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

  const pageW = activeTemplateData.config.orientation === "landscape" ? 297 : 210;
  const pageH = activeTemplateData.config.orientation === "landscape" ? 210 : 297;
  const cardWidthMm = Math.max(
    40,
    (pageW -
      activeTemplateData.config.pageMarginMm * 2 -
      activeTemplateData.config.gapMm * (activeTemplateData.config.columns - 1)) /
      activeTemplateData.config.columns
  );

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={`พิมพ์บัตรคูปองส่วนลด A4 (${couponsToPrint.length} ใบ)`}
        maxWidth="2xl"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs text-slate-500">
              สร้างหรือปรับแต่งแม่แบบได้ที่เมนู <b>สตูดิโอออกแบบ & แม่แบบ</b>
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
                disabled={couponsToPrint.length === 0}
                onClick={() => setPdfOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-40"
              >
                <Printer className="h-4 w-4" />
                พิมพ์ / บันทึก PDF A4 ({couponsToPrint.length} ใบ)
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <TicketPercent className="h-4 w-4 text-blue-700" />
              เลือกแม่แบบบัตรคูปองที่ต้องการพิมพ์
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

          <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-5 flex flex-col items-center gap-2">
            <div className="flex w-full items-center justify-between text-xs font-semibold text-slate-600">
              <span className="inline-flex items-center gap-1">
                {templates.find((t) => t.id === selectedTplId)?.is_default && (
                  <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                )}
                ตัวอย่างบัตรคูปอง ({sampleCoupon.code})
              </span>
              <span className="font-mono-num text-blue-700">
                {activeTemplateData.config.columns} คอลัมน์ • {cardWidthMm.toFixed(0)} ×{" "}
                {activeTemplateData.config.cardHeightMm} mm
              </span>
            </div>
            <div style={{ width: `${cardWidthMm}mm`, maxWidth: "100%" }}>
              <CouponCardRenderer
                template={activeTemplateData.template}
                coupon={sampleCoupon}
                shopName={shopName}
                fixedHeightMm={activeTemplateData.config.cardHeightMm}
              />
            </div>
          </div>
        </div>
      </Modal>

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์บัตรส่วนลด A4 (${couponsToPrint.length} ใบ • ${activeTemplateData.config.columns} คอลัมน์)`}
        subtitle={`${shopName} • แม่แบบ: ${activeTemplateData.name}`}
        filename="shop_coupon_cards_a4.pdf"
        generateBytes={() => {
          const cfg = activeTemplateData.config;
          const printableH = Math.max(40, pageH - cfg.pageMarginMm * 2);
          const rowsPerSheet = Math.max(
            1,
            Math.floor((printableH + cfg.gapMm) / Math.max(20, cfg.cardHeightMm + cfg.gapMm))
          );
          const perSheet = Math.max(1, rowsPerSheet * cfg.columns);
          const sheets: ShopCouponDto[][] = [];
          for (let i = 0; i < couponsToPrint.length; i += perSheet) {
            sheets.push(couponsToPrint.slice(i, i + perSheet));
          }
          return renderReactSheetsToA4PdfBytes(
            <div>
              {sheets.map((slice, sIdx) => (
                <div
                  key={sIdx}
                  data-pdf-sheet="true"
                  style={{
                    width: `${pageW}mm`,
                    height: `${pageH}mm`,
                    padding: `${cfg.pageMarginMm}mm`,
                    boxSizing: "border-box",
                    overflow: "hidden",
                    backgroundColor: "#ffffff",
                  }}
                >
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${cfg.columns}, minmax(0, 1fr))`,
                      gap: `${cfg.gapMm}mm`,
                    }}
                  >
                    {slice.map((cpn) => (
                      <div
                        key={cpn.id || cpn.code}
                        className={
                          activeTemplateData.template.container.borderStyle === "none" &&
                          cfg.showCutLines
                            ? "border border-dashed border-slate-300"
                            : ""
                        }
                      >
                        <CouponCardRenderer
                          template={activeTemplateData.template}
                          coupon={cpn}
                          shopName={shopName}
                          fixedHeightMm={cfg.cardHeightMm}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>,
            cfg.orientation
          );
        }}
        onClose={() => setPdfOpen(false)}
      />
    </>
  );
}
