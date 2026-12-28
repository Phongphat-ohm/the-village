import { type ReactNode, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, Printer } from "lucide-react";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { isTauriRuntime } from "../../lib/transport/runtime";
import { swal } from "../../lib/swal";
import { PageLoader, Spinner } from "../Loading";
import { Modal } from "../Modal";

interface PdfDocumentModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  filename: string;
  generateBytes: () => Promise<Uint8Array>;
  /** Optional key to explicitly force PDF regeneration while modal stays open. */
  refreshKey?: string | number;
  celebrateStamp?: boolean;
  stampLabelTh?: string;
  stampLabelEn?: string;
  stampColor?: "blue" | "emerald" | "red";
  toolbarSlot?: ReactNode;
  onClose: () => void;
}

const STAMP_STYLE = {
  blue: {
    ring: "border-blue-500/40",
    box: "border-blue-700",
    th: "text-blue-800",
    en: "text-blue-700",
  },
  emerald: {
    ring: "border-emerald-500/40",
    box: "border-emerald-700",
    th: "text-emerald-800",
    en: "text-emerald-700",
  },
  red: {
    ring: "border-red-500/40",
    box: "border-red-700",
    th: "text-red-800",
    en: "text-red-700",
  },
} as const;

export function PdfDocumentModal({
  open,
  title,
  subtitle,
  filename,
  generateBytes,
  refreshKey,
  celebrateStamp = false,
  stampLabelTh = "รับรองถูกต้อง",
  stampLabelEn = "CERTIFIED",
  stampColor = "blue",
  toolbarSlot,
  onClose,
}: PdfDocumentModalProps) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showStampOverlay, setShowStampOverlay] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Keep latest callbacks in refs so inline arrow functions from parent
  // re-renders never tear down the active PDF preview or trigger reload loops.
  const generateBytesRef = useRef(generateBytes);
  const onCloseRef = useRef(onClose);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    generateBytesRef.current = generateBytes;
  }, [generateBytes]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setBytes(null);
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      setBlobUrl(null);
      setShowStampOverlay(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const timer = setTimeout(async () => {
      try {
        const pdfBytes = await generateBytesRef.current();
        if (cancelled) return;
        const blob = new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" });
        const nextUrl = URL.createObjectURL(blob);
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
        }
        blobUrlRef.current = nextUrl;
        setBytes(pdfBytes);
        setBlobUrl(nextUrl);
      } catch (err) {
        if (!cancelled) {
          swal.alertError("สร้างไฟล์ PDF ไม่สำเร็จ", extractErrorMessage(err));
          onCloseRef.current();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, filename, title, subtitle, refreshKey]);

  async function handleDirectPrint() {
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
        return;
      }
    } catch {
      // Fallback to OS PDF viewer below
    }
    await handlePrintOrOpen();
  }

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
        void handleDirectPrint();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, bytes, saving, blobUrl, filename]);

  const stampStyle = STAMP_STYLE[stampColor];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle ?? `ไฟล์เอกสาร ${filename} • กด Ctrl+P เพื่อพิมพ์/เปิด หรือ Ctrl+S เพื่อบันทึก`}
      maxWidth="4xl"
      zIndexClass="z-[95]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">{toolbarSlot}</div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              ปิดหน้าต่าง
            </button>
            <button
              type="button"
              disabled={!bytes || saving}
              onClick={() => void handleSave()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>บันทึก PDF</span>
              <kbd className="font-mono-num hidden rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 sm:inline">
                Ctrl+S
              </kbd>
            </button>
            <button
              type="button"
              disabled={!bytes || saving}
              onClick={() => void handlePrintOrOpen()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
            >
              {saving ? <Spinner className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
              <span>เปิดไฟล์ในเครื่อง</span>
            </button>
            <button
              type="button"
              disabled={!bytes || saving}
              onClick={() => void handleDirectPrint()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" />
              <span>พิมพ์ทันที</span>
              <kbd className="font-mono-num hidden rounded bg-blue-800 px-1.5 py-0.5 text-[11px] text-blue-100 sm:inline">
                Ctrl+P
              </kbd>
            </button>
          </div>
        </div>
      }
    >
      <div className="relative h-[68vh] min-h-[420px] overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        {loading || !blobUrl ? (
          <PageLoader label="กำลังสร้างเอกสาร PDF ภาษาไทย..." />
        ) : (
          <iframe
            ref={iframeRef}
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
            <div className={`animate-stamp-ring absolute h-40 w-40 rounded-full border-4 ${stampStyle.ring}`} />
            <div className={`animate-rubber-stamp rounded-xl border-4 bg-white/85 px-6 py-3 text-center shadow-lg backdrop-blur-xs ${stampStyle.box}`}>
              <div className={`text-xl font-extrabold tracking-wide ${stampStyle.th}`}>
                {stampLabelTh}
              </div>
              <div className={`font-mono-num text-xs font-bold tracking-widest ${stampStyle.en}`}>
                {stampLabelEn}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
