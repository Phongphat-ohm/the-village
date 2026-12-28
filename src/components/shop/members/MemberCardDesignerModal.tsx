import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  Box,
  Columns2,
  CreditCard,
  Image as ImageIcon,
  Layers,
  Minus,
  MoveVertical,
  Palette,
  Redo2,
  Save,
  Settings2,
  Sparkles,
  Tag,
  Type,
  Undo2,
  X,
} from "lucide-react";
import type { ShopCardTemplateDto, ShopMemberDto } from "../../../types/shop";
import {
  createNewBlock,
  type CardBlock,
  type CardBlockKind,
  type CouponCardTemplate,
} from "../../../types/couponCard";
import {
  createBlankMemberCardTemplate,
  createDefaultMemberCardTemplate,
  createSampleMember,
  DEFAULT_MEMBER_CARD_A4_CONFIG,
  MEMBER_CARD_SIZE_PRESETS,
  MEMBER_CARD_VARIABLES,
  normalizeMemberCardA4Config,
  normalizeMemberCardTemplate,
  type MemberCardA4Config,
  type MemberCardSide,
  type MemberCardTemplate,
} from "../../../types/memberCard";
import { shopApi } from "../../../lib/shopApi";
import { getAllDesignerFonts, type DesignerFontOption } from "../../../lib/designerFonts";
import { getAllColorPalettes, type DesignerColorPalette } from "../../../lib/designerPalettes";
import {
  duplicateBlockRecursive,
  extractBlockRecursive,
  findBlockRecursive,
  flattenBlockIds,
  insertBlockAtTargetRecursive,
  moveBlockRecursive,
  removeBlockRecursive,
  updateBlockRecursive,
} from "../../../lib/blockTreeUtils";
import { swal } from "../../../lib/swal";
import { MemberCardRenderer } from "./MemberCardRenderer";
import {
  BlockInspectorPanel,
  CardContainerInspector,
} from "../coupons/BlockPropertyInspector";
import { BlockLayerTree } from "../designer/BlockLayerTree";
import { CanvasZoomBar, clampZoom, useCanvasWheelZoom } from "../designer/CanvasZoomBar";
import { DragGhostOverlay } from "../designer/DragGhostOverlay";
import { applyPaletteToBlocks, FontAndPalettePanel } from "../designer/FontAndPalettePanel";
import { useBlockDragDrop } from "../designer/useBlockDragDrop";
import { useDesignerShortcuts, useUndoableState } from "../designer/useDesignerShortcuts";

interface MemberCardDesignerModalProps {
  open: boolean;
  members: ShopMemberDto[];
  shopName: string;
  initialTemplateId?: number | null;
  startAsNew?: boolean;
  onClose: () => void;
  onTemplatesChanged?: () => void;
}

const BLOCK_TYPE_LABELS: Record<CardBlockKind, string> = {
  text: "ข้อความ",
  badge: "ป้ายกำกับ",
  barcode: "บาร์โค้ด/QR",
  image: "รูปภาพ",
  box: "กล่อง Flex",
  columns: "แบ่งคอลัมน์",
  divider: "เส้นคั่น",
  spacer: "ช่องว่าง",
};

const ADD_BLOCK_BUTTONS: Array<{ kind: CardBlockKind; label: string; Icon: typeof Type }> = [
  { kind: "text", label: "ข้อความ", Icon: Type },
  { kind: "badge", label: "ป้ายกำกับ", Icon: Tag },
  { kind: "barcode", label: "บาร์โค้ด/QR", Icon: Barcode },
  { kind: "image", label: "รูปภาพ", Icon: ImageIcon },
  { kind: "box", label: "กล่อง Flex", Icon: Box },
  { kind: "columns", label: "แบ่งคอลัมน์", Icon: Columns2 },
  { kind: "divider", label: "เส้นคั่น", Icon: Minus },
  { kind: "spacer", label: "ช่องว่าง", Icon: MoveVertical },
];

export function MemberCardDesignerModal({
  open,
  members,
  shopName,
  initialTemplateId = null,
  startAsNew = false,
  onClose,
  onTemplatesChanged,
}: MemberCardDesignerModalProps) {
  const [templates, setTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [tplName, setTplName] = useState("บัตรสมาชิกมาตรฐาน (CR80)");
  const [tplDesc, setTplDesc] = useState("");
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);

  const {
    state: doc,
    setState: setDoc,
    resetState: resetDoc,
    undo: handleUndo,
    redo: handleRedo,
    canUndo,
    canRedo,
  } = useUndoableState<MemberCardTemplate>(() => createDefaultMemberCardTemplate());

  const [cfg, setCfg] = useState<MemberCardA4Config>(() => ({ ...DEFAULT_MEMBER_CARD_A4_CONFIG }));
  const [side, setSide] = useState<MemberCardSide>("front");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"block" | "card" | "theme" | "print">("block");
  const [zoom, setZoom] = useState(125); // percent

  const [fonts, setFonts] = useState<DesignerFontOption[]>([]);
  const [palettes, setPalettes] = useState<DesignerColorPalette[]>([]);
  const canvasWrapRef = useRef<HTMLDivElement>(null);

  useCanvasWheelZoom(canvasWrapRef, setZoom, open);

  const sampleMember = useMemo(() => members[0] ?? createSampleMember(), [members]);
  const activeFace: CouponCardTemplate = side === "back" ? doc.back : doc.front;
  const activePaletteColors = palettes[0]?.colors;

  const updateActiveFace = useCallback(
    (updater: (face: CouponCardTemplate) => CouponCardTemplate) => {
      setDoc((prev) =>
        side === "back"
          ? { ...prev, back: updater(prev.back) }
          : { ...prev, front: updater(prev.front) }
      );
    },
    [setDoc, side]
  );

  // Load templates when modal opens
  useEffect(() => {
    if (!open) return;
    setFonts(getAllDesignerFonts());
    setPalettes(getAllColorPalettes());
    setSide("front");
    setSelectedId(null);

    (async () => {
      try {
        const list = await shopApi.listMemberCardTemplates();
        setTemplates(list);
        if (startAsNew) {
          setActiveId(null);
          setTplName("แม่แบบบัตรสมาชิกใหม่");
          setTplDesc("");
          setIsDefault(list.length === 0);
          resetDoc(createBlankMemberCardTemplate());
          setCfg({ ...DEFAULT_MEMBER_CARD_A4_CONFIG });
          return;
        }
        const target =
          (initialTemplateId ? list.find((t) => t.id === initialTemplateId) : null) ??
          list.find((t) => t.is_default) ??
          list[0] ??
          null;
        if (target) {
          setActiveId(target.id);
          setTplName(target.name);
          setTplDesc(target.description);
          setIsDefault(target.is_default);
          resetDoc(normalizeMemberCardTemplate(target.template_json));
          setCfg(normalizeMemberCardA4Config(target.print_config_json));
        } else {
          setActiveId(null);
          setTplName("บัตรสมาชิกมาตรฐาน (CR80)");
          setTplDesc("ขนาดมาตรฐานบัตรประชาชน 2 หน้า");
          setIsDefault(true);
          resetDoc(createDefaultMemberCardTemplate());
          setCfg({ ...DEFAULT_MEMBER_CARD_A4_CONFIG });
        }
      } catch (e) {
        swal.alertError("โหลดแม่แบบไม่สำเร็จ", String(e));
      }
    })();
  }, [open, initialTemplateId, startAsNew, resetDoc]);

  const selectedBlock: CardBlock | null = useMemo(() => {
    if (!selectedId) return null;
    return findBlockRecursive(activeFace.blocks, selectedId);
  }, [activeFace.blocks, selectedId]);

  const drag = useBlockDragDrop((payload, target) => {
    updateActiveFace((face) => {
      if (payload.mode === "new" && payload.kind) {
        const created = createNewBlock(payload.kind);
        setSelectedId(created.id);
        setRightTab("block");
        return {
          ...face,
          blocks: insertBlockAtTargetRecursive(face.blocks, target, created),
        };
      }
      if (payload.mode === "move" && payload.blockId) {
        const { extracted, remaining } = extractBlockRecursive(face.blocks, payload.blockId);
        if (!extracted) return face;
        return {
          ...face,
          blocks: insertBlockAtTargetRecursive(remaining, target, extracted),
        };
      }
      return face;
    });
  });

  const handleSave = useCallback(async () => {
    if (!tplName.trim()) {
      swal.alertError("กรุณาระบุชื่อแม่แบบ", "ชื่อแม่แบบบัตรสมาชิกต้องไม่ว่าง");
      return;
    }
    setSaving(true);
    try {
      const saved = await shopApi.saveMemberCardTemplate({
        id: activeId,
        name: tplName.trim(),
        description: tplDesc.trim(),
        template_json: JSON.stringify(doc),
        print_config_json: JSON.stringify(cfg),
        is_default: isDefault,
      });
      setActiveId(saved.id);
      const list = await shopApi.listMemberCardTemplates();
      setTemplates(list);
      onTemplatesChanged?.();
      swal.toastSuccess(`บันทึกแม่แบบ "${saved.name}" เรียบร้อยแล้ว`);
    } catch (e) {
      swal.alertError("บันทึกไม่สำเร็จ", String(e));
    } finally {
      setSaving(false);
    }
  }, [activeId, cfg, doc, isDefault, onTemplatesChanged, tplDesc, tplName]);

  useDesignerShortcuts({
    enabled: open && !saving,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onSave: () => {
      void handleSave();
    },
    onPrintPdf: () => {},
    onDuplicateSelected: () => {
      if (!selectedId) return;
      updateActiveFace((face) => {
        const res = duplicateBlockRecursive(face.blocks, selectedId);
        if (res.newId) setSelectedId(res.newId);
        return { ...face, blocks: res.blocks };
      });
    },
    onDeleteSelected: () => {
      if (!selectedId) return;
      updateActiveFace((face) => ({
        ...face,
        blocks: removeBlockRecursive(face.blocks, selectedId),
      }));
      setSelectedId(null);
    },
    onMoveSelected: (dir) => {
      if (!selectedId) return;
      updateActiveFace((face) => ({
        ...face,
        blocks: moveBlockRecursive(face.blocks, selectedId, dir),
      }));
    },
    onSelectAdjacent: (dir) => {
      const ids = flattenBlockIds(activeFace.blocks);
      if (ids.length === 0) return;
      if (!selectedId) {
        setSelectedId(ids[0]);
        return;
      }
      const idx = ids.indexOf(selectedId);
      if (idx === -1) return;
      const next = Math.max(0, Math.min(ids.length - 1, idx + dir));
      setSelectedId(ids[next]);
    },
    onToggleView: () => setSide((s) => (s === "front" ? "back" : "front")),
    onZoomChange: (updater) => setZoom((z) => clampZoom(updater(z))),
    onClearSelection: () => setSelectedId(null),
    onToggleHelp: () => {},
  });

  const handleAddBlock = (kind: CardBlockKind) => {
    const newBlk = createNewBlock(kind);
    updateActiveFace((face) => ({ ...face, blocks: [...face.blocks, newBlk] }));
    setSelectedId(newBlk.id);
    setRightTab("block");
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[55] flex flex-col bg-slate-100">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shadow-2xs shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white shrink-0">
            <CreditCard className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <input
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="ตั้งชื่อแม่แบบบัตรสมาชิก..."
              className="text-sm font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none w-56 sm:w-72"
            />
            <div className="text-[11px] text-slate-500">
              {templates.length > 0 ? `${templates.length} แม่แบบในระบบ • ` : ""}
              ขนาด <span className="font-mono-num">{cfg.cardWidthMm}×{cfg.cardHeightMm}</span> มม.
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            title="ย้อนกลับ (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            title="ทำซ้ำ (Ctrl+Y)"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setDoc(createDefaultMemberCardTemplate())}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-700" /> โหลดแบบมาตรฐาน
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? "กำลังบันทึก..." : "บันทึกแม่แบบ"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            aria-label="ปิดสตูดิโอ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main 3-Pane Studio Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT PANE: Add Blocks + Layer Tree */}
        <div className="w-72 shrink-0 border-r border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="p-3 border-b border-slate-100">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">
              เพิ่มองค์ประกอบ ({side === "front" ? "ด้านหน้า" : "ด้านหลัง"})
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ADD_BLOCK_BUTTONS.map(({ kind, label, Icon }) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => handleAddBlock(kind)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">
              <Layers className="h-3.5 w-3.5" /> เลเยอร์ ({side === "front" ? "หน้า" : "หลัง"})
            </div>
            <BlockLayerTree
              blocks={activeFace.blocks}
              selectedBlockId={selectedId}
              blockTypeLabels={BLOCK_TYPE_LABELS}
              activeDropTarget={drag.activeDropTarget}
              onSelectBlock={(id) => {
                setSelectedId(id);
                setRightTab("block");
              }}
              onStartPointerDrag={drag.startPointerDrag}
              onMoveBlock={(id, dir) =>
                updateActiveFace((face) => ({
                  ...face,
                  blocks: moveBlockRecursive(face.blocks, id, dir),
                }))
              }
              onDuplicateBlock={(id) =>
                updateActiveFace((face) => {
                  const res = duplicateBlockRecursive(face.blocks, id);
                  if (res.newId) setSelectedId(res.newId);
                  return { ...face, blocks: res.blocks };
                })
              }
              onRemoveBlock={(id) => {
                updateActiveFace((face) => ({
                  ...face,
                  blocks: removeBlockRecursive(face.blocks, id),
                }));
                if (selectedId === id) setSelectedId(null);
              }}
              onAddBlockIntoBox={(boxId, kind) => {
                const created = createNewBlock(kind);
                updateActiveFace((face) => ({
                  ...face,
                  blocks: insertBlockAtTargetRecursive(
                    face.blocks,
                    { zone: "box", boxBlockId: boxId, index: 9999 },
                    created
                  ),
                }));
                setSelectedId(created.id);
                setRightTab("block");
              }}
            />
          </div>
        </div>

        {/* CENTER PANE: Side Switcher + Interactive 1:1mm Canvas */}
        <div className="flex-1 flex flex-col min-w-0 bg-slate-200/70 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-4 py-2 shrink-0">
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setSide("front");
                  setSelectedId(null);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  side === "front"
                    ? "bg-blue-700 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                ด้านหน้า (Front)
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide("back");
                  setSelectedId(null);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  side === "back"
                    ? "bg-slate-900 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                ด้านหลัง (Back)
              </button>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={doc.enableBackSide}
                onChange={(e) => setDoc({ ...doc, enableBackSide: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-700"
              />
              เปิดใช้งานพิมพ์ด้านหลัง (2 หน้า)
            </label>

            <CanvasZoomBar zoom={zoom} onChangeZoom={(next) => setZoom(clampZoom(next))} />
          </div>

          <div
            ref={canvasWrapRef}
            className="flex-1 overflow-auto flex items-center justify-center p-10"
          >
            <div
              style={{
                width: `${cfg.cardWidthMm}mm`,
                transform: `scale(${zoom / 100})`,
                transformOrigin: "center center",
              }}
              className="shadow-xl rounded-xl transition-transform duration-100"
            >
              <MemberCardRenderer
                template={doc}
                side={side}
                member={sampleMember}
                shopName={shopName}
                fixedHeightMm={cfg.cardHeightMm}
                selectedBlockId={selectedId}
                onSelectBlock={(id) => {
                  setSelectedId(id);
                  setRightTab("block");
                }}
                isDragging={drag.isDragging}
                activeDropTarget={drag.activeDropTarget}
                onStartPointerDrag={drag.startPointerDrag}
              />
            </div>
          </div>
        </div>

        {/* RIGHT PANE: Properties / Card Container / Fonts & Colors / A4 Print Settings */}
        <div className="w-80 shrink-0 border-l border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 text-[11px] font-bold shrink-0">
            {(
              [
                ["block", "บล็อก"],
                ["card", "พื้นบัตร"],
                ["theme", "ฟอนต์/สี"],
                ["print", "หน้า A4"],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => setRightTab(t)}
                className={`py-2.5 border-b-2 transition ${
                  rightTab === t
                    ? "border-blue-700 text-blue-700 bg-white"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {rightTab === "block" && (
              <BlockInspectorPanel
                block={selectedBlock}
                fonts={fonts}
                paletteColors={activePaletteColors}
                variables={MEMBER_CARD_VARIABLES}
                onChange={(updated) =>
                  updateActiveFace((face) => ({
                    ...face,
                    blocks: updateBlockRecursive(face.blocks, updated.id, updated),
                  }))
                }
                onSelectChildBlock={(id) => setSelectedId(id)}
              />
            )}

            {rightTab === "card" && (
              <CardContainerInspector
                container={activeFace.container}
                paletteColors={activePaletteColors}
                onChange={(container) =>
                  updateActiveFace((face) => ({ ...face, container }))
                }
              />
            )}

            {rightTab === "theme" && (
              <FontAndPalettePanel
                fonts={fonts}
                onFontsChange={setFonts}
                palettes={palettes}
                onPalettesChange={setPalettes}
                activeFontFamily={activeFace.container.fontFamily ?? "IBM Plex Sans Thai"}
                onChangeContainerFont={(fontFamily) =>
                  updateActiveFace((face) => ({
                    ...face,
                    container: { ...face.container, fontFamily },
                  }))
                }
                onApplyPalette={(colors) =>
                  updateActiveFace((face) => ({
                    ...face,
                    container: {
                      ...face.container,
                      accentBarColor: colors.primary,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    },
                    blocks: applyPaletteToBlocks(face.blocks, colors),
                  }))
                }
              />
            )}

            {rightTab === "print" && (
              <div className="space-y-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Settings2 className="h-4 w-4 text-blue-700" /> ตั้งค่าขนาดบัตรและกระดาษ A4
                </div>
                <div>
                  <label className="font-semibold text-slate-700">ขนาดมาตรฐาน</label>
                  <div className="mt-1.5 space-y-1.5">
                    {MEMBER_CARD_SIZE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setCfg((c) => ({
                            ...c,
                            cardWidthMm: preset.widthMm,
                            cardHeightMm: preset.heightMm,
                            columns: preset.columns,
                          }))
                        }
                        className={`w-full rounded-lg border px-3 py-2 text-left font-medium transition ${
                          cfg.cardWidthMm === preset.widthMm && cfg.cardHeightMm === preset.heightMm
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-semibold text-slate-700">กว้าง (มม.)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={cfg.cardWidthMm}
                      onChange={(e) => setCfg({ ...cfg, cardWidthMm: Number(e.target.value) || 85.6 })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">สูง (มม.)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={cfg.cardHeightMm}
                      onChange={(e) => setCfg({ ...cfg, cardHeightMm: Number(e.target.value) || 54 })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">ขอบกระดาษ (มม.)</label>
                    <input
                      type="number"
                      min="0"
                      max="25"
                      value={cfg.pageMarginMm}
                      onChange={(e) => setCfg({ ...cfg, pageMarginMm: Math.max(0, Number(e.target.value) || 0) })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">ระยะห่างบัตร (มม.)</label>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      value={cfg.gapMm}
                      onChange={(e) => setCfg({ ...cfg, gapMm: Math.max(0, Number(e.target.value) || 0) })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono-num"
                    />
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={cfg.showCutLines}
                    onChange={(e) => setCfg({ ...cfg, showCutLines: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  แสดงเส้นประตัดขอบบัตร
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={cfg.mirrorBackSide}
                    onChange={(e) => setCfg({ ...cfg, mirrorBackSide: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  สลับซ้าย–ขวาด้านหลังอัตโนมัติ (Duplex Mirror)
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  ตั้งเป็นแม่แบบเริ่มต้น
                </label>
                <div className="pt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Palette className="h-3.5 w-3.5" />
                  พลิกกระดาษด้านยาว (Flip on Long Edge) เพื่อหน้า–หลังตรงกัน
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <DragGhostOverlay dragState={drag.dragState} />
    </div>
  );
}
