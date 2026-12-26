import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckSquare, Printer, Search, Square } from "lucide-react";
import type { PublicBranding, WaterBillDto, ZoneDto } from "../../types/models";
import { api } from "../../lib/api";
import { formatCurrency, formatThaiBillingPeriod } from "../../lib/format";
import {
  buildWaterReceiptBatchPdfBytes,
  type WaterBatchPaperLayout,
} from "../../lib/pdfWaterReceipt";
import { Autocomplete } from "../Autocomplete";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { Modal } from "../Modal";

interface Props {
  open: boolean;
  onClose: () => void;
  billingPeriod: string;
  bills: WaterBillDto[];
  zones: ZoneDto[];
  branding: PublicBranding | null;
}

type SelectionMode = "zone" | "custom";
type StatusFilter = "unpaid" | "paid" | "all_active";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  unpaid: { label: "รอชำระ", cls: "bg-amber-100 text-amber-800" },
  paid: { label: "ชำระแล้ว", cls: "bg-emerald-100 text-emerald-800" },
  voided: { label: "ยกเลิก", cls: "bg-red-100 text-red-700" },
};

export function WaterBatchPrintModal({
  open,
  onClose,
  billingPeriod,
  bills,
  zones,
  branding,
}: Props) {
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("zone");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unpaid");
  const [zoneName, setZoneName] = useState<string>("");
  const [layout, setLayout] = useState<WaterBatchPaperLayout>("a4_two_up");
  const [searchText, setSearchText] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setPreviewOpen(false);
    }
  }, [open]);

  const zoneOptions = useMemo(
    () =>
      zones
        .filter((z) => z.is_active)
        .map((z) => ({
          value: z.name,
          label: z.name,
          sublabel: z.code,
          keywords: `${z.code} ${z.name}`,
        })),
    [zones]
  );

  // Base bills matching status filter (always excluding voided)
  const statusMatched = useMemo(() => {
    return bills
      .filter((b) => {
        if (b.status === "voided") return false;
        if (statusFilter === "all_active") return true;
        return b.status === statusFilter;
      })
      .sort((a, b) => {
        const zCmp = a.zone_name_snapshot.localeCompare(b.zone_name_snapshot, "th");
        if (zCmp !== 0) return zCmp;
        const hCmp = a.house_no_snapshot.localeCompare(b.house_no_snapshot, "th", { numeric: true });
        if (hCmp !== 0) return hCmp;
        return a.bill_no.localeCompare(b.bill_no);
      });
  }, [bills, statusFilter]);

  // Bills filtered by selected zone (if any)
  const zoneMatched = useMemo(() => {
    if (!zoneName) return statusMatched;
    return statusMatched.filter((b) => b.zone_name_snapshot === zoneName);
  }, [statusMatched, zoneName]);

  // Custom search list inside custom mode
  const customCandidates = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return zoneMatched;
    return zoneMatched.filter((b) => {
      const hay = `${b.bill_no} ${b.meter_code} ${b.house_no_snapshot} ${b.owner_name_snapshot} ${b.zone_name_snapshot}`.toLowerCase();
      return hay.includes(q);
    });
  }, [zoneMatched, searchText]);

  const billsToPrint = useMemo(() => {
    if (selectionMode === "zone") return zoneMatched;
    return statusMatched.filter((b) => selectedIds.has(b.id));
  }, [selectionMode, zoneMatched, statusMatched, selectedIds]);

  const totalAmount = useMemo(
    () => billsToPrint.reduce((sum, b) => sum + b.total_amount, 0),
    [billsToPrint]
  );

  function toggleOne(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      customCandidates.forEach((b) => next.add(b.id));
      return next;
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  const filename = useMemo(() => {
    if (selectionMode === "custom") {
      return `water_bills_${billingPeriod}_selected_${billsToPrint.length}.pdf`;
    }
    const zTag = zoneName ? `_${zoneName.replace(/\s+/g, "_")}` : "_all";
    return `water_bills_${billingPeriod}${zTag}.pdf`;
  }, [selectionMode, billingPeriod, billsToPrint.length, zoneName]);

  const generateBytes = useCallback(async () => {
    let effectiveBranding = branding;
    if (!effectiveBranding?.promptpay_id?.trim()) {
      try {
        const s = await api.getSettings();
        effectiveBranding = {
          village_name: effectiveBranding?.village_name || s.village_name,
          moo_no: effectiveBranding?.moo_no || s.moo_no,
          subdistrict: effectiveBranding?.subdistrict || s.subdistrict,
          district: effectiveBranding?.district || s.district,
          province: effectiveBranding?.province || s.province,
          promptpay_id: s.promptpay_id ?? "",
          promptpay_account_name:
            effectiveBranding?.promptpay_account_name || s.promptpay_account_name || "",
        };
      } catch {
        // fallback to existing branding if user cannot read settings
      }
    }
    return buildWaterReceiptBatchPdfBytes(billsToPrint, effectiveBranding, { layout });
  }, [billsToPrint, branding, layout]);

  return (
    <>
      <Modal
        open={open && !previewOpen}
        onClose={onClose}
        title="พิมพ์ใบแจ้งหนี้ค่าน้ำประปาแบบกรองข้อมูล"
        subtitle={`รอบบิล ${formatThaiBillingPeriod(billingPeriod)} • เลือกพิมพ์ทั้งคุ้ม หรือเลือกเฉพาะรายบ้าน`}
        maxWidth="2xl"
        onSubmit={() => {
          if (billsToPrint.length > 0) setPreviewOpen(true);
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              จะพิมพ์{" "}
              <span className="font-mono-num font-bold text-blue-800">
                {billsToPrint.length}
              </span>{" "}
              ใบ • รวม{" "}
              <span className="font-mono-num font-bold text-slate-900">
                {formatCurrency(totalAmount)}
              </span>{" "}
              บาท
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={billsToPrint.length === 0}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                <span>สร้างตัวอย่าง PDF ({billsToPrint.length})</span>
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Selection Mode Switch */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSelectionMode("zone")}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                selectionMode === "zone"
                  ? "bg-white text-blue-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              พิมพ์ทั้งคุ้ม / ทั้งหมู่บ้าน
            </button>
            <button
              type="button"
              onClick={() => setSelectionMode("custom")}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                selectionMode === "custom"
                  ? "bg-white text-blue-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              เลือกเฉพาะรายบุคคล / บ้านเลขที่
            </button>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">คุ้ม / โซน</label>
              <Autocomplete
                value={zoneName}
                onChange={(v) => setZoneName(String(v ?? ""))}
                options={zoneOptions}
                placeholder="ทุกคุ้ม (ทั้งหมด)"
                clearable
                size="md"
                ariaLabel="เลือกคุ้มที่ต้องการพิมพ์"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">สถานะบิล</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="unpaid">เฉพาะรอชำระ (แนะนำ)</option>
                <option value="paid">เฉพาะชำระแล้ว</option>
                <option value="all_active">ทั้งหมด (ไม่รวมยกเลิก)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">รูปแบบกระดาษ</label>
              <select
                value={layout}
                onChange={(e) => setLayout(e.target.value as WaterBatchPaperLayout)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="a4_two_up">A4 แนวตั้ง (2 ใบ/หน้า)</option>
                <option value="a5_landscape">A5 แนวนอน (1 ใบ/หน้า)</option>
              </select>
            </div>
          </div>

          {/* Zone Mode Summary */}
          {selectionMode === "zone" && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 text-xs text-blue-900">
              <div className="font-semibold">
                {zoneName ? `ขอบเขต: ${zoneName}` : "ขอบเขต: ทุกคุ้มในหมู่บ้าน"}
              </div>
              <p className="mt-1 text-blue-800">
                พบใบแจ้งหนี้ที่ตรงเงื่อนไข{" "}
                <span className="font-mono-num font-bold">{zoneMatched.length}</span> รายการ (เรียงตามคุ้ม → บ้านเลขที่ → เลขที่บิล อัตโนมัติ)
                {layout === "a4_two_up" && zoneMatched.length > 0 && (
                  <>
                    {" "}• ใช้กระดาษ A4 ทั้งหมด{" "}
                    <span className="font-mono-num font-bold">
                      {Math.ceil(zoneMatched.length / 2)}
                    </span>{" "}
                    แผ่น
                  </>
                )}
              </p>
            </div>
          )}

          {/* Custom Picker List */}
          {selectionMode === "custom" && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="ค้นหาชื่อเจ้าบ้าน, บ้านเลขที่, รหัสมิเตอร์, เลขที่บิล..."
                    className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                >
                  <CheckSquare className="h-3.5 w-3.5" /> เลือกทั้งหมด ({customCandidates.length})
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Square className="h-3.5 w-3.5" /> ล้างที่เลือก
                </button>
              </div>

              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {customCandidates.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    ไม่พบบิลค่าน้ำที่ตรงเงื่อนไขการค้นหา
                  </div>
                ) : (
                  customCandidates.map((b) => {
                    const checked = selectedIds.has(b.id);
                    const badge = STATUS_BADGE[b.status] ?? STATUS_BADGE.unpaid;
                    return (
                      <label
                        key={b.id}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition ${
                          checked ? "bg-blue-50/70" : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleOne(b.id)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-900">
                              บ้าน {b.house_no_snapshot} • {b.owner_name_snapshot}
                            </div>
                            <div className="font-mono-num text-[11px] text-slate-500">
                              {b.zone_name_snapshot} • {b.bill_no} • มิเตอร์ {b.meter_code}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="font-mono-num font-bold text-slate-900">
                            {formatCurrency(b.total_amount)} บ.
                          </span>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <PdfDocumentModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={`ใบแจ้งหนี้/ใบเสร็จค่าน้ำแบบชุด (${billsToPrint.length} ใบ)`}
        subtitle={`${layout === "a4_two_up" ? "A4 แนวตั้ง (2 ใบ/หน้า พร้อมเส้นประตัด)" : "A5 แนวนอน (1 ใบ/หน้า)"} • รอบบิล ${formatThaiBillingPeriod(billingPeriod)}`}
        filename={filename}
        generateBytes={generateBytes}
      />
    </>
  );
}
