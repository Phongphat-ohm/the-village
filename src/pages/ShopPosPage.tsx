import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Barcode, CreditCard, Minus, Plus, Scale, ShoppingCart, TicketPercent, Trash2, User } from "lucide-react";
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
import { ShopWeightModal } from "../components/shop/ShopWeightModal";
import { ShopReceiptModal } from "../components/shop/ShopReceiptModal";

interface CartLine {
  product: ShopProductDto;
  qty: number;
  discount_type: "none" | "fixed" | "percent";
  discount_value: number;
}

function playBeep(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 880 : 240;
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

  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [searchText, setSearchText] = useState("");
  const barcodeRef = useRef<HTMLInputElement>(null);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [billDiscountType, setBillDiscountType] = useState<"none" | "fixed" | "percent">("none");
  const [billDiscountValue, setBillDiscountValue] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number } | null>(null);

  const [weightProduct, setWeightProduct] = useState<ShopProductDto | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "transfer" | "credit">("cash");
  const [paidAmount, setPaidAmount] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const [saving, setSaving] = useState(false);

  const [receiptSale, setReceiptSale] = useState<ShopSaleDto | null>(null);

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
  }, [load]);

  const addProductToCart = (product: ShopProductDto, customQty?: number) => {
    if (product.sale_mode === "weight_kg" && customQty === undefined) {
      setWeightProduct(product);
      return;
    }
    const qty = customQty ?? 1;
    setCart((prev) => {
      const idx = prev.findIndex((x) => x.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: Math.round((next[idx].qty + qty) * 1000) / 1000 };
        return next;
      }
      return [...prev, { product, qty, discount_type: "none", discount_value: 0 }];
    });
  };

  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    try {
      const found = await shopApi.lookupProductByBarcode(code);
      if (found) {
        playBeep(true);
        addProductToCart(found);
      } else {
        playBeep(false);
        swal.alertError("ไม่พบสินค้า", `ไม่พบสินค้ารหัส/บาร์โค้ด "${code}"`);
      }
    } catch (err) {
      playBeep(false);
      swal.alertError("เกิดข้อผิดพลาด", String(err));
    } finally {
      setBarcodeInput("");
      barcodeRef.current?.focus();
    }
  };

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
    billDiscountType === "fixed" ? Math.min(afterItem, bVal) : billDiscountType === "percent" ? Math.min(afterItem, afterItem * (bVal / 100)) : 0;
  const afterBill = Math.max(0, afterItem - billDiscountAmount);
  const couponDiscount = appliedCoupon?.discount ?? 0;
  const grandTotal = Math.max(0, Math.round((afterBill - couponDiscount) * 100) / 100);

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    try {
      const hasOther = itemDiscountTotal > 0 || billDiscountAmount > 0;
      const res = await shopApi.validateCoupon(couponCode.trim(), afterBill, selectedMemberId, hasOther);
      setAppliedCoupon({ code: res.coupon.code, discount: res.discount_amount });
      swal.toastSuccess(`ใช้คูปอง ${res.coupon.code} ลด ${formatBaht(res.discount_amount)} บาท`);
    } catch (e) {
      setAppliedCoupon(null);
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  };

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
        await shopApi.printThermalReceiptSilent(
          settings.printer_name,
          text,
          settings.receipt_paper_width,
          settings.receipt_copies
        ).catch((err) => swal.alertError("พิมพ์ใบเสร็จไม่สำเร็จ", `บันทึกขายสำเร็จ แต่พิมพ์ใบเสร็จไม่สำเร็จ: ${err}`));
      } else {
        setReceiptSale(sale);
      }

      swal.toastSuccess(`บันทึกการขาย ${sale.receipt_no} เรียบร้อยแล้ว`);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Scanner + Product Grid */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <form onSubmit={handleBarcodeSubmit} className="relative">
              <Barcode className="absolute left-3 top-2.5 h-4 w-4 text-blue-700" />
              <input
                ref={barcodeRef}
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="สแกนบาร์โค้ด USB หรือรหัสสินค้าแล้ว Enter..."
                className="w-full rounded-lg border border-blue-300 bg-blue-50/40 pl-9 pr-3 py-2 text-sm font-mono-num focus:border-blue-600 focus:outline-none"
              />
            </form>
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="ค้นหาชื่อสินค้า..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCat("all")}
              className={`rounded-full px-3 py-1 text-xs font-medium ${selectedCat === "all" ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
            >
              ทั้งหมด ({products.length})
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCat(c.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${selectedCat === c.id ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {filteredProducts.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => addProductToCart(p)}
              className="group rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-blue-400 hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-1">
                <span className="text-[11px] font-mono-num text-slate-400">{p.sku}</span>
                {p.sale_mode === "weight_kg" && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                    <Scale className="h-3 w-3" /> กก.
                  </span>
                )}
              </div>
              <div className="mt-1 font-semibold text-sm text-slate-900 line-clamp-2 min-h-[2.5rem]">{p.name}</div>
              <div className="mt-2 flex items-end justify-between font-mono-num">
                <span className="text-base font-bold text-blue-700">{formatBaht(p.sale_price)}</span>
                <span className={`text-[11px] ${p.stock_qty <= 0 ? "text-red-600 font-semibold" : "text-slate-500"}`}>
                  เหลือ {p.sale_mode === "weight_kg" ? p.stock_qty.toFixed(2) : p.stock_qty}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Right: Cart & Totals */}
      <div className="lg:col-span-5 xl:col-span-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 sticky top-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <ShoppingCart className="h-4 w-4 text-blue-700" />
              ตะกร้าสินค้า ({cart.length})
            </h2>
            {cart.length > 0 && (
              <button type="button" onClick={() => { setCart([]); setAppliedCoupon(null); }} className="text-xs text-red-600 hover:underline">
                ล้างตะกร้า
              </button>
            )}
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
              <User className="h-3.5 w-3.5" /> สมาชิกร้านค้า (สะสมยอดซื้อปันผล/เงินเชื่อ)
            </label>
            <div className="mt-1">
              <Autocomplete
                size="sm"
                options={memberOptions}
                value={selectedMemberId}
                onChange={(v) => setSelectedMemberId(v ? Number(v) : null)}
                placeholder="ค้นหาชื่อ / รหัสสมาชิก / บ้านเลขที่ (เว้นว่าง = ลูกค้าทั่วไป)"
                emptyText="ไม่พบสมาชิกร้านค้า"
              />
            </div>
          </div>

          <div className="max-h-[280px] overflow-y-auto space-y-2 pr-1">
            {cart.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">สแกนบาร์โค้ดหรือคลิกสินค้าเพื่อเพิ่มลงตะกร้า</div>
            ) : (
              cart.map((line, idx) => (
                <div key={line.product.id} className="rounded-lg border border-slate-200 p-2.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-medium text-slate-900">{line.product.name}</div>
                    <button type="button" onClick={() => setCart((p) => p.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setCart((p) => p.map((x, i) => i === idx ? { ...x, qty: Math.max(0.001, Math.round((x.qty - (line.product.sale_mode === "weight_kg" ? 0.5 : 1)) * 1000) / 1000) } : x))} className="rounded border border-slate-300 p-1"><Minus className="h-3 w-3" /></button>
                      <span className="w-16 text-center text-xs font-mono-num font-bold">
                        {line.product.sale_mode === "weight_kg" ? line.qty.toFixed(3) : line.qty} {line.product.unit_name}
                      </span>
                      <button type="button" onClick={() => setCart((p) => p.map((x, i) => i === idx ? { ...x, qty: Math.round((x.qty + (line.product.sale_mode === "weight_kg" ? 0.5 : 1)) * 1000) / 1000 } : x))} className="rounded border border-slate-300 p-1"><Plus className="h-3 w-3" /></button>
                    </div>
                    <div className="font-mono-num text-sm font-bold text-slate-900">
                      {formatBaht(line.qty * line.product.sale_price - calcLineDiscount(line))}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="border-t border-slate-200 pt-2.5 space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <select value={billDiscountType} onChange={(e) => setBillDiscountType(e.target.value as "none" | "fixed" | "percent")} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                <option value="none">ไม่มีส่วนลดท้ายบิล</option>
                <option value="fixed">ลดท้ายบิล (บาท)</option>
                <option value="percent">ลดท้ายบิล (%)</option>
              </select>
              <input
                type="number"
                min="0"
                disabled={billDiscountType === "none"}
                value={billDiscountValue}
                onChange={(e) => setBillDiscountValue(e.target.value)}
                placeholder="มูลค่าส่วนลด"
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono-num disabled:bg-slate-100"
              />
            </div>

            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <TicketPercent className="absolute left-2.5 top-2 h-3.5 w-3.5 text-emerald-600" />
                <input
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder="กรอกรหัสคูปอง..."
                  className="w-full rounded-lg border border-slate-300 pl-8 pr-2 py-1.5 text-xs font-mono-num uppercase"
                />
              </div>
              <button type="button" onClick={handleApplyCoupon} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">
                ใช้คูปอง
              </button>
            </div>
            {appliedCoupon && (
              <div className="flex items-center justify-between text-xs text-emerald-700 bg-emerald-50 rounded px-2 py-1">
                <span>คูปอง {appliedCoupon.code}</span>
                <span className="font-mono-num font-bold">-{formatBaht(appliedCoupon.discount)} บ.</span>
              </div>
            )}

            <div className="space-y-1 border-t border-slate-200 pt-2 font-mono-num">
              <div className="flex justify-between text-xs text-slate-500"><span>รวมสินค้า</span><span>{formatBaht(subtotal)}</span></div>
              {(itemDiscountTotal + billDiscountAmount + couponDiscount) > 0 && (
                <div className="flex justify-between text-xs text-emerald-700"><span>ส่วนลดรวม</span><span>-{formatBaht(itemDiscountTotal + billDiscountAmount + couponDiscount)}</span></div>
              )}
              <div className="flex justify-between text-xl font-bold text-slate-900">
                <span>ยอดสุทธิ</span>
                <span className="text-blue-700">{formatBaht(grandTotal)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => {
                setPaymentMethod("cash");
                setPaidAmount(String(grandTotal));
                setCheckoutOpen(true);
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 py-3 text-base font-bold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <CreditCard className="h-5 w-5" />
              รับชำระเงิน ({formatBaht(grandTotal)} บ.)
            </button>
          </div>
        </div>
      </div>

      <ShopWeightModal
        product={weightProduct}
        onClose={() => setWeightProduct(null)}
        onConfirm={(w) => {
          if (weightProduct) addProductToCart(weightProduct, w);
          setWeightProduct(null);
        }}
      />

      <Modal open={checkoutOpen} title="รับชำระเงิน (POS Checkout)" onClose={() => setCheckoutOpen(false)} onSubmit={handleCheckout} footer={<ShopModalFooter onClose={() => setCheckoutOpen(false)} onSubmit={handleCheckout} saving={saving} submitLabel="ยืนยันชำระเงิน" />}>
        <div className="space-y-4">
          <div className="rounded-xl bg-blue-50 p-4 text-center">
            <div className="text-xs text-blue-700">ยอดชำระสุทธิ</div>
            <div className="text-3xl font-bold font-mono-num text-blue-800">{formatBaht(grandTotal)} บาท</div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {([["cash", "เงินสด"], ["transfer", "โอน/พร้อมเพย์"], ["credit", "เงินเชื่อสมาชิก"]] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setPaymentMethod(m)}
                className={`rounded-lg border py-2.5 text-sm font-medium ${paymentMethod === m ? "border-blue-700 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {paymentMethod === "cash" && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-700">รับเงินสด (บาท)</label>
              <input type="number" step="0.01" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-lg font-bold font-mono-num text-right" />
              <div className="flex flex-wrap gap-1.5">
                {[grandTotal, 100, 500, 1000].map((v) => (
                  <button key={v} type="button" onClick={() => setPaidAmount(String(v))} className="rounded bg-slate-100 px-2.5 py-1 text-xs font-mono-num hover:bg-slate-200">
                    {v === grandTotal ? "พอดี" : v}
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-sm font-mono-num pt-1">
                <span>เงินทอน:</span>
                <span className="font-bold text-emerald-700">{formatBaht(Math.max(0, (Number(paidAmount) || 0) - grandTotal))} บาท</span>
              </div>
            </div>
          )}

          {paymentMethod === "transfer" && (
            <div>
              <label className="text-xs font-medium text-slate-700">เลขอ้างอิงสลิป / หมายเหตุการโอน</label>
              <input value={transferRef} onChange={(e) => setTransferRef(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          )}

          {paymentMethod === "credit" && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              {selectedMember ? (
                <>สมาชิก: <b>{selectedMember.full_name}</b> • คงค้างปัจจุบัน <span className="font-mono-num font-bold">{formatBaht(selectedMember.credit_balance)}</span> / วงเงิน <span className="font-mono-num font-bold">{formatBaht(selectedMember.credit_limit)}</span> บาท</>
              ) : (
                "กรุณาเลือกสมาชิกร้านค้าด้านขวาหน้า POS ก่อนบันทึกขายเงินเชื่อ"
              )}
            </div>
          )}
        </div>
      </Modal>

      <ShopReceiptModal sale={receiptSale} settings={settings} onClose={() => setReceiptSale(null)} />
    </div>
  );
}
