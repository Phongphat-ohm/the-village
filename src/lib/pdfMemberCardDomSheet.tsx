import type { ShopMemberDto } from "../types/shop";
import type {
  MemberCardA4Config,
  MemberCardPrintMode,
  MemberCardTemplate,
} from "../types/memberCard";
import { MemberCardRenderer } from "../components/shop/members/MemberCardRenderer";
import { renderReactSheetsToA4PdfBytes } from "./pdfDomSnapshot";

export interface MemberCardSheetLayout {
  pageW: number;
  pageH: number;
  cardW: number;
  cardH: number;
  columns: number;
  rowsPerSheet: number;
  perSheet: number;
}

export function computeMemberCardLayout(cfg: MemberCardA4Config): MemberCardSheetLayout {
  const pageW = cfg.orientation === "landscape" ? 297 : 210;
  const pageH = cfg.orientation === "landscape" ? 210 : 297;
  const printableW = Math.max(40, pageW - cfg.pageMarginMm * 2);
  const printableH = Math.max(30, pageH - cfg.pageMarginMm * 2);
  const maxCardW = (printableW - cfg.gapMm * (cfg.columns - 1)) / cfg.columns;
  const cardW = Math.min(cfg.cardWidthMm, maxCardW);
  const cardH = Math.min(cfg.cardHeightMm, printableH);
  const rowsPerSheet = Math.max(1, Math.floor((printableH + cfg.gapMm) / (cardH + cfg.gapMm)));
  const perSheet = Math.max(1, rowsPerSheet * cfg.columns);
  return { pageW, pageH, cardW, cardH, columns: cfg.columns, rowsPerSheet, perSheet };
}

/**
 * Mirrors each row horizontally for duplex long-edge flipping:
 * Front: [M1, M2] -> Back: [M2, M1]
 * Odd trailing row: Front [M5, null] -> Back [null, M5]
 */
function buildMirroredRows(
  chunk: ShopMemberDto[],
  columns: number
): Array<ShopMemberDto | null> {
  const out: Array<ShopMemberDto | null> = [];
  for (let i = 0; i < chunk.length; i += columns) {
    const row: Array<ShopMemberDto | null> = [];
    for (let c = 0; c < columns; c++) {
      row.push(chunk[i + c] ?? null);
    }
    row.reverse();
    out.push(...row);
  }
  return out;
}

export async function renderMemberCardsToA4PdfBytes(
  template: MemberCardTemplate,
  cfg: MemberCardA4Config,
  members: ShopMemberDto[],
  shopName: string,
  printMode: MemberCardPrintMode
): Promise<Uint8Array> {
  const layout = computeMemberCardLayout(cfg);
  const effectiveMode: MemberCardPrintMode =
    !template.enableBackSide && printMode === "front_and_back" ? "front_only" : printMode;

  const chunks: ShopMemberDto[][] = [];
  for (let i = 0; i < members.length; i += layout.perSheet) {
    chunks.push(members.slice(i, i + layout.perSheet));
  }

  const sheets: Array<{
    key: string;
    side: "front" | "back";
    cells: Array<ShopMemberDto | null>;
  }> = [];

  chunks.forEach((chunk, chunkIdx) => {
    const frontCells: Array<ShopMemberDto | null> = [...chunk];
    if (effectiveMode === "front_only" || effectiveMode === "front_and_back") {
      sheets.push({ key: `f-${chunkIdx}`, side: "front", cells: frontCells });
    }
    if (effectiveMode === "back_only" || effectiveMode === "front_and_back") {
      const backCells = cfg.mirrorBackSide
        ? buildMirroredRows(chunk, layout.columns)
        : [...chunk];
      sheets.push({ key: `b-${chunkIdx}`, side: "back", cells: backCells });
    }
  });

  const gridTemplateColumns = `repeat(${layout.columns}, ${layout.cardW}mm)`;

  const element = (
    <div>
      {sheets.map((sheet) => (
        <div
          key={sheet.key}
          data-pdf-sheet="true"
          style={{
            width: `${layout.pageW}mm`,
            height: `${layout.pageH}mm`,
            padding: `${cfg.pageMarginMm}mm`,
            boxSizing: "border-box",
            background: "#ffffff",
            display: "flex",
            justifyContent: "center",
            alignItems: "flex-start",
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns,
              gap: `${cfg.gapMm}mm`,
              alignItems: "start",
            }}
          >
            {sheet.cells.map((member, cellIdx) => {
              if (!member) {
                return (
                  <div
                    key={`empty-${cellIdx}`}
                    style={{
                      width: `${layout.cardW}mm`,
                      height: `${layout.cardH}mm`,
                    }}
                  />
                );
              }
              return (
                <div
                  key={`${sheet.key}-${member.id}-${cellIdx}`}
                  style={{
                    width: `${layout.cardW}mm`,
                    height: `${layout.cardH}mm`,
                    boxSizing: "border-box",
                    outline: cfg.showCutLines ? "0.35mm dashed #94a3b8" : "none",
                    outlineOffset: cfg.showCutLines ? "1mm" : "0",
                    overflow: "hidden",
                    borderRadius: "2.5mm",
                  }}
                >
                  <MemberCardRenderer
                    template={template}
                    side={sheet.side}
                    member={member}
                    shopName={shopName}
                    fixedHeightMm={layout.cardH}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return renderReactSheetsToA4PdfBytes(element, cfg.orientation);
}
