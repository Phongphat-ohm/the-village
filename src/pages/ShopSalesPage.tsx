import { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, Printer, ReceiptText, RotateCcw, Undo2 } from "lucide-react";
import type { ShopCreditPaymentDto, ShopSaleDto, ShopSaleReturnDto, ShopSettings } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { formatBaht, paymentMethodLabel } from "../lib/pdfShopReceipt";
import { exportShopSalesExcel } from "../lib/exportShopExcel";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";
import { ShopReceiptModal } from "../components/shop/ShopReceiptModal";

type SubTab = "sales" | "returns" | "credits";

export default function ShopSalesPage() {
  const [tab, setTab] = useState<SubTab>("sales");
  const [sales, setSales] = useState<ShopSaleDto[]>(
    () => getShopCache<ShopSaleDto[]>("sales") ?? []
  );
  const [returns, setReturns] = useState<ShopSaleReturnDto[]>(
    () => getShopCache<ShopSaleReturnDto[]>("sale_returns") ?? []
  );
  const [credits, setCredits] = useState<ShopCreditPaymentDto[]>(
    () => getShopCache<ShopCreditPaymentDto[]>("credit_payments") ?? []
  );
  const [returnsLoaded, setReturnsLoaded] = useState(
    () => getShopCache<ShopSaleReturnDto[]>("sale_returns") !== null
  );
  const [creditsLoaded, setCreditsLoaded] = useState(
    () => getShopCache<ShopCreditPaymentDto[]>("credit_payments") !== null
  );
  const [settings, setSettings] = useState<ShopSettings | null>(
    () => getShopCache<ShopSettings>("settings")
  );
  const [loading, setLoading] = useState(
    () => getShopCache<ShopSaleDto[]>("sales") === null
  );
  const [saving, setSaving] = useState(false);

  const [receiptSale, setReceiptSale] = useState<ShopSaleDto | null>(null);
  const [returnSale, setReturnSale] = useState<ShopSaleDto | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [returnMethod, setReturnMethod] = useState<"cash" | "transfer" | "credit_deduct">("cash");
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    if (getShopCache<ShopSaleDto[]>("sales") === null) setLoading(true);
    try {
      const [s, st] = await Promise.all([
        shopApi.listSales(),
        shopApi.getSettings(),
      ]);
      setSales(s);
      setSettings(st);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (tab === "returns" && !returnsLoaded) {
      shopApi.listSaleReturns().then((r) => {
        setReturns(r);
        setReturnsLoaded(true);
      }).catch(() => {});
    } else if (tab === "credits" && !creditsLoaded) {
      shopApi.listCreditPayments().then((c) => {
        setCredits(c);
        setCreditsLoaded(true);
      }).catch(() => {});
    }
  }, [tab, returnsLoaded, creditsLoaded]);

  const handleVoid = async (sale: ShopSaleDto) => {
    const reason = await swal.promptReason(`ยกเลิกบิลขาย ${sale.receipt_no}`);
    if (!reason) return;
    try {
      await shopApi.voidSale(sale.id, reason);
      swal.toastSuccess(`ยกเลิกบิล ${sale.receipt_no} และคืนสต็อกเรียบร้อยแล้ว`);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  };

  const openReturn = (sale: ShopSaleDto) => {
    setReturnSale(sale);
    setReturnReason("");
    setReturnMethod(sale.payment_method === "credit" ? "credit_deduct" : "cash");
    setReturnQtyMap({});
  };

  const handleSubmitReturn = async () => {
    if (!returnSale) return;
    const items = Object.entries(returnQtyMap)
      .map(([id, qty]) => ({ sale_item_id: Number(id), qty: Number(qty) || 0 }))
      .filter((x) => x.qty > 0);
    if (items.length === 0) return swal.alertError("ข้อมูลไม่ครบ", "กรุณาระบุจำนวนสินค้าที่ต้องการคืนอย่างน้อย 1 รายการ");
    setSaving(true);
    try {
      await shopApi.createSaleReturn({
        sale_id: returnSale.id,
        reason: returnReason,
        refund_method: returnMethod,
        items,
      });
      swal.toastSuccess("บันทึกการคืนสินค้าเรียบร้อยแล้ว");
      setReturnSale(null);
      setReturnsLoaded(false);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ReceiptText className="h-5 w-5 text-blue-700" />
            ประวัติการขาย คืนสินค้า และรับชำระเงินเชื่อ
          </h1>
          <p className="text-sm text-slate-500">พิมพ์ใบเสร็จซ้ำ (สำเนา), ยกเลิกทั้งบิล (Void) และคืนสินค้าบางรายการ</p>
        </div>
        <button
          type="button"
          onClick={() => exportShopSalesExcel(sales)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
          ส่งออก Excel
        </button>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {([
          ["sales", `ประวัติการขาย (${sales.length})`],
          ["returns", `ใบคืนสินค้า (${returns.length})`],
          ["credits", `รับชำระหนี้เงินเชื่อ (${credits.length})`],
        ] as Array<[SubTab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${tab === id ? "border-blue-700 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "sales" && (
        <DataTable<ShopSaleDto>
          data={sales}
          loading={loading}
          rowKey={(r) => String(r.id)}
          searchPlaceholder="ค้นหาเลขที่ใบเสร็จ, ชื่อสมาชิก, พนักงาน..."
          emptyText="ยังไม่มีประวัติการขาย"
          columns={[
            { key: "no", header: "เลขที่ใบเสร็จ", sortValue: (r) => r.receipt_no, searchValue: (r) => r.receipt_no, render: (r) => <span className="font-mono-num font-bold text-blue-700">{r.receipt_no}</span> },
            { key: "date", header: "วันที่", sortValue: (r) => r.sale_date, render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.sale_date)}</span> },
            { key: "member", header: "ลูกค้า", searchValue: (r) => `${r.member_name_snapshot ?? ""} ${r.cashier_username}`, render: (r) => r.member_name_snapshot ?? <span className="text-slate-400">ลูกค้าทั่วไป</span> },
            { key: "total", header: "ยอดสุทธิ", sortValue: (r) => r.total_amount, render: (r) => (
              <div className="font-mono-num text-right">
                <div className="font-bold text-slate-900">{formatBaht(r.total_amount)}</div>
                {r.returned_amount > 0 && <div className="text-[11px] text-amber-700">คืน {formatBaht(r.returned_amount)}</div>}
              </div>
            )},
            { key: "pay", header: "ชำระเงิน", render: (r) => <span className="text-xs">{paymentMethodLabel(r.payment_method)}</span> },
            { key: "status", header: "สถานะ", render: (r) => (
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.status === "completed" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                {r.status === "completed" ? "สำเร็จ" : "ยกเลิกแล้ว"}
              </span>
            )},
            { key: "actions", header: "จัดการ", render: (r) => (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setReceiptSale(r)} className="rounded p-1.5 text-blue-700 hover:bg-blue-50" title="พิมพ์สำเนาใบเสร็จ"><Printer className="h-3.5 w-3.5" /></button>
                {r.status === "completed" && (
                  <>
                    <button type="button" onClick={() => openReturn(r)} className="rounded p-1.5 text-amber-700 hover:bg-amber-50" title="คืนสินค้าบางรายการ"><Undo2 className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => handleVoid(r)} className="rounded p-1.5 text-red-600 hover:bg-red-50" title="ยกเลิกทั้งบิล (Void)"><RotateCcw className="h-3.5 w-3.5" /></button>
                  </>
                )}
              </div>
            )},
          ]}
        />
      )}

      {tab === "returns" && (
        <DataTable<ShopSaleReturnDto>
          data={returns}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีรายการคืนสินค้า"
          columns={[
            { key: "no", header: "เลขที่ใบคืน", searchValue: (r) => `${r.return_no} ${r.receipt_no_snapshot} ${r.reason}`, render: (r) => <span className="font-mono-num font-bold text-amber-700">{r.return_no}</span> },
            { key: "ref", header: "อ้างอิงบิลขาย", render: (r) => <span className="font-mono-num">{r.receipt_no_snapshot}</span> },
            { key: "date", header: "วันที่", render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.return_date)}</span> },
            { key: "amt", header: "ยอดคืน", render: (r) => <span className="font-mono-num font-bold">{formatBaht(r.total_refund_amount)}</span> },
            { key: "reason", header: "เหตุผล", render: (r) => r.reason },
            { key: "by", header: "ผู้บันทึก", render: (r) => r.recorded_by },
          ]}
        />
      )}

      {tab === "credits" && (
        <DataTable<ShopCreditPaymentDto>
          data={credits}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีรายการรับชำระหนี้เงินเชื่อ"
          columns={[
            { key: "no", header: "เลขที่ใบรับชำระ", searchValue: (r) => `${r.payment_no} ${r.member_name_snapshot}`, render: (r) => <span className="font-mono-num font-bold text-emerald-700">{r.payment_no}</span> },
            { key: "member", header: "สมาชิก", render: (r) => r.member_name_snapshot },
            { key: "date", header: "วันที่", render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.payment_date)}</span> },
            { key: "amt", header: "ยอดชำระ", render: (r) => <span className="font-mono-num font-bold text-emerald-700">{formatBaht(r.amount)}</span> },
            { key: "bal", header: "คงค้างหลังชำระ", render: (r) => <span className="font-mono-num">{formatBaht(r.balance_after)}</span> },
            { key: "by", header: "ผู้รับเงิน", render: (r) => r.recorded_by },
          ]}
        />
      )}

      <ShopReceiptModal sale={receiptSale} settings={settings} isCopy onClose={() => setReceiptSale(null)} />

      <Modal open={!!returnSale} title={`คืนสินค้าบางรายการ — ${returnSale?.receipt_no ?? ""}`} onClose={() => setReturnSale(null)} onSubmit={handleSubmitReturn} footer={<ShopModalFooter onClose={() => setReturnSale(null)} onSubmit={handleSubmitReturn} saving={saving} submitLabel="บันทึกใบคืนสินค้า" />}>
        <div className="space-y-3">
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {returnSale?.items.map((it) => {
              const rem = Math.max(0, Math.round((it.qty - it.returned_qty) * 1000) / 1000);
              return (
                <div key={it.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2.5 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">{it.product_name_snapshot}</div>
                    <div className="text-xs text-slate-500 font-mono-num">คืนได้สูงสุด {rem} {it.unit_name_snapshot}</div>
                  </div>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    max={rem}
                    value={returnQtyMap[it.id] ?? ""}
                    onChange={(e) => setReturnQtyMap({ ...returnQtyMap, [it.id]: e.target.value })}
                    placeholder="0"
                    className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right font-mono-num"
                  />
                </div>
              );
            })}
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วิธีคืนเงิน</label>
            <select value={returnMethod} onChange={(e) => setReturnMethod(e.target.value as typeof returnMethod)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="cash">คืนเงินสด</option>
              <option value="transfer">โอนคืน</option>
              {returnSale?.member_id && <option value="credit_deduct">หักยอดหนี้เงินเชื่อสมาชิก</option>}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">เหตุผลการคืนสินค้า *</label>
            <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
