import { CopyPlus, FilePlus2, Save, Star, Trash2 } from "lucide-react";
import type { ShopCardTemplateDto } from "../../../types/shop";
import { swal } from "../../../lib/swal";

interface TemplateManagerCardProps {
  templates: ShopCardTemplateDto[];
  activeTemplateId: number | null;
  templateName: string;
  saving: boolean;
  onChangeName: (name: string) => void;
  onSelectTemplate: (tpl: ShopCardTemplateDto) => void;
  onCreateNew: () => void;
  onSaveOverwrite: () => void;
  onSaveAsNew: () => void;
  onSetDefault: (tpl: ShopCardTemplateDto) => void;
  onDeleteTemplate: (tpl: ShopCardTemplateDto) => void;
}

/**
 * Unambiguous Template Manager Card:
 * - Clearly shows whether you are editing an existing saved template or creating a new one
 * - Explicit buttons: "+ สร้างใหม่", "บันทึกทับ", "บันทึกเป็นอันใหม่", "★ ตั้งเป็นค่าเริ่มต้น", and confirmed "ลบ"
 */
export function TemplateManagerCard({
  templates,
  activeTemplateId,
  templateName,
  saving,
  onChangeName,
  onSelectTemplate,
  onCreateNew,
  onSaveOverwrite,
  onSaveAsNew,
  onSetDefault,
  onDeleteTemplate,
}: TemplateManagerCardProps) {
  const activeTpl = templates.find((t) => t.id === activeTemplateId) ?? null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
      {/* Status Header + "+ สร้างใหม่" */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {activeTpl ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800 truncate">
              กำลังแก้ไขแม่แบบ
              {activeTpl.is_default && <Star className="h-3 w-3 fill-amber-500 text-amber-500 shrink-0" />}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
              แม่แบบใหม่ (ยังไม่บันทึก)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 shrink-0"
          title="เริ่มสร้างแม่แบบใหม่ (ไม่ทับแม่แบบเดิม)"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          สร้างใหม่
        </button>
      </div>

      {/* Saved Templates Dropdown + Set Default + Delete */}
      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600">
          เลือกแม่แบบที่บันทึกไว้ ({templates.length})
        </label>
        <div className="flex items-center gap-1">
          <select
            value={activeTemplateId ?? ""}
            onChange={(e) => {
              const val = e.target.value;
              if (!val) {
                onCreateNew();
                return;
              }
              const found = templates.find((t) => t.id === Number(val));
              if (found) onSelectTemplate(found);
            }}
            className="h-9 flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800"
          >
            <option value="">-- แม่แบบใหม่ (ยังไม่บันทึก) --</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.is_default ? "★ " : ""}
                {t.name}
              </option>
            ))}
          </select>

          {activeTpl && !activeTpl.is_default && (
            <button
              type="button"
              disabled={saving}
              onClick={() => onSetDefault(activeTpl)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-100"
              title="ตั้งแม่แบบนี้เป็นค่าเริ่มต้น"
            >
              <Star className="h-4 w-4" />
            </button>
          )}

          {activeTpl && (
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                const ok = await swal.confirm({
                  title: "ยืนยันลบแม่แบบ",
                  text: `ต้องการลบแม่แบบ "${activeTpl.name}" ใช่หรือไม่?`,
                  confirmText: "ลบแม่แบบ",
                  danger: true,
                });
                if (ok) onDeleteTemplate(activeTpl);
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
              title="ลบแม่แบบนี้"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Template Name Input */}
      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600">ชื่อแม่แบบ</label>
        <input
          value={templateName}
          onChange={(e) => onChangeName(e.target.value)}
          placeholder="ตั้งชื่อแม่แบบ เช่น ป้ายเหลือง-แดง 3 คอลัมน์..."
          className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium"
        />
      </div>

      {/* Clear Save vs Save As New Buttons */}
      {activeTpl ? (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={saving}
            onClick={onSaveOverwrite}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-2.5 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            บันทึกทับอันนี้
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onSaveAsNew}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-2.5 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
          >
            <CopyPlus className="h-3.5 w-3.5" />
            บันทึกเป็นอันใหม่
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={saving}
          onClick={onSaveAsNew}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          บันทึกสร้างแม่แบบใหม่
        </button>
      )}
    </div>
  );
}
