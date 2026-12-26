import { useMemo, useState } from "react";
import { Layers, Sparkles } from "lucide-react";
import type { GenerateCouponBatchResult } from "../../../types/shop";
import { shopApi } from "../../../lib/shopApi";
import { swal } from "../../../lib/swal";
import { Modal } from "../../Modal";
import { ThaiDateInput } from "../../ThaiDateInput";
import { ShopModalFooter } from "../ShopModalFooter";

interface CouponBatchModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (res: GenerateCouponBatchResult) => void;
}

type CodePattern = "sequential" | "random_alnum" | "grouped" | "numeric_random";

export function CouponBatchModal({ open, onClose, onCreated }: CouponBatchModalProps) {
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    batch_name: "",
    prefix: "SALE",
    code_pattern: "random_alnum" as CodePattern,
    count: "20",
    seq_start: "1",
    discount_type: "fixed" as "fixed" | "percent",
    discount_value: "20",
    max_discount_amount: "",
    min_purchase: "100",
    start_date: "",
    end_date: "",
    max_uses_per_coupon: "1",
    max_uses_per_member: "1",
    stackable: false,
  });

  const sampleCodes = useMemo(() => {
    const cleanPfx = form.prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "")
      .replace(/^-+|-+$/g, "");
    const withPfx = (body: string) => (cleanPfx ? `${cleanPfx}-${body}` : body);
    const start = Math.max(1, Number(form.seq_start) || 1);
    const cnt = Math.max(1, Number(form.count) || 1);
    const pad = Math.max(3, String(start + cnt).length);

    if (form.code_pattern === "sequential") {
      return [0, 1, 2].map((i) => withPfx(String(start + i).padStart(pad, "0")));
    }
    if (form.code_pattern === "grouped") {
      return [withPfx("7K9A-4M2P"), withPfx("3X8H-9N5C"), withPfx("6R2W-8B4T")];
    }
    if (form.code_pattern === "numeric_random") {
      return [withPfx("48291053"), withPfx("73916284"), withPfx("19504827")];
    }
    return [withPfx("7K9M2X"), withPfx("4H8P3N"), withPfx("9C5R7W")];
  }, [form.code_pattern, form.count, form.prefix, form.seq_start]);

  const handleSubmit = async () => {
    if (!form.batch_name.trim()) {
      return swal.alertError("ข้อมูลไม่ครบ", "กรุณาระบุชื่อชุดแคมเปญคูปอง");
    }
    const count = Number(form.count) || 0;
    if (count < 1 || count > 500) {
      return swal.alertError("จำนวนไม่ถูกต้อง", "ระบุจำนวนคูปองได้ตั้งแต่ 1 ถึง 500 ใบต่อครั้ง");
    }
    if (form.code_pattern === "sequential" && !form.prefix.trim()) {
      return swal.alertError("ต้องระบุ Prefix", "โหมดรันเลขลำดับต้องระบุ Prefix (เช่น VIP หรือ SALE)");
    }

    setSaving(true);
    try {
      const res = await shopApi.generateCouponBatch({
        batch_name: form.batch_name,
        prefix: form.prefix,
        code_pattern: form.code_pattern,
        count,
        seq_start: Number(form.seq_start) || 1,
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value) || 0,
        max_discount_amount: form.max_discount_amount ? Number(form.max_discount_amount) : null,
        min_purchase: Number(form.min_purchase) || 0,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
        max_uses_per_coupon: form.max_uses_per_coupon ? Number(form.max_uses_per_coupon) : 1,
        max_uses_per_member: form.max_uses_per_member ? Number(form.max_uses_per_member) : null,
        stackable: form.stackable,
      });
      swal.toastSuccess(`สร้างคูปองชุด "${res.batch.batch_name}" จำนวน ${res.coupons.length} ใบเรียบร้อย`);
      onCreated(res);
    } catch (e) {
      swal.alertError("สร้างชุดคูปองไม่สำเร็จ", String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      onSubmit={handleSubmit}
      title="สร้างชุดคูปองส่วนลดหลายใบอัตโนมัติ (Batch Generator)"
      maxWidth="2xl"
      footer={
        <ShopModalFooter
          onClose={onClose}
          onSubmit={handleSubmit}
          saving={saving}
          submitLabel={`สร้างคูปอง ${Number(form.count) || 0} ใบ`}
        />
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-1.5">
          <div className="text-xs font-semibold text-blue-900 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-blue-700" />
            ตัวอย่างรหัสที่จะถูกสร้าง (ไม่ซ้ำกันทุกใบ พร้อมพิมพ์บาร์โค้ดทันที)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sampleCodes.map((c) => (
              <span
                key={c}
                className="rounded-md border border-blue-300 bg-white px-2.5 py-1 font-mono-num text-xs font-bold text-blue-800"
              >
                {c}
              </span>
            ))}
            <span className="self-center text-xs text-blue-700 font-mono-num">
              ... รวม {Number(form.count) || 0} ใบ
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">
              ชื่อแคมเปญ / ชื่อชุดคูปอง *
            </label>
            <input
              value={form.batch_name}
              onChange={(e) => setForm({ ...form, batch_name: e.target.value })}
              placeholder="เช่น คูปองของขวัญปีใหม่หมู่บ้าน 2570"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">
              คำนำหน้ารหัส (Prefix — A-Z, 0-9)
            </label>
            <input
              value={form.prefix}
              onChange={(e) => setForm({ ...form, prefix: e.target.value.toUpperCase() })}
              placeholder="เช่น VIP, SALE, NY70"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">วิธีการสร้างรหัสคูปอง</label>
            <select
              value={form.code_pattern}
              onChange={(e) => setForm({ ...form, code_pattern: e.target.value as CodePattern })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="random_alnum">สุ่มอักษร+ตัวเลข 6 หลัก (เช่น SALE-7K9M2X)</option>
              <option value="grouped">สุ่ม 2 กลุ่มขีดคั่น (เช่น SALE-7K9A-4M2P)</option>
              <option value="sequential">รันเลขลำดับต่อเนื่อง (เช่น SALE-001..050)</option>
              <option value="numeric_random">สุ่มตัวเลข 8 หลัก (เช่น SALE-48291053)</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">
              จำนวนใบที่ต้องการสร้าง (1–500 ใบ) *
            </label>
            <input
              type="number"
              min="1"
              max="500"
              value={form.count}
              onChange={(e) => setForm({ ...form, count: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num font-bold"
            />
          </div>

          {form.code_pattern === "sequential" ? (
            <div>
              <label className="text-xs font-medium text-slate-700">เริ่มรันจากลำดับที่</label>
              <input
                type="number"
                min="1"
                value={form.seq_start}
                onChange={(e) => setForm({ ...form, seq_start: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          ) : (
            <div>
              <label className="text-xs font-medium text-slate-700">
                จำนวนครั้งที่ใช้ได้ต่อ 1 ใบ
              </label>
              <input
                type="number"
                min="1"
                value={form.max_uses_per_coupon}
                onChange={(e) => setForm({ ...form, max_uses_per_coupon: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-slate-700">ประเภทส่วนลด</label>
            <select
              value={form.discount_type}
              onChange={(e) =>
                setForm({ ...form, discount_type: e.target.value as "fixed" | "percent" })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="fixed">ลดเป็นบาท</option>
              <option value="percent">ลดเป็นเปอร์เซ็นต์ (%)</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">มูลค่าส่วนลด *</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={form.discount_value}
              onChange={(e) => setForm({ ...form, discount_value: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">ยอดซื้อขั้นต่ำ (บาท)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.min_purchase}
              onChange={(e) => setForm({ ...form, min_purchase: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">ลดสูงสุด (สำหรับ %)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.max_discount_amount}
              onChange={(e) => setForm({ ...form, max_discount_amount: e.target.value })}
              placeholder="ไม่จำกัด"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">วันที่เริ่มใช้</label>
            <ThaiDateInput value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">วันหมดอายุ</label>
            <ThaiDateInput value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
          </div>

          <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={form.stackable}
              onChange={(e) => setForm({ ...form, stackable: e.target.checked })}
              className="rounded border-slate-300"
            />
            <Layers className="h-4 w-4 text-slate-500" />
            อนุญาตให้ใช้ร่วมกับส่วนลดรายสินค้า / ส่วนลดท้ายบิลได้
          </label>
        </div>
      </div>
    </Modal>
  );
}
