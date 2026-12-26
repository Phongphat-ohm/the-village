import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Barcode,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  FileText,
  ImageIcon,
  LayoutGrid,
  Minus,
  MoveVertical,
  Palette,
  Printer,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { ShopCardTemplateDto, ShopCouponDto } from "../../../types/shop";
import {
  createNewBlock,
  createNewLeafBlock,
  DEFAULT_A4_PRINT_CONFIG,
  makeBlockId,
  STARTER_CARD_PRESETS,
  type A4PrintConfig,
  type CardBlock,
  type CardBlockKind,
  type CouponCardTemplate,
  type LeafCardBlock,
} from "../../../types/couponCard";
import { shopApi } from "../../../lib/shopApi";
import { generateCouponSheetPdfBytes } from "../../../lib/pdfCouponSheet";
import { swal } from "../../../lib/swal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import { CouponCardRenderer } from "./CouponCardRenderer";
import {
  A4SheetInspector,
  BlockInspectorPanel,
  CardContainerInspector,
} from "./BlockPropertyInspector";

interface CouponCardDesignerModalProps {
  open: boolean;
  couponsToPrint: ShopCouponDto[];
  shopName: string;
  onClose: () => void;
}

const BLOCK_TYPE_LABELS: Record<CardBlockKind, string> = {
  text: "ข้อความ (Text)",
  badge: "ป้ายส่วนลด (Badge)",
  image: "รูปภาพ / โลโก้",
  barcode: "บาร์โค้ด / QR",
  divider: "เส้นคั่น (Divider)",
  spacer: "ช่องว่าง (Spacer)",
  row: "แถว 2 คอลัมน์ (Row)",
};

export function CouponCardDesignerModal({
  open,
  couponsToPrint,
  shopName,
  onClose,
}: CouponCardDesignerModalProps) {
  const [savedTemplates, setSavedTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [templateName, setTemplateName] = useState("แม่แบบบัตรส่วนลดร้านค้า");
  const [template, setTemplate] = useState<CouponCardTemplate>(
    () => structuredClone(STARTER_CARD_PRESETS.standard.template)
  );
  const [printCfg, setPrintCfg] = useState<A4PrintConfig>(
    () => structuredClone(DEFAULT_A4_PRINT_CONFIG)
  );

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>("std_badge");
  const [inspectorTab, setInspectorTab] = useState<"block" | "card" | "a4">("block");
  const [previewMode, setPreviewMode] = useState<"single" | "a4">("a4");
  const [previewCouponIdx, setPreviewCouponIdx] = useState(0);
  const [a4PageIdx, setA4PageIdx] = useState(0);
  const [savingTpl, setSavingTpl] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);

  const sampleList: ShopCouponDto[] = useMemo(() => {
    if (couponsToPrint.length > 0) return couponsToPrint;
    return [
      {
        id: 0,
        uuid: "sample",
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
      },
    ];
  }, [couponsToPrint]);

  const loadTemplates = useCallback(async () => {
    try {
      const list = await shopApi.listCardTemplates();
      setSavedTemplates(list);
      const def = list.find((t) => t.is_default) ?? list[0];
      if (def) {
        setActiveTemplateId(def.id);
        setTemplateName(def.name);
        setTemplate(JSON.parse(def.template_json));
        setPrintCfg({ ...DEFAULT_A4_PRINT_CONFIG, ...JSON.parse(def.print_config_json) });
      }
    } catch {
      // fallback to starter preset
    }
  }, []);

  useEffect(() => {
    if (open) {
      setPreviewCouponIdx(0);
      setA4PageIdx(0);
      loadTemplates();
    }
  }, [open, loadTemplates]);

  // Find selected block (including nested inside a row)
  const selectedBlock: CardBlock | null = useMemo(() => {
    if (!selectedBlockId) return null;
    for (const b of template.blocks) {
      if (b.id === selectedBlockId) return b;
      if (b.kind === "row") {
        const l = b.leftBlocks.find((c) => c.id === selectedBlockId);
        if (l) return l;
        const r = b.rightBlocks.find((c) => c.id === selectedBlockId);
        if (r) return r;
      }
    }
    return null;
  }, [selectedBlockId, template.blocks]);

  const updateBlockById = (id: string, updated: CardBlock) => {
    setTemplate((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id === id) return updated;
        if (b.kind === "row" && updated.kind !== "row") {
          return {
            ...b,
            leftBlocks: b.leftBlocks.map((c) => (c.id === id ? (updated as LeafCardBlock) : c)),
            rightBlocks: b.rightBlocks.map((c) => (c.id === id ? (updated as LeafCardBlock) : c)),
          };
        }
        return b;
      }),
    }));
  };

  const addTopBlock = (kind: CardBlockKind) => {
    const blk = createNewBlock(kind);
    setTemplate((prev) => ({ ...prev, blocks: [...prev.blocks, blk] }));
    setSelectedBlockId(blk.id);
    setInspectorTab("block");
  };

  const addChildToRow = (rowId: string, side: "left" | "right", kind: LeafCardBlock["kind"]) => {
    const child = createNewLeafBlock(kind);
    setTemplate((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== rowId || b.kind !== "row") return b;
        return side === "left"
          ? { ...b, leftBlocks: [...b.leftBlocks, child] }
          : { ...b, rightBlocks: [...b.rightBlocks, child] };
      }),
    }));
    setSelectedBlockId(child.id);
    setInspectorTab("block");
  };

  const moveTopBlock = (idx: number, dir: -1 | 1) => {
    setTemplate((prev) => {
      const next = [...prev.blocks];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, blocks: next };
    });
  };

  const duplicateTopBlock = (idx: number) => {
    setTemplate((prev) => {
      const copy = structuredClone(prev.blocks[idx]);
      copy.id = makeBlockId();
      if (copy.kind === "row") {
        copy.leftBlocks = copy.leftBlocks.map((c) => ({ ...c, id: makeBlockId() }));
        copy.rightBlocks = copy.rightBlocks.map((c) => ({ ...c, id: makeBlockId() }));
      }
      const next = [...prev.blocks];
      next.splice(idx + 1, 0, copy);
      setSelectedBlockId(copy.id);
      return { ...prev, blocks: next };
    });
  };

  const removeBlockById = (id: string) => {
    setTemplate((prev) => ({
      ...prev,
      blocks: prev.blocks
        .filter((b) => b.id !== id)
        .map((b) =>
          b.kind === "row"
            ? {
                ...b,
                leftBlocks: b.leftBlocks.filter((c) => c.id !== id),
                rightBlocks: b.rightBlocks.filter((c) => c.id !== id),
              }
            : b
        ),
    }));
    if (selectedBlockId === id) setSelectedBlockId(null);
  };

  const handleSaveTemplate = async (asNew = false) => {
    if (!templateName.trim()) {
      return swal.alertError("ข้อมูลไม่ครบ", "กรุณาตั้งชื่อแม่แบบบัตรส่วนลด");
    }
    setSavingTpl(true);
    try {
      const saved = await shopApi.saveCardTemplate({
        id: asNew ? null : activeTemplateId,
        name: templateName.trim(),
        template_json: JSON.stringify(template),
        print_config_json: JSON.stringify(printCfg),
        is_default: true,
      });
      setActiveTemplateId(saved.id);
      await loadTemplates();
      swal.toastSuccess(`บันทึกแม่แบบ "${saved.name}" เรียบร้อยแล้ว`);
    } catch (e) {
      swal.alertError("บันทึกแม่แบบไม่สำเร็จ", String(e));
    } finally {
      setSavingTpl(false);
    }
  };

  const cardsPerA4Page = useMemo(() => {
    const rowsEstimate = printCfg.orientation === "landscape" ? 3 : 4;
    return printCfg.columns * rowsEstimate;
  }, [printCfg.columns, printCfg.orientation]);

  const totalA4Pages = Math.max(1, Math.ceil(sampleList.length / cardsPerA4Page));
  const currentPageSlice = sampleList.slice(
    a4PageIdx * cardsPerA4Page,
    (a4PageIdx + 1) * cardsPerA4Page
  );

  if (!open) return null;

  const activeCoupon = sampleList[previewCouponIdx] ?? sampleList[0];

  return createPortal(
    <div className="fixed inset-0 z-[75] flex flex-col bg-slate-900/70 backdrop-blur-xs">
      <div className="flex h-full w-full flex-col bg-slate-100 overflow-hidden">
        {/* Top Studio Bar */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                สตูดิโอออกแบบบัตรส่วนลด & จัดหน้าพิมพ์ A4 (Block Card Builder)
              </h2>
              <p className="text-[11px] text-slate-500">
                ปรับแต่งบล็อก ข้อความ รูปภาพ บาร์โค้ด Margin/Padding แบบ Realtime • พร้อมพิมพ์{" "}
                <b className="font-mono-num text-blue-700">{sampleList.length}</b> ใบ
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="ชื่อแม่แบบบัตร..."
              className="w-44 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium"
            />
            <button
              type="button"
              disabled={savingTpl}
              onClick={() => handleSaveTemplate(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Save className="h-3.5 w-3.5 text-blue-700" />
              บันทึกแม่แบบ
            </button>
            <button
              type="button"
              onClick={() => setPdfOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-blue-800"
            >
              <Printer className="h-3.5 w-3.5" />
              สร้างแผ่นพิมพ์ A4 PDF ({sampleList.length} ใบ)
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
              title="ปิดสตูดิโอ"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 3-Column Studio Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Column: Presets + Saved Templates + Block Tree */}
          <aside className="lg:col-span-3 border-r border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
            <div className="p-3 border-b border-slate-200 space-y-2 shrink-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-blue-600" /> แม่แบบเริ่มต้น (Starter Presets)
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(Object.keys(STARTER_CARD_PRESETS) as Array<keyof typeof STARTER_CARD_PRESETS>).map(
                  (key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        const preset = STARTER_CARD_PRESETS[key];
                        setTemplate(structuredClone(preset.template));
                        setPrintCfg(structuredClone(preset.printConfig));
                        setSelectedBlockId(preset.template.blocks[0]?.id ?? null);
                      }}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:bg-blue-50"
                    >
                      {key === "standard" ? "มาตรฐาน" : key === "minimal" ? "มินิมอล" : "พร้อมรูป"}
                    </button>
                  )
                )}
              </div>

              {savedTemplates.length > 0 && (
                <div>
                  <label className="text-[11px] text-slate-500">แม่แบบที่บันทึกไว้</label>
                  <div className="mt-1 flex gap-1">
                    <select
                      value={activeTemplateId ?? ""}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        const found = savedTemplates.find((t) => t.id === id);
                        if (found) {
                          setActiveTemplateId(found.id);
                          setTemplateName(found.name);
                          setTemplate(JSON.parse(found.template_json));
                          setPrintCfg({
                            ...DEFAULT_A4_PRINT_CONFIG,
                            ...JSON.parse(found.print_config_json),
                          });
                        }
                      }}
                      className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                    >
                      {savedTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {activeTemplateId && (
                      <button
                        type="button"
                        onClick={async () => {
                          await shopApi.deleteCardTemplate(activeTemplateId);
                          setActiveTemplateId(null);
                          loadTemplates();
                        }}
                        className="rounded border border-red-200 bg-red-50 px-2 text-red-600 hover:bg-red-100"
                        title="ลบแม่แบบนี้"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Add Block Palette */}
            <div className="p-3 border-b border-slate-200 space-y-1.5 shrink-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                + เพิ่มบล็อกใหม่ (Add Block)
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ["text", "ข้อความ", Type],
                    ["badge", "ป้ายลด", Tag],
                    ["image", "รูปภาพ", ImageIcon],
                    ["barcode", "บาร์โค้ด", Barcode],
                    ["row", "2 คอลัมน์", Columns2],
                    ["divider", "เส้นคั่น", Minus],
                    ["spacer", "ช่องว่าง", MoveVertical],
                  ] as const
                ).map(([kind, lbl, Icon]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addTopBlock(kind)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-500 hover:text-blue-700"
                  >
                    <Icon className="h-3 w-3 shrink-0 text-blue-600" />
                    <span className="truncate">{lbl}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Block Tree List */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {template.blocks.map((blk, idx) => {
                const isSel = selectedBlockId === blk.id;
                return (
                  <div
                    key={blk.id}
                    className={`rounded-lg border p-2 text-xs ${
                      isSel ? "border-blue-600 bg-blue-50/50" : "border-slate-200 bg-white"
                    }`}
                  >
                    <div
                      onClick={() => {
                        setSelectedBlockId(blk.id);
                        setInspectorTab("block");
                      }}
                      className="flex items-center justify-between gap-1 cursor-pointer"
                    >
                      <span className="font-semibold text-slate-800 truncate">
                        {idx + 1}. {BLOCK_TYPE_LABELS[blk.kind]}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => moveTopBlock(idx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTopBlock(idx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateTopBlock(idx)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-700"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBlockById(blk.id)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {blk.kind === "row" && (
                      <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-slate-200/80 pt-2">
                        {(["left", "right"] as const).map((side) => {
                          const list = side === "left" ? blk.leftBlocks : blk.rightBlocks;
                          return (
                            <div key={side} className="rounded bg-slate-50 p-1.5 space-y-1">
                              <div className="text-[10px] font-bold text-slate-500">
                                {side === "left" ? "คอลัมน์ซ้าย" : "คอลัมน์ขวา"}
                              </div>
                              {list.map((child) => (
                                <div
                                  key={child.id}
                                  onClick={() => {
                                    setSelectedBlockId(child.id);
                                    setInspectorTab("block");
                                  }}
                                  className={`flex items-center justify-between rounded px-1.5 py-0.5 text-[10px] cursor-pointer ${
                                    selectedBlockId === child.id
                                      ? "bg-blue-600 text-white font-semibold"
                                      : "bg-white border border-slate-200 text-slate-700"
                                  }`}
                                >
                                  <span className="truncate">{child.kind}</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeBlockById(child.id);
                                    }}
                                    className="opacity-75 hover:opacity-100"
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                              <select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) {
                                    addChildToRow(
                                      blk.id,
                                      side,
                                      e.target.value as LeafCardBlock["kind"]
                                    );
                                  }
                                }}
                                className="w-full rounded border border-dashed border-slate-300 bg-white px-1 py-0.5 text-[10px] text-blue-700"
                              >
                                <option value="">+ เพิ่มบล็อกย่อย</option>
                                <option value="text">ข้อความ</option>
                                <option value="badge">ป้ายลด</option>
                                <option value="image">รูปภาพ</option>
                                <option value="barcode">บาร์โค้ด/QR</option>
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Center Column: Realtime Preview (Single Card Zoom vs A4 Print Sheet) */}
          <section className="lg:col-span-6 flex flex-col min-h-0 overflow-hidden bg-slate-200/70">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-4 py-2 shrink-0">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewMode("single")}
                  className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold ${
                    previewMode === "single"
                      ? "bg-white text-blue-700 shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />1 ใบขยายชัด
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("a4")}
                  className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold ${
                    previewMode === "a4"
                      ? "bg-white text-blue-700 shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  แผ่นกระดาษ A4 ({printCfg.columns} คอลัมน์)
                </button>
              </div>

              {previewMode === "single" ? (
                <div className="flex items-center gap-1.5 text-xs font-mono-num">
                  <button
                    type="button"
                    disabled={previewCouponIdx <= 0}
                    onClick={() => setPreviewCouponIdx((i) => Math.max(0, i - 1))}
                    className="rounded border border-slate-300 bg-white p-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span>
                    ตัวอย่างใบที่ {previewCouponIdx + 1} / {sampleList.length} ({activeCoupon.code})
                  </span>
                  <button
                    type="button"
                    disabled={previewCouponIdx >= sampleList.length - 1}
                    onClick={() =>
                      setPreviewCouponIdx((i) => Math.min(sampleList.length - 1, i + 1))
                    }
                    className="rounded border border-slate-300 bg-white p-1 disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-xs font-mono-num">
                  <button
                    type="button"
                    disabled={a4PageIdx <= 0}
                    onClick={() => setA4PageIdx((i) => Math.max(0, i - 1))}
                    className="rounded border border-slate-300 bg-white p-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span>
                    แผ่น A4 หน้า {a4PageIdx + 1} / {totalA4Pages}
                  </span>
                  <button
                    type="button"
                    disabled={a4PageIdx >= totalA4Pages - 1}
                    onClick={() => setA4PageIdx((i) => Math.min(totalA4Pages - 1, i + 1))}
                    className="rounded border border-slate-300 bg-white p-1 disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto p-6 flex justify-center items-start">
              {previewMode === "single" ? (
                <div className="w-full max-w-md rounded-2xl bg-white/60 p-6 shadow-sm border border-slate-300/60">
                  <CouponCardRenderer
                    template={template}
                    coupon={activeCoupon}
                    shopName={shopName}
                    fixedHeightMm={printCfg.cardHeightMm}
                    selectedBlockId={selectedBlockId}
                    onSelectBlock={(id) => {
                      setSelectedBlockId(id);
                      setInspectorTab("block");
                    }}
                  />
                </div>
              ) : (
                /* Scaled A4 Sheet Realtime Preview */
                <div
                  style={{
                    width: printCfg.orientation === "landscape" ? "780px" : "560px",
                    minHeight: printCfg.orientation === "landscape" ? "551px" : "792px",
                    padding: `${Math.round(printCfg.pageMarginMm * 2.6)}px`,
                  }}
                  className="bg-white shadow-xl border border-slate-300 shrink-0 transition-all"
                >
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${printCfg.columns}, minmax(0, 1fr))`,
                      gap: `${Math.round(printCfg.gapMm * 2.6)}px`,
                    }}
                  >
                    {currentPageSlice.map((cpn) => (
                      <div
                        key={cpn.id || cpn.code}
                        className={
                          template.container.borderStyle === "none" && printCfg.showCutLines
                            ? "border border-dashed border-slate-300"
                            : ""
                        }
                      >
                        <CouponCardRenderer
                          template={template}
                          coupon={cpn}
                          shopName={shopName}
                          fixedHeightMm={printCfg.cardHeightMm}
                          selectedBlockId={selectedBlockId}
                          onSelectBlock={(id) => {
                            setSelectedBlockId(id);
                            setInspectorTab("block");
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Property Inspector */}
          <aside className="lg:col-span-3 border-l border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
            <div className="grid grid-cols-3 border-b border-slate-200 text-xs font-semibold shrink-0">
              {(
                [
                  ["block", "บล็อกที่เลือก"],
                  ["card", "กรอบบัตร"],
                  ["a4", "ตั้งค่า A4"],
                ] as const
              ).map(([tabId, lbl]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setInspectorTab(tabId)}
                  className={`py-2.5 border-b-2 transition ${
                    inspectorTab === tabId
                      ? "border-blue-700 text-blue-700 bg-blue-50/30"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5">
              {inspectorTab === "block" && (
                <BlockInspectorPanel
                  block={selectedBlock}
                  onChange={(updated) => {
                    if (selectedBlock) updateBlockById(selectedBlock.id, updated);
                  }}
                />
              )}
              {inspectorTab === "card" && (
                <CardContainerInspector
                  container={template.container}
                  onChange={(container) => setTemplate((p) => ({ ...p, container }))}
                />
              )}
              {inspectorTab === "a4" && (
                <A4SheetInspector config={printCfg} onChange={setPrintCfg} />
              )}
            </div>
          </aside>
        </div>
      </div>

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์บัตรส่วนลด A4 (${sampleList.length} ใบ • ${printCfg.columns} คอลัมน์)`}
        subtitle={`${shopName} • แม่แบบ: ${templateName}`}
        filename="shop_coupon_cards_a4.pdf"
        generateBytes={() =>
          generateCouponSheetPdfBytes(sampleList, template, printCfg, shopName)
        }
        onClose={() => setPdfOpen(false)}
      />
    </div>,
    document.body
  );
}
