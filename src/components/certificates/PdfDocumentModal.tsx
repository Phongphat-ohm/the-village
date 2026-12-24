import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { isTauriRuntime } from "../../lib/transport/runtime";
import { swal } from "../../lib/swal";
import { PageLoader, Spinner } from "../Loading";
import { Modal } from "../Modal";

interface PdfDocumentModalProps {
  open: boolean;
  title: string;
  filename: string;
  generateBytes: () => Promise<Uint8Array>;
  celebrateStamp?: boolean;
  onClose: () => void;
}

export function PdfDocumentModal({
  open,
  title,
  filename,
  generateBytes,
  celebrateStamp = false,
  onClose,
}: PdfDocumentModalProps) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showStampOverlay, setShowStampOverlay] = useState(false);

  useEffect(() => {
    if (!open) {
      setBytes(null);
      setShowStampOverlay(false);
      return;
    }
    let cancelled = false;
    let currentUrl: string | null = null;
    setLoading(true);

    const timer = setTimeout(async () => {
      try {
        const pdfBytes = await generateBytes();
        if (cancelled) return;
        setBytes(pdfBytes);
        const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: "application/pdf" });
        currentUrl = URL.createObjectURL(blob);
        setBlobUrl(currentUrl);
      } catch (err) {
        if (!cancelled) {
          swal.alertError("สร้างไฟล์ PDF ไม่สำเร็จ", extractErrorMessage(err));
          onClose();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [open, generateBytes, onClose]);

  async function handlePrintOrOpen() {
    if (!bytes || saving) return;
    setSaving(true);
    try {
      if (isTauriRuntime()) {
        const path = await api.saveExportFile(filename, bytes);
        await api.openFileInOs(path);
      } else if (blobUrl) {
        window.open(blobUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    if (!bytes || saving) return;
    setSaving(true);
    try {
      if (isTauriRuntime()) {
        const path = await api.saveExportFile(filename, bytes);
        swal.toastSuccess(`บันทึกไฟล์แล้ว: ${path}`);
      } else if (blobUrl) {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        a.click();
        swal.toastSuccess("ดาวน์โหลดไฟล์ PDF เรียบร้อยแล้ว");
      }
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!open || !bytes) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        handlePrintOrOpen();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, bytes, saving]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={`ไฟล์เอกสาร ${filename} • กด Ctrl+P เพื่อพิมพ์/เปิด หรือ Ctrl+S เพื่อบันทึก`}
      maxWidth="4xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ปิดหน้าต่าง
          </button>
          <button
            type="button"
            disabled={!bytes || saving}
            onClick={handleSave}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>บันทึก PDF</span>
            <kbd className="font-mono-num hidden rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 sm:inline">
              Ctrl+S
            </kbd>
          </button>
          <button
            type="button"
            disabled={!bytes || saving}
            onClick={handlePrintOrOpen}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {saving ? <Spinner className="h-3.5 w-3.5" /> : <Printer className="h-3.5 w-3.5" />}
            <span>พิมพ์ / เปิดเอกสาร</span>
            <kbd className="font-mono-num hidden rounded bg-blue-800 px-1.5 py-0.5 text-[10px] text-blue-100 sm:inline">
              Ctrl+P
            </kbd>
          </button>
        </>
      }
    >
      <div className="relative h-[68vh] min-h-[420px] overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        {loading || !blobUrl ? (
          <PageLoader label="กำลังสร้างเอกสาร PDF ภาษาไทย..." />
        ) : (
          <iframe
            title={title}
            src={blobUrl}
            onLoad={() => {
              if (celebrateStamp) {
                setTimeout(() => setShowStampOverlay(true), 150);
                setTimeout(() => setShowStampOverlay(false), 1700);
              }
            }}
            className="h-full w-full border-0"
          />
        )}

        {showStampOverlay && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="animate-stamp-ring absolute h-40 w-40 rounded-full border-4 border-blue-500/40" />
            <div className="animate-rubber-stamp rounded-xl border-4 border-blue-700 bg-white/85 px-6 py-3 text-center shadow-lg backdrop-blur-xs">
              <div className="text-xl font-extrabold tracking-wide text-blue-800">
                รับรองถูกต้อง
              </div>
              <div className="font-mono-num text-xs font-bold tracking-widest text-blue-700">
                CERTIFIED
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
