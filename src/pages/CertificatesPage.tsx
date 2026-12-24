import { useCallback, useEffect, useState } from "react";
import { Ban, FileText, Plus } from "lucide-react";
import type {
  CertificateDto,
  HouseholdDto,
  PublicBranding,
  ResidentDto,
  SessionUser,
} from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatThaiDate } from "../lib/format";
import { buildResidencyCertPdfBytes } from "../lib/pdfResidencyCert";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { IssueCertificateModal } from "../components/certificates/IssueCertificateModal";
import { PdfDocumentModal } from "../components/certificates/PdfDocumentModal";

interface CertificatesPageProps {
  user: SessionUser;
  branding: PublicBranding | null;
}

export function CertificatesPage({ user, branding }: CertificatesPageProps) {
  const caps = useCapabilities();
  const canIssue = caps.canWrite && hasPermission(user, "certificates.issue");
  const canVoid = caps.canWrite && hasPermission(user, "certificates.void");

  const [certs, setCerts] = useState<CertificateDto[]>([]);
  const [households, setHouseholds] = useState<HouseholdDto[]>([]);
  const [residents, setResidents] = useState<ResidentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | "issued" | "voided">("all");

  const [issueOpen, setIssueOpen] = useState(false);
  const [previewCert, setPreviewCert] = useState<CertificateDto | null>(null);
  const [justIssued, setJustIssued] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [certList, hhList, resList] = await Promise.all([
        api.listCertificates(statusFilter === "all" ? null : statusFilter),
        api.listHouseholds(null, true),
        api.listResidents({ status: "active" }),
      ]);
      setCerts(certList);
      setHouseholds(hhList);
      setResidents(resList);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleVoid(cert: CertificateDto) {
    const reason = await swal.promptReason(
      `ยกเลิกหนังสือรับรอง ${cert.cert_no}`,
      "ระบุเหตุผลในการยกเลิกเอกสาร..."
    );
    if (!reason) return;
    try {
      await api.voidCertificate(cert.id, reason);
      swal.toastSuccess("ยกเลิกหนังสือรับรองเรียบร้อยแล้ว");
      loadData();
    } catch (err) {
      swal.alertError("ยกเลิกไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const generatePdf = useCallback(async () => {
    if (!previewCert) return new Uint8Array();
    return buildResidencyCertPdfBytes(previewCert, branding);
  }, [previewCert, branding]);

  const columns: ColumnDef<CertificateDto>[] = [
    {
      key: "cert_no",
      header: "เลขที่หนังสือ",
      sortable: true,
      sortValue: (c) => c.cert_no,
      className: "font-mono-num text-xs font-bold text-blue-800 whitespace-nowrap",
      render: (c) => c.cert_no,
    },
    {
      key: "issued_date",
      header: "วันที่ออก",
      sortable: true,
      sortValue: (c) => c.issued_date,
      className: "font-mono-num whitespace-nowrap",
      render: (c) => formatThaiDate(c.issued_date),
    },
    {
      key: "cert_type",
      header: "ประเภท",
      render: (c) => (
        <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
          {c.cert_type === "household_record" ? "รับรองครัวเรือน" : "รับรองการอยู่อาศัย"}
        </span>
      ),
    },
    {
      key: "subject",
      header: "ผู้ขอรับรอง / บ้านเลขที่",
      searchValue: (c) => `${c.resident_name_snapshot ?? ""} ${c.house_no_snapshot} ${c.purpose}`,
      render: (c) => (
        <div>
          <div className="font-semibold text-slate-900">
            {c.resident_name_snapshot || `บ้านเลขที่ ${c.house_no_snapshot}`}
          </div>
          <div className="text-xs text-slate-500">
            บ้านเลขที่ <span className="font-mono-num font-semibold">{c.house_no_snapshot}</span> •{" "}
            {c.purpose}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      align: "center",
      sortable: true,
      sortValue: (c) => c.status,
      render: (c) =>
        c.status === "issued" ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            ออกเอกสารแล้ว
          </span>
        ) : (
          <span
            title={c.void_reason ?? ""}
            className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700"
          >
            ยกเลิกแล้ว
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (c) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setJustIssued(false);
              setPreviewCert(c);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>ดู PDF</span>
          </button>
          {canVoid && c.status === "issued" && (
            <button
              type="button"
              onClick={() => handleVoid(c)}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>ยกเลิก</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ทะเบียนหนังสือรับรองลูกบ้าน</h1>
          <p className="text-xs text-slate-600">
            ออกหนังสือรับรองการอยู่อาศัยและทะเบียนครัวเรือน A4 PDF พร้อมตราประทับยางและชื่อผู้ลงนาม
          </p>
        </div>
        {canIssue && (
          <button
            type="button"
            onClick={() => setIssueOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>ออกหนังสือรับรอง</span>
          </button>
        )}
      </div>

      <DataTable
        data={certs}
        columns={columns}
        rowKey={(c) => c.id}
        loading={loading}
        searchPlaceholder="ค้นหาเลขที่หนังสือ, ชื่อลูกบ้าน, บ้านเลขที่, วัตถุประสงค์..."
        emptyText="ยังไม่มีประวัติการออกหนังสือรับรอง"
        filterSlot={
          <select
            aria-label="กรองตามสถานะหนังสือรับรอง"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "issued" | "voided")}
            className="h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">ทุกสถานะ</option>
            <option value="issued">ออกเอกสารแล้ว</option>
            <option value="voided">ยกเลิกแล้ว</option>
          </select>
        }
      />

      <IssueCertificateModal
        open={issueOpen}
        households={households}
        residents={residents}
        onClose={() => setIssueOpen(false)}
        onIssued={(cert) => {
          loadData();
          setJustIssued(true);
          setPreviewCert(cert);
        }}
      />

      <PdfDocumentModal
        open={previewCert !== null}
        title={previewCert ? `หนังสือรับรองเลขที่ ${previewCert.cert_no}` : ""}
        filename={previewCert ? `${previewCert.cert_no}.pdf` : "certificate.pdf"}
        generateBytes={generatePdf}
        celebrateStamp={justIssued}
        onClose={() => setPreviewCert(null)}
      />
    </div>
  );
}
