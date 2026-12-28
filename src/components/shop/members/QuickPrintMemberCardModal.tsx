import { useEffect, useMemo, useState } from "react";
import { CheckSquare, Printer, RefreshCw, Search, Square } from "lucide-react";
import type { ShopCardTemplateDto, ShopMemberDto } from "../../../types/shop";
import {
  createDefaultMemberCardTemplate,
  createSampleMember,
  DEFAULT_MEMBER_CARD_A4_CONFIG,
  normalizeMemberCardA4Config,
  normalizeMemberCardTemplate,
  type MemberCardPrintMode,
  type MemberCardSide,
} from "../../../types/memberCard";
import { shopApi } from "../../../lib/shopApi";
import { computeMemberCardLayout, renderMemberCardsToA4PdfBytes } from "../../../lib/pdfMemberCardDomSheet";
import { getAllDesignerFonts } from "../../../lib/designerFonts";
import { swal } from "../../../lib/swal";
import { Modal } from "../../Modal";
import { PdfDocumentModal } from "../../certificates/PdfDocumentModal";
import { MemberCardRenderer } from "./MemberCardRenderer";

interface QuickPrintMemberCardModalProps {
  open: boolean;
  members: ShopMemberDto[];
  shopName: string;
  initialMemberId?: number | null;
  onClose: () => void;
}

export function QuickPrintMemberCardModal({
  open,
  members,
  shopName,
  initialMemberId = null,
  onClose,
}: QuickPrintMemberCardModalProps) {
  const [templates, setTemplates] = useState<ShopCardTemplateDto[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<number | "default">("default");
  const [printMode, setPrintMode] = useState<MemberCardPrintMode>("front_and_back");
  const [mirrorBack, setMirrorBack] = useState(true);
  const [showCutLines, setShowCutLines] = useState(true);
  const [previewSide, setPreviewSide] = useState<MemberCardSide>("front");

  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [generating, setGenerating] = useState(false);

  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    subtitle: string;
    filename: string;
    generateBytes: () => Promise<Uint8Array>;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    getAllDesignerFonts();
    setSearch("");
    setPreviewSide("front");
    if (initialMemberId) {
      setSelectedIds(new Set([initialMemberId]));
    } else {
      setSelectedIds(new Set(members.filter((m) => m.status === "active").map((m) => m.id)));
    }
    (async () => {
      try {
        const list = await shopApi.listMemberCardTemplates();
        setTemplates(list);
        const def = list.find((t) => t.is_default) ?? list[0];
        if (def) {
          setSelectedTplId(def.id);
          const cfg = normalizeMemberCardA4Config(def.print_config_json);
          setMirrorBack(cfg.mirrorBackSide);
          setShowCutLines(cfg.showCutLines);
        } else {
          setSelectedTplId("default");
        }
      } catch {
        setSelectedTplId("default");
      }
    })();
  }, [open, initialMemberId, members]);

  const activeTemplate = useMemo(() => {
    if (selectedTplId !== "default") {
      const found = templates.find((t) => t.id === selectedTplId);
      if (found) return normalizeMemberCardTemplate(found.template_json);
    }
    return createDefaultMemberCardTemplate();
  }, [selectedTplId, templates]);

  const activeCfg = useMemo(() => {
    const base =
      selectedTplId !== "default"
        ? (() => {
            const found = templates.find((t) => t.id === selectedTplId);
            return found ? normalizeMemberCardA4Config(found.print_config_json) : DEFAULT_MEMBER_CARD_A4_CONFIG;
          })()
        : DEFAULT_MEMBER_CARD_A4_CONFIG;
    return {
      ...base,
      mirrorBackSide: mirrorBack,
      showCutLines,
    };
  }, [selectedTplId, templates, mirrorBack, showCutLines]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.member_code.toLowerCase().includes(q) ||
        m.full_name.toLowerCase().includes(q) ||
        (m.house_no ?? "").toLowerCase().includes(q) ||
        (m.zone_name ?? "").toLowerCase().includes(q)
    );
  }, [members, search]);

  const selectedMembers = useMemo(
    () => members.filter((m) => selectedIds.has(m.id)),
    [members, selectedIds]
  );

  const previewMember = selectedMembers[0] ?? members[0] ?? createSampleMember();
  const layout = computeMemberCardLayout(activeCfg);
  const sheetCountPerSide = Math.ceil(selectedMembers.length / layout.perSheet);
  const totalPages =
    selectedMembers.length === 0
      ? 0
      : printMode === "front_and_back" && activeTemplate.enableBackSide
        ? sheetCountPerSide * 2
        : sheetCountPerSide;

  const toggleOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOpenPdf = async () => {
    if (selectedMembers.length === 0) {
      swal.alertError("ยังไม่ได้เลือกสมาชิก", "กรุณาเลือกสมาชิกอย่างน้อย 1 คนก่อนพิมพ์บัตร");
      return;
    }
    setGenerating(true);
    try {
      const tpl = activeTemplate;
      const cfg = activeCfg;
      const list = selectedMembers;
      const mode = printMode;
      setPdfPreview({
        title: "พิมพ์บัตรสมาชิกร้านค้า (A4)",
        subtitle: `${list.length} ใบ • ${totalPages} หน้า (${
          mode === "front_and_back" ? "2 หน้า หน้า-หลัง Mirror" : mode === "front_only" ? "เฉพาะด้านหน้า" : "เฉพาะด้านหลัง"
        })`,
        filename: `member-cards-${list.length}.pdf`,
        generateBytes: () => renderMemberCardsToA4PdfBytes(tpl, cfg, list, shopName, mode),
      });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="พิมพ์บัตรสมาชิกร้านค้า (A4)"
        subtitle="ขนาดมาตรฐานบัตร CR80 (85.6×54 มม.) รองรับพิมพ์ 2 หน้า สลับซ้าย–ขวาอัตโนมัติ"
        maxWidth="4xl"
        footer={
          <div className="flex w-full items-center justify-between">
            <div className="text-xs text-slate-600">
              เลือก <span className="font-mono-num font-bold text-blue-700">{selectedMembers.length}</span> คน •{" "}
              <span className="font-mono-num font-bold">{layout.perSheet}</span> ใบ/หน้า • รวม{" "}
              <span className="font-mono-num font-bold text-slate-900">{totalPages}</span> หน้า A4
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                ปิด
              </button>
              <button
                type="button"
                disabled={generating || selectedMembers.length === 0}
                onClick={handleOpenPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {generating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                สร้าง PDF พิมพ์บัตร
              </button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* LEFT: Member Selector */}
          <div className="md:col-span-6 flex flex-col gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหารหัสสมาชิก, ชื่อ, บ้านเลขที่, คุ้ม..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>รายชื่อสมาชิก ({filteredMembers.length})</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(filteredMembers.map((m) => m.id)))}
                  className="text-blue-700 font-semibold hover:underline"
                >
                  เลือกทั้งหมด
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-slate-500 hover:underline"
                >
                  ล้าง
                </button>
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
              {filteredMembers.map((m) => {
                const checked = selectedIds.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggleOne(m.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs transition ${
                      checked ? "bg-blue-50/70" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 text-blue-700 shrink-0" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-300 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{m.full_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num truncate">
                        {m.member_code} {m.house_no ? `• บ้าน ${m.house_no}` : ""} {m.zone_name ? `(${m.zone_name})` : ""}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* RIGHT: Settings & 1:1 Preview */}
          <div className="md:col-span-6 space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-700">แม่แบบบัตรสมาชิก</label>
              <select
                value={selectedTplId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "default") setSelectedTplId("default");
                  else setSelectedTplId(Number(val));
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium"
              >
                {templates.length === 0 && (
                  <option value="default">บัตรสมาชิกมาตรฐาน (CR80 ค่าเริ่มต้น)</option>
                )}
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.is_default ? "(เริ่มต้น)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">โหมดการพิมพ์</label>
              <select
                value={printMode}
                onChange={(e) => setPrintMode(e.target.value as MemberCardPrintMode)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium"
              >
                <option value="front_and_back">2 หน้า (ด้านหน้า + ด้านหลังสลับหน้า A4)</option>
                <option value="front_only">พิมพ์เฉพาะด้านหน้า</option>
                <option value="back_only">พิมพ์เฉพาะด้านหลัง</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-700">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={mirrorBack}
                  onChange={(e) => setMirrorBack(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                สลับซ้าย–ขวาด้านหลัง (Mirror)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showCutLines}
                  onChange={(e) => setShowCutLines(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                เส้นประตัดขอบบัตร
              </label>
            </div>

            {/* Live Card Preview */}
            <div className="rounded-xl border border-slate-200 bg-slate-100 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600">ตัวอย่างบัตร ({previewMember.member_code})</span>
                <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewSide("front")}
                    className={`rounded-md px-2 py-0.5 font-semibold ${
                      previewSide === "front" ? "bg-blue-700 text-white" : "text-slate-600"
                    }`}
                  >
                    หน้า
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSide("back")}
                    className={`rounded-md px-2 py-0.5 font-semibold ${
                      previewSide === "back" ? "bg-slate-900 text-white" : "text-slate-600"
                    }`}
                  >
                    หลัง
                  </button>
                </div>
              </div>
              <div className="flex justify-center py-2 overflow-hidden">
                <div
                  style={{
                    width: `${activeCfg.cardWidthMm}mm`,
                    transform: "scale(0.92)",
                    transformOrigin: "center top",
                  }}
                  className="shadow-md rounded-lg"
                >
                  <MemberCardRenderer
                    template={activeTemplate}
                    side={previewSide}
                    member={previewMember}
                    shopName={shopName}
                    fixedHeightMm={activeCfg.cardHeightMm}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {pdfPreview && (
        <PdfDocumentModal
          open={Boolean(pdfPreview)}
          title={pdfPreview.title}
          subtitle={pdfPreview.subtitle}
          filename={pdfPreview.filename}
          generateBytes={pdfPreview.generateBytes}
          onClose={() => setPdfPreview(null)}
        />
      )}
    </>
  );
}
