import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  ChevronLeft,
  ChevronRight,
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
import { getShopCache } from "../lib/shopCache";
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
  const [products, setProducts] = useState<ShopProductDto[]>(
    () => getShopCache<ShopProductDto[]>("products_active") ?? []
  );
  const [categories, setCategories] = useState<ShopCategoryDto[]>(
    () => (getShopCache<ShopCategoryDto[]>("categories") ?? []).filter((x) => x.is_active)
  );
  const [members, setMembers] = useState<ShopMemberDto[]>(
    () => (getShopCache<ShopMemberDto[]>("members") ?? []).filter((x) => x.status === "active")
  );
  const [settings, setSettings] = useState<ShopSettings | null>(
    () => getShopCache<ShopSettings>("settings")
  );

  const [fullscreen, setFullscreen] = useState(false);
  const [scanMode, setScanMode] = useState<ScanMode>("product");
  const [scanInput, setScanInput] = useState("");
  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [searchText, setSearchText] = useState("");
  const [productPage, setProductPage] = useState(1);
  const PRODUCT_PAGE_SIZE = 12;

  const scanRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const billDiscRef = useRef<HTMLInputElement>(null);
  const cartScrollRef = useRef<HTMLDivElement>(null);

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
        const updatedLine: CartLine = {
          ...prev[idx],
          qty: Math.round((prev[idx].qty + qty) * 1000) / 1000,
        };
        const rest = prev.filter((_, i) => i !== idx);
        return [updatedLine, ...rest];
      }
      return [{ product, qty, discount_type: "none", discount_value: 0 }, ...prev];
    });
    setSelectedCartIdx(0);
    cartScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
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

  // Global POS Keyboard Shortcuts (capture phase + physical e.code for 100% Thai/EN keyboard parity)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      const anyModalOpen =
        !!measureProduct || checkoutOpen || !!receiptSale || shortcutsOpen || holdOpen;
      const activeEl = document.activeElement as HTMLElement | null;
      const isTypingText =
        activeEl?.tagName === "TEXTAREA" ||
        (activeEl?.tagName === "INPUT" &&
          !["checkbox", "radio", "button"].includes((activeEl as HTMLInputElement).type));

      if (code === "F1" || e.key === "F1") {
        e.preventDefault();
        e.stopPropagation();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (code === "F10" || e.key === "F10") {
        e.preventDefault();
        e.stopPropagation();
        setFullscreen((v) => !v);
        setTimeout(() => scanRef.current?.focus(), 40);
        return;
      }
      if (checkoutOpen) {
        if (!isTypingText) {
          if (code === "Digit1" || code === "Numpad1") {
            e.preventDefault();
            setPaymentMethod("cash");
          } else if (code === "Digit2" || code === "Numpad2") {
            e.preventDefault();
            setPaymentMethod("transfer");
          } else if (code === "Digit3" || code === "Numpad3") {
            e.preventDefault();
            setPaymentMethod("credit");
          }
        }
        return;
      }
      if (anyModalOpen) return;

      if (code === "F2" || e.key === "F2") {
        e.preventDefault();
        focusScanMode("product");
      } else if (code === "F3" || e.key === "F3") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (code === "F4" || e.key === "F4") {
        e.preventDefault();
        focusScanMode("member");
      } else if (code === "F6" || e.key === "F6") {
        e.preventDefault();
        if (billDiscountType === "none") setBillDiscountType("fixed");
        setTimeout(() => billDiscRef.current?.focus(), 0);
      } else if (code === "F7" || e.key === "F7") {
        e.preventDefault();
        focusScanMode("coupon");
      } else if (code === "F8" || e.key === "F8") {
        e.preventDefault();
        setHoldOpen(true);
      } else if (code === "F9" || e.key === "F9") {
        e.preventDefault();
        openCheckout();
      } else if (code === "Escape") {
        setScanInput("");
        setScanMode("product");
        scanRef.current?.focus();
      } else if (!isTypingText && cart.length > 0) {
        if (code === "ArrowDown") {
          e.preventDefault();
          setSelectedCartIdx((i) => Math.min(cart.length - 1, i + 1));
        } else if (code === "ArrowUp") {
          e.preventDefault();
          setSelectedCartIdx((i) => Math.max(0, i - 1));
        } else if (code === "Equal" || code === "NumpadAdd" || e.key === "+") {
          e.preventDefault();
          setCart((prev) =>
            prev.map((x, i) =>
              i === selectedCartIdx
                ? {
                    ...x,
                    qty:
                      Math.round(
                        (x.qty + (x.product.measure_group !== "unit" ? 0.5 : 1)) * 1000
                      ) / 1000,
                  }
                : x
            )
          );
        } else if (code === "Minus" || code === "NumpadSubtract" || e.key === "-") {
          e.preventDefault();
          setCart((prev) =>
            prev.map((x, i) =>
              i === selectedCartIdx
                ? {
                    ...x,
                    qty: Math.max(
                      0.001,
                      Math.round(
                        (x.qty - (x.product.measure_group !== "unit" ? 0.5 : 1)) * 1000
                      ) / 1000
                    ),
                  }
                : x
            )
          );
        } else if (code === "Delete") {
          e.preventDefault();
          setCart((prev) => prev.filter((_, i) => i !== selectedCartIdx));
          setSelectedCartIdx((i) => Math.max(0, i - 1));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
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

  const totalProductPages = Math.max(1, Math.ceil(filteredProducts.length / PRODUCT_PAGE_SIZE));
  const safeProductPage = Math.min(productPage, totalProductPages);
  const paginatedProducts = useMemo(() => {
    const start = (safeProductPage - 1) * PRODUCT_PAGE_SIZE;
    return filteredProducts.slice(start, start + PRODUCT_PAGE_SIZE);
  }, [filteredProducts, safeProductPage]);

  useEffect(() => {
    setProductPage(1);
  }, [selectedCat, searchText]);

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
      setSelectedMemberId(null);
      setBillDiscountType("none");
      setBillDiscountValue("");
      setCouponCode("");
      setAppliedCoupon(null);
      setPaidAmount("");
      setTransferRef("");

      // Always show the unified Change Amount + Receipt summary modal after checkout
      setReceiptSale(sale);

      if (settings?.auto_print_receipt && settings.silent_print_enabled && settings.printer_name) {
        const text = buildThermalReceiptText(sale, settings, false);
        void shopApi
          .printThermalReceiptSilent(
            settings.printer_name,
            text,
            settings.receipt_paper_width,
            settings.receipt_copies
          )
          .catch((err) =>
            swal.toastError(`บันทึกขายสำเร็จ แต่พิมพ์ใบเสร็จอัตโนมัติไม่สำเร็จ: ${err}`)
          );
      }

      swal.toastSuccess(`บันทึกการขาย ${sale.receipt_no} เรียบร้อยแล้ว`);
      await load();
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

  const totalDiscount = itemDiscountTotal + billDiscountAmount + couponDiscount;

  return (
    <div
      className={
        fullscreen
          ? "fixed inset-0 z-[45] flex flex-col gap-2.5 bg-slate-100 p-3 overflow-hidden"
          : "flex flex-col gap-2.5 h-[calc(100vh-116px)] min-h-[580px] overflow-hidden"
      }
    >
      {/* Compact Single-Row Top Command Strip: Unified 3-Mode Scan Bar + Quick Controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-2xs shrink-0">
        {/* 3-Mode Pill Switcher */}
        <div className="inline-flex rounded-xl bg-slate-100 p-1 shrink-0">
          {(
            [
              ["product", "สินค้า", "F2", Barcode, "bg-blue-700 text-white"],
              ["member", "สมาชิก", "F4", User, "bg-indigo-700 text-white"],
              ["coupon", "คูปอง", "F7", TicketPercent, "bg-emerald-700 text-white"],
            ] as const
          ).map(([mode, lbl, k, Icon, activeCls]) => (
            <button
              key={mode}
              type="button"
              onClick={() => focusScanMode(mode)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                scanMode === mode ? `${activeCls} shadow-2xs` : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {lbl}
              <kbd className="rounded bg-black/15 px-1 text-[10px] font-mono-num">{k}</kbd>
            </button>
          ))}
        </div>

        {/* Unified High-Contrast Scan Input */}
        <form onSubmit={handleUnifiedScanSubmit} className="relative flex-1 min-w-[220px] flex items-center">
          <input
            ref={scanRef}
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            placeholder={scanMeta[scanMode].placeholder}
            className={`h-10 w-full rounded-xl border-2 px-3.5 pr-9 text-sm font-mono-num font-semibold focus:outline-none ${scanMeta[scanMode].ring}`}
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

        {/* Right Action Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setHoldOpen(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-800 hover:bg-amber-100"
          >
            <PauseCircle className="h-4 w-4" />
            พักบิล ({heldBills.length})
            <kbd className="rounded bg-amber-200/70 px-1 text-[10px] font-mono-num">F8</kbd>
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            <Keyboard className="h-4 w-4" />
            <span className="hidden sm:inline">คีย์ลัด</span>
            <kbd className="rounded bg-slate-200 px-1 text-[10px] font-mono-num">F1</kbd>
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800"
          >
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span className="hidden sm:inline">{fullscreen ? "ออกเต็มจอ" : "เต็มจอ"}</span>
            <kbd className="rounded bg-white/20 px-1 text-[10px] font-mono-num">F10</kbd>
          </button>
        </div>
      </div>

      {/* Main 60/40 Fast-Scan Cashier Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-0 flex-1 overflow-hidden">
        {/* LEFT 60% (7 cols): Full-Height Cashier Cart Table + Member / Discount / Coupon Bar */}
        <div className="lg:col-span-7 flex flex-col min-h-0 rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          {/* Cart Header */}
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-4 w-4 text-blue-700" />
              <span className="text-sm font-bold text-slate-900">รายการขายในตะกร้า</span>
              <span className="rounded-full bg-blue-100 px-2 py-0.5 font-mono-num text-xs font-bold text-blue-800">
                {cart.length} รายการ
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-[11px] font-mono-num text-slate-400">
                ↑↓ เลือกแถว • +/- ปรับจำนวน • Del ลบ
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setAppliedCoupon(null);
                  }}
                  className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-100"
                >
                  ล้างบิล
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Cashier Table */}
          <div ref={cartScrollRef} className="flex-1 overflow-y-auto">
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center text-slate-400">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-3">
                  <Barcode className="h-8 w-8" />
                </div>
                <div className="text-base font-bold text-slate-600">พร้อมสแกนบาร์โค้ดขายสินค้า</div>
                <p className="mt-1 text-xs text-slate-400">
                  ยิงบาร์โค้ดที่ช่องด้านบน (F2) หรือคลิกเลือกสินค้าด่วนจากแผงด้านขวา
                </p>
              </div>
            ) : (
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-slate-100/95 text-[11px] font-bold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="w-10 py-2.5 pl-3 text-center">#</th>
                    <th className="py-2.5 px-2 text-left">รายการสินค้า</th>
                    <th className="w-24 py-2.5 px-2 text-right">ราคา/หน่วย</th>
                    <th className="w-36 py-2.5 px-2 text-center">จำนวน</th>
                    <th className="w-28 py-2.5 px-2 text-right">รวม (บาท)</th>
                    <th className="w-10 py-2.5 pr-3 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cart.map((line, idx) => {
                    const isMeasured =
                      line.product.measure_group !== "unit" || line.product.sale_mode === "weight_kg";
                    const isFocused = idx === selectedCartIdx;
                    const lineTotal = line.qty * line.product.sale_price - calcLineDiscount(line);
                    return (
                      <tr
                        key={line.product.id}
                        onClick={() => setSelectedCartIdx(idx)}
                        className={`cursor-pointer transition ${
                          isFocused ? "bg-blue-50/80" : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="py-2.5 pl-3 text-center font-mono-num text-xs font-bold text-slate-400">
                          {cart.length - idx}
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="flex items-center gap-1.5 font-bold text-slate-900 leading-snug">
                            <span>{line.product.name}</span>
                            {idx === 0 && (
                              <span className="shrink-0 rounded bg-blue-700 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                ล่าสุด
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 font-mono-num text-[11px] text-slate-400">
                            <span>{line.product.sku}</span>
                            {isMeasured && (
                              <span className="rounded bg-blue-100 px-1.5 py-0.2 text-[10px] font-bold text-blue-700">
                                ชั่ง/ตวง ({line.product.unit_name})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-xs font-semibold text-slate-600">
                          {formatBaht(line.product.sale_price)}
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCart((p) =>
                                  p.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          qty: Math.max(
                                            0.001,
                                            Math.round(
                                              (x.qty - (isMeasured ? 0.5 : 1)) * 1000
                                            ) / 1000
                                          ),
                                        }
                                      : x
                                  )
                                );
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isMeasured) setMeasureProduct(line.product);
                              }}
                              className={`min-w-[64px] rounded-md px-1.5 py-1 text-center font-mono-num text-xs font-extrabold ${
                                isMeasured
                                  ? "bg-blue-50 text-blue-800 hover:bg-blue-100"
                                  : "text-slate-900"
                              }`}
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
                                      ? {
                                          ...x,
                                          qty:
                                            Math.round((x.qty + (isMeasured ? 0.5 : 1)) * 1000) /
                                            1000,
                                        }
                                      : x
                                  )
                                );
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-base font-extrabold text-slate-900">
                          {formatBaht(lineTotal)}
                        </td>
                        <td className="py-2.5 pr-3 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCart((p) => p.filter((_, i) => i !== idx));
                            }}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Cart Footer Controls: Member + Bill Discount + Coupon */}
          <div className="border-t border-slate-200 bg-slate-50/90 p-3 space-y-2 shrink-0">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
              <div className="md:col-span-5">
                <Autocomplete
                  size="sm"
                  options={memberOptions}
                  value={selectedMemberId}
                  onChange={(v) => setSelectedMemberId(v ? Number(v) : null)}
                  placeholder="สมาชิกร้านค้า (F4 — เว้นว่าง = ลูกค้าทั่วไป)"
                  emptyText="ไม่พบสมาชิกร้านค้า"
                />
              </div>

              <div className="md:col-span-3 flex gap-1">
                <select
                  value={billDiscountType}
                  onChange={(e) =>
                    setBillDiscountType(e.target.value as "none" | "fixed" | "percent")
                  }
                  className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold"
                >
                  <option value="none">ลดท้ายบิล (F6)</option>
                  <option value="fixed">ลด (บาท)</option>
                  <option value="percent">ลด (%)</option>
                </select>
                <input
                  ref={billDiscRef}
                  type="number"
                  min="0"
                  disabled={billDiscountType === "none"}
                  value={billDiscountValue}
                  onChange={(e) => setBillDiscountValue(e.target.value)}
                  placeholder="0"
                  className="h-9 w-16 rounded-lg border border-slate-300 bg-white px-2 text-right font-mono-num text-xs font-bold disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-4 flex gap-1">
                <div className="relative flex-1">
                  <TicketPercent className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-emerald-600" />
                  <input
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyCouponByCode(couponCode);
                      }
                    }}
                    placeholder="รหัสคูปอง (F7)"
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2 font-mono-num text-xs font-bold uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => applyCouponByCode(couponCode)}
                  className="h-9 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 shrink-0"
                >
                  ใช้
                </button>
              </div>
            </div>

            {appliedCoupon && (
              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
                <span className="font-bold">
                  ใช้คูปอง {appliedCoupon.code} สำเร็จ
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-extrabold">
                    -{formatBaht(appliedCoupon.discount)} บาท
                  </span>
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
          </div>
        </div>

        {/* RIGHT 40% (5 cols): Hero Total + Compact Quick-Pick Products + Giant Checkout */}
        <div className="lg:col-span-5 flex flex-col gap-2.5 min-h-0 overflow-hidden">
          {/* Hero Grand Total Display */}
          <div className="rounded-2xl bg-slate-900 p-4 text-white shadow-sm shrink-0 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>ยอดชำระสุทธิ</span>
              <span className="font-mono-num">
                {selectedMember ? `สมาชิก: ${selectedMember.full_name}` : "ลูกค้าทั่วไป"}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-4xl xl:text-5xl font-extrabold font-mono-num tracking-tight text-white">
                {formatBaht(grandTotal)}
              </div>
              <span className="text-sm font-semibold text-slate-300">บาท</span>
            </div>
            {totalDiscount > 0 && (
              <div className="flex items-center justify-between border-t border-white/10 pt-2 text-xs font-mono-num">
                <span className="text-slate-400">ยอดก่อนลด {formatBaht(subtotal)} บ.</span>
                <span className="font-bold text-emerald-400">
                  ส่วนลดรวม -{formatBaht(totalDiscount)} บ.
                </span>
              </div>
            )}
          </div>

          {/* Quick-Pick Product Drawer (Scrollable) */}
          <div className="flex flex-col flex-1 min-h-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs overflow-hidden gap-2">
            <div className="relative shrink-0">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                ref={searchRef}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="ค้นหาสินค้าด่วน (สินค้าไม่มีบาร์โค้ด / ชั่งน้ำหนัก)... (F3)"
                className="h-9 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-xs font-medium focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedCat("all")}
                className={`rounded-full px-3 py-1 text-[11px] font-bold whitespace-nowrap transition ${
                  selectedCat === "all"
                    ? "bg-blue-700 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                ทั้งหมด ({products.length})
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold whitespace-nowrap transition ${
                    selectedCat === c.id
                      ? "bg-blue-700 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 gap-2 overflow-y-auto pr-0.5 flex-1 content-start">
              {paginatedProducts.map((p) => {
                const isMeasured = p.measure_group !== "unit" || p.sale_mode === "weight_kg";
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addProductToCart(p)}
                    className="group rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 text-left transition hover:border-blue-500 hover:bg-white hover:shadow-xs active:scale-[0.98]"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono-num text-[10px] text-slate-400 truncate">
                        {p.sku}
                      </span>
                      {isMeasured && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-blue-100 px-1 py-0.5 text-[9px] font-bold text-blue-700 shrink-0">
                          {p.measure_group === "volume" ? (
                            <Droplets className="h-2.5 w-2.5" />
                          ) : p.measure_group === "length" ? (
                            <Ruler className="h-2.5 w-2.5" />
                          ) : (
                            <Scale className="h-2.5 w-2.5" />
                          )}
                          {p.unit_name}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs font-bold text-slate-900 line-clamp-2 min-h-[2rem] leading-tight">
                      {p.name}
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between font-mono-num">
                      <span className="text-sm font-extrabold text-blue-700">
                        ฿{formatBaht(p.sale_price)}
                      </span>
                      <span
                        className={`text-[10px] font-semibold ${
                          p.stock_qty <= 0
                            ? "text-red-600"
                            : p.stock_qty <= p.min_stock
                              ? "text-amber-600"
                              : "text-slate-400"
                        }`}
                      >
                        {isMeasured ? p.stock_qty.toFixed(1) : p.stock_qty}
                      </span>
                    </div>
                  </button>
                );
              })}
              {paginatedProducts.length === 0 && (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  ไม่พบสินค้าที่ตรงกับคำค้นหา
                </div>
              )}
            </div>

            {filteredProducts.length > 0 && (
              <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500 shrink-0">
                <span className="font-mono-num">
                  {(safeProductPage - 1) * PRODUCT_PAGE_SIZE + 1}–
                  {Math.min(safeProductPage * PRODUCT_PAGE_SIZE, filteredProducts.length)} จาก{" "}
                  {filteredProducts.length}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safeProductPage <= 1}
                    onClick={() => setProductPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="หน้าก่อนหน้า"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="min-w-[44px] text-center font-mono-num font-bold text-slate-700">
                    {safeProductPage}/{totalProductPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeProductPage >= totalProductPages}
                    onClick={() => setProductPage((p) => Math.min(totalProductPages, p + 1))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="หน้าถัดไป"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Pinned Giant Checkout Button */}
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={openCheckout}
            className="h-14 w-full shrink-0 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-blue-700 text-lg font-extrabold text-white shadow-md hover:bg-blue-800 active:scale-[0.99] disabled:opacity-45 transition"
          >
            <CreditCard className="h-5 w-5" />
            รับชำระเงิน ({formatBaht(grandTotal)} บ.)
            <kbd className="rounded-md bg-white/20 px-2 py-0.5 text-xs font-mono-num">F9</kbd>
          </button>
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

      <ShopReceiptModal
        sale={receiptSale}
        settings={settings}
        isPostCheckout
        onClose={() => {
          setReceiptSale(null);
          setTimeout(() => scanRef.current?.focus(), 40);
        }}
      />
    </div>
  );
}
