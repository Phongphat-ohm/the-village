import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Camera,
  CheckCircle2,
  CreditCard,
  Droplets,
  Keyboard,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { CameraQrScanner } from "../components/water/CameraQrScanner";
import { PromptPayQrBox } from "../components/water/PromptPayQrBox";
import { WaterReceiptModal } from "../components/water/WaterReceiptModal";
import { Spinner } from "../components/Loading";
import { ThaiDateInput } from "../components/ThaiDateInput";
import { playScannerBeep, useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { api } from "../lib/api";
import {
  currentBillingPeriod,
  extractErrorMessage,
  formatCurrency,
  formatThaiBillingPeriod,
  formatThaiDate,
  todayIsoDate,
} from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { isTauriRuntime } from "../lib/transport/runtime";
import { previewWaterBill } from "../lib/waterCalc";
import {
  fetchWaterScanServerConfig,
  isPublicHttpsUrl,
  lookupWaterScan,
  payWaterBillOnline,
  recordWaterReadingOnline,
} from "../lib/waterScanClient";
import type {
  AppTab,
  PublicBranding,
  SessionUser,
  WaterBillDto,
  WaterScanLookupResult,
  WaterScanServerConfig,
} from "../types/models";

interface Props {
  user: SessionUser;
  branding: PublicBranding | null;
  onNavigate?: (tab: AppTab) => void;
}

export default function WaterScanPage({ user, branding, onNavigate }: Props) {
  const canRecord = hasPermission(user, "water.readings.create");
  const canPay = hasPermission(user, "water.bills.pay");

  const [checkingServer, setCheckingServer] = useState(true);
  const [serverBaseUrl, setServerBaseUrl] = useState<string>("");
  const [serverConfig, setServerConfig] = useState<WaterScanServerConfig | null>(null);
  const [guardError, setGuardError] = useState<string | null>(null);

  const [scanMode, setScanMode] = useState<"camera" | "usb">(() =>
    isTauriRuntime() ? "usb" : "camera"
  );
  const [manualCode, setManualCode] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupResult, setLookupResult] = useState<WaterScanLookupResult | null>(null);

  // Reading form state
  const [billingPeriod, setBillingPeriod] = useState(currentBillingPeriod());
  const [readingDate, setReadingDate] = useState(todayIsoDate());
  const [currReading, setCurrReading] = useState("");
  const [isRollover, setIsRollover] = useState(false);
  const [readingNote, setReadingNote] = useState("");
  const [saving, setSaving] = useState(false);

  // Payment form state
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "transfer">("cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [paidDate, setPaidDate] = useState(todayIsoDate());

  // Receipt modal
  const [receiptBill, setReceiptBill] = useState<WaterBillDto | null>(null);

  const loadServerGuard = useCallback(async () => {
    setCheckingServer(true);
    setGuardError(null);
    try {
      let base = "";
      if (isTauriRuntime()) {
        const syncCfg = await api.getSyncConfig();
        if (syncCfg.mode !== "online" || !syncCfg.server_url) {
          setGuardError(
            "เครื่อง Desktop นี้อยู่ในโหมด Offline — ระบบสแกนจดและรับค่าน้ำบังคับเชื่อมต่อ Cloud Server ผ่าน Public HTTPS Domain เท่านั้น"
          );
          setServerConfig(null);
          return;
        }
        if (!isPublicHttpsUrl(syncCfg.server_url)) {
          setGuardError(
            `URL เซิร์ฟเวอร์ (${syncCfg.server_url}) ไม่ใช่ Public HTTPS Domain — ไม่อนุญาตให้ใช้ IP LAN หรือ http://`
          );
          setServerConfig(null);
          return;
        }
        base = syncCfg.server_url.replace(/\/$/, "");
      } else {
        if (!isPublicHttpsUrl(window.location.origin)) {
          setGuardError(
            `หน้าเว็บนี้ถูกเปิดผ่าน ${window.location.origin} ซึ่งไม่ใช่ Public HTTPS Domain — กรุณาเข้าผ่านโดเมนจริง (https://...) เท่านั้น`
          );
          setServerConfig(null);
          return;
        }
      }

      setServerBaseUrl(base);
      const cfg = await fetchWaterScanServerConfig(base || undefined);
      // On Web View over a valid Public HTTPS Domain, never block with legacy WEB_WRITE_ENABLED / PUBLIC_BASE_URL warning.
      if (!isTauriRuntime()) {
        setServerConfig({
          ...cfg,
          public_base_url: cfg.public_base_url || window.location.origin,
          water_scan_enabled: true,
        });
      } else {
        setServerConfig(cfg);
        if (!cfg.water_scan_enabled) {
          setGuardError(
            "เซิร์ฟเวอร์ยังไม่พร้อมสำหรับโหมดสแกน (กรุณาตรวจสอบว่าเชื่อมต่อผ่าน Public HTTPS Domain และอัปเดต Cloud Server เป็นเวอร์ชันล่าสุด)"
          );
        }
      }
    } catch (err) {
      setGuardError(`ไม่สามารถตรวจสอบสถานะเซิร์ฟเวอร์ได้: ${extractErrorMessage(err)}`);
    } finally {
      setCheckingServer(false);
    }
  }, []);

  useEffect(() => {
    void loadServerGuard();
  }, [loadServerGuard]);

  const handleScanCode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code || lookingUp) return;
      if (guardError || !serverConfig?.water_scan_enabled) {
        playScannerBeep("error");
        swal.toastError(guardError ?? "เซิร์ฟเวอร์ยังไม่พร้อมใช้งานโหมดสแกน");
        return;
      }

      setLookingUp(true);
      setManualCode(code);
      try {
        const res = await lookupWaterScan(code, serverBaseUrl || undefined);
        setLookupResult(res);
        setCurrReading("");
        setIsRollover(false);
        setReadingNote("");
        setPaymentRef("");
        playScannerBeep("success");
      } catch (err) {
        playScannerBeep("error");
        swal.toastError(extractErrorMessage(err));
      } finally {
        setLookingUp(false);
      }
    },
    [guardError, lookingUp, serverBaseUrl, serverConfig]
  );

  // Support deep link /scan?m=<meter_code> or /scan?b=<bill_no> after login
  useEffect(() => {
    if (checkingServer || guardError || !serverConfig?.water_scan_enabled) return;
    const params = new URLSearchParams(window.location.search);
    const m = params.get("m");
    const b = params.get("b");
    if (m) {
      void handleScanCode(`M:${m}`.replace(/^M:/, ""));
    } else if (b) {
      void handleScanCode(b);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkingServer, guardError, serverConfig?.water_scan_enabled]);

  useBarcodeScanner({
    enabled: !checkingServer && !guardError && Boolean(serverConfig?.water_scan_enabled),
    onScan: (code) => {
      void handleScanCode(code);
    },
  });

  const livePreview = useMemo(() => {
    if (!lookupResult || lookupResult.kind !== "meter") return null;
    const val = Number(currReading);
    if (currReading.trim() === "" || !Number.isFinite(val) || val < 0) return null;
    const rp = lookupResult.rate_plan;
    return previewWaterBill({
      prevReading: lookupResult.meter.last_reading,
      currReading: Math.floor(val),
      isRollover,
      pricingMode: rp.pricing_mode as "flat_per_unit" | "fixed_monthly" | "tiered",
      flatRatePerUnit: rp.flat_rate_per_unit,
      fixedMonthlyAmount: rp.fixed_monthly_amount,
      minCharge: rp.min_charge,
      tiers: rp.tiers ?? [],
      maintenanceFee: lookupResult.meter.meter_monthly_fee,
    });
  }, [currReading, isRollover, lookupResult]);

  async function handleRecordReading(e: React.FormEvent) {
    e.preventDefault();
    if (!lookupResult || lookupResult.kind !== "meter" || saving || !canRecord) return;
    const num = Number(currReading);
    if (currReading.trim() === "" || !Number.isFinite(num) || num < 0) {
      swal.toastError("กรุณากรอกเลขมิเตอร์ใหม่ให้ถูกต้อง");
      return;
    }

    setSaving(true);
    try {
      const res = await recordWaterReadingOnline(
        {
          meter_code: lookupResult.meter.meter_code,
          billing_period: billingPeriod,
          curr_reading: Math.floor(num),
          reading_date: readingDate,
          is_rollover: isRollover,
          note: readingNote.trim(),
        },
        serverBaseUrl || undefined
      );
      playScannerBeep("success");
      swal.toastSuccess(`ออกบิล ${res.bill.bill_no} เรียบร้อยแล้ว`);
      // Switch right to bill view so staff can collect payment or print immediately
      setLookupResult({
        kind: "bill",
        bill: res.bill,
        promptpay_payload: res.promptpay_payload,
        promptpay_account_name: res.promptpay_account_name,
      });
    } catch (err) {
      playScannerBeep("error");
      swal.alertError("บันทึกเลขมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handlePayBill(e: React.FormEvent) {
    e.preventDefault();
    if (!lookupResult || lookupResult.kind !== "bill" || saving || !canPay) return;
    const bill = lookupResult.bill;
    if (bill.status !== "unpaid") return;

    const ok = await swal.confirm({
      title: "ยืนยันรับชำระค่าน้ำประปา",
      text: `บิล ${bill.bill_no} (${bill.house_no_snapshot}) ยอดสุทธิ ฿${formatCurrency(bill.total_amount)} โดย${paymentMethod === "transfer" ? "โอนเงิน" : "เงินสด"}`,
      confirmText: "ยืนยันรับชำระ",
    });
    if (!ok) return;

    setSaving(true);
    try {
      const res = await payWaterBillOnline(
        {
          bill_no: bill.bill_no,
          payment_method: paymentMethod,
          payment_ref: paymentRef.trim(),
          paid_date: paidDate,
        },
        serverBaseUrl || undefined
      );
      playScannerBeep("success");
      swal.toastSuccess(`รับชำระเงินบิล ${res.bill.bill_no} เรียบร้อยแล้ว`);
      setLookupResult({
        kind: "bill",
        bill: res.bill,
        promptpay_payload: null,
        promptpay_account_name: lookupResult.promptpay_account_name,
      });
      setReceiptBill(res.bill);
    } catch (err) {
      playScannerBeep("error");
      swal.alertError("รับชำระเงินไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const effectiveBranding: PublicBranding | null = useMemo(() => {
    if (!branding) return null;
    return branding;
  }, [branding]);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <QrCode className="h-5 w-5 text-blue-700" />
            สแกนจดมิเตอร์และรับชำระค่าน้ำ (Server-Only)
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            สำหรับเจ้าหน้าที่เท่านั้น • ทำงานผ่าน Public HTTPS Domain และบันทึกตรงเข้า PostgreSQL กลางแบบเรียลไทม์
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadServerGuard()}
          disabled={checkingServer}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingServer ? "animate-spin" : ""}`} />
          ตรวจสถานะ Server
        </button>
      </div>

      {checkingServer ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
          <Spinner className="mr-2 h-4 w-4" /> กำลังตรวจสอบการเชื่อมต่อ Public HTTPS Domain...
        </div>
      ) : guardError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
            <div className="space-y-2">
              <h2 className="text-base font-bold">ไม่สามารถใช้งานโหมดสแกนค่าน้ำได้</h2>
              <p className="text-sm text-red-800">{guardError}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {onNavigate && hasPermission(user, "settings.sync") && (
                  <button
                    type="button"
                    onClick={() => onNavigate("settings")}
                    className="rounded-xl bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800"
                  >
                    ไปตั้งค่า Online Sync
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Scanner panel */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setScanMode("camera")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      scanMode === "camera"
                        ? "bg-white text-blue-800 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5" /> กล้องมือถือ
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanMode("usb")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      scanMode === "usb"
                        ? "bg-white text-blue-800 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Keyboard className="h-3.5 w-3.5" /> เครื่องยิง USB
                  </button>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  HTTPS พร้อมใช้งาน
                </span>
              </div>

              {scanMode === "camera" ? (
                <CameraQrScanner
                  active={scanMode === "camera"}
                  onScan={(code) => void handleScanCode(code)}
                />
              ) : (
                <div className="rounded-2xl border border-dashed border-blue-300 bg-blue-50/50 p-5 text-center">
                  <QrCode className="mx-auto mb-2 h-8 w-8 text-blue-700" />
                  <p className="text-sm font-semibold text-blue-900">
                    พร้อมรับสัญญาณจากเครื่องยิง QR / Barcode
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    ยิงสติกเกอร์หน้ามิเตอร์ (<span className="font-mono-num">WM-...</span>) หรือใบแจ้งหนี้ (<span className="font-mono-num">WBL-...</span>) ได้ทันทีไม่ต้องคลิกช่องกรอก
                  </p>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleScanCode(manualCode);
                }}
                className="mt-4 flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="กรอกรหัสมิเตอร์ / เลขบิล / URL..."
                    className="font-mono-num h-10 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={lookingUp || !manualCode.trim()}
                  className="inline-flex h-10 items-center justify-center rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {lookingUp ? <Spinner /> : "ค้นหา"}
                </button>
              </form>

              {serverConfig?.public_base_url && (
                <p className="font-mono-num mt-2 truncate text-[11px] text-slate-500">
                  Server: {serverConfig.public_base_url}
                </p>
              )}
            </div>
          </div>

          {/* Right: Action panel */}
          <div className="lg:col-span-7">
            {!lookupResult ? (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-2xl border border-slate-200/90 bg-white p-8 text-center shadow-xs">
                <Droplets className="mb-3 h-10 w-10 text-blue-200" />
                <p className="text-sm font-semibold text-slate-700">
                  รอสแกน QR มิเตอร์ หรือ ใบแจ้งหนี้ค่าน้ำ
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  ระบบจะเปิดหน้าจดเลขมิเตอร์หรือหน้ารับชำระเงินพร้อม PromptPay QR อัตโนมัติ
                </p>
              </div>
            ) : lookupResult.kind === "meter" ? (
              <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                      จดเลขมิเตอร์
                    </span>
                    <h2 className="mt-1 text-lg font-bold text-slate-900">
                      บ้านเลขที่ {lookupResult.meter.house_no} ({lookupResult.meter.zone_name})
                    </h2>
                    <p className="text-xs text-slate-600">
                      เจ้าบ้าน: {lookupResult.meter.head_full_name || "ไม่ระบุ"} • รหัสมิเตอร์{" "}
                      <span className="font-mono-num font-semibold text-blue-800">
                        {lookupResult.meter.meter_code}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2 text-right">
                    <div className="text-[11px] text-slate-500">เลขครั้งก่อน</div>
                    <div className="font-mono-num text-xl font-extrabold text-slate-900">
                      {lookupResult.meter.last_reading.toLocaleString("th-TH")}
                    </div>
                  </div>
                </div>

                {lookupResult.unpaid_bill && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    <span>
                      พบบิลค้างชำระรอบ{" "}
                      <strong>{formatThaiBillingPeriod(lookupResult.unpaid_bill.billing_period)}</strong>{" "}
                      ยอด ฿{formatCurrency(lookupResult.unpaid_bill.total_amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setLookupResult({
                          kind: "bill",
                          bill: lookupResult.unpaid_bill!,
                          promptpay_payload: lookupResult.promptpay_payload,
                          promptpay_account_name: lookupResult.promptpay_account_name,
                        })
                      }
                      className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      เปิดรับชำระบิลนี้
                    </button>
                  </div>
                )}

                <form onSubmit={handleRecordReading} className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        รอบบิล (YYYY-MM)
                      </label>
                      <input
                        type="text"
                        value={billingPeriod}
                        onChange={(e) => setBillingPeriod(e.target.value)}
                        pattern="\d{4}-\d{2}"
                        required
                        className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        วันที่จดมิเตอร์
                      </label>
                      <ThaiDateInput value={readingDate} onChange={setReadingDate} />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      เลขมิเตอร์ที่อ่านได้ครั้งนี้
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={currReading}
                      onChange={(e) => setCurrReading(e.target.value)}
                      placeholder={`ต้องมากกว่าหรือเท่ากับ ${lookupResult.meter.last_reading}`}
                      required
                      className="font-mono-num h-12 w-full rounded-xl border border-slate-300 px-3 text-lg font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={isRollover}
                        onChange={(e) => setIsRollover(e.target.checked)}
                      />
                      ครบรอบหน้าปัดมิเตอร์ (Rollover เช่น 9999 → 0005)
                    </label>
                  </div>

                  {livePreview && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-700">
                          ใช้น้ำ{" "}
                          <strong className="font-mono-num text-blue-900">
                            {livePreview.unitsUsed.toLocaleString("th-TH")}
                          </strong>{" "}
                          หน่วย (ค่าน้ำ ฿{formatCurrency(livePreview.waterCharge)} + รักษามิเตอร์ ฿
                          {formatCurrency(livePreview.maintenanceFee)})
                        </span>
                        <span className="font-mono-num text-lg font-extrabold text-blue-900">
                          ฿{formatCurrency(livePreview.totalAmount)}
                        </span>
                      </div>
                    </div>
                  )}

                  <input
                    type="text"
                    value={readingNote}
                    onChange={(e) => setReadingNote(e.target.value)}
                    placeholder="หมายเหตุ (ถ้ามี เช่น มิเตอร์อยู่ในร่ม/เปลี่ยนวาล์ว)"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />

                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setLookupResult(null)}
                      className="h-10 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      ล้างรายการ
                    </button>
                    <button
                      type="submit"
                      disabled={saving || !canRecord}
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {saving ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}
                      บันทึกและออกบิล
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              /* Bill view & Pay panel */
              <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          lookupResult.bill.status === "paid"
                            ? "bg-emerald-100 text-emerald-800"
                            : lookupResult.bill.status === "voided"
                              ? "bg-red-100 text-red-700"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {lookupResult.bill.status === "paid"
                          ? "ชำระเงินแล้ว"
                          : lookupResult.bill.status === "voided"
                            ? "ยกเลิกแล้ว"
                            : "รอชำระเงิน"}
                      </span>
                      <span className="font-mono-num text-xs font-semibold text-slate-500">
                        {lookupResult.bill.bill_no}
                      </span>
                    </div>
                    <h2 className="mt-1 text-lg font-bold text-slate-900">
                      บ้านเลขที่ {lookupResult.bill.house_no_snapshot} ({lookupResult.bill.zone_name_snapshot})
                    </h2>
                    <p className="text-xs text-slate-600">
                      {lookupResult.bill.owner_name_snapshot} • รอบบิล{" "}
                      {formatThaiBillingPeriod(lookupResult.bill.billing_period)} • หน่วยน้ำ{" "}
                      <span className="font-mono-num font-semibold">
                        {lookupResult.bill.prev_reading} → {lookupResult.bill.curr_reading} (
                        {lookupResult.bill.units_used} หน่วย)
                      </span>
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">ยอดสุทธิ</div>
                    <div className="font-mono-num text-2xl font-extrabold text-blue-900">
                      ฿{formatCurrency(lookupResult.bill.total_amount)}
                    </div>
                  </div>
                </div>

                {lookupResult.bill.status === "unpaid" && lookupResult.promptpay_payload && (
                  <PromptPayQrBox
                    payload={lookupResult.promptpay_payload}
                    accountName={lookupResult.promptpay_account_name}
                    amount={lookupResult.bill.total_amount}
                  />
                )}

                {lookupResult.bill.status === "unpaid" ? (
                  <form onSubmit={handlePayBill} className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod("cash")}
                        className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition ${
                          paymentMethod === "cash"
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <Wallet className="h-4 w-4" /> เงินสด
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod("transfer")}
                        className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition ${
                          paymentMethod === "transfer"
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <CreditCard className="h-4 w-4" /> โอนเงิน / PromptPay
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          วันที่รับชำระ
                        </label>
                        <ThaiDateInput value={paidDate} onChange={setPaidDate} />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          เลขอ้างอิงการโอน (ถ้ามี)
                        </label>
                        <input
                          type="text"
                          value={paymentRef}
                          onChange={(e) => setPaymentRef(e.target.value)}
                          placeholder="เช่น เลขท้ายสลิป"
                          className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setReceiptBill(lookupResult.bill)}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-4 w-4" /> พิมพ์ใบแจ้งหนี้ A5
                      </button>
                      <button
                        type="submit"
                        disabled={saving || !canPay}
                        className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {saving ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}
                        ยืนยันรับชำระเงิน
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-3">
                    {lookupResult.bill.status === "paid" && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                        ชำระแล้วเมื่อ{" "}
                        <strong>{formatThaiDate(lookupResult.bill.paid_date, true)}</strong>{" "}
                        ({lookupResult.bill.payment_method === "transfer" ? "โอนเงิน" : "เงินสด"})
                        {lookupResult.bill.payment_ref
                          ? ` • อ้างอิง ${lookupResult.bill.payment_ref}`
                          : ""}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setLookupResult(null)}
                        className="h-10 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        สแกนรายการถัดไป
                      </button>
                      <button
                        type="button"
                        onClick={() => setReceiptBill(lookupResult.bill)}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
                      >
                        <Printer className="h-4 w-4" /> พิมพ์ใบเสร็จ A5
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <WaterReceiptModal
        open={Boolean(receiptBill)}
        onClose={() => setReceiptBill(null)}
        bill={receiptBill}
        branding={effectiveBranding}
      />
    </div>
  );
}
