import { useCallback, useState } from "react";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { buildWaterReadingSheetPdfBytes } from "../../lib/pdfWaterReadingSheet";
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

  const generateBytes = useCallback(() => {
    const filtered =
      zoneId === "all" ? meters : meters.filter((m) => String(m.zone_id) === zoneId);
    const zoneLabel =
      zoneId === "all"
        ? "ทุกคุ้ม"
        : zones.find((z) => String(z.id) === zoneId)?.name ?? "คุ้มที่เลือก";
    return buildWaterReadingSheetPdfBytes({
      meters: filtered,
      billingPeriod,
      zoneLabel,
      separateByZone: zoneId === "all" && separateByZone,
      branding,
    });
  }, [zoneId, separateByZone, billingPeriod, meters, zones, branding]);

  return (
    <PdfDocumentModal
      open={open}
      onClose={onClose}
      title={`ใบจดเลขมิเตอร์น้ำประปา (A4) — รอบ ${billingPeriod}`}
      subtitle="แสดงทุกบ้านที่ใช้งานปกติ พร้อมรหัสมิเตอร์และเลขครั้งก่อน เรียงลำดับตรงกับหน้ากรอกรายคุ้ม • กด Ctrl+P หรือ Ctrl+S"
      filename={`water_reading_sheet_${billingPeriod}_${zoneId}.pdf`}
      generateBytes={generateBytes}
      toolbarSlot={
        <>
          <select
            value={zoneId}
            onChange={(e) => setZoneId(e.target.value)}
            aria-label="เลือกคุ้มที่ต้องการพิมพ์"
            className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">ทุกคุ้ม</option>
            {zones.map((z) => (
              <option key={z.id} value={String(z.id)}>
                {z.name}
              </option>
            ))}
          </select>
          {zoneId === "all" && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={separateByZone}
                onChange={(e) => setSeparateByZone(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              ขึ้นหน้าใหม่แยกตามคุ้ม
            </label>
          )}
        </>
      }
    />
  );
}
