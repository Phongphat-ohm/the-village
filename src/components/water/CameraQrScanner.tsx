import { useEffect, useRef, useState } from "react";
import { Html5Qrcode } from "html5-qrcode";
import { Camera, CameraOff, RefreshCw, ShieldAlert } from "lucide-react";

interface Props {
  active: boolean;
  onScan: (decodedText: string) => void;
}

export function CameraQrScanner({ active, onScan }: Props) {
  const regionId = "village-water-qr-reader";
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScanRef = useRef<{ code: string; ts: number }>({ code: "", ts: 0 });
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [running, setRunning] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");

  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const isHttps =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    window.location.protocol === "https:";

  useEffect(() => {
    if (!active || !isHttps) {
      if (scannerRef.current?.isScanning) {
        void scannerRef.current.stop().catch(() => {});
        setRunning(false);
      }
      return;
    }

    let cancelled = false;
    setError(null);
    setStarting(true);

    const start = async () => {
      try {
        if (!scannerRef.current) {
          scannerRef.current = new Html5Qrcode(regionId);
        } else if (scannerRef.current.isScanning) {
          await scannerRef.current.stop().catch(() => {});
        }
        if (cancelled) return;

        await scannerRef.current.start(
          { facingMode },
          { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1.0 },
          (decoded) => {
            const now = Date.now();
            if (
              decoded === lastScanRef.current.code &&
              now - lastScanRef.current.ts < 1800
            ) {
              return;
            }
            lastScanRef.current = { code: decoded, ts: now };
            onScanRef.current(decoded);
          },
          () => {
            // ignore frame decode miss
          }
        );
        if (!cancelled) {
          setRunning(true);
        }
      } catch (err) {
        if (!cancelled) {
          setRunning(false);
          setError(
            err instanceof Error
              ? err.message
              : "ไม่สามารถเปิดกล้องได้ กรุณาตรวจสอบสิทธิ์การใช้งานกล้องในเบราว์เซอร์"
          );
        }
      } finally {
        if (!cancelled) setStarting(false);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (scannerRef.current?.isScanning) {
        void scannerRef.current.stop().catch(() => {});
      }
      setRunning(false);
    };
  }, [active, facingMode, isHttps]);

  if (!isHttps) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-amber-900">
        <ShieldAlert className="mb-2 h-8 w-8 text-amber-600" />
        <p className="text-sm font-semibold">ไม่สามารถเปิดกล้องผ่านการเชื่อมต่อที่ไม่ใช่ HTTPS</p>
        <p className="mt-1 text-xs text-amber-800">
          เบราว์เซอร์บนมือถือบังคับให้เปิดกล้องผ่าน Public Domain แบบ{" "}
          <span className="font-mono-num font-semibold">https://</span> เท่านั้น (ไม่รองรับ IP LAN หรือ http://)
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-950">
        <div id={regionId} className="min-h-[260px] w-full" />
        {!running && !error && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-slate-950/75 text-white">
            <Camera className="mb-2 h-8 w-8 opacity-80" />
            <p className="text-xs font-medium">
              {starting ? "กำลังเปิดกล้อง..." : "กล้องพร้อมสแกน QR Code"}
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <CameraOff className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500">
          {running
            ? `กำลังสแกน (${facingMode === "environment" ? "กล้องหลัง" : "กล้องหน้า"})`
            : "พร้อมใช้งานกล้อง"}
        </span>
        <button
          type="button"
          onClick={() =>
            setFacingMode((prev) => (prev === "environment" ? "user" : "environment"))
          }
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          สลับกล้อง
        </button>
      </div>
    </div>
  );
}
