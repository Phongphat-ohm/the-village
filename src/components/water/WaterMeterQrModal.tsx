import { useCallback, useState } from "react";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { buildWaterMeterQrSheetPdfBytes } from "../../lib/pdfWaterMeterQrSheet";
import type { PublicBranding, WaterMeterDto, ZoneDto } from "../../types/models";

interface Props {
  open: boolean;
  onClose: () => void;
  meters: WaterMeterDto[];
  zones: ZoneDto[];
  branding: PublicBranding | null;
  defaultPublicBaseUrl?: string;
}

export function WaterMeterQrModal({
  open,
  onClose,
  meters,
  zones,
  branding,
  defaultPublicBaseUrl = "",
}: Props) {
  const [zoneId, setZoneId] = useState("all");
  const [publicBaseUrl, setPublicBaseUrl] = useState(defaultPublicBaseUrl);

  const generateBytes = useCallback(() => {
    const filtered =
      zoneId === "all" ? meters : meters.filter((m) => String(m.zone_id) === zoneId);
    return buildWaterMeterQrSheetPdfBytes({
      meters: filtered,
      publicBaseUrl,
      branding,
    });
  }, [zoneId, meters, publicBaseUrl, branding]);

  return (
    <PdfDocumentModal
      open={open}
      onClose={onClose}
      title="พิมพ์สติกเกอร์ QR ติดหน้ามิเตอร์น้ำประปา (A4)"
      subtitle="จัดเรียง 3 คอลัมน์ สำหรับเจ้าหน้าที่สแกนด้วยกล้องมือถือหรือเครื่องยิง USB"
      filename={`water_meter_qr_${zoneId}.pdf`}
      generateBytes={generateBytes}
      toolbarSlot={
        <>
          <select
            value={zoneId}
            onChange={(e) => setZoneId(e.target.value)}
            aria-label="เลือกคุ้มที่ต้องการพิมพ์สติกเกอร์"
            className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">ทุกคุ้ม</option>
            {zones.map((z) => (
              <option key={z.id} value={String(z.id)}>
                {z.name}
              </option>
            ))}
          </select>
          <input
            type="url"
            value={publicBaseUrl}
            onChange={(e) => setPublicBaseUrl(e.target.value)}
            placeholder="https://water.village.org (โดเมนสำหรับ QR)"
            className="font-mono-num h-9 w-64 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-600 focus:outline-none"
          />
        </>
      }
    />
  );
}
