import { useCallback, useEffect, useState } from "react";
import { Printer, Users } from "lucide-react";
import type { HouseholdDetailDto, PublicBranding } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage, formatThaiDate } from "../../lib/format";
import { buildHouseholdRecordPdfBytes } from "../../lib/pdfHouseholdRecord";
import { swal } from "../../lib/swal";
import { PdfDocumentModal } from "../certificates/PdfDocumentModal";
import { PageLoader } from "../Loading";
import { Modal } from "../Modal";

interface HouseholdDetailModalProps {
  householdId: number | null;
  branding?: PublicBranding | null;
  onClose: () => void;
}

const RELATION_LABEL: Record<string, string> = {
  head: "เจ้าบ้าน",
  spouse: "คู่สมรส",
  child: "บุตร",
  parent: "บิดา/มารดา",
  relative: "ญาติ",
  other: "ผู้อาศัย",
};

const HOUSE_TYPE_LABEL: Record<string, string> = {
  owned: "บ้านส่วนตัว",
  rented: "บ้านเช่า",
  official: "บ้านพักราชการ",
  other: "อื่น ๆ",
};

export function HouseholdDetailModal({
  householdId,
  branding = null,
  onClose,
}: HouseholdDetailModalProps) {
  const [detail, setDetail] = useState<HouseholdDetailDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);

  const generateHouseholdPdf = useCallback(async () => {
    if (!detail) return new Uint8Array();
    return buildHouseholdRecordPdfBytes(detail, branding, "", "ผู้ใหญ่บ้าน");
  }, [detail, branding]);

  useEffect(() => {
    if (!householdId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    api
      .getHouseholdDetail(householdId)
      .then(setDetail)
      .catch((err) => {
        swal.toastError(extractErrorMessage(err));
        onClose();
      })
      .finally(() => setLoading(false));
  }, [householdId, onClose]);

  return (
    <Modal
      open={householdId !== null}
      onClose={onClose}
      title={detail ? `ทะเบียนครัวเรือน บ้านเลขที่ ${detail.household.house_no}` : "รายละเอียดครัวเรือน"}
      subtitle={
        detail
          ? `รหัส ${detail.household.household_code} • ${detail.household.zone_name}`
          : undefined
      }
      maxWidth="2xl"
      footer={
        <>
          {detail && (
            <button
              type="button"
              onClick={() => setPdfOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์ใบทะเบียนครัวเรือน (A4 PDF)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ปิดหน้าต่าง
          </button>
        </>
      }
    >
      {loading || !detail ? (
        <PageLoader label="กำลังโหลดข้อมูลครัวเรือน..." />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-4">
            <div>
              <div className="text-slate-500">รหัสครัวเรือน</div>
              <div className="font-mono-num mt-0.5 font-bold text-blue-800">
                {detail.household.household_code}
              </div>
            </div>
            <div>
              <div className="text-slate-500">ประเภทบ้าน</div>
              <div className="mt-0.5 font-semibold text-slate-900">
                {HOUSE_TYPE_LABEL[detail.household.house_type] ?? detail.household.house_type}
              </div>
            </div>
            <div>
              <div className="text-slate-500">เบอร์โทรติดต่อ</div>
              <div className="font-mono-num mt-0.5 font-semibold text-slate-900">
                {detail.household.phone || "-"}
              </div>
            </div>
            <div>
              <div className="text-slate-500">สมาชิกอาศัยจริง</div>
              <div className="font-mono-num mt-0.5 font-bold text-slate-900">
                {detail.household.active_resident_count} คน
              </div>
            </div>
            {detail.household.address_detail && (
              <div className="col-span-2 sm:col-span-4">
                <div className="text-slate-500">รายละเอียดที่อยู่</div>
                <div className="mt-0.5 text-slate-800">{detail.household.address_detail}</div>
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-blue-700" />
              <span>รายชื่อสมาชิกในครัวเรือน ({detail.residents.length} รายการ)</span>
            </div>
            {detail.residents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
                ยังไม่มีรายชื่อประชากรในบ้านเลขที่นี้
              </div>
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                {detail.residents.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {r.full_name}{" "}
                        <span className="ml-1 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800">
                          {RELATION_LABEL[r.relation_to_head] ?? r.relation_to_head}
                        </span>
                      </div>
                      <div className="font-mono-num mt-0.5 text-slate-500">
                        {r.resident_code} • เลขบัตร: {r.national_id_display}
                        {r.birth_date ? ` • เกิด ${formatThaiDate(r.birth_date)}` : ""}
                        {r.age_years !== null ? ` (${r.age_years} ปี)` : ""}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        r.status === "active"
                          ? "bg-emerald-100 text-emerald-800"
                          : r.status === "deceased"
                            ? "bg-red-100 text-red-700"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r.status === "active"
                        ? "อาศัยอยู่"
                        : r.status === "deceased"
                          ? "เสียชีวิต"
                          : "ย้ายออก"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <PdfDocumentModal
        open={pdfOpen}
        title={detail ? `ใบทะเบียนประวัติครัวเรือน บ้านเลขที่ ${detail.household.house_no}` : ""}
        filename={detail ? `household_${detail.household.household_code}.pdf` : "household.pdf"}
        generateBytes={generateHouseholdPdf}
        onClose={() => setPdfOpen(false)}
      />
    </Modal>
  );
}
