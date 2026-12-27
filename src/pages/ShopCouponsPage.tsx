import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  Barcode,
  CheckSquare,
  Edit3,
  Layers,
  Plus,
  Power,
  Printer,
  Square,
  TicketPercent,
} from "lucide-react";
import type { ShopCouponBatchDto, ShopCouponDto, ShopSettings } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { encodeCode128B } from "../lib/barcodeCode128";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ThaiDateInput } from "../components/ThaiDateInput";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";
import { CouponBatchModal } from "../components/shop/coupons/CouponBatchModal";

const QuickPrintCouponModal = lazy(() =>
  import("../components/shop/coupons/QuickPrintCouponModal").then((m) => ({
    default: m.QuickPrintCouponModal,
  }))
);

function MiniBarcodePreview({ code }: { code: string }) {
  const encoded = useMemo(() => encodeCode128B(code), [code]);
  return (
    <svg
      viewBox={`0 0 ${encoded.totalModules} 18`}
      className="h-4 w-24"
      preserveAspectRatio="none"
    >
      {encoded.bars.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={18} fill="#0f172a" />
      ))}
    </svg>
  );
}

export default function ShopCouponsPage() {
  const [subTab, setSubTab] = useState<"coupons" | "batches">("coupons");
  const [coupons, setCoupons] = useState<ShopCouponDto[]>(
    () => getShopCache<ShopCouponDto[]>("coupons") ?? []
  );
  const [batches, setBatches] = useState<ShopCouponBatchDto[]>(
    () => getShopCache<ShopCouponBatchDto[]>("coupon_batches") ?? []
  );
  const [settings, setSettings] = useState<ShopSettings | null>(
    () => getShopCache<ShopSettings>("settings")
  );
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchFilter, setBatchFilter] = useState<string>("all");
  const [loading, setLoading] = useState(
    () => getShopCache<ShopCouponDto[]>("coupons") === null
  );
  const [saving, setSaving] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [quickPrintState, setQuickPrintState] = useState<{
    open: boolean;
    selectedIds?: number[];
    batchFilter?: string;
  }>({ open: false });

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
    if (getShopCache<ShopCouponDto[]>("coupons") === null) setLoading(true);
    try {
      const [c, b, s] = await Promise.all([
        shopApi.listCoupons(),
        shopApi.listCouponBatches(),
        shopApi.getSettings(),
      ]);
      setCoupons(c);
      setBatches(b);
      setSettings(s);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredCoupons = useMemo(() => {
    if (batchFilter === "all") return coupons;
    if (batchFilter === "single") return coupons.filter((c) => !c.batch_id);
    return coupons.filter((c) => String(c.batch_id) === batchFilter);
  }, [batchFilter, coupons]);

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const allSelected =
      filteredCoupons.length > 0 && filteredCoupons.every((c) => selectedIds.has(c.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredCoupons.map((c) => c.id)));
    }
  };

  const selectedCouponsList = useMemo(
    () => coupons.filter((c) => selectedIds.has(c.id)),
    [coupons, selectedIds]
  );

  const handleSave = async () => {
    if (!form.code.trim() || !form.name.trim()) {
      return swal.alertError("ข้อมูลไม่ครบ", "กรุณากรอกรหัสและชื่อคูปอง");
    }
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <TicketPercent className="h-5 w-5 text-blue-700" />
            ระบบคูปองส่วนลดและบาร์โค้ด
          </h1>
          <p className="text-sm text-slate-500">
            สร้างคูปองเดี่ยวหรือหลายใบ (Batch) พร้อมเลือกแม่แบบจากสตูดิโอเพื่อสั่งพิมพ์ลงแผ่น A4 ได้ทันที
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setQuickPrintState({
                open: true,
                selectedIds:
                  selectedCouponsList.length > 0
                    ? selectedCouponsList.map((c) => c.id)
                    : undefined,
                batchFilter: batchFilter,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100"
          >
            <Printer className="h-4 w-4 text-blue-700" />
            พิมพ์บัตรคูปอง A4{" "}
            {selectedCouponsList.length > 0 ? `(${selectedCouponsList.length} ใบที่เลือก)` : ""}
          </button>

          <button
            type="button"
            onClick={() => setBatchModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
          >
            <Layers className="h-4 w-4" />
            สร้างหลายใบ (Batch)
          </button>

          <button
            type="button"
            onClick={() => {
              setForm({
                id: null,
                code: "",
                name: "",
                discount_type: "fixed",
                discount_value: "10",
                max_discount_amount: "",
                min_purchase: "0",
                start_date: "",
                end_date: "",
                max_uses: "",
                max_uses_per_member: "",
                stackable: false,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" /> สร้าง 1 ใบ
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab("coupons")}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              subTab === "coupons"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            รายการคูปองทั้งหมด ({coupons.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("batches")}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              subTab === "batches"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            ชุดคูปองที่สร้างแบบ Batch ({batches.length})
          </button>
        </div>

        {subTab === "coupons" && (
          <div className="flex items-center gap-2 pb-1.5">
            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="all">ทุกชุดแคมเปญ ({coupons.length})</option>
              <option value="single">คูปองเดี่ยว</option>
              {batches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  ชุด: {b.batch_name} ({b.total_generated} ใบ)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <CheckSquare className="h-3.5 w-3.5 text-blue-700" />
              เลือก/ยกเลิกทั้งหน้า ({filteredCoupons.length})
            </button>
          </div>
        )}
      </div>

      {subTab === "coupons" ? (
        <DataTable<ShopCouponDto>
          data={filteredCoupons}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีคูปองส่วนลด"
          columns={[
            {
              key: "sel",
              header: "เลือก",
              render: (r) => (
                <button
                  type="button"
                  onClick={() => toggleSelectOne(r.id)}
                  className="text-blue-700 hover:text-blue-900"
                >
                  {selectedIds.has(r.id) ? (
                    <CheckSquare className="h-4 w-4" />
                  ) : (
                    <Square className="h-4 w-4 text-slate-400" />
                  )}
                </button>
              ),
            },
            {
              key: "code",
              header: "รหัส & บาร์โค้ด",
              searchValue: (r) => r.code,
              render: (r) => (
                <div>
                  <div className="font-mono-num font-bold text-blue-700">{r.code}</div>
                  <MiniBarcodePreview code={r.code} />
                </div>
              ),
            },
            {
              key: "name",
              header: "แคมเปญ / ชุด",
              searchValue: (r) => `${r.name} ${r.batch_name ?? ""}`,
              render: (r) => (
                <div>
                  <div className="font-medium text-slate-900">{r.name}</div>
                  {r.batch_name && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                      <Barcode className="h-2.5 w-2.5" /> ชุด Batch
                    </span>
                  )}
                </div>
              ),
            },
            {
              key: "disc",
              header: "ส่วนลด",
              render: (r) => (
                <span className="font-mono-num font-semibold text-emerald-700">
                  {r.discount_type === "fixed"
                    ? `${formatBaht(r.discount_value)} บ.`
                    : `${r.discount_value}%`}
                </span>
              ),
            },
            {
              key: "min",
              header: "ขั้นต่ำ",
              render: (r) => <span className="font-mono-num">{formatBaht(r.min_purchase)}</span>,
            },
            {
              key: "date",
              header: "ช่วงใช้งาน",
              render: (r) => (
                <span className="font-mono-num text-xs">
                  {r.start_date ? formatThaiDate(r.start_date) : "-"} –{" "}
                  {r.end_date ? formatThaiDate(r.end_date) : "ไม่จำกัด"}
                </span>
              ),
            },
            {
              key: "used",
              header: "ใช้แล้ว",
              render: (r) => (
                <span className="font-mono-num">
                  {r.used_count} / {r.max_uses ?? "∞"}
                </span>
              ),
            },
            {
              key: "status",
              header: "สถานะ",
              render: (r) => (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    r.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {r.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
                </span>
              ),
            },
            {
              key: "actions",
              header: "จัดการ",
              render: (r) => (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setQuickPrintState({ open: true, selectedIds: [r.id], batchFilter: "all" })
                    }
                    className="rounded p-1.5 text-blue-700 hover:bg-blue-50"
                    title="พิมพ์บัตรคูปองใบนี้"
                  >
                    <Printer className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setForm({
                        id: r.id,
                        code: r.code,
                        name: r.name,
                        discount_type: r.discount_type,
                        discount_value: String(r.discount_value),
                        max_discount_amount: r.max_discount_amount
                          ? String(r.max_discount_amount)
                          : "",
                        min_purchase: String(r.min_purchase),
                        start_date: r.start_date ?? "",
                        end_date: r.end_date ?? "",
                        max_uses: r.max_uses ? String(r.max_uses) : "",
                        max_uses_per_member: r.max_uses_per_member
                          ? String(r.max_uses_per_member)
                          : "",
                        stackable: r.stackable,
                      });
                      setModalOpen(true);
                    }}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                    title="แก้ไข"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await shopApi.toggleCouponActive(r.id);
                      load();
                    }}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                    title="เปิด/ปิดใช้งาน"
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>
              ),
            },
          ]}
        />
      ) : (
        <DataTable<ShopCouponBatchDto>
          data={batches}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีประวัติการสร้างชุดคูปองแบบ Batch"
          columns={[
            {
              key: "name",
              header: "ชื่อชุดแคมเปญ",
              searchValue: (r) => `${r.batch_name} ${r.prefix}`,
              render: (r) => <span className="font-semibold text-slate-900">{r.batch_name}</span>,
            },
            {
              key: "prefix",
              header: "Prefix / รูปแบบ",
              render: (r) => (
                <span className="font-mono-num text-xs">
                  {r.prefix || "-"} ({r.code_pattern})
                </span>
              ),
            },
            {
              key: "count",
              header: "จำนวนใบ",
              render: (r) => (
                <span className="font-mono-num font-bold text-blue-700">
                  {r.total_generated} ใบ
                </span>
              ),
            },
            {
              key: "disc",
              header: "ส่วนลด",
              render: (r) => (
                <span className="font-mono-num font-semibold text-emerald-700">
                  {r.discount_type === "fixed"
                    ? `${formatBaht(r.discount_value)} บ.`
                    : `${r.discount_value}%`}
                </span>
              ),
            },
            {
              key: "print",
              header: "พิมพ์ทั้งชุด A4",
              render: (r) => (
                <button
                  type="button"
                  onClick={() => {
                    const batchCoupons = coupons.filter((c) => c.batch_id === r.id);
                    if (batchCoupons.length === 0) {
                      return swal.toastInfo("ไม่พบคูปองในชุดนี้");
                    }
                    setQuickPrintState({
                      open: true,
                      selectedIds: batchCoupons.map((c) => c.id),
                      batchFilter: String(r.id),
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  ออกแบบ & พิมพ์ทั้งชุด ({r.total_generated} ใบ)
                </button>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={modalOpen}
        title={form.id ? "แก้ไขคูปองส่วนลด" : "สร้างคูปองส่วนลด 1 ใบ"}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSave}
        footer={
          <ShopModalFooter
            onClose={() => setModalOpen(false)}
            onSubmit={handleSave}
            saving={saving}
          />
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-700">รหัสคูปอง *</label>
            <input
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              placeholder="WELCOME20"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ชื่อคูปอง *</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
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
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วันที่เริ่มใช้</label>
            <ThaiDateInput
              value={form.start_date}
              onChange={(v) => setForm({ ...form, start_date: v })}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วันหมดอายุ</label>
            <ThaiDateInput
              value={form.end_date}
              onChange={(v) => setForm({ ...form, end_date: v })}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">จำนวนสิทธิ์ทั้งหมด</label>
            <input
              type="number"
              min="1"
              value={form.max_uses}
              onChange={(e) => setForm({ ...form, max_uses: e.target.value })}
              placeholder="ไม่จำกัด"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">สิทธิ์ต่อสมาชิก (ครั้ง)</label>
            <input
              type="number"
              min="1"
              value={form.max_uses_per_member}
              onChange={(e) => setForm({ ...form, max_uses_per_member: e.target.value })}
              placeholder="ไม่จำกัด"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>
          <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={form.stackable}
              onChange={(e) => setForm({ ...form, stackable: e.target.checked })}
              className="rounded border-slate-300"
            />
            อนุญาตให้ใช้ร่วมกับส่วนลดรายสินค้า / ส่วนลดท้ายบิลได้
          </label>
        </div>
      </Modal>

      <CouponBatchModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        onCreated={async (res) => {
          setBatchModalOpen(false);
          await load();
          setQuickPrintState({
            open: true,
            selectedIds: res.coupons.map((c) => c.id),
            batchFilter: String(res.batch.id),
          });
        }}
      />

      {quickPrintState.open && (
        <Suspense fallback={null}>
          <QuickPrintCouponModal
            open={quickPrintState.open}
            allCoupons={coupons}
            batches={batches}
            initialSelectedIds={quickPrintState.selectedIds}
            initialBatchFilter={quickPrintState.batchFilter}
            shopName={settings?.shop_name ?? "ร้านค้ากองทุนหมู่บ้าน"}
            onClose={() => setQuickPrintState({ open: false })}
          />
        </Suspense>
      )}
    </div>
  );
}
