import { useCallback, useEffect, useState } from "react";
import { Printer, RefreshCw, Save, Store } from "lucide-react";
import type { ShopSettings } from "../../types/shop";
import { shopApi } from "../../lib/shopApi";
import { swal } from "../../lib/swal";

export function ShopSettingsPanel() {
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [printers, setPrinters] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        shopApi.getSettings(),
        shopApi.listSystemPrinters().catch(() => []),
      ]);
      setSettings(s);
      setPrinters(p);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!settings) {
    return <div className="p-6 text-sm text-slate-500">กำลังโหลดการตั้งค่าร้านค้า...</div>;
  }

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await shopApi.updateSettings({
        shop_name: settings.shop_name,
        share_price: Number(settings.share_price),
        registration_fee: Number(settings.registration_fee),
        default_credit_limit: Number(settings.default_credit_limit),
        allow_negative_stock: settings.allow_negative_stock,
        stale_stock_days: Number(settings.stale_stock_days),
        receipt_paper_width: settings.receipt_paper_width,
        auto_print_receipt: settings.auto_print_receipt,
        silent_print_enabled: settings.silent_print_enabled,
        printer_name: settings.printer_name,
        receipt_copies: Number(settings.receipt_copies),
        receipt_header: settings.receipt_header,
        receipt_footer: settings.receipt_footer,
      });
      setSettings(updated);
      swal.toastSuccess("บันทึกการตั้งค่าร้านค้าเรียบร้อยแล้ว");
    } catch (e) {
      swal.alertError("บันทึกไม่สำเร็จ", String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h3 className="font-semibold text-slate-900 flex items-center gap-2">
          <Store className="h-4 w-4 text-blue-700" />
          ตั้งค่ากองทุนร้านค้าหมู่บ้าน
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-slate-700">ชื่อร้านค้าหมู่บ้าน</label>
            <input value={settings.shop_name} onChange={(e) => setSettings({ ...settings, shop_name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ราคาต่อหุ้น (บาท)</label>
            <input type="number" min="1" value={settings.share_price} onChange={(e) => setSettings({ ...settings, share_price: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ค่าธรรมเนียมสมัครแรกเข้า (บาท)</label>
            <input type="number" min="0" value={settings.registration_fee} onChange={(e) => setSettings({ ...settings, registration_fee: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วงเงินเชื่อเริ่มต้นสมาชิก (บาท)</label>
            <input type="number" min="0" value={settings.default_credit_limit} onChange={(e) => setSettings({ ...settings, default_credit_limit: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">แจ้งเตือนสินค้าค้างนานเกิน (วัน)</label>
            <input type="number" min="1" value={settings.stale_stock_days} onChange={(e) => setSettings({ ...settings, stale_stock_days: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <label className="md:col-span-2 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={settings.allow_negative_stock} onChange={(e) => setSettings({ ...settings, allow_negative_stock: e.target.checked })} className="rounded border-slate-300" />
            อนุญาตให้ขายสินค้าได้แม้สต็อกไม่พอ (ติดลบพร้อมแจ้งเตือน) — ค่าเริ่มต้นปิดไว้เพื่อป้องกันสต็อกติดลบ
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-900 flex items-center gap-2">
            <Printer className="h-4 w-4 text-blue-700" />
            เครื่องพิมพ์ใบเสร็จความร้อน (58mm / 80mm) & Direct Silent Print
          </h3>
          <button type="button" onClick={async () => setPrinters(await shopApi.listSystemPrinters().catch(() => []))} className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
            <RefreshCw className="h-3.5 w-3.5" /> รีเฟรชรายชื่อเครื่องพิมพ์
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium text-slate-700">ขนาดกระดาษใบเสร็จ</label>
            <select value={settings.receipt_paper_width} onChange={(e) => setSettings({ ...settings, receipt_paper_width: e.target.value as "58mm" | "80mm" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="80mm">80mm (มาตรฐาน)</option>
              <option value="58mm">58mm (ม้วนเล็ก)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">จำนวนฉบับที่พิมพ์</label>
            <input type="number" min="1" max="5" value={settings.receipt_copies} onChange={(e) => setSettings({ ...settings, receipt_copies: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-slate-700">เครื่องพิมพ์ความร้อน (สำหรับ Direct Silent Print บน Windows)</label>
            <select value={settings.printer_name} onChange={(e) => setSettings({ ...settings, printer_name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="">-- ไม่ระบุ (พิมพ์ผ่าน Print Dialog) --</option>
              {printers.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={settings.auto_print_receipt} onChange={(e) => setSettings({ ...settings, auto_print_receipt: e.target.checked })} className="rounded border-slate-300" />
            พิมพ์ใบเสร็จอัตโนมัติทันทีหลังชำระเงิน
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={settings.silent_print_enabled} onChange={(e) => setSettings({ ...settings, silent_print_enabled: e.target.checked })} className="rounded border-slate-300" />
            เปิดใช้ Direct Silent Print (ไม่เด้ง Print Dialog)
          </label>
          <div>
            <label className="text-xs font-medium text-slate-700">ข้อความหัวใบเสร็จ</label>
            <input value={settings.receipt_header} onChange={(e) => setSettings({ ...settings, receipt_header: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ข้อความท้ายใบเสร็จ</label>
            <input value={settings.receipt_footer} onChange={(e) => setSettings({ ...settings, receipt_footer: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="button" disabled={saving} onClick={handleSave} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60">
            <Save className="h-4 w-4" />
            {saving ? "กำลังบันทึก..." : "บันทึกการตั้งค่าร้านค้า"}
          </button>
        </div>
      </div>
    </div>
  );
}
