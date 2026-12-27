import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Barcode,
  Box,
  CheckSquare,
  Columns3,
  FileText,
  ImageIcon,
  Keyboard,
  Layers,
  LayoutGrid,
  Minus,
  MoveVertical,
  Package,
  Plus,
  Printer,
  Redo2,
  Save,
  Scissors,
  Search,
  Sparkles,
  Square,
  Tag,
  Type,
  Undo2,
  X,
} from "lucide-react";
import type { ShopCardTemplateDto, ShopCategoryDto, ShopProductDto } from "../../../types/shop";
import type { CardBlock, CardBlockKind, LeafCardBlock } from "../../../types/couponCard";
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
import {
  computePriceTagGridMetrics,
  createNewPriceTagBlock,
  createNewPriceTagLeafBlock,
  createSampleProduct,
  DEFAULT_PRICE_TAG_A4_CONFIG,
  domHeightPxToTagMm,
  expandPriceTagItems,
  normalizePriceTagTemplate,
  resolveEffectiveTagHeightMm,
  STARTER_PRICE_TAG_PRESETS,
  type PriceTagA4Config,
  type PriceTagPrintItem,
  type PriceTagTemplate,
} from "../../../types/priceTag";
import { shopApi } from "../../../lib/shopApi";
import { formatBaht } from "../../../lib/pdfShopReceipt";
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
import { TemplateManagerCard } from "../designer/TemplateManagerCard";
import { useDesignerShortcuts, useUndoableState } from "../designer/useDesignerShortcuts";
import { getAllDesignerFonts, type DesignerFontOption } from "../../../lib/designerFonts";
import { getAllColorPalettes, type DesignerColorPalette } from "../../../lib/designerPalettes";
import { PriceTagRenderer } from "./PriceTagRenderer";
import { PriceTagA4Preview } from "./PriceTagA4Preview";
import {
  PriceTagA4Inspector,
  PriceTagBlockInspector,
  PriceTagContainerInspector,
} from "./PriceTagPropertyInspector";

interface PriceTagDesignerModalProps {
  open: boolean;
  products: ShopProductDto[];
  categories: ShopCategoryDto[];
  initialSelectedProduct?: ShopProductDto | null;
  initialTemplateId?: number | null;
  startAsNew?: boolean;
  shopName: string;
  onClose: () => void;
}

const BLOCK_TYPE_LABELS: Record<CardBlockKind, string> = {
  text: "ข้อความ (Text)",
  badge: "ป้ายราคา (Badge)",
  image: "รูปภาพ / โลโก้",
  barcode: "บาร์โค้ด / QR",
  columns: "แบ่งคอลัมน์ (Columns)",
  box: "กล่องจัดวาง (Flex)",
  divider: "เส้นคั่น (Divider)",
  spacer: "ช่องว่าง (Spacer)",
};

export function PriceTagDesignerModal({
  open,
  products,
  categories,
  initialSelectedProduct = null,
  initialTemplateId = null,
  startAsNew = false,
  shopName,
  onClose,
}: PriceTagDesignerModalProps) {
  const [savedTemplates, setSavedTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [templateName, setTemplateName] = useState("แม่แบบป้ายราคาสินค้า");
  const {
    state: template,
    setState: setTemplate,
    resetState: resetTemplate,
    undo: undoTemplate,
    redo: redoTemplate,
    canUndo,
    canRedo,
  } = useUndoableState<PriceTagTemplate>(() =>
    structuredClone(STARTER_PRICE_TAG_PRESETS.classic.template)
  );
  const [printCfg, setPrintCfg] = useState<PriceTagA4Config>(() =>
    structuredClone(DEFAULT_PRICE_TAG_A4_CONFIG)
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Left panel tabs: products picker vs blocks/tree
  const [leftTab, setLeftTab] = useState<"blocks" | "products">("blocks");
  const [searchTerm, setSearchTerm] = useState("");
  const [filterCatId, setFilterCatId] = useState<string>("all");
  const [qtyByProductId, setQtyByProductId] = useState<Record<number, number>>({});

  // Center & Right state
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>("pt_classic_name");
  const [inspectorTab, setInspectorTab] = useState<"block" | "tag" | "theme" | "a4">("block");
  const [fonts, setFonts] = useState<DesignerFontOption[]>(() => getAllDesignerFonts());
  const [palettes, setPalettes] = useState<DesignerColorPalette[]>(() => getAllColorPalettes());
  const [activePaletteColors, setActivePaletteColors] = useState<DesignerColorPalette["colors"]>(
    () => getAllColorPalettes()[0].colors
  );
  const [previewMode, setPreviewMode] = useState<"single" | "a4">("single");
  const [previewCountMode, setPreviewCountMode] = useState<"actual" | "custom">("actual");
  const [customPreviewCount, setCustomPreviewCount] = useState(24);
  const [zoom, setZoom] = useState(100);
  const [measuredHeightMm, setMeasuredHeightMm] = useState<number | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);

  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  useCanvasWheelZoom(canvasScrollRef, setZoom, open);

  const loadTemplates = useCallback(async (preferredId?: number | null, forceNew = false) => {
    try {
      const list = await shopApi.listPriceTagTemplates();
      setSavedTemplates(list);
      if (forceNew) {
        setActiveTemplateId(null);
        setTemplateName(`แม่แบบป้ายราคา #${list.length + 1}`);
        resetTemplate(structuredClone(STARTER_PRICE_TAG_PRESETS.classic.template));
        setPrintCfg(structuredClone(DEFAULT_PRICE_TAG_A4_CONFIG));
        setSelectedBlockId(STARTER_PRICE_TAG_PRESETS.classic.template.blocks[0]?.id ?? null);
        return;
      }
      const target =
        (preferredId ? list.find((t) => t.id === preferredId) : null) ??
        list.find((t) => t.is_default) ??
        list[0];
      if (target) {
        setActiveTemplateId(target.id);
        setTemplateName(target.name);
        resetTemplate(normalizePriceTagTemplate(JSON.parse(target.template_json)));
        setPrintCfg({ ...DEFAULT_PRICE_TAG_A4_CONFIG, ...JSON.parse(target.print_config_json) });
      }
    } catch {
      // keep starter preset
    }
  }, [resetTemplate]);

  useEffect(() => {
    if (!open) return;
    loadTemplates(initialTemplateId, startAsNew);
    if (initialSelectedProduct) {
      setQtyByProductId({ [initialSelectedProduct.id]: 4 });
      setLeftTab("products");
    } else if (products.length > 0) {
      setQtyByProductId((prev) => {
        if (Object.values(prev).some((q) => q > 0)) return prev;
        const init: Record<number, number> = {};
        products
          .filter((p) => p.is_active)
          .slice(0, 6)
          .forEach((p) => {
            init[p.id] = 2;
          });
        return init;
      });
    }
  }, [open, initialSelectedProduct, initialTemplateId, startAsNew, products, loadTemplates]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
      if (filterCatId !== "all" && String(p.category_id) !== filterCatId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? "").toLowerCase().includes(q)
      );
    });
  }, [products, searchTerm, filterCatId]);

  const selectedPrintItems: PriceTagPrintItem[] = useMemo(() => {
    return products
      .filter((p) => (qtyByProductId[p.id] ?? 0) > 0)
      .map((p) => ({ product: p, qty: qtyByProductId[p.id] ?? 0 }));
  }, [products, qtyByProductId]);

  const expandedSelectedProducts = useMemo(
    () => expandPriceTagItems(selectedPrintItems),
    [selectedPrintItems]
  );

  // Final list to print into PDF:
  // If user is in A4 preview with custom preview count, offer exact selected items (or fallback sample if 0 selected)
  const productsForPdf = useMemo(() => {
    if (previewMode === "a4" && previewCountMode === "custom") {
      const base =
        expandedSelectedProducts.length > 0 ? expandedSelectedProducts : [createSampleProduct()];
      const count = Math.max(1, Math.min(1000, Math.floor(customPreviewCount) || 1));
      return Array.from({ length: count }, (_, i) => base[i % base.length]);
    }
    return expandedSelectedProducts.length > 0 ? expandedSelectedProducts : [createSampleProduct()];
  }, [previewMode, previewCountMode, customPreviewCount, expandedSelectedProducts]);

  const activeSampleProduct = useMemo(() => {
    if (selectedPrintItems.length > 0) return selectedPrintItems[0].product;
    if (products.length > 0) return products[0];
    return createSampleProduct();
  }, [selectedPrintItems, products]);

  // Pick the product with the longest name among selected items so DOM auto-height never clips it
  const longestProductForMeasure = useMemo(() => {
    const pool =
      selectedPrintItems.length > 0
        ? selectedPrintItems.map((i) => i.product)
        : [activeSampleProduct];
    return pool.reduce(
      (best, cur) => (cur.name.length > best.name.length ? cur : best),
      pool[0]
    );
  }, [selectedPrintItems, activeSampleProduct]);

  const baseTagWidthMm = useMemo(() => {
    const pageW = printCfg.orientation === "landscape" ? 297 : 210;
    return Math.max(25, (pageW - printCfg.pageMarginMm * 2) / printCfg.columns);
  }, [printCfg.orientation, printCfg.pageMarginMm, printCfg.columns]);

  // Measure the ACTUAL rendered DOM height of the tag at exact tagWidthMm (1:1 CSS mm)
  useLayoutEffect(() => {
    if (!open) return;
    const el = measureRef.current;
    if (!el) return;
    const pageH = printCfg.orientation === "landscape" ? 210 : 297;
    const printableH = Math.max(40, pageH - printCfg.pageMarginMm * 2);

    const updateMeasurement = () => {
      const h = el.scrollHeight;
      if (h > 0) {
        setMeasuredHeightMm(domHeightPxToTagMm(h, printableH));
      }
    };

    updateMeasurement();
    const ro = new ResizeObserver(updateMeasurement);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, template, longestProductForMeasure, shopName, baseTagWidthMm, printCfg.orientation, printCfg.pageMarginMm]);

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

  const handleDropAtTarget = useCallback((payload: DragPayload, target: DropTargetSpec) => {
    if (payload.mode === "new") {
      if (target.zone === "column" && (payload.kind === "columns" || payload.kind === "box")) {
        swal.toastInfo("คอลัมน์ย่อยรองรับเฉพาะบล็อกทั่วไป (ถ้าต้องการซ้อนให้ใส่ในกล่อง Box แทน)");
        return;
      }
      const created =
        target.zone === "column"
          ? createNewPriceTagLeafBlock(payload.kind as LeafCardBlock["kind"])
          : createNewPriceTagBlock(payload.kind);

      setTemplate((prev) => ({
        ...prev,
        blocks: insertBlockAtTargetRecursive(prev.blocks, target, created),
      }));
      setSelectedBlockId(created.id);
      setInspectorTab("block");
      return;
    }

    // Move existing block recursively (with circular-drop protection)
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

  const { dragState, isDragging, activeDropTarget, startPointerDrag } =
    useBlockDragDrop(handleDropAtTarget);

  const addTopBlock = (kind: CardBlockKind) => {
    const nb = createNewPriceTagBlock(kind);
    setTemplate((prev) => ({ ...prev, blocks: [...prev.blocks, nb] }));
    setSelectedBlockId(nb.id);
    setInspectorTab("block");
  };

  const addBlockIntoBox = (boxId: string, kind: CardBlockKind) => {
    const nb = createNewPriceTagBlock(kind);
    setTemplate((prev) => ({
      ...prev,
      blocks: insertBlockAtTargetRecursive(
        prev.blocks,
        { zone: "box", boxBlockId: boxId, index: 9999 },
        nb
      ),
    }));
    setSelectedBlockId(nb.id);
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

  const handleSaveTemplate = async (saveAsNew = false) => {
    const cleanName = templateName.trim();
    if (!cleanName) {
      swal.alertError("กรุณาระบุชื่อแม่แบบ", "ต้องตั้งชื่อแม่แบบป้ายราคาก่อนบันทึก");
      return;
    }
    setSavingTpl(true);
    try {
      const saved = await shopApi.savePriceTagTemplate({
        id: saveAsNew ? null : activeTemplateId,
        name: cleanName,
        template_json: JSON.stringify(template),
        print_config_json: JSON.stringify(printCfg),
        is_default: saveAsNew ? savedTemplates.length === 0 : true,
      });
      setActiveTemplateId(saved.id);
      setTemplateName(saved.name);
      await loadTemplates();
      swal.toastSuccess(
        saveAsNew
          ? `สร้างแม่แบบใหม่ "${saved.name}" เรียบร้อยแล้ว`
          : `บันทึกทับแม่แบบ "${saved.name}" เรียบร้อยแล้ว`
      );
    } catch (e) {
      swal.alertError("บันทึกไม่สำเร็จ", String(e));
    } finally {
      setSavingTpl(false);
    }
  };

  const handleSetDefaultTemplate = async (tpl: ShopCardTemplateDto) => {
    setSavingTpl(true);
    try {
      await shopApi.savePriceTagTemplate({
        id: tpl.id,
        name: tpl.name,
        description: tpl.description,
        template_json: tpl.template_json,
        print_config_json: tpl.print_config_json,
        is_default: true,
      });
      await loadTemplates();
      swal.toastSuccess(`ตั้ง "${tpl.name}" เป็นแม่แบบค่าเริ่มต้นแล้ว`);
    } catch (e) {
      swal.alertError("ตั้งค่าเริ่มต้นไม่สำเร็จ", String(e));
    } finally {
      setSavingTpl(false);
    }
  };

  const handleCreateNewTemplate = () => {
    setActiveTemplateId(null);
    setTemplateName(`แม่แบบป้ายราคา #${savedTemplates.length + 1}`);
    resetTemplate(structuredClone(STARTER_PRICE_TAG_PRESETS.classic.template));
    setPrintCfg(structuredClone(DEFAULT_PRICE_TAG_A4_CONFIG));
    setSelectedBlockId(STARTER_PRICE_TAG_PRESETS.classic.template.blocks[0]?.id ?? null);
    swal.toastInfo("เริ่มสร้างแม่แบบใหม่แล้ว ออกแบบเสร็จแล้วกด 'บันทึกสร้างแม่แบบใหม่'");
  };

  const setProductQty = (productId: number, nextQty: number) => {
    setQtyByProductId((prev) => ({
      ...prev,
      [productId]: Math.max(0, Math.min(500, Math.floor(nextQty) || 0)),
    }));
  };

  const setFilteredAllQty = (qty: number) => {
    setQtyByProductId((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        next[p.id] = qty;
      }
      return next;
    });
  };

  const effectivePrintCfg = useMemo<PriceTagA4Config>(
    () => ({
      ...printCfg,
      tagHeightMm: resolveEffectiveTagHeightMm(template, printCfg, measuredHeightMm),
    }),
    [template, printCfg, measuredHeightMm]
  );

  const metrics = useMemo(
    () => computePriceTagGridMetrics(effectivePrintCfg),
    [effectivePrintCfg]
  );

  const a4TotalPages = Math.max(1, Math.ceil(productsForPdf.length / metrics.perPage));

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
    onToggleView: () => {
      setPreviewMode((m) => {
        const next = m === "single" ? "a4" : "single";
        if (next === "a4") setZoom((z) => (z === 100 ? 75 : z));
        return next;
      });
    },
    onZoomChange: setZoom,
    onClearSelection: () => {
      if (shortcutsOpen) setShortcutsOpen(false);
      else setSelectedBlockId(null);
    },
    onToggleHelp: () => setShortcutsOpen((o) => !o),
  });

  if (!open) return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[65] flex flex-col bg-slate-900/75 backdrop-blur-xs">
        <div className="flex h-full w-full flex-col bg-slate-100 overflow-hidden">
          {/* Studio Header */}
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-700 text-white shadow-xs">
                <Tag className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  สตูดิโอออกแบบป้ายราคาสินค้า (วางชิดกัน 0mm • มุมเหลี่ยม 0px)
                </h2>
                <p className="text-xs text-slate-600">
                  ลากวางบล็อกได้อิสระ • เลือกแล้ว{" "}
                  <b className="font-mono-num text-blue-700">{selectedPrintItems.length}</b> สินค้า (
                  <b className="font-mono-num text-blue-700">{productsForPdf.length}</b> ป้าย)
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
              <button
                type="button"
                disabled={savingTpl}
                onClick={() => handleSaveTemplate(!activeTemplateId)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                title="บันทึกแม่แบบ (Ctrl+S)"
              >
                <Save className="h-4 w-4 text-blue-700" />
                {activeTemplateId ? "บันทึกทับ (Ctrl+S)" : "บันทึกแม่แบบใหม่"}
              </button>
              <button
                type="button"
                onClick={() => setPdfOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-sm hover:bg-blue-800"
              >
                <Printer className="h-4 w-4" />
                พิมพ์ / บันทึก PDF A4 ({productsForPdf.length} ป้าย)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
                ปิด
              </button>
            </div>
          </header>

          {/* 3-Column Studio Body */}
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden">
            {/* Left Sidebar: 2 Tabs (Blocks & Presets vs Product Selection & Qty) */}
            <aside className="w-full lg:w-[360px] shrink-0 border-r border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
              <div className="grid grid-cols-2 border-b border-slate-200 text-sm font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setLeftTab("blocks")}
                  className={`py-3 border-b-2 transition ${
                    leftTab === "blocks"
                      ? "border-blue-700 text-blue-700 bg-blue-50/40"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  บล็อก & แม่แบบ
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("products")}
                  className={`py-3 border-b-2 transition ${
                    leftTab === "products"
                      ? "border-blue-700 text-blue-700 bg-blue-50/40"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  เลือกสินค้า ({expandedSelectedProducts.length} ป้าย)
                </button>
              </div>

              {leftTab === "products" ? (
                <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                  <div className="p-3 border-b border-slate-200 space-y-2 shrink-0">
                    <div className="relative">
                      <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="ค้นหาชื่อ, SKU, บาร์โค้ด..."
                        className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm"
                      />
                    </div>
                    <select
                      value={filterCatId}
                      onChange={(e) => setFilterCatId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
                    >
                      <option value="all">ทุกหมวดหมู่ ({products.length})</option>
                      {categories.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} ({c.product_count})
                        </option>
                      ))}
                    </select>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-500">ตั้งทั้งหมด:</span>
                      {[1, 2, 4].map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setFilteredAllQty(q)}
                          className="h-7 rounded-md border border-blue-200 bg-blue-50 px-2 font-mono-num text-xs font-bold text-blue-700 hover:bg-blue-100"
                        >
                          ×{q} ป้าย
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setQtyByProductId({})}
                        className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 ml-auto"
                      >
                        ล้างทั้งหมด
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                    {filteredProducts.length === 0 ? (
                      <div className="p-6 text-center text-sm text-slate-400">
                        ไม่พบสินค้าที่ค้นหา
                      </div>
                    ) : (
                      filteredProducts.map((p) => {
                        const qty = qtyByProductId[p.id] ?? 0;
                        const checked = qty > 0;
                        return (
                          <div
                            key={p.id}
                            className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition ${
                              checked
                                ? "border-blue-500 bg-blue-50/40"
                                : "border-slate-200 bg-white hover:border-slate-300"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setProductQty(p.id, checked ? 0 : 1)}
                              className="flex items-start gap-2 text-left min-w-0 flex-1"
                            >
                              {checked ? (
                                <CheckSquare className="h-4 w-4 shrink-0 text-blue-700 mt-0.5" />
                              ) : (
                                <Square className="h-4 w-4 shrink-0 text-slate-400 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-slate-800 truncate">
                                  {p.name}
                                </div>
                                <div className="font-mono-num text-xs text-slate-500">
                                  ฿{formatBaht(p.sale_price)}/{p.unit_name} • {p.sku}
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => setProductQty(p.id, qty - 1)}
                                className="h-8 w-7 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={500}
                                value={qty}
                                onChange={(e) => setProductQty(p.id, Number(e.target.value))}
                                className="h-8 w-12 rounded-md border border-slate-300 text-center font-mono-num text-sm font-bold"
                              />
                              <button
                                type="button"
                                onClick={() => setProductQty(p.id, qty + 1)}
                                className="h-8 w-7 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {/* Template Manager + Starter Presets */}
                  <div className="p-3 border-b border-slate-200 space-y-2.5 shrink-0">
                    <TemplateManagerCard
                      templates={savedTemplates}
                      activeTemplateId={activeTemplateId}
                      templateName={templateName}
                      saving={savingTpl}
                      onChangeName={setTemplateName}
                      onSelectTemplate={(found) => {
                        setActiveTemplateId(found.id);
                        setTemplateName(found.name);
                        resetTemplate(normalizePriceTagTemplate(JSON.parse(found.template_json)));
                        setPrintCfg({
                          ...DEFAULT_PRICE_TAG_A4_CONFIG,
                          ...JSON.parse(found.print_config_json),
                        });
                        setSelectedBlockId(null);
                      }}
                      onCreateNew={handleCreateNewTemplate}
                      onSaveOverwrite={() => handleSaveTemplate(false)}
                      onSaveAsNew={() => handleSaveTemplate(true)}
                      onSetDefault={handleSetDefaultTemplate}
                      onDeleteTemplate={async (tpl) => {
                        await shopApi.deletePriceTagTemplate(tpl.id);
                        setActiveTemplateId(null);
                        await loadTemplates();
                        swal.toastSuccess(`ลบแม่แบบ "${tpl.name}" แล้ว`);
                      }}
                    />

                    <div>
                      <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5 mb-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                        โครงร่างเริ่มต้น (Starter Presets)
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          Object.keys(STARTER_PRICE_TAG_PRESETS) as Array<
                            keyof typeof STARTER_PRICE_TAG_PRESETS
                          >
                        ).map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              const preset = STARTER_PRICE_TAG_PRESETS[key];
                              setTemplate(structuredClone(preset.template));
                              setPrintCfg(structuredClone(preset.printConfig));
                              setSelectedBlockId(preset.template.blocks[0]?.id ?? null);
                            }}
                            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700 truncate"
                            title={STARTER_PRICE_TAG_PRESETS[key].label}
                          >
                            {key === "classic"
                              ? "คลาสสิก"
                              : key === "bold_promo"
                                ? "เหลือง-แดง"
                                : "2 คอลัมน์"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Draggable Block Palette */}
                  <div className="p-3.5 border-b border-slate-200 space-y-2 shrink-0">
                    <div className="text-xs font-bold text-slate-700">
                      คลิกเพิ่ม หรือ ลากบล็อกไปวางบนป้าย / ในคอลัมน์
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ["text", "ข้อความสินค้า", Type],
                          ["badge", "ป้ายราคาเด่น", Tag],
                          ["barcode", "บาร์โค้ด/QR", Barcode],
                          ["image", "รูปภาพ/โลโก้", ImageIcon],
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
                      โครงสร้างบล็อกบนป้าย (พับ/กางกล่อง & ลากย้ายได้)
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
                </>
              )}
            </aside>

            {/* Center Panel: Single Tag Drag & Drop OR Flush-Grid A4 Preview + Zoom */}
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
                    ออกแบบ 1 ป้าย (Drag & Drop)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewMode("a4");
                      setZoom((z) => (z === 100 ? 75 : z));
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-bold transition ${
                      previewMode === "a4"
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                    พรีวิวแผ่น A4 วางชิดกัน ({printCfg.columns} คอลัมน์)
                  </button>
                </div>

                <CanvasZoomBar zoom={zoom} onChangeZoom={setZoom} />
              </div>

              {/* Docked A4 Count Toolbar (continuous multi-sheet scroll, no pagination) */}
              {previewMode === "a4" && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <Layers className="h-3.5 w-3.5 text-blue-700" />
                      จำนวนป้าย:
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => setPreviewCountMode("actual")}
                        className={`rounded-md px-2.5 py-1 transition ${
                          previewCountMode === "actual"
                            ? "bg-blue-700 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        ตามที่เลือก ({expandedSelectedProducts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewCountMode("custom")}
                        className={`rounded-md px-2.5 py-1 transition ${
                          previewCountMode === "custom"
                            ? "bg-blue-700 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        กำหนดเอง
                      </button>
                    </div>

                    {previewCountMode === "custom" && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={customPreviewCount}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(1000, Number(e.target.value) || 1));
                            setCustomPreviewCount(val);
                          }}
                          className="h-8 w-16 rounded-lg border border-slate-300 bg-white px-2 text-center font-mono-num text-xs font-bold"
                        />
                        {[
                          { label: `เต็มแผ่น (${metrics.perPage})`, count: metrics.perPage },
                          { label: "12", count: 12 },
                          { label: "24", count: 24 },
                          { label: "50", count: 50 },
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            onClick={() => setCustomPreviewCount(btn.count)}
                            className={`h-8 rounded-lg border px-2 font-mono-num text-xs font-semibold transition ${
                              customPreviewCount === btn.count
                                ? "border-blue-700 bg-blue-50 text-blue-700"
                                : "border-slate-200 bg-white text-slate-700 hover:border-blue-400"
                            }`}
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <Scissors className="h-3.5 w-3.5 text-blue-600" />
                    <span className="font-mono-num font-bold text-slate-800">
                      รวม {productsForPdf.length} ป้าย • {a4TotalPages} แผ่น A4 ({printCfg.columns}×{metrics.rowsPerPage}/แผ่น)
                    </span>
                    <span className="hidden xl:inline text-slate-500">
                      • เลื่อนลงเพื่อดูทุกแผ่น
                    </span>
                  </div>
                </div>
              )}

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
                    className="w-full max-w-md rounded-2xl bg-white/85 p-6 shadow-md border border-slate-300/80 space-y-3 transition-transform duration-100"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Package className="h-3.5 w-3.5 text-blue-600" />
                        ตัวอย่าง: {activeSampleProduct.name}
                      </span>
                      <span className="font-mono-num font-bold text-blue-700">
                        {metrics.tagWidthMm.toFixed(0)} × {effectivePrintCfg.tagHeightMm.toFixed(1)} mm
                        {printCfg.heightMode === "auto_content"
                          ? " (อัตโนมัติ)"
                          : printCfg.heightMode === "auto_rows"
                            ? ` (${printCfg.targetRowsPerPage ?? 8} แถว/แผ่น)`
                            : ""}
                      </span>
                    </div>

                    {/* Sharp 0px border preview wrapper */}
                    <div
                      style={{
                        border:
                          printCfg.cutLineStyle === "none"
                            ? "1px dashed #cbd5e1"
                            : `1px ${printCfg.cutLineStyle} ${printCfg.cutLineColor || "#94a3b8"}`,
                        borderRadius: 0,
                      }}
                      className="rounded-none bg-white shadow-xs"
                    >
                      <PriceTagRenderer
                        template={template}
                        product={activeSampleProduct}
                        shopName={shopName}
                        fixedHeightMm={effectivePrintCfg.tagHeightMm}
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

                    <div className="text-center text-xs text-slate-500">
                      ลากบล็อกจากด้านซ้ายหรือบนป้ายเพื่อย้ายตำแหน่ง • กรอบป้ายมุมเหลี่ยม 0px เสมอ • ซูมด้วย Ctrl + ล้อเมาส์
                    </div>
                  </div>
                ) : (
                  <PriceTagA4Preview
                    template={template}
                    config={effectivePrintCfg}
                    shopName={shopName}
                    allProducts={productsForPdf}
                    zoom={zoom}
                    selectedBlockId={selectedBlockId}
                    onSelectBlock={(id) => {
                      setSelectedBlockId(id);
                      setInspectorTab("block");
                    }}
                    isDragging={isDragging}
                    activeDropTarget={activeDropTarget}
                    onStartPointerDrag={startPointerDrag}
                  />
                )}
              </div>
            </section>

            {/* Right Panel: Property Inspector */}
            <aside className="w-full lg:w-[380px] shrink-0 border-l border-slate-200 bg-white flex flex-col min-h-0 overflow-hidden">
              <div className="grid grid-cols-4 border-b border-slate-200 text-xs font-bold shrink-0">
                {(
                  [
                    ["block", "บล็อก"],
                    ["tag", "กรอบป้าย"],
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
                  <PriceTagBlockInspector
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
                {inspectorTab === "tag" && (
                  <PriceTagContainerInspector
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
                        },
                        blocks: applyPaletteToBlocks(p.blocks, colors),
                      }));
                      setPrintCfg((c) => ({ ...c, cutLineColor: colors.border }));
                    }}
                  />
                )}
                {inspectorTab === "a4" && (
                  <PriceTagA4Inspector
                    config={printCfg}
                    template={template}
                    measuredHeightMm={measuredHeightMm}
                    paletteColors={activePaletteColors}
                    onChange={setPrintCfg}
                  />
                )}
              </div>
            </aside>
          </div>
        </div>
      </div>

      <DragGhostOverlay dragState={dragState} />
      <DesignerShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Off-screen 1:1 mm DOM measurer for exact auto-content height (zero clipping, zero wasted gap) */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          left: "-99999px",
          top: 0,
          width: `${baseTagWidthMm}mm`,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: -1,
        }}
      >
        <div ref={measureRef} style={{ width: "100%" }}>
          <PriceTagRenderer
            template={template}
            product={longestProductForMeasure}
            shopName={shopName}
          />
        </div>
      </div>

      <PdfDocumentModal
        open={pdfOpen}
        title={`แผ่นพิมพ์ป้ายราคาสินค้า A4 (${productsForPdf.length} ป้าย • ${printCfg.columns} คอลัมน์ชิดกัน)`}
        subtitle={`${shopName} • แม่แบบ: ${templateName}`}
        filename="shop_price_tags_a4.pdf"
        generateBytes={() =>
          renderReactSheetsToA4PdfBytes(
            <PriceTagA4Preview
              template={template}
              config={effectivePrintCfg}
              shopName={shopName}
              allProducts={productsForPdf}
              zoom={100}
              printMode
            />,
            effectivePrintCfg.orientation
          )
        }
        onClose={() => setPdfOpen(false)}
      />
    </>,
    document.body
  );
}
