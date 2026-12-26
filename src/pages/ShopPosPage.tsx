import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  CreditCard,
  Droplets,
  Keyboard,
  Maximize2,
  Minimize2,
  Minus,
  PauseCircle,
  Plus,
  Ruler,
  Scale,
  Search,
  ShoppingCart,
  TicketPercent,
  Trash2,
  User,
  X,
} from "lucide-react";
import type {
  ShopCategoryDto,
  ShopMemberDto,
  ShopProductDto,
  ShopSaleDto,
  ShopSettings,
} from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { buildThermalReceiptText, formatBaht } from "../lib/pdfShopReceipt";
import { swal } from "../lib/swal";
import { Autocomplete, type AutocompleteOption } from "../components/Autocomplete";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";
import { ShopMeasureModal } from "../components/shop/ShopMeasureModal";
import { ShopReceiptModal } from "../components/shop/ShopReceiptModal";
import { PosShortcutsModal } from "../components/shop/pos/PosShortcutsModal";
import { PosHoldBillsModal, type HeldBillRecord } from "../components/shop/pos/PosHoldBillsModal";

type ScanMode = "product" | "member" | "coupon";

interface CartLine {
  product: ShopProductDto;
  qty: number;
  discount_type: "none" | "fixed" | "percent";
  discount_value: number;
}

const HOLD_STORAGE_KEY = "village_shop_pos_held_bills_v1";

function playBeep(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 920 : 240;
    osc.type = ok ? "sine" : "sawtooth";
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.22));
  } catch {
    // ignore audio errors
  }
}

export default function ShopPosPage() {
  const [products, setProducts] = useState<ShopProductDto[]>([]);
  const [categories, setCategories] = useState<ShopCategoryDto[]>([]);
  const [members, setMembers] = useState<ShopMemberDto[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(null);

  const [fullscreen, setFullscreen] = useState(false);
  const [scanMode, setScanMode] = useState<ScanMode>("product");
  const [scanInput, setScanInput] = useState("");
  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [searchText, setSearchText] = useState("");

  const scanRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const billDiscRef = useRef<HTMLInputElement>(null);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedCartIdx, setSelectedCartIdx] = useState<number>(0);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [billDiscountType, setBillDiscountType] = useState<"none" | "fixed" | "percent">("none");
  const [billDiscountValue, setBillDiscountValue] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number } | null>(null);

  const [measureProduct, setMeasureProduct] = useState<ShopProductDto | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "transfer" | "credit">("cash");
  const [paidAmount, setPaidAmount] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const [saving, setSaving] = useState(false);

  const [receiptSale, setReceiptSale] = useState<ShopSaleDto | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [heldBills, setHeldBills] = useState<HeldBillRecord[]>(() => {
    try {
      const raw = localStorage.getItem(HOLD_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const persistHeldBills = (next: HeldBillRecord[]) => {
    setHeldBills(next);
    try {
      localStorage.setItem(HOLD_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const load = useCallback(async () => {
    try {
      const [p, c, m, s] = await Promise.all([
        shopApi.listProducts(false),
        shopApi.listCategories(),
        shopApi.listMembers(),
        shopApi.getSettings(),
      ]);
      setProducts(p);
      setCategories(c.filter((x) => x.is_active));
      setMembers(m.filter((x) => x.status === "active"));
      setSettings(s);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  }, []);

  useEffect(() => {
    load();
    scanRef.current?.focus();
  }, [load]);

  const addProductToCart = useCallback((product: ShopProductDto, customQty?: number) => {
    const isMeasured = product.measure_group !== "unit" || product.sale_mode === "weight_kg";
    if (isMeasured && customQty === undefined) {
      setMeasureProduct(product);
      return;
    }
    const qty = customQty ?? 1;
    setCart((prev) => {
      const idx = prev.findIndex((x) => x.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: Math.round((next[idx].qty + qty) * 1000) / 1000 };
        setSelectedCartIdx(idx);
        return next;
      }
      setSelectedCartIdx(prev.length);
      return [...prev, { product, qty, discount_type: "none", discount_value: 0 }];
    });
  }, []);

  const calcLineDiscount = (line: CartLine) => {
    const gross = line.qty * line.product.sale_price;
    if (line.discount_type === "fixed") return Math.min(gross, line.discount_value);
    if (line.discount_type === "percent") return Math.min(gross, gross * (line.discount_value / 100));
    return 0;
  };

  const subtotal = cart.reduce((s, l) => s + l.qty * l.product.sale_price, 0);
  const itemDiscountTotal = cart.reduce((s, l) => s + calcLineDiscount(l), 0);
  const afterItem = Math.max(0, subtotal - itemDiscountTotal);
  const bVal = Number(billDiscountValue) || 0;
  const billDiscountAmount =
    billDiscountType === "fixed"
      ? Math.min(afterItem, bVal)
      : billDiscountType === "percent"
        ? Math.min(afterItem, afterItem * (bVal / 100))
        : 0;
  const afterBill = Math.max(0, afterItem - billDiscountAmount);
  const couponDiscount = appliedCoupon?.discount ?? 0;
  const grandTotal = Math.max(0, Math.round((afterBill - couponDiscount) * 100) / 100);

  const applyCouponByCode = useCallback(
    async (rawCode: string) => {
      const clean = rawCode.trim().toUpperCase();
      if (!clean) return;
      try {
        const hasOther = itemDiscountTotal > 0 || billDiscountAmount > 0;
        const res = await shopApi.validateCoupon(clean, afterBill, selectedMemberId, hasOther);
        setCouponCode(res.coupon.code);
        setAppliedCoupon({ code: res.coupon.code, discount: res.discount_amount });
        playBeep(true);
        swal.toastSuccess(`ใช้คูปอง ${res.coupon.code} ลด ${formatBaht(res.discount_amount)} บาท`);
      } catch (e) {
        setAppliedCoupon(null);
        playBeep(false);
        swal.alertError("ไม่สามารถใช้คูปองได้", String(e));
      }
    },
    [afterBill, billDiscountAmount, itemDiscountTotal, selectedMemberId]
  );

  const handleUnifiedScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = scanInput.trim();
    if (!code) return;

    if (scanMode === "product") {
      try {
        const found = await shopApi.lookupProductByBarcode(code);
        if (found) {
          playBeep(true);
          addProductToCart(found);
        } else {
          playBeep(false);
          swal.toastError(`ไม่พบสินค้ารหัส/บาร์โค้ด "${code}"`);
        }
      } catch (err) {
        playBeep(false);
        swal.alertError("เกิดข้อผิดพลาด", String(err));
      }
    } else if (scanMode === "member") {
      const q = code.toLowerCase();
      const matched = members.find(
        (m) =>
          m.member_code.toLowerCase() === q ||
          (m.resident_code ?? "").toLowerCase() === q ||
          m.phone.toLowerCase() === q ||
          m.full_name.toLowerCase().includes(q)
      );
      if (matched) {
        setSelectedMemberId(matched.id);
        playBeep(true);
        swal.toastSuccess(`ผูกสมาชิก: ${matched.member_code} ${matched.full_name}`);
        setScanMode("product");
      } else {
        playBeep(false);
        swal.toastError(`ไม่พบสมาชิก "${code}"`);
      }
    } else if (scanMode === "coupon") {
      await applyCouponByCode(code);
      setScanMode("product");
    }

    setScanInput("");
    scanRef.current?.focus();
  };

  const focusScanMode = useCallback((mode: ScanMode) => {
    setScanMode(mode);
    setScanInput("");
    setTimeout(() => scanRef.current?.focus(), 0);
  }, []);

  const openCheckout = useCallback(() => {
    if (cart.length === 0) return;
    setPaymentMethod("cash");
    setPaidAmount(String(grandTotal));
    setCheckoutOpen(true);
  }, [cart.length, grandTotal]);

  const handleHoldCurrentCart = useCallback(() => {
    if (cart.length === 0) return;
    const member = members.find((m) => m.id === selectedMemberId) ?? null;
    const nowTime = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
    const record: HeldBillRecord = {
      id: `HOLD-${Date.now()}`,
      label: member ? `บิลพัก • ${member.full_name}` : `บิลพัก #${heldBills.length + 1}`,
      createdAt: nowTime,
      memberId: selectedMemberId,
      memberName: member?.full_name ?? null,
      itemCount: cart.length,
      totalPreview: grandTotal,
      items: cart.map((l) => ({
        productId: l.product.id,
        qty: l.qty,
        discount_type: l.discount_type,
        discount_value: l.discount_value,
      })),
      billDiscountType,
      billDiscountValue,
      couponCode: appliedCoupon?.code ?? "",
    };
    persistHeldBills([record, ...heldBills]);
    setCart([]);
    setSelectedMemberId(null);
    setBillDiscountType("none");
    setBillDiscountValue("");
    setCouponCode("");
    setAppliedCoupon(null);
    setHoldOpen(false);
    swal.toastSuccess("พักบิลชั่วคราวเรียบร้อยแล้ว");
    scanRef.current?.focus();
  }, [appliedCoupon?.code, billDiscountType, billDiscountValue, cart, grandTotal, heldBills, members, selectedMemberId]);

  const handleRestoreHeldBill = (bill: HeldBillRecord) => {
    const restored: CartLine[] = [];
    for (const it of bill.items) {
      const prod = products.find((p) => p.id === it.productId);
      if (prod) {
        restored.push({
          product: prod,
          qty: it.qty,
          discount_type: it.discount_type,
          discount_value: it.discount_value,
        });
      }
    }
    setCart(restored);
    setSelectedMemberId(bill.memberId);
    setBillDiscountType(bill.billDiscountType);
    setBillDiscountValue(bill.billDiscountValue);
    setCouponCode(bill.couponCode);
    setAppliedCoupon(null);
    persistHeldBills(heldBills.filter((x) => x.id !== bill.id));
    setHoldOpen(false);
    swal.toastSuccess("เรียกคืนบิลพักเรียบร้อยแล้ว");
    scanRef.current?.focus();
  };

  // Global POS Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const anyModalOpen = !!measureProduct || checkoutOpen || !!receiptSale || shortcutsOpen || holdOpen;

      if (e.key === "F1") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "F11") {
        e.preventDefault();
        setFullscreen((v) => !v);
        return;
      }
      if (checkoutOpen) {
        if (e.key === "1" && (document.activeElement as HTMLElement)?.tagName !== "INPUT") {
          setPaymentMethod("cash");
        } else if (e.key === "2" && (document.activeElement as HTMLElement)?.tagName !== "INPUT") {
          setPaymentMethod("transfer");
        } else if (e.key === "3" && (document.activeElement as HTMLElement)?.tagName !== "INPUT") {
          setPaymentMethod("credit");
        }
        return;
      }
      if (anyModalOpen) return;

      if (e.key === "F2") {
        e.preventDefault();
        focusScanMode("product");
      } else if (e.key === "F3") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        focusScanMode("member");
      } else if (e.key === "F6") {
        e.preventDefault();
        if (billDiscountType === "none") setBillDiscountType("fixed");
        setTimeout(() => billDiscRef.current?.focus(), 0);
      } else if (e.key === "F7") {
        e.preventDefault();
        focusScanMode("coupon");
      } else if (e.key === "F8") {
        e.preventDefault();
        setHoldOpen(true);
      } else if (e.key === "F9") {
        e.preventDefault();
        openCheckout();
      } else if (e.key === "Escape") {
        setScanInput("");
        setScanMode("product");
        scanRef.current?.focus();
      } else if (
        (document.activeElement as HTMLElement)?.tagName !== "INPUT" &&
        (document.activeElement as HTMLElement)?.tagName !== "SELECT" &&
        cart.length > 0
      ) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedCartIdx((i) => Math.min(cart.length - 1, i + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedCartIdx((i) => Math.max(0, i - 1));
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setCart((prev) =>
            prev.map((x, i) =>
              i === selectedCartIdx
                ? { ...x, qty: Math.round((x.qty + (x.product.measure_group !== "unit" ? 0.5 : 1)) * 1000) / 1000 }
                : x
            )
          );
        } else if (e.key === "-") {
          e.preventDefault();
          setCart((prev) =>
            prev.map((x, i) =>
              i === selectedCartIdx
                ? { ...x, qty: Math.max(0.001, Math.round((x.qty - (x.product.measure_group !== "unit" ? 0.5 : 1)) * 1000) / 1000) }
                : x
            )
          );
        } else if (e.key === "Delete") {
          e.preventDefault();
          setCart((prev) => prev.filter((_, i) => i !== selectedCartIdx));
          setSelectedCartIdx((i) => Math.max(0, i - 1));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    billDiscountType,
    cart.length,
    checkoutOpen,
    focusScanMode,
    holdOpen,
    measureProduct,
    openCheckout,
    receiptSale,
    selectedCartIdx,
    shortcutsOpen,
  ]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (selectedCat !== "all" && p.category_id !== selectedCat) return false;
      if (!searchText.trim()) return true;
      const q = searchText.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? "").toLowerCase().includes(q)
      );
    });
  }, [products, selectedCat, searchText]);

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setSaving(true);
    try {
      const sale = await shopApi.checkoutSale({
        member_id: selectedMemberId,
        items: cart.map((l) => ({
          product_id: l.product.id,
          qty: l.qty,
          discount_type: l.discount_type,
          discount_value: l.discount_value,
        })),
        bill_discount_type: billDiscountType,
        bill_discount_value: bVal,
        coupon_code: appliedCoupon?.code ?? null,
        payment_method: paymentMethod,
        paid_amount: paymentMethod === "cash" ? Number(paidAmount) || 0 : grandTotal,
        transfer_ref: transferRef,
      });

      setCheckoutOpen(false);
      setCart([]);
      setBillDiscountType("none");
      setBillDiscountValue("");
      setCouponCode("");
      setAppliedCoupon(null);
      setPaidAmount("");
      setTransferRef("");

      if (settings?.auto_print_receipt && settings.silent_print_enabled && settings.printer_name) {
        const text = buildThermalReceiptText(sale, settings, false);
        await shopApi
          .printThermalReceiptSilent(
            settings.printer_name,
            text,
            settings.receipt_paper_width,
            settings.receipt_copies
          )
          .catch((err) =>
            swal.alertError("พิมพ์ใบเสร็จไม่สำเร็จ", `บันทึกขายสำเร็จ แต่พิมพ์ใบเสร็จไม่สำเร็จ: ${err}`)
          );
      } else {
        setReceiptSale(sale);
      }

      swal.toastSuccess(`บันทึกการขาย ${sale.receipt_no} เรียบร้อยแล้ว`);
      await load();
      scanRef.current?.focus();
    } catch (e) {
      swal.alertError("ชำระเงินไม่สำเร็จ", String(e));
    } finally {
      setSaving(false);
    }
  };

  const selectedMember = members.find((m) => m.id === selectedMemberId) ?? null;

  const memberOptions: AutocompleteOption[] = useMemo(
    () =>
      members.map((m) => ({
        value: m.id,
        label: `${m.member_code} — ${m.full_name}`,
        sublabel: [m.house_no ? `บ้าน ${m.house_no}` : "", m.phone].filter(Boolean).join(" • "),
        keywords: `${m.member_code} ${m.full_name} ${m.house_no ?? ""} ${m.phone}`,
      })),
    [members]
  );

  const scanMeta: Record<
    ScanMode,
    { label: string; placeholder: string; ring: string; badge: string }
  > = {
    product: {
      label: "โหมดสแกนสินค้า (F2)",
      placeholder: "ยิงบาร์โค้ด / พิมพ์ SKU สินค้าแล้วกด Enter...",
      ring: "border-blue-500 bg-blue-50/60 focus:border-blue-700",
      badge: "bg-blue-700 text-white",
    },
    member: {
      label: "โหมดสแกนสมาชิก (F4)",
      placeholder: "ยิงบาร์โค้ดรหัสสมาชิก (SHM-xxxx) / พิมพ์ชื่อแล้ว Enter...",
      ring: "border-indigo-500 bg-indigo-50/70 focus:border-indigo-700",
      badge: "bg-indigo-700 text-white",
    },
    coupon: {
      label: "โหมดสแกนบัตรส่วนลด (F7)",
      placeholder: "ยิงบาร์โค้ดคูปอง / พิมพ์รหัสคูปองแล้วกด Enter...",
      ring: "border-emerald-500 bg-emerald-50/70 focus:border-emerald-700",
      badge: "bg-emerald-700 text-white",
    },
  };

  return (
    <div
      className={
        fullscreen
          ? "fixed inset-0 z-[60] flex flex-col bg-slate-100 p-3 sm:p-4 overflow-hidden"
          : "flex flex-col gap-3"
      }
    >
      {/* Top POS Bar: Smart 3-Mode Scan Bar + Quick Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => focusScanMode("product")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                scanMode === "product"
                  ? "bg-blue-700 text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Barcode className="h-3.5 w-3.5" />
              สินค้า <kbd className="rounded bg-black/15 px-1 text-[10px]">F2</kbd>
            </button>
            <button
              type="button"
              onClick={() => focusScanMode("member")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                scanMode === "member"
                  ? "bg-indigo-700 text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              สมาชิก <kbd className="rounded bg-black/15 px-1 text-[10px]">F4</kbd>
            </button>
            <button
              type="button"
              onClick={() => focusScanMode("coupon")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                scanMode === "coupon"
                  ? "bg-emerald-700 text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <TicketPercent className="h-3.5 w-3.5" />
              บัตรส่วนลด <kbd className="rounded bg-black/15 px-1 text-[10px]">F7</kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHoldOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <PauseCircle className="h-3.5 w-3.5" />
              พักบิล ({heldBills.length}) <kbd className="rounded bg-amber-200/70 px-1 text-[10px]">F8</kbd>
            </button>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Keyboard className="h-3.5 w-3.5" />
              คีย์ลัด <kbd className="rounded bg-slate-200 px-1 text-[10px]">F1</kbd>
            </button>
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              {fullscreen ? "ออกเต็มจอ" : "เต็มหน้าจอ"}{" "}
              <kbd className="rounded bg-white/20 px-1 text-[10px]">F11</kbd>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
          <form onSubmit={handleUnifiedScanSubmit} className="md:col-span-8 relative flex items-center">
            <span
              className={`absolute left-2.5 rounded-md px-2 py-0.5 text-[11px] font-bold ${scanMeta[scanMode].badge}`}
            >
              {scanMode === "product" ? "สินค้า" : scanMode === "member" ? "สมาชิก" : "คูปอง"}
            </span>
            <input
              ref={scanRef}
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder={scanMeta[scanMode].placeholder}
              className={`w-full rounded-xl border-2 pl-20 pr-9 py-2.5 text-sm font-mono-num font-semibold focus:outline-none ${scanMeta[scanMode].ring}`}
            />
            {scanInput && (
              <button
                type="button"
                onClick={() => setScanInput("")}
                className="absolute right-2.5 text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </form>

          <div className="md:col-span-4 relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              ref={searchRef}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="ค้นหาชื่อสินค้าในกริด... (F3)"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 py-2.5 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className={`grid grid-cols-1 lg:grid-cols-12 gap-3 ${fullscreen ? "min-h-0 flex-1 overflow-hidden" : ""}`}>
        {/* Left: Categories + Product Grid */}
        <div className={`lg:col-span-7 xl:col-span-8 flex flex-col gap-2.5 ${fullscreen ? "min-h-0 overflow-hidden" : ""}`}>
          <div className="flex flex-wrap gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedCat("all")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                selectedCat === "all"
                  ? "bg-blue-700 text-white shadow-xs"
                  : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              ทั้งหมด ({products.length})
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCat(c.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  selectedCat === c.id
                    ? "bg-blue-700 text-white shadow-xs"
                    : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className={`grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 ${fullscreen ? "overflow-y-auto pr-1 pb-2" : ""}`}>
            {filteredProducts.map((p) => {
              const isMeasured = p.measure_group !== "unit" || p.sale_mode === "weight_kg";
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addProductToCart(p)}
                  className="group rounded-xl border border-slate-200 bg-white p-3.5 text-left transition hover:border-blue-500 hover:shadow-md active:scale-[0.99]"
                >
                  <div className="flex items-start justify-between gap-1">
                    <span className="text-[11px] font-mono-num text-slate-400">{p.sku}</span>
                    {isMeasured && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
                        {p.measure_group === "volume" ? (
                          <Droplets className="h-3 w-3" />
                        ) : p.measure_group === "length" ? (
                          <Ruler className="h-3 w-3" />
                        ) : (
                          <Scale className="h-3 w-3" />
                        )}
                        {p.unit_name}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 font-bold text-sm text-slate-900 line-clamp-2 min-h-[2.5rem] leading-snug">
                    {p.name}
                  </div>
                  <div className="mt-2.5 flex items-end justify-between font-mono-num">
                    <div>
                      <span className="text-lg font-extrabold text-blue-700">{formatBaht(p.sale_price)}</span>
                      <span className="text-[10px] text-slate-400 ml-0.5">/{p.unit_name}</span>
                    </div>
                    <span
                      className={`text-[11px] font-semibold ${
                        p.stock_qty <= 0 ? "text-red-600" : p.stock_qty <= p.min_stock ? "text-amber-600" : "text-slate-500"
                      }`}
                    >
                      เหลือ {isMeasured ? p.stock_qty.toFixed(2) : p.stock_qty}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Hero Total + Cart + Checkout */}
        <div className={`lg:col-span-5 xl:col-span-4 flex flex-col ${fullscreen ? "min-h-0 overflow-hidden" : ""}`}>
          <div className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-3 ${fullscreen ? "min-h-0 flex-1 overflow-hidden" : "sticky top-3"}`}>
            {/* Hero Total Display */}
            <div className="rounded-xl bg-slate-900 px-4 py-3 text-white flex items-center justify-between shrink-0">
              <div>
                <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
                  <ShoppingCart className="h-3.5 w-3.5 text-blue-400" />
                  ยอดชำระสุทธิ ({cart.length} รายการ)
                </div>
                <div className="text-3xl sm:text-4xl font-extrabold font-mono-num tracking-tight text-white mt-0.5">
                  {formatBaht(grandTotal)}
                  <span className="text-sm font-medium text-slate-300 ml-1.5">บาท</span>
                </div>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setAppliedCoupon(null);
                  }}
                  className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20"
                >
                  ล้างตะกร้า
                </button>
              )}
            </div>

            {/* Member Autocomplete */}
            <div className="shrink-0">
              <Autocomplete
                size="sm"
                options={memberOptions}
                value={selectedMemberId}
                onChange={(v) => setSelectedMemberId(v ? Number(v) : null)}
                placeholder="สมาชิกร้านค้า (F4 สแกน / พิมพ์ค้นหา — เว้นว่าง = ลูกค้าทั่วไป)"
                emptyText="ไม่พบสมาชิกร้านค้า"
              />
            </div>

            {/* Cart Lines */}
            <div className={`space-y-1.5 overflow-y-auto pr-1 ${fullscreen ? "min-h-0 flex-1" : "max-h-[300px]"}`}>
              {cart.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">
                  ยิงบาร์โค้ด (F2) หรือคลิกสินค้าเพื่อเพิ่มลงตะกร้า
                </div>
              ) : (
                cart.map((line, idx) => {
                  const isMeasured = line.product.measure_group !== "unit" || line.product.sale_mode === "weight_kg";
                  const isFocused = idx === selectedCartIdx;
                  return (
                    <div
                      key={line.product.id}
                      onClick={() => setSelectedCartIdx(idx)}
                      className={`rounded-xl border p-2.5 transition cursor-pointer ${
                        isFocused
                          ? "border-blue-500 bg-blue-50/40 shadow-2xs"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-bold text-slate-900 leading-tight">
                          {line.product.name}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCart((p) => p.filter((_, i) => i !== idx));
                          }}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCart((p) =>
                                p.map((x, i) =>
                                  i === idx
                                    ? { ...x, qty: Math.max(0.001, Math.round((x.qty - (isMeasured ? 0.5 : 1)) * 1000) / 1000) }
                                    : x
                                )
                              );
                            }}
                            className="rounded-md border border-slate-300 bg-white p-1 hover:bg-slate-100"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isMeasured) setMeasureProduct(line.product);
                            }}
                            className="min-w-[74px] text-center text-xs font-mono-num font-bold text-slate-900"
                            title={isMeasured ? "คลิกเพื่อชั่ง/ตวงใหม่" : undefined}
                          >
                            {isMeasured ? line.qty.toFixed(3) : line.qty} {line.product.unit_name}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCart((p) =>
                                p.map((x, i) =>
                                  i === idx
                                    ? { ...x, qty: Math.round((x.qty + (isMeasured ? 0.5 : 1)) * 1000) / 1000 }
                                    : x
                                )
                              );
                            }}
                            className="rounded-md border border-slate-300 bg-white p-1 hover:bg-slate-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="font-mono-num text-base font-extrabold text-slate-900">
                          {formatBaht(line.qty * line.product.sale_price - calcLineDiscount(line))}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Discount + Coupon + Checkout Button */}
            <div className="border-t border-slate-200 pt-2.5 space-y-2 shrink-0">
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={billDiscountType}
                  onChange={(e) => setBillDiscountType(e.target.value as "none" | "fixed" | "percent")}
                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-medium"
                >
                  <option value="none">ส่วนลดท้ายบิล (F6)</option>
                  <option value="fixed">ลดท้ายบิล (บาท)</option>
                  <option value="percent">ลดท้ายบิล (%)</option>
                </select>
                <input
                  ref={billDiscRef}
                  type="number"
                  min="0"
                  disabled={billDiscountType === "none"}
                  value={billDiscountValue}
                  onChange={(e) => setBillDiscountValue(e.target.value)}
                  placeholder="มูลค่าส่วนลด"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-num disabled:bg-slate-100"
                />
              </div>

              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <TicketPercent className="absolute left-2.5 top-2 h-3.5 w-3.5 text-emerald-600" />
                  <input
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyCouponByCode(couponCode);
                      }
                    }}
                    placeholder="รหัสคูปอง (หรือกด F7 สแกน)"
                    className="w-full rounded-lg border border-slate-300 pl-8 pr-2 py-1.5 text-xs font-mono-num uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => applyCouponByCode(couponCode)}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  ใช้คูปอง
                </button>
              </div>

              {appliedCoupon && (
                <div className="flex items-center justify-between text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  <span className="font-semibold">คูปอง {appliedCoupon.code}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-bold">-{formatBaht(appliedCoupon.discount)} บ.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponCode("");
                      }}
                      className="text-emerald-700 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={cart.length === 0}
                onClick={openCheckout}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 py-3.5 text-base font-extrabold text-white shadow-sm hover:bg-blue-800 disabled:opacity-50"
              >
                <CreditCard className="h-5 w-5" />
                รับชำระเงิน ({formatBaht(grandTotal)} บ.)
                <kbd className="rounded bg-white/20 px-1.5 py-0.5 text-xs font-mono-num">F9</kbd>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Shortcut Hint Bar */}
      <div className="hidden sm:flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[11px] text-slate-600 shrink-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F2</kbd> สแกนสินค้า</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F3</kbd> ค้นหา</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F4</kbd> สแกนสมาชิก</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F6</kbd> ลดท้ายบิล</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F7</kbd> สแกนคูปอง</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F8</kbd> พักบิล</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F9</kbd> ชำระเงิน</span>
          <span><kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono-num font-bold">F11</kbd> เต็มหน้าจอ</span>
        </div>
        <span className="font-mono-num text-slate-400">↑↓ เลือก • +/- จำนวน • Del ลบ</span>
      </div>

      <ShopMeasureModal
        product={measureProduct}
        onClose={() => {
          setMeasureProduct(null);
          scanRef.current?.focus();
        }}
        onConfirm={(qtyBase) => {
          if (measureProduct) addProductToCart(measureProduct, qtyBase);
          setMeasureProduct(null);
          scanRef.current?.focus();
        }}
      />

      <PosShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <PosHoldBillsModal
        open={holdOpen}
        heldBills={heldBills}
        hasCurrentCart={cart.length > 0}
        onHoldCurrent={handleHoldCurrentCart}
        onRestore={handleRestoreHeldBill}
        onDelete={(id) => persistHeldBills(heldBills.filter((b) => b.id !== id))}
        onClose={() => setHoldOpen(false)}
      />

      <Modal
        open={checkoutOpen}
        title="รับชำระเงิน (POS Checkout — กด 1 เงินสด / 2 โอน / 3 เงินเชื่อ)"
        onClose={() => setCheckoutOpen(false)}
        onSubmit={handleCheckout}
        footer={
          <ShopModalFooter
            onClose={() => setCheckoutOpen(false)}
            onSubmit={handleCheckout}
            saving={saving}
            submitLabel="ยืนยันชำระเงิน (Enter)"
          />
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900 p-4 text-center text-white">
            <div className="text-xs text-slate-300">ยอดชำระสุทธิ</div>
            <div className="text-4xl font-extrabold font-mono-num">{formatBaht(grandTotal)} บาท</div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["cash", "1. เงินสด"],
                ["transfer", "2. โอน/พร้อมเพย์"],
                ["credit", "3. เงินเชื่อสมาชิก"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setPaymentMethod(m)}
                className={`rounded-xl border-2 py-2.5 text-sm font-bold transition ${
                  paymentMethod === m
                    ? "border-blue-700 bg-blue-50 text-blue-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {paymentMethod === "cash" && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-700">รับเงินสด (บาท)</label>
              <input
                type="number"
                step="0.01"
                autoFocus
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-300 px-3 py-2.5 text-2xl font-extrabold font-mono-num text-right focus:border-blue-600 focus:outline-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {[grandTotal, 100, 500, 1000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setPaidAmount(String(v))}
                    className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-mono-num font-bold hover:bg-blue-50 hover:border-blue-300"
                  >
                    {v === grandTotal ? "รับพอดี" : `${v} บ.`}
                  </button>
                ))}
              </div>
              <div className="flex justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-base font-mono-num">
                <span className="font-semibold text-emerald-900">เงินทอน</span>
                <span className="font-extrabold text-emerald-700 text-xl">
                  {formatBaht(Math.max(0, (Number(paidAmount) || 0) - grandTotal))} บาท
                </span>
              </div>
            </div>
          )}

          {paymentMethod === "transfer" && (
            <div>
              <label className="text-xs font-medium text-slate-700">เลขอ้างอิงสลิป / หมายเหตุการโอน</label>
              <input
                autoFocus
                value={transferRef}
                onChange={(e) => setTransferRef(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          )}

          {paymentMethod === "credit" && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900">
              {selectedMember ? (
                <>
                  สมาชิก: <b>{selectedMember.full_name}</b> • คงค้างปัจจุบัน{" "}
                  <span className="font-mono-num font-bold">{formatBaht(selectedMember.credit_balance)}</span> / วงเงิน{" "}
                  <span className="font-mono-num font-bold">{formatBaht(selectedMember.credit_limit)}</span> บาท
                </>
              ) : (
                "กรุณาเลือกสมาชิกร้านค้าก่อนบันทึกขายเงินเชื่อ (กด Esc แล้วกด F4 สแกน/ค้นหาสมาชิก)"
              )}
            </div>
          )}
        </div>
      </Modal>

      <ShopReceiptModal sale={receiptSale} settings={settings} onClose={() => setReceiptSale(null)} />
    </div>
  );
}
