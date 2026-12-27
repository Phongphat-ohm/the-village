import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Barcode,
  Box,
  ChevronLeft,
  ChevronRight,
  Columns3,
  FileText,
  ImageIcon,
  Keyboard,
  LayoutGrid,
  Minus,
  MoveVertical,
  Palette,
  Printer,
  Redo2,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import type { ShopCardTemplateDto, ShopCouponDto } from "../../../types/shop";
import {
  createNewBlock,
  createNewLeafBlock,
  DEFAULT_A4_PRINT_CONFIG,
  normalizeCardTemplate,
  STARTER_CARD_PRESETS,
  type A4PrintConfig,
  type CardBlock,
  type CardBlockKind,
  type CouponCardTemplate,
  type LeafCardBlock,
} from "../../../types/couponCard";
import {
  duplicateBlockRecursive,
  extractBlockRecursive,
  findBlockRecursive,
  flattenBlockIds,
  insertBlockAtTargetRecursive,
  isDescendantBlock,
  moveBlockRecursive,
  removeBlockRecursive,
  updateBlockRecursive,
} from "../../../lib/blockTreeUtils";
import { shopApi } from "../../../lib/shopApi";
import { renderReactSheetsToA4PdfBytes } from "../../../lib/pdfDomSnapshot";
import { swal } from "../../../lib/swal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import {
  useBlockDragDrop,
  type DragPayload,
  type DropTargetSpec,
} from "../designer/useBlockDragDrop";
import { BlockLayerTree } from "../designer/BlockLayerTree";
import { DragGhostOverlay } from "../designer/DragGhostOverlay";
import { CanvasZoomBar, useCanvasWheelZoom } from "../designer/CanvasZoomBar";
import { applyPaletteToBlocks, FontAndPalettePanel } from "../designer/FontAndPalettePanel";
import { DesignerShortcutsModal } from "../designer/DesignerShortcutsModal";
import { useDesignerShortcuts, useUndoableState } from "../designer/useDesignerShortcuts";
import { getAllDesignerFonts, type DesignerFontOption } from "../../../lib/designerFonts";
import { getAllColorPalettes, type DesignerColorPalette } from "../../../lib/designerPalettes";
import { CouponCardRenderer } from "./CouponCardRenderer";
import {
  A4SheetInspector,
  BlockInspectorPanel,
  CardContainerInspector,
} from "./BlockPropertyInspector";

interface CouponCardDesignerModalProps {
  open: boolean;
  couponsToPrint: ShopCouponDto[];
  initialTemplateId?: number | null;
  startAsNew?: boolean;
  shopName: string;
  onClose: () => void;
}

const BLOCK_TYPE_LABELS: Record<CardBlockKind, string> = {
  text: "ข้อความ (Text)",
  badge: "ป้ายส่วนลด (Badge)",
  image: "รูปภาพ / โลโก้",
  barcode: "บาร์โค้ด / QR",
  columns: "แบ่งคอลัมน์ (Columns)",
  box: "กล่องจัดวาง (Flex)",
  divider: "เส้นคั่น (Divider)",
  spacer: "ช่องว่าง (Spacer)",
};

export function CouponCardDesignerModal({
  open,
  couponsToPrint,
  initialTemplateId = null,
  startAsNew = false,
  shopName,
  onClose,
}: CouponCardDesignerModalProps) {
  const [savedTemplates, setSavedTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [templateName, setTemplateName] = useState("แม่แบบบัตรส่วนลดร้านค้า");
  const {
    state: template,
    setState: setTemplate,
    resetState: resetTemplate,
    undo: undoTemplate,
    redo: redoTemplate,
    canUndo,
    canRedo,
  } = useUndoableState<CouponCardTemplate>(() =>
    structuredClone(STARTER_CARD_PRESETS.standard.template)
  );
  const [printCfg, setPrintCfg] = useState<A4PrintConfig>(
    () => structuredClone(DEFAULT_A4_PRINT_CONFIG)
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>("std_badge");
  const [inspectorTab, setInspectorTab] = useState<"block" | "card" | "theme" | "a4">("block");
  const [fonts, setFonts] = useState<DesignerFontOption[]>(() => getAllDesignerFonts());
  const [palettes, setPalettes] = useState<DesignerColorPalette[]>(() => getAllColorPalettes());
  const [activePaletteColors, setActivePaletteColors] = useState<DesignerColorPalette["colors"]>(
    () => getAllColorPalettes()[0].colors
  );
  const [previewMode, setPreviewMode] = useState<"single" | "a4">("single");
  const [previewCouponIdx, setPreviewCouponIdx] = useState(0);
  const [a4PageIdx, setA4PageIdx] = useState(0);
  const [savingTpl, setSavingTpl] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [zoom, setZoom] = useState(100);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  useCanvasWheelZoom(canvasScrollRef, setZoom, open);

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

  const loadTemplates = useCallback(async (preferredId?: number | null, forceNew = false) => {
    try {
      const list = await shopApi.listCardTemplates();
      setSavedTemplates(list);
      if (forceNew) {
        setActiveTemplateId(null);
        setTemplateName(`แม่แบบบัตรส่วนลด #${list.length + 1}`);
        resetTemplate(structuredClone(STARTER_CARD_PRESETS.standard.template));
        setPrintCfg(structuredClone(DEFAULT_A4_PRINT_CONFIG));
        setSelectedBlockId(STARTER_CARD_PRESETS.standard.template.blocks[0]?.id ?? null);
        return;
      }
      const target =
        (preferredId ? list.find((t) => t.id === preferredId) : null) ??
        list.find((t) => t.is_default) ??
        list[0];
      if (target) {
        setActiveTemplateId(target.id);
        setTemplateName(target.name);
        resetTemplate(normalizeCardTemplate(JSON.parse(target.template_json)));
        setPrintCfg({ ...DEFAULT_A4_PRINT_CONFIG, ...JSON.parse(target.print_config_json) });
      }
    } catch {
      // fallback to starter preset
    }
  }, [resetTemplate]);

  useEffect(() => {
    if (open) {
      setPreviewCouponIdx(0);
      setA4PageIdx(0);
      loadTemplates(initialTemplateId, startAsNew);
    }
  }, [open, initialTemplateId, startAsNew, loadTemplates]);

  // Find selected block recursively (root, column, or nested box)
  const selectedBlock: CardBlock | null = useMemo(() => {
    if (!selectedBlockId) return null;
    return findBlockRecursive(template.blocks, selectedBlockId);
  }, [selectedBlockId, template.blocks]);

  const updateBlockById = (id: string, updated: CardBlock) => {
    setTemplate((prev) => ({
      ...prev,
      blocks: updateBlockRecursive(prev.blocks, id, updated),
    }));
  };

  /** Unified recursive Drag-and-Drop placement handler */
  const handleDropAtTarget = useCallback((payload: DragPayload, target: DropTargetSpec) => {
    if (payload.mode === "new") {
      if (target.zone === "column" && (payload.kind === "columns" || payload.kind === "box")) {
        swal.toastInfo("คอลัมน์ย่อยรองรับเฉพาะบล็อกทั่วไป (ถ้าต้องการซ้อนให้ใส่ในกล่อง Box แทน)");
        return;
      }
      const created =
        target.zone === "column"
          ? createNewLeafBlock(payload.kind as LeafCardBlock["kind"])
          : createNewBlock(payload.kind);

      setTemplate((prev) => ({
        ...prev,
        blocks: insertBlockAtTargetRecursive(prev.blocks, target, created),
      }));
      setSelectedBlockId(created.id);
      setInspectorTab("block");
      return;
    }

    setTemplate((prev) => {
      if (
        target.zone === "box" &&
        isDescendantBlock(prev.blocks, payload.blockId, target.boxBlockId)
      ) {
        return prev;
      }
      if (
        target.zone === "column" &&
        isDescendantBlock(prev.blocks, payload.blockId, target.columnsBlockId)
      ) {
        return prev;
      }
      const { extracted, remaining } = extractBlockRecursive(prev.blocks, payload.blockId);
      if (!extracted) return prev;
      if (
        target.zone === "column" &&
        (extracted.kind === "columns" || extracted.kind === "box")
      ) {
        return prev;
      }
      return {
        ...prev,
        blocks: insertBlockAtTargetRecursive(remaining, target, extracted),
      };
    });
    setSelectedBlockId(payload.blockId);
    setInspectorTab("block");
  }, [setTemplate]);

  const addTopBlock = (kind: CardBlockKind) => {
    const blk = createNewBlock(kind);
    setTemplate((prev) => ({ ...prev, blocks: [...prev.blocks, blk] }));
    setSelectedBlockId(blk.id);
    setInspectorTab("block");
  };

  const addBlockIntoBox = (boxId: string, kind: CardBlockKind) => {
    const blk = createNewBlock(kind);
    setTemplate((prev) => ({
      ...prev,
      blocks: insertBlockAtTargetRecursive(
        prev.blocks,
        { zone: "box", boxBlockId: boxId, index: 9999 },
        blk
      ),
    }));
    setSelectedBlockId(blk.id);
    setInspectorTab("block");
  };

  const moveBlockById = (id: string, dir: -1 | 1) => {
    setTemplate((prev) => ({
      ...prev,
      blocks: moveBlockRecursive(prev.blocks, id, dir),
    }));
  };

  const duplicateBlockById = (id: string) => {
    setTemplate((prev) => {
      const { blocks, newId } = duplicateBlockRecursive(prev.blocks, id);
      if (newId) setSelectedBlockId(newId);
      return { ...prev, blocks };
    });
  };

  const removeBlockById = (id: string) => {
    setTemplate((prev) => ({
      ...prev,
      blocks: removeBlockRecursive(prev.blocks, id),
    }));
    if (selectedBlockId === id) setSelectedBlockId(null);
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      return swal.alertError("ข้อมูลไม่ครบ", "กรุณาตั้งชื่อแม่แบบบัตรส่วนลด");
    }
    setSavingTpl(true);
    try {
      const saved = await shopApi.saveCardTemplate({
        id: activeTemplateId,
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

  const { dragState, isDragging, activeDropTarget, startPointerDrag } =
    useBlockDragDrop(handleDropAtTarget);

  const flatBlockIds = useMemo(() => flattenBlockIds(template.blocks), [template.blocks]);

  useDesignerShortcuts({
    enabled: open && !pdfOpen,
    onUndo: () => {
      if (undoTemplate()) swal.toastInfo("ย้อนกลับ (Undo)");
    },
    onRedo: () => {
      if (redoTemplate()) swal.toastInfo("ทำซ้ำ (Redo)");
    },
    onSave: () => {
      if (!savingTpl) void handleSaveTemplate();
    },
    onPrintPdf: () => setPdfOpen(true),
    onDuplicateSelected: () => {
      if (selectedBlockId) duplicateBlockById(selectedBlockId);
    },
    onDeleteSelected: () => {
      if (selectedBlockId) removeBlockById(selectedBlockId);
    },
    onMoveSelected: (dir) => {
      if (selectedBlockId) moveBlockById(selectedBlockId, dir);
    },
    onSelectAdjacent: (dir) => {
      if (flatBlockIds.length === 0) return;
      const curIdx = selectedBlockId ? flatBlockIds.indexOf(selectedBlockId) : -1;
      const nextIdx =
        curIdx < 0
          ? 0
          : Math.max(0, Math.min(flatBlockIds.length - 1, curIdx + dir));
      setSelectedBlockId(flatBlockIds[nextIdx]);
      setInspectorTab("block");
    },
    onToggleView: () => setPreviewMode((m) => (m === "single" ? "a4" : "single")),
    onZoomChange: setZoom,
    onClearSelection: () => {
      if (shortcutsOpen) setShortcutsOpen(false);
      else setSelectedBlockId(null);
    },
    onToggleHelp: () => setShortcutsOpen((o) => !o),
  });

  if (!open) return null;

  const activeCoupon = sampleList[previewCouponIdx] ?? sampleList[0];

  return createPortal(
    <>
      <div className="fixed inset-0 z-[65] flex flex-col bg-slate-900/75 backdrop-blur-xs">
        <div className="flex h-full w-full flex-col bg-slate-100 overflow-hidden">
          {/* Top Studio Header — Large, clear controls */}
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-700 text-white shadow-xs">
                <Palette className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  สตูดิโอออกแบบบัตรส่วนลด & จัดหน้าพิมพ์ A4
                </h2>
                <p className="text-xs text-slate-600">
                  ลากบล็อกวางในบัตรหรือใส่ในคอลัมน์ได้อิสระ • พร้อมพิมพ์{" "}
                  <b className="font-mono-num text-blue-700">{sampleList.length}</b> ใบ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-xl border border-slate-300 bg-white p-0.5">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => undoTemplate()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                  title="ย้อนกลับ (Ctrl+Z)"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={() => redoTemplate()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                  title="ทำซ้ำ (Ctrl+Y)"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                title="ดูคู่มือคีย์ลัดทั้งหมด (F1)"
              >
                <Keyboard className="h-4 w-4 text-blue-700" />
                คีย์ลัด (F1)
              </button>
              <input
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="ชื่อแม่แบบบัตร..."
                className="h-10 w-44 rounded-xl border border-slate-300 px-3 text-sm font-medium"
              />
              <button
                type="button"
                disabled={savingTpl}
                onClick={handleSaveTemplate}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Save className="h-4 w-4 text-blue-700" />
                บันทึกแม่แบบ
              </button>
              <button
                type="button"
                onClick={() => setPdfOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-sm hover:bg-blue-800"
              >
                <Printer className="h-4 w-4" />
                พิมพ์ / บันทึก PDF A4 ({sampleList.length} ใบ)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                title="ปิดสตูดิโอ"
              >
                <X className="h-4 w-4" />
                ปิด
              </button>
            </div>
          </header>

          {/* 3-Column Studio Body with generous readable widths */}
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden">
            {/* Left Column: Presets + Draggable Block Palette + Draggable Block Tree */}
            <aside className="w-full lg:w-[360px] shrink-0 border-r border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
                <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-blue-600" /> เลือกแม่แบบเริ่มต้น (Presets)
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    Object.keys(STARTER_CARD_PRESETS) as Array<keyof typeof STARTER_CARD_PRESETS>
                  ).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        const preset = STARTER_CARD_PRESETS[key];
                        setTemplate(structuredClone(preset.template));
                        setPrintCfg(structuredClone(preset.printConfig));
                        setSelectedBlockId(preset.template.blocks[0]?.id ?? null);
                      }}
                      className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-slate-700 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700"
                    >
                      {key === "standard" ? "มาตรฐาน" : key === "minimal" ? "หลายคอลัมน์" : "พร้อมรูป"}
                    </button>
                  ))}
                </div>

                {savedTemplates.length > 0 && (
                  <div>
                    <label className="text-xs font-semibold text-slate-600">แม่แบบที่บันทึกไว้</label>
                    <div className="mt-1 flex gap-1.5">
                      <select
                        value={activeTemplateId ?? ""}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          const found = savedTemplates.find((t) => t.id === id);
                          if (found) {
                            setActiveTemplateId(found.id);
                            setTemplateName(found.name);
                            setTemplate(normalizeCardTemplate(JSON.parse(found.template_json)));
                            setPrintCfg({
                              ...DEFAULT_A4_PRINT_CONFIG,
                              ...JSON.parse(found.print_config_json),
                            });
                          }
                        }}
                        className="h-9 flex-1 rounded-lg border border-slate-300 px-2.5 text-sm"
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
                          className="h-9 rounded-lg border border-red-200 bg-red-50 px-2.5 text-red-600 hover:bg-red-100"
                          title="ลบแม่แบบนี้"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Draggable & Clickable Block Palette */}
              <div className="p-3.5 border-b border-slate-200 space-y-2 shrink-0">
                <div className="text-xs font-bold text-slate-700">
                  คลิกเพิ่ม หรือ ลากบล็อกไปวางในบัตร / ในคอลัมน์
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["text", "ข้อความ", Type],
                      ["badge", "ป้ายส่วนลด", Tag],
                      ["image", "รูปภาพ/โลโก้", ImageIcon],
                      ["barcode", "บาร์โค้ด/QR", Barcode],
                      ["box", "กล่องจัดวาง (Flex)", Box],
                      ["columns", "แบ่งคอลัมน์ (1-4)", Columns3],
                      ["divider", "เส้นคั่น", Minus],
                      ["spacer", "ช่องว่าง", MoveVertical],
                    ] as const
                  ).map(([kind, lbl, Icon]) => (
                    <button
                      key={kind}
                      type="button"
                      onPointerDown={(e) =>
                        startPointerDrag(e, { mode: "new", kind, label: `เพิ่ม: ${lbl}` })
                      }
                      onClick={() => addTopBlock(kind)}
                      className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 text-xs font-bold text-slate-800 cursor-grab active:cursor-grabbing hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700 select-none"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-blue-600" />
                      <span className="truncate">{lbl}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Collapsible Recursive Block Layer Tree */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                <div className="text-xs font-bold text-slate-500 px-1">
                  โครงสร้างบล็อกบนบัตร (พับ/กางกล่อง & ลากย้ายได้)
                </div>
                <BlockLayerTree
                  blocks={template.blocks}
                  selectedBlockId={selectedBlockId}
                  blockTypeLabels={BLOCK_TYPE_LABELS}
                  activeDropTarget={activeDropTarget}
                  onSelectBlock={(id) => {
                    setSelectedBlockId(id);
                    setInspectorTab("block");
                  }}
                  onStartPointerDrag={startPointerDrag}
                  onMoveBlock={moveBlockById}
                  onDuplicateBlock={duplicateBlockById}
                  onRemoveBlock={removeBlockById}
                  onAddBlockIntoBox={addBlockIntoBox}
                />
              </div>
            </aside>

            {/* Center Column: Realtime Interactive Preview */}
            <section className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-200/75">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shrink-0">
                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("single")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-bold transition ${
                      previewMode === "single"
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <FileText className="h-4 w-4" />
                    ออกแบบ 1 ใบ (ขยายชัด)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("a4")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-bold transition ${
                      previewMode === "a4"
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                    ตัวอย่างแผ่น A4 ({printCfg.columns} คอลัมน์)
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <CanvasZoomBar zoom={zoom} onChangeZoom={setZoom} />

                  {previewMode === "single" ? (
                    <div className="flex items-center gap-2 text-sm font-mono-num font-semibold text-slate-700">
                      <button
                        type="button"
                        disabled={previewCouponIdx <= 0}
                        onClick={() => setPreviewCouponIdx((i) => Math.max(0, i - 1))}
                        className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span>
                        ใบที่ {previewCouponIdx + 1}/{sampleList.length} ({activeCoupon.code})
                      </span>
                      <button
                        type="button"
                        disabled={previewCouponIdx >= sampleList.length - 1}
                        onClick={() =>
                          setPreviewCouponIdx((i) => Math.min(sampleList.length - 1, i + 1))
                        }
                        className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm font-mono-num font-semibold text-slate-700">
                      <button
                        type="button"
                        disabled={a4PageIdx <= 0}
                        onClick={() => setA4PageIdx((i) => Math.max(0, i - 1))}
                        className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span>
                        หน้า A4: {a4PageIdx + 1} / {totalA4Pages}
                      </span>
                      <button
                        type="button"
                        disabled={a4PageIdx >= totalA4Pages - 1}
                        onClick={() => setA4PageIdx((i) => Math.min(totalA4Pages - 1, i + 1))}
                        className="rounded-lg border border-slate-300 bg-white p-1.5 disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div
                ref={canvasScrollRef}
                className="flex-1 overflow-auto p-6 flex justify-center items-start"
              >
                {previewMode === "single" ? (
                  <div
                    style={{
                      transform: `scale(${zoom / 100})`,
                      transformOrigin: "top center",
                    }}
                    className="w-full max-w-lg rounded-2xl bg-white/80 p-6 shadow-md border border-slate-300/80 space-y-3 transition-transform duration-100"
                  >
                    <div className="text-center text-xs font-medium text-slate-500">
                      คลิกที่บล็อกเพื่อแก้ไข หรือลากบล็อกวางสลับตำแหน่ง / ใส่ในคอลัมน์ • ซูมด้วย Ctrl + ล้อเมาส์
                    </div>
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
                      isDragging={isDragging}
                      activeDropTarget={activeDropTarget}
                      onStartPointerDrag={startPointerDrag}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      transform: `scale(${zoom / 100})`,
                      transformOrigin: "top center",
                      width: printCfg.orientation === "landscape" ? "780px" : "560px",
                      minHeight: printCfg.orientation === "landscape" ? "551px" : "792px",
                      padding: `${Math.round(printCfg.pageMarginMm * 2.6)}px`,
                    }}
                    className="bg-white shadow-xl border border-slate-300 shrink-0 transition-transform duration-100"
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
                            isDragging={isDragging}
                            activeDropTarget={activeDropTarget}
                            onStartPointerDrag={startPointerDrag}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Right Column: Large, Clear Property Inspector */}
            <aside className="w-full lg:w-[380px] shrink-0 border-l border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
              <div className="grid grid-cols-4 border-b border-slate-200 text-xs font-bold shrink-0">
                {(
                  [
                    ["block", "บล็อก"],
                    ["card", "กรอบบัตร"],
                    ["theme", "ฟอนต์ & สี"],
                    ["a4", "แผ่น A4"],
                  ] as const
                ).map(([tabId, lbl]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setInspectorTab(tabId)}
                    className={`py-3 border-b-2 transition ${
                      inspectorTab === tabId
                        ? "border-blue-700 text-blue-700 bg-blue-50/40"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-4">
                {inspectorTab === "block" && (
                  <BlockInspectorPanel
                    block={selectedBlock}
                    fonts={fonts}
                    paletteColors={activePaletteColors}
                    onChange={(updated) => {
                      if (selectedBlock) updateBlockById(selectedBlock.id, updated);
                    }}
                    onSelectChildBlock={(id) => {
                      setSelectedBlockId(id);
                      setInspectorTab("block");
                    }}
                  />
                )}
                {inspectorTab === "card" && (
                  <CardContainerInspector
                    container={template.container}
                    paletteColors={activePaletteColors}
                    onChange={(container) => setTemplate((p) => ({ ...p, container }))}
                  />
                )}
                {inspectorTab === "theme" && (
                  <FontAndPalettePanel
                    fonts={fonts}
                    onFontsChange={setFonts}
                    palettes={palettes}
                    onPalettesChange={setPalettes}
                    activeFontFamily={template.container.fontFamily ?? ""}
                    onChangeContainerFont={(fontFamily) =>
                      setTemplate((p) => ({
                        ...p,
                        container: { ...p.container, fontFamily },
                      }))
                    }
                    onApplyPalette={(colors) => {
                      setActivePaletteColors(colors);
                      setTemplate((p) => ({
                        container: {
                          ...p.container,
                          backgroundColor: colors.surface,
                          accentBarColor: colors.primary,
                          borderColor: colors.border,
                        },
                        blocks: applyPaletteToBlocks(p.blocks, colors),
                      }));
                    }}
                  />
                )}
                {inspectorTab === "a4" && (
                  <A4SheetInspector config={printCfg} onChange={setPrintCfg} />
                )}
              </div>
            </aside>
          </div>
        </div>
      </div>

      <DragGhostOverlay dragState={dragState} />
      <DesignerShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์บัตรส่วนลด A4 (${sampleList.length} ใบ • ${printCfg.columns} คอลัมน์)`}
        subtitle={`${shopName} • แม่แบบ: ${templateName}`}
        filename="shop_coupon_cards_a4.pdf"
        generateBytes={() => {
          const pageW = printCfg.orientation === "landscape" ? 297 : 210;
          const pageH = printCfg.orientation === "landscape" ? 210 : 297;
          const printableH = Math.max(40, pageH - printCfg.pageMarginMm * 2);
          const rowsPerSheet = Math.max(
            1,
            Math.floor(
              (printableH + printCfg.gapMm) / Math.max(20, printCfg.cardHeightMm + printCfg.gapMm)
            )
          );
          const perSheet = Math.max(1, rowsPerSheet * printCfg.columns);
          const sheets: ShopCouponDto[][] = [];
          for (let i = 0; i < sampleList.length; i += perSheet) {
            sheets.push(sampleList.slice(i, i + perSheet));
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
                    padding: `${printCfg.pageMarginMm}mm`,
                    boxSizing: "border-box",
                    overflow: "hidden",
                    backgroundColor: "#ffffff",
                  }}
                >
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${printCfg.columns}, minmax(0, 1fr))`,
                      gap: `${printCfg.gapMm}mm`,
                    }}
                  >
                    {slice.map((cpn) => (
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
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>,
            printCfg.orientation
          );
        }}
        onClose={() => setPdfOpen(false)}
      />
    </>,
    document.body
  );
}
