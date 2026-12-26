import { useCallback, useEffect, useState } from "react";
import { Edit3, Plus, Power, TicketPercent } from "lucide-react";
import type { ShopCouponDto } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";
import { ThaiDateInput } from "../components/ThaiDateInput";

export default function ShopCouponsPage() {
  const [coupons, setCoupons] = useState<ShopCouponDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    id: null as number | null,
    code: "",
    name: "",
    discount_type: "fixed" as "fixed" | "percent",
    discount_value: "10",
    max_discount_amount: "",
    min_purchase: "0",
    start_date: "",
    end_date: "",
    max_uses: "",
    max_uses_per_member: "",
    stackable: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCoupons(await shopApi.listCoupons());
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async () => {
    if (!form.code.trim() || !form.name.trim()) return swal.alertError("ข้อมูลไม่ครบ", "กรุณากรอกรหัสและชื่อคูปอง");
    setSaving(true);
    try {
      await shopApi.saveCoupon({
        id: form.id,
        code: form.code,
        name: form.name,
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value) || 0,
        max_discount_amount: form.max_discount_amount ? Number(form.max_discount_amount) : null,
        min_purchase: Number(form.min_purchase) || 0,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
        max_uses: form.max_uses ? Number(form.max_uses) : null,
        max_uses_per_member: form.max_uses_per_member ? Number(form.max_uses_per_member) : null,
        stackable: form.stackable,
      });
      swal.toastSuccess("บันทึกคูปองเรียบร้อยแล้ว");
      setModalOpen(false);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <TicketPercent className="h-5 w-5 text-blue-700" />
            คูปองส่วนลดร้านค้า
          </h1>
          <p className="text-sm text-slate-500">กำหนดรหัสส่วนลดบาท/% ขั้นต่ำ วันหมดอายุ และจำนวนสิทธิ์ต่อคน</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm({ id: null, code: "", name: "", discount_type: "fixed", discount_value: "10", max_discount_amount: "", min_purchase: "0", start_date: "", end_date: "", max_uses: "", max_uses_per_member: "", stackable: false });
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
        >
          <Plus className="h-4 w-4" /> สร้างคูปองใหม่
        </button>
      </div>

      <DataTable<ShopCouponDto>
        data={coupons}
        loading={loading}
        rowKey={(r) => String(r.id)}
        emptyText="ยังไม่มีคูปองส่วนลด"
        columns={[
          { key: "code", header: "รหัสคูปอง", searchValue: (r) => r.code, render: (r) => <span className="font-mono-num font-bold text-blue-700">{r.code}</span> },
          { key: "name", header: "ชื่อแคมเปญ", searchValue: (r) => r.name, render: (r) => r.name },
          { key: "disc", header: "ส่วนลด", render: (r) => (
            <span className="font-mono-num font-semibold text-emerald-700">
              {r.discount_type === "fixed" ? `${formatBaht(r.discount_value)} บ.` : `${r.discount_value}%`}
            </span>
          )},
          { key: "min", header: "ขั้นต่ำ", render: (r) => <span className="font-mono-num">{formatBaht(r.min_purchase)}</span> },
          { key: "date", header: "ช่วงใช้งาน", render: (r) => <span className="font-mono-num text-xs">{r.start_date ? formatThaiDate(r.start_date) : "-"} – {r.end_date ? formatThaiDate(r.end_date) : "ไม่จำกัด"}</span> },
          { key: "used", header: "ใช้แล้ว", render: (r) => <span className="font-mono-num">{r.used_count} / {r.max_uses ?? "∞"}</span> },
          { key: "status", header: "สถานะ", render: (r) => (
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
              {r.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
            </span>
          )},
          { key: "actions", header: "จัดการ", render: (r) => (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => {
                setForm({
                  id: r.id, code: r.code, name: r.name, discount_type: r.discount_type,
                  discount_value: String(r.discount_value), max_discount_amount: r.max_discount_amount ? String(r.max_discount_amount) : "",
                  min_purchase: String(r.min_purchase), start_date: r.start_date ?? "", end_date: r.end_date ?? "",
                  max_uses: r.max_uses ? String(r.max_uses) : "", max_uses_per_member: r.max_uses_per_member ? String(r.max_uses_per_member) : "",
                  stackable: r.stackable,
                });
                setModalOpen(true);
              }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Edit3 className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={async () => { await shopApi.toggleCouponActive(r.id); load(); }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Power className="h-3.5 w-3.5" /></button>
            </div>
          )},
        ]}
      />

      <Modal open={modalOpen} title={form.id ? "แก้ไขคูปองส่วนลด" : "สร้างคูปองส่วนลดใหม่"} onClose={() => setModalOpen(false)} onSubmit={handleSave} footer={<ShopModalFooter onClose={() => setModalOpen(false)} onSubmit={handleSave} saving={saving} />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-700">รหัสคูปอง *</label>
            <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="WELCOME20" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ชื่อคูปอง *</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ประเภทส่วนลด</label>
            <select value={form.discount_type} onChange={(e) => setForm({ ...form, discount_type: e.target.value as "fixed" | "percent" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="fixed">ลดเป็นบาท</option>
              <option value="percent">ลดเป็นเปอร์เซ็นต์ (%)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">มูลค่าส่วนลด *</label>
            <input type="number" step="0.01" min="0.01" value={form.discount_value} onChange={(e) => setForm({ ...form, discount_value: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ยอดซื้อขั้นต่ำ (บาท)</label>
            <input type="number" step="0.01" min="0" value={form.min_purchase} onChange={(e) => setForm({ ...form, min_purchase: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ลดสูงสุด (สำหรับ %)</label>
            <input type="number" step="0.01" min="0" value={form.max_discount_amount} onChange={(e) => setForm({ ...form, max_discount_amount: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วันที่เริ่มใช้</label>
            <ThaiDateInput value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วันหมดอายุ</label>
            <ThaiDateInput value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">จำนวนสิทธิ์ทั้งหมด</label>
            <input type="number" min="1" value={form.max_uses} onChange={(e) => setForm({ ...form, max_uses: e.target.value })} placeholder="ไม่จำกัด" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">สิทธิ์ต่อสมาชิก (ครั้ง)</label>
            <input type="number" min="1" value={form.max_uses_per_member} onChange={(e) => setForm({ ...form, max_uses_per_member: e.target.value })} placeholder="ไม่จำกัด" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700 pt-1">
            <input type="checkbox" checked={form.stackable} onChange={(e) => setForm({ ...form, stackable: e.target.checked })} className="rounded border-slate-300" />
            อนุญาตให้ใช้ร่วมกับส่วนลดรายสินค้า / ส่วนลดท้ายบิลได้
          </label>
        </div>
      </Modal>
    </div>
  );
}
