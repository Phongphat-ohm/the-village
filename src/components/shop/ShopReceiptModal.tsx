import { useCallback, useEffect, useRef } from "react";
import { CheckCircle2, CornerDownLeft, Printer, X } from "lucide-react";
import type { ShopSaleDto, ShopSettings } from "../../types/shop";
import { buildThermalReceiptText, formatBaht, paymentMethodLabel } from "../../lib/pdfShopReceipt";
import { formatThaiDate } from "../../lib/format";
import { shopApi } from "../../lib/shopApi";
import { swal } from "../../lib/swal";

interface ShopReceiptModalProps {
  sale: ShopSaleDto | null;
  settings: ShopSettings | null;
  isCopy?: boolean;
  isPostCheckout?: boolean;
  onClose: () => void;
}

export function ShopReceiptModal({
  sale,
  settings,
  isCopy = false,
  isPostCheckout = false,
  onClose,
}: ShopReceiptModalProps) {
  const openedAtRef = useRef<number>(0);

  const handlePrint = useCallback(async () => {
    if (!sale || !settings) return;
    try {
      if (settings.silent_print_enabled && settings.printer_name) {
        const text = buildThermalReceiptText(sale, settings, isCopy);
        await shopApi.printThermalReceiptSilent(
          settings.printer_name,
          text,
          settings.receipt_paper_width,
          settings.receipt_copies
        );
        swal.toastSuccess(`ส่งพิมพ์ไปยัง ${settings.printer_name} เรียบร้อยแล้ว`);
      } else {
        window.print();
      }
    } catch (e) {
      swal.alertError("พิมพ์ใบเสร็จไม่สำเร็จ", String(e));
    }
  }, [sale, settings, isCopy]);

  useEffect(() => {
    if (!sale) return;
    openedAtRef.current = Date.now();
    // Blur any previously focused button/input so Enter doesn't double-trigger a background element
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore the residual Enter keyup/keydown from submitting checkout within 150ms
      if (Date.now() - openedAtRef.current < 150) return;

      if (e.code === "Enter" || e.code === "NumpadEnter" || e.key === "Enter" || e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if ((e.code === "KeyP" && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.code === "KeyP" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        e.stopPropagation();
        void handlePrint();
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [sale, onClose, handlePrint]);

  if (!sale || !settings) return null;

  const widthClass = settings.receipt_paper_width === "58mm" ? "max-w-[240px]" : "max-w-[320px]";

  const receiptPaper = (
    <div
      className={`w-full ${widthClass} bg-white p-4 shadow-sm border border-dashed border-slate-300 text-slate-900 text-xs leading-relaxed font-mono-num print:border-0 print:shadow-none`}
    >
      <div className="text-center font-bold text-sm">{settings.shop_name}</div>
      {settings.receipt_header && (
        <div className="text-center text-[11px] text-slate-600">{settings.receipt_header}</div>
      )}
      {isCopy && (
        <div className="mt-1 text-center font-bold text-[11px] border border-slate-400 rounded py-0.5">
          สำเนาใบเสร็จรับเงิน (COPY)
        </div>
      )}
      {sale.status === "voided" && (
        <div className="mt-1 text-center font-bold text-red-700 border border-red-400 rounded py-0.5">
          ยกเลิกแล้ว (VOID)
        </div>
      )}

      <div className="my-2 border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[11px]">
        <div className="flex justify-between">
          <span>เลขที่:</span>
          <span>{sale.receipt_no}</span>
        </div>
        <div className="flex justify-between">
          <span>วันที่:</span>
          <span>{formatThaiDate(sale.sale_date)}</span>
        </div>
        <div className="flex justify-between">
          <span>พนักงาน:</span>
          <span>{sale.cashier_username}</span>
        </div>
        {sale.member_name_snapshot && (
          <div className="flex justify-between">
            <span>สมาชิก:</span>
            <span>{sale.member_name_snapshot}</span>
          </div>
        )}
      </div>

      <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1.5">
        {sale.items.map((item) => (
          <div key={item.id}>
            <div className="font-sans font-medium text-slate-900">{item.product_name_snapshot}</div>
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>
                {item.sale_mode_snapshot === "weight_kg" ? item.qty.toFixed(3) : item.qty}{" "}
                {item.unit_name_snapshot} × {formatBaht(item.unit_price)}
              </span>
              <span className="font-semibold text-slate-900">{formatBaht(item.line_total)}</span>
            </div>
            {item.discount_amount > 0 && (
              <div className="text-[10px] text-emerald-700 text-right">
                ส่วนลดรายการ -{formatBaht(item.discount_amount)}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="mt-2 space-y-1 text-[11px]">
        <div className="flex justify-between">
          <span>รวมเป็นเงิน</span>
          <span>{formatBaht(sale.subtotal)}</span>
        </div>
        {sale.item_discount_total > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>ส่วนลดรายการ</span>
            <span>-{formatBaht(sale.item_discount_total)}</span>
          </div>
        )}
        {sale.bill_discount_amount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>ส่วนลดท้ายบิล</span>
            <span>-{formatBaht(sale.bill_discount_amount)}</span>
          </div>
        )}
        {sale.coupon_discount_amount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>คูปอง {sale.coupon_code_snapshot}</span>
            <span>-{formatBaht(sale.coupon_discount_amount)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1">
          <span>ยอดสุทธิ</span>
          <span>{formatBaht(sale.total_amount)}</span>
        </div>
        <div className="flex justify-between">
          <span>ชำระโดย</span>
          <span>{paymentMethodLabel(sale.payment_method)}</span>
        </div>
        {sale.payment_method === "cash" && (
          <>
            <div className="flex justify-between">
              <span>รับเงินสด</span>
              <span>{formatBaht(sale.paid_amount)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>เงินทอน</span>
              <span>{formatBaht(sale.change_amount)}</span>
            </div>
          </>
        )}
      </div>

      {settings.receipt_footer && (
        <div className="mt-3 border-t border-dashed border-slate-300 pt-2 text-center text-[10px] text-slate-500 font-sans">
          {settings.receipt_footer}
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs">
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ${
          isPostCheckout ? "max-w-3xl" : "max-w-md"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 print:hidden">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            {isPostCheckout && <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
            <span>
              {isPostCheckout
                ? `ชำระเงินสำเร็จ • ${sale.receipt_no}`
                : `ใบเสร็จรับเงิน (${settings.receipt_paper_width}) ${isCopy ? "• สำเนา" : ""}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        {isPostCheckout ? (
          <div className="grid grid-cols-1 md:grid-cols-12 min-h-0 flex-1 overflow-y-auto">
            {/* Left: Prominent Change & Payment Summary */}
            <div className="md:col-span-6 flex flex-col justify-between gap-4 border-b md:border-b-0 md:border-r border-slate-200 bg-white p-6 print:hidden">
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  บันทึกการขายเรียบร้อยแล้ว
                </div>

                {/* Giant Hero Change Amount Box */}
                {sale.payment_method === "cash" ? (
                  <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/90 p-5 text-center shadow-xs">
                    <div className="text-sm font-bold text-emerald-800">จำนวนเงินทอน</div>
                    <div className="mt-1 font-mono-num text-5xl font-black tracking-tight text-emerald-700">
                      ฿{formatBaht(sale.change_amount)}
                    </div>
                    <div className="mt-1 text-xs font-medium text-emerald-700/80">บาท</div>
                  </div>
                ) : (
                  <div className="rounded-2xl border-2 border-blue-300 bg-blue-50/80 p-5 text-center shadow-xs">
                    <div className="text-sm font-bold text-blue-800">
                      {paymentMethodLabel(sale.payment_method)}
                    </div>
                    <div className="mt-1 font-mono-num text-4xl font-black tracking-tight text-blue-700">
                      ฿{formatBaht(sale.total_amount)}
                    </div>
                    <div className="mt-1 text-xs font-semibold text-blue-700/80">
                      ชำระครบตามยอดสุทธิแล้ว (ไม่มีเงินทอน)
                    </div>
                  </div>
                )}

                {/* Payment Breakdown */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">ยอดสุทธิ</span>
                    <span className="font-mono-num font-bold text-slate-900">
                      {formatBaht(sale.total_amount)} บาท
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">ช่องทางชำระ</span>
                    <span className="font-semibold text-slate-800">
                      {paymentMethodLabel(sale.payment_method)}
                    </span>
                  </div>
                  {sale.payment_method === "cash" && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">รับเงินสด</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatBaht(sale.paid_amount)} บาท
                      </span>
                    </div>
                  )}
                  {sale.member_name_snapshot && (
                    <div className="flex items-center justify-between border-t border-slate-200 pt-2">
                      <span className="text-slate-500">สมาชิก</span>
                      <span className="font-semibold text-indigo-700 truncate max-w-[180px]">
                        {sale.member_name_snapshot}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-base font-extrabold text-white shadow-sm hover:bg-blue-800"
                >
                  <CornerDownLeft className="h-5 w-5" />
                  เริ่มขายบิลใหม่ (กด Enter)
                </button>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-4 w-4 text-blue-700" />
                  {settings.silent_print_enabled && settings.printer_name
                    ? "พิมพ์ใบเสร็จซ้ำ (P)"
                    : "พิมพ์ใบเสร็จ (P)"}
                </button>
              </div>
            </div>

            {/* Right: Receipt Preview */}
            <div className="md:col-span-6 overflow-y-auto bg-slate-100 p-5 flex flex-col items-center justify-start">
              <div className="mb-2 text-[11px] font-bold text-slate-500 print:hidden">
                ตัวอย่างใบเสร็จ ({settings.receipt_paper_width})
              </div>
              {receiptPaper}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-y-auto bg-slate-100 p-5 flex justify-center">
              {receiptPaper}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3 print:hidden">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                ปิด (Enter)
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                <Printer className="h-4 w-4" />
                {settings.silent_print_enabled && settings.printer_name
                  ? "พิมพ์ทันที (Silent)"
                  : "พิมพ์ใบเสร็จ"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
