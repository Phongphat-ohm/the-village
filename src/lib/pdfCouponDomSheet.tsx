import { createRoot } from "react-dom/client";
import type { ShopCouponDto } from "../types/shop";
import type { A4PrintConfig, CouponCardTemplate } from "../types/couponCard";
import { CouponCardRenderer } from "../components/shop/coupons/CouponCardRenderer";
import { renderReactSheetsToA4PdfBytes } from "./pdfDomSnapshot";

const MM_TO_PX = 96 / 25.4;

function waitNextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Measures the real rendered height (in mm) of a coupon card at its exact 1:1 CSS mm column width.
 * When `cfg.cardHeightMm > 0`, returns `cfg.cardHeightMm` directly.
 * When `cfg.cardHeightMm === 0` (auto height), renders a sample card off-screen to get its true height
 * so A4 sheet pagination never crams too many rows onto a single page.
 */
export async function measureCouponCardHeightMm(
  template: CouponCardTemplate,
  cfg: A4PrintConfig,
  sampleCoupon: ShopCouponDto,
  shopName: string
): Promise<number> {
  const pageW = cfg.orientation === "landscape" ? 297 : 210;
  const pageH = cfg.orientation === "landscape" ? 210 : 297;
  const printableH = Math.max(40, pageH - cfg.pageMarginMm * 2);

  if (cfg.cardHeightMm && cfg.cardHeightMm > 0) {
    return Math.min(printableH, cfg.cardHeightMm);
  }

  const cardWidthMm = Math.max(
    40,
    (pageW - cfg.pageMarginMm * 2 - cfg.gapMm * (cfg.columns - 1)) / cfg.columns
  );

  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-100000px";
  host.style.top = "0";
  host.style.width = `${cardWidthMm}mm`;
  host.style.pointerEvents = "none";
  host.style.zIndex = "-1";
  document.body.appendChild(host);

  const root = createRoot(host);
  try {
    root.render(
      <div style={{ width: `${cardWidthMm}mm` }}>
        <CouponCardRenderer
          template={template}
          coupon={sampleCoupon}
          shopName={shopName}
        />
      </div>
    );
    if ("fonts" in document && document.fonts?.ready) {
      await document.fonts.ready;
    }
    await waitNextFrame();
    await waitNextFrame();
    await new Promise((r) => setTimeout(r, 80));

    const el = host.firstElementChild as HTMLElement | null;
    const heightPx = el ? Math.ceil(el.getBoundingClientRect().height) : 0;
    if (heightPx <= 0) return 60;
    const measuredMm = Math.ceil((heightPx / MM_TO_PX + 1.5) * 2) / 2;
    return Math.max(24, Math.min(printableH, measuredMm));
  } finally {
    root.unmount();
    host.remove();
  }
}

export function computeCouponSheetLayout(
  cfg: A4PrintConfig,
  effectiveCardHeightMm: number
) {
  const pageW = cfg.orientation === "landscape" ? 297 : 210;
  const pageH = cfg.orientation === "landscape" ? 210 : 297;
  const printableH = Math.max(40, pageH - cfg.pageMarginMm * 2);
  const cardH = Math.max(20, Math.min(printableH, effectiveCardHeightMm));
  const rowsPerSheet = Math.max(
    1,
    Math.floor((printableH + cfg.gapMm) / (cardH + cfg.gapMm))
  );
  const perSheet = Math.max(1, rowsPerSheet * cfg.columns);
  const cardWidthMm = Math.max(
    40,
    (pageW - cfg.pageMarginMm * 2 - cfg.gapMm * (cfg.columns - 1)) / cfg.columns
  );
  return { pageW, pageH, printableH, cardH, cardWidthMm, rowsPerSheet, perSheet };
}

/**
 * Generates a multi-page 100% WYSIWYG A4 PDF for coupon cards with accurate automatic page breaks.
 */
export async function renderCouponSheetsToA4PdfBytes(
  template: CouponCardTemplate,
  cfg: A4PrintConfig,
  coupons: ShopCouponDto[],
  shopName: string
): Promise<Uint8Array> {
  if (coupons.length === 0) {
    throw new Error("กรุณาเลือกคูปองอย่างน้อย 1 ใบก่อนพิมพ์");
  }

  const effectiveCardHeightMm = await measureCouponCardHeightMm(
    template,
    cfg,
    coupons[0],
    shopName
  );
  const { pageW, pageH, cardH, perSheet } = computeCouponSheetLayout(
    cfg,
    effectiveCardHeightMm
  );

  const sheets: ShopCouponDto[][] = [];
  for (let i = 0; i < coupons.length; i += perSheet) {
    sheets.push(coupons.slice(i, i + perSheet));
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
              alignItems: "start",
            }}
          >
            {slice.map((cpn, idx) => (
              <div
                key={`${cpn.id || cpn.code}_${idx}`}
                className={
                  template.container.borderStyle === "none" && cfg.showCutLines
                    ? "border border-dashed border-slate-300"
                    : ""
                }
              >
                <CouponCardRenderer
                  template={template}
                  coupon={cpn}
                  shopName={shopName}
                  fixedHeightMm={cfg.cardHeightMm > 0 ? cfg.cardHeightMm : cardH}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>,
    cfg.orientation
  );
}
