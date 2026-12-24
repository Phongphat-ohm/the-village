import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { Modal } from "../Modal";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { buildWaterReadingSheetPdfBytes } from "../../lib/pdfWaterReadingSheet";
import { swal } from "../../lib/swal";
import { isTauriRuntime } from "../../lib/transport/runtime";
import type { PublicBranding, WaterMeterDto, ZoneDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  billingPeriod: string;
  meters: WaterMeterDto[];
  zones: ZoneDto[];
  branding: PublicBranding | null;
}

export function WaterReadingSheetModal({
  open,
  onClose,
  billingPeriod,
  meters,
  zones,
  branding,
}: Props) {
  const [zoneId, setZoneId] = useState("all");
  const [separateByZone, setSeparateByZone] = useState(true);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let createdUrl: string | null = null;

    async function renderPdf() {
      setGenerating(true);
      try {
        const filtered =
          zoneId === "all" ? meters : meters.filter((m) => String(m.zone_id) === zoneId);
        const zoneLabel =
          zoneId === "all"
            ? "ทุกคุ้ม"
            : zones.find((z) => String(z.id) === zoneId)?.name ?? "คุ้มที่เลือก";
        const bytes = await buildWaterReadingSheetPdfBytes({
          meters: filtered,
          billingPeriod,
          zoneLabel,
          separateByZone: zoneId === "all" && separateByZone,
          branding,
        });
        if (!active) return;
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(blob);
        setPdfBytes(bytes);
        setPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      } catch (err) {
        if (active) await swal.alertError("สร้างใบจดเลขมิเตอร์ A4 ไม่สำเร็จ", extractErrorMessage(err));
      } finally {
        if (active) setGenerating(false);
      }
    }

    void renderPdf();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, zoneId, separateByZone, billingPeriod, meters, zones, branding]);

  async function handleSave() {
    if (!pdfBytes) return;
    const filename = `water_reading_sheet_${billingPeriod}_${zoneId}.pdf`;
    try {
      if (isTauriRuntime()) {
        const saved = await api.saveExportFile(filename, pdfBytes);
        await swal.toastSuccess("บันทึกไฟล์ PDF เรียบร้อยแล้ว");
        await api.openFileInOs(saved);
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }));
        a.download = filename;
        a.click();
      }
    } catch (err) {
      await swal.alertError("บันทึกไฟล์ไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`ใบจดเลขมิเตอร์น้ำประปา (A4) — รอบ ${billingPeriod}`}
      subtitle="แสดงทุกบ้านที่ใช้งานปกติ พร้อมรหัสมิเตอร์และเลขครั้งก่อน เรียงลำดับตรงกับหน้ากรอกรายคุ้ม"
      maxWidth="4xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="all">ทุกคุ้ม</option>
              {zones.map((z) => (
                <option key={z.id} value={String(z.id)}>
                  {z.name}
                </option>
              ))}
            </select>
            {zoneId === "all" && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={separateByZone}
                  onChange={(e) => setSeparateByZone(e.target.checked)}
                />
                ขึ้นหน้าใหม่แยกตามคุ้ม
              </label>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={!pdfBytes || generating}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> บันทึก PDF
            </button>
            <button
              type="button"
              onClick={() => {
                const frame = document.getElementById("water-reading-sheet-frame") as HTMLIFrameElement | null;
                frame?.contentWindow?.print();
              }}
              disabled={!pdfUrl || generating}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" /> พิมพ์ A4
            </button>
          </div>
        </div>
      }
    >
      <div className="h-[68vh] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        {generating ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            กำลังสร้างตัวอย่าง PDF ขนาด A4...
          </div>
        ) : pdfUrl ? (
          <iframe
            id="water-reading-sheet-frame"
            src={pdfUrl}
            title="A4 Water Reading Sheet Preview"
            className="h-full w-full"
          />
        ) : null}
      </div>
    </Modal>
  );
}
