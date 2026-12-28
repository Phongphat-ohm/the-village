import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDownUp, Droplets, Edit3, Package, Plus, Printer, Ruler, Scale, Tag, Tags, Upload } from "lucide-react";
import type {
  ShopCategoryDto,
  ShopProductDto,
  ShopSettings,
  ShopStockMovementDto,
} from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { formatBaht } from "../lib/pdfShopReceipt";
import {
  getUnitShortLabel,
  MEASURE_GROUP_LABELS,
  UNITS_BY_GROUP,
  type MeasureGroup,
  type MeasureUnit,
} from "../lib/shopMeasures";
import { swal } from "../lib/swal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";

const QuickPrintPriceTagModal = lazy(() =>
  import("../components/shop/pricetags/QuickPrintPriceTagModal").then((m) => ({
    default: m.QuickPrintPriceTagModal,
  }))
);

const ProductImportModal = lazy(() =>
  import("../components/shop/products/ProductImportModal").then((m) => ({
    default: m.ProductImportModal,
  }))
);

type SubTab = "products" | "categories" | "alerts" | "movements";

export default function ShopProductsPage() {
  const [tab, setTab] = useState<SubTab>("products");
  const [products, setProducts] = useState<ShopProductDto[]>(
    () => getShopCache<ShopProductDto[]>("products_all") ?? []
  );
  const [categories, setCategories] = useState<ShopCategoryDto[]>(
    () => getShopCache<ShopCategoryDto[]>("categories") ?? []
  );
  const [movements, setMovements] = useState<ShopStockMovementDto[]>(
    () => getShopCache<ShopStockMovementDto[]>("movements") ?? []
  );
  const [movementsLoaded, setMovementsLoaded] = useState(
    () => getShopCache<ShopStockMovementDto[]>("movements") !== null
  );
  const [loading, setLoading] = useState(
    () => getShopCache<ShopProductDto[]>("products_all") === null
  );
  const [saving, setSaving] = useState(false);
  const [shopName, setShopName] = useState(
    () => getShopCache<ShopSettings>("settings")?.shop_name ?? "ร้านค้าประจำหมู่บ้าน"
  );
  const [priceTagOpen, setPriceTagOpen] = useState(false);
  const [priceTagInitialProduct, setPriceTagInitialProduct] = useState<ShopProductDto | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const [catModal, setCatModal] = useState(false);
  const [catForm, setCatForm] = useState<{ id: number | null; code: string; name: string; description: string }>({ id: null, code: "", name: "", description: "" });

  const [prodModal, setProdModal] = useState(false);
  const [prodForm, setProdForm] = useState({
    id: null as number | null,
    barcode: "",
    name: "",
    description: "",
    category_id: "",
    sale_mode: "unit" as "unit" | "weight_kg",
    measure_group: "unit" as MeasureGroup,
    base_unit: "unit" as MeasureUnit,
    unit_name: "ชิ้น",
    cost_price: "0",
    sale_price: "0",
    initial_stock: "0",
    min_stock: "5",
    stale_days_override: "",
  });

  const [stockModal, setStockModal] = useState<ShopProductDto | null>(null);
  const [stockForm, setStockForm] = useState({
    movement_type: "stock_in" as "stock_in" | "adjust_in" | "adjust_out" | "damage",
    qty: "",
    unit_cost: "",
    note: "",
  });

  const load = useCallback(async () => {
    const hasCache = getShopCache<ShopProductDto[]>("products_all") !== null;
    if (!hasCache) setLoading(true);
    try {
      const [p, c, s] = await Promise.all([
        shopApi.listProducts(true),
        shopApi.listCategories(),
        shopApi.getSettings().catch(() => null),
      ]);
      setProducts(p);
      setCategories(c);
      if (s?.shop_name) setShopName(s.shop_name);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMovements = useCallback(async () => {
    try {
      const m = await shopApi.listStockMovements();
      setMovements(m);
      setMovementsLoaded(true);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (tab === "movements" && !movementsLoaded) {
      loadMovements();
    }
  }, [tab, movementsLoaded, loadMovements]);

  const alerts = useMemo(() => {
    const out_of_stock: ShopProductDto[] = [];
    const low_stock: ShopProductDto[] = [];
    const stale_stock: ShopProductDto[] = [];
    for (const p of products) {
      if (!p.is_active) continue;
      if (p.alert_status === "out_of_stock") out_of_stock.push(p);
      else if (p.alert_status === "low_stock") low_stock.push(p);
      else if (p.alert_status === "stale_stock") stale_stock.push(p);
    }
    return { out_of_stock, low_stock, stale_stock };
  }, [products]);

  const totalAlerts = alerts.out_of_stock.length + alerts.low_stock.length + alerts.stale_stock.length;

  const saveCategory = async () => {
    if (!catForm.code.trim() || !catForm.name.trim()) return swal.alertError("ข้อมูลไม่ครบ", "กรุณากรอกรหัสและชื่อหมวดหมู่");
    setSaving(true);
    try {
      await shopApi.saveCategory(catForm);
      swal.toastSuccess("บันทึกหมวดหมู่เรียบร้อยแล้ว");
      setCatModal(false);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const saveProduct = async () => {
    if (!prodForm.name.trim() || !prodForm.category_id) return swal.alertError("ข้อมูลไม่ครบ", "กรุณาระบุชื่อสินค้าและหมวดหมู่");
    setSaving(true);
    try {
      await shopApi.saveProduct({
        id: prodForm.id,
        barcode: prodForm.barcode || null,
        name: prodForm.name,
        description: prodForm.description,
        category_id: Number(prodForm.category_id),
        sale_mode: prodForm.measure_group === "unit" ? "unit" : "weight_kg",
        measure_group: prodForm.measure_group,
        base_unit: prodForm.base_unit,
        unit_name: prodForm.unit_name,
        cost_price: Number(prodForm.cost_price) || 0,
        sale_price: Number(prodForm.sale_price) || 0,
        initial_stock: Number(prodForm.initial_stock) || 0,
        min_stock: Number(prodForm.min_stock) || 0,
        stale_days_override: prodForm.stale_days_override ? Number(prodForm.stale_days_override) : null,
      });
      swal.toastSuccess("บันทึกข้อมูลสินค้าเรียบร้อยแล้ว");
      setProdModal(false);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const saveStockAdjust = async () => {
    if (!stockModal) return;
    setSaving(true);
    try {
      await shopApi.recordStockMovement({
        product_id: stockModal.id,
        movement_type: stockForm.movement_type,
        qty: Number(stockForm.qty) || 0,
        unit_cost: stockForm.movement_type === "stock_in" && stockForm.unit_cost ? Number(stockForm.unit_cost) : null,
        note: stockForm.note,
      });
      swal.toastSuccess("ปรับปรุงยอดสต็อกเรียบร้อยแล้ว");
      setStockModal(null);
      setMovementsLoaded(false);
      await load();
      if (tab === "movements") await loadMovements();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const alertBadge = (p: ShopProductDto) => {
    if (p.alert_status === "out_of_stock") return <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">สินค้าหมด</span>;
    if (p.alert_status === "low_stock") return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">เหลือน้อย</span>;
    if (p.alert_status === "stale_stock") return <span className="rounded-full bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-700">ค้างนาน {p.days_since_last_sale} วัน</span>;
    return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">ปกติ</span>;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Package className="h-5 w-5 text-blue-700" />
            สินค้า หมวดหมู่ และคลังสินค้า
          </h1>
          <p className="text-sm text-slate-500">รองรับสินค้าขายเป็นชิ้นและขายตามน้ำหนัก (กิโลกรัม) พร้อมแจ้งเตือนอัตโนมัติ</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPriceTagInitialProduct(null);
              setPriceTagOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
          >
            <Printer className="h-4 w-4" /> พิมพ์ป้ายราคา
          </button>
          <button type="button" onClick={() => { setCatForm({ id: null, code: "", name: "", description: "" }); setCatModal(true); }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Tags className="h-4 w-4" /> เพิ่มหมวดหมู่
          </button>
          <button
            type="button"
            onClick={() => {
              if (categories.length === 0) return swal.alertError("ยังไม่มีหมวดหมู่", "กรุณาสร้างหมวดหมู่สินค้าอย่างน้อย 1 หมวดก่อน");
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-4 w-4" /> นำเข้าสินค้า (Excel/CSV)
          </button>
          <button
            type="button"
            onClick={() => {
              if (categories.length === 0) return swal.alertError("ยังไม่มีหมวดหมู่", "กรุณาสร้างหมวดหมู่สินค้าอย่างน้อย 1 หมวดก่อน");
              setProdForm({ id: null, barcode: "", name: "", description: "", category_id: String(categories[0].id), sale_mode: "unit", measure_group: "unit", base_unit: "unit", unit_name: "ชิ้น", cost_price: "0", sale_price: "0", initial_stock: "0", min_stock: "5", stale_days_override: "" });
              setProdModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" /> เพิ่มสินค้า
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {([
          ["products", `รายการสินค้า (${products.length})`],
          ["categories", `หมวดหมู่ (${categories.length})`],
          ["alerts", `แจ้งเตือนสต็อก (${totalAlerts})`],
          ["movements", "ประวัติเคลื่อนไหวสต็อก"],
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

      {tab === "products" && (
        <DataTable<ShopProductDto>
          data={products}
          loading={loading}
          rowKey={(r) => String(r.id)}
          searchPlaceholder="ค้นหารหัส SKU, บาร์โค้ด, ชื่อสินค้า..."
          emptyText="ยังไม่มีรายการสินค้า"
          columns={[
            { key: "sku", header: "รหัส / บาร์โค้ด", sortValue: (r) => r.sku, searchValue: (r) => `${r.sku} ${r.barcode ?? ""}`, render: (r) => (
              <div className="font-mono-num">
                <div className="font-semibold text-blue-700">{r.sku}</div>
                <div className="text-xs text-slate-400">{r.barcode || "-"}</div>
              </div>
            )},
            { key: "name", header: "ชื่อสินค้า", sortValue: (r) => r.name, searchValue: (r) => `${r.name} ${r.description ?? ""} ${r.category_name}`, render: (r) => (
              <div>
                <div className="font-medium text-slate-900 flex items-center gap-1.5">
                  {r.name}
                  {r.measure_group !== "unit" && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700">
                      {r.measure_group === "volume" ? <Droplets className="h-3 w-3" /> : r.measure_group === "length" ? <Ruler className="h-3 w-3" /> : <Scale className="h-3 w-3" />}
                      {r.unit_name}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">{r.category_name}</div>
                {r.description && (
                  <div className="text-xs text-slate-400 line-clamp-1 max-w-xs" title={r.description}>
                    {r.description}
                  </div>
                )}
              </div>
            )},
            { key: "price", header: "ราคาทุน / ขาย", sortValue: (r) => r.sale_price, render: (r) => (
              <div className="font-mono-num text-right">
                <div className="font-semibold text-slate-900">{formatBaht(r.sale_price)}/{r.unit_name}</div>
                <div className="text-xs text-slate-400">ทุน {formatBaht(r.cost_price)}</div>
              </div>
            )},
            { key: "stock", header: "คงเหลือ", sortValue: (r) => r.stock_qty, render: (r) => (
              <div className="font-mono-num text-right">
                <div className={`font-bold ${r.stock_qty <= 0 ? "text-red-600" : r.stock_qty <= r.min_stock ? "text-amber-600" : "text-slate-900"}`}>
                  {r.sale_mode === "weight_kg" ? r.stock_qty.toFixed(3) : r.stock_qty} {r.unit_name}
                </div>
                <div className="text-xs text-slate-400">ขั้นต่ำ {r.min_stock}</div>
              </div>
            )},
            { key: "alert", header: "สถานะสต็อก", render: alertBadge },
            { key: "actions", header: "จัดการ", render: (r) => (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setPriceTagInitialProduct(r);
                    setPriceTagOpen(true);
                  }}
                  className="rounded px-2 py-1 text-xs bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  title="พิมพ์ป้ายราคาสินค้าชิ้นนี้"
                >
                  <Tag className="h-3.5 w-3.5 inline mr-1" />ป้ายราคา
                </button>
                <button type="button" onClick={() => { setStockModal(r); setStockForm({ movement_type: "stock_in", qty: "", unit_cost: String(r.cost_price), note: "" }); }} className="rounded px-2 py-1 text-xs bg-blue-50 text-blue-700 hover:bg-blue-100"><ArrowDownUp className="h-3.5 w-3.5 inline mr-1" />สต็อก</button>
                <button type="button" onClick={() => {
                  setProdForm({
                    id: r.id, barcode: r.barcode ?? "", name: r.name, description: r.description ?? "", category_id: String(r.category_id),
                    sale_mode: r.sale_mode, measure_group: r.measure_group ?? (r.sale_mode === "weight_kg" ? "weight" : "unit"),
                    base_unit: r.base_unit ?? (r.sale_mode === "weight_kg" ? "kg" : "unit"),
                    unit_name: r.unit_name, cost_price: String(r.cost_price),
                    sale_price: String(r.sale_price), initial_stock: String(r.stock_qty),
                    min_stock: String(r.min_stock), stale_days_override: r.stale_days_override ? String(r.stale_days_override) : "",
                  });
                  setProdModal(true);
                }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Edit3 className="h-3.5 w-3.5" /></button>
              </div>
            )},
          ]}
        />
      )}

      {tab === "categories" && (
        <DataTable<ShopCategoryDto>
          data={categories}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีหมวดหมู่สินค้า"
          columns={[
            { key: "code", header: "รหัส", searchValue: (r) => r.code, render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.code}</span> },
            { key: "name", header: "ชื่อหมวดหมู่", searchValue: (r) => r.name, render: (r) => r.name },
            { key: "count", header: "จำนวนสินค้า", render: (r) => <span className="font-mono-num">{r.product_count}</span> },
            { key: "actions", header: "จัดการ", render: (r) => (
              <button type="button" onClick={() => { setCatForm({ id: r.id, code: r.code, name: r.name, description: r.description }); setCatModal(true); }} className="rounded px-2 py-1 text-xs bg-slate-100 text-slate-700 hover:bg-slate-200">แก้ไข</button>
            )},
          ]}
        />
      )}

      {tab === "alerts" && (
        <div className="space-y-4">
          {([
            ["สินค้าหมด (Stock ≤ 0)", alerts.out_of_stock, "border-red-200 bg-red-50/60 text-red-800"],
            ["สินค้าเหลือน้อย (Stock ≤ ขั้นต่ำ)", alerts.low_stock, "border-amber-200 bg-amber-50/60 text-amber-800"],
            ["สินค้าค้างนาน (ไม่มีการขายเกินกำหนด)", alerts.stale_stock, "border-purple-200 bg-purple-50/60 text-purple-800"],
          ] as Array<[string, ShopProductDto[], string]>).map(([title, list, cls]) => (
            <div key={title} className={`rounded-xl border p-4 ${cls}`}>
              <h3 className="font-semibold flex items-center gap-2 mb-2">
                <AlertTriangle className="h-4 w-4" />
                {title} ({list.length})
              </h3>
              {list.length === 0 ? (
                <p className="text-sm opacity-75">ไม่มีรายการแจ้งเตือนในกลุ่มนี้</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {list.map((p) => (
                    <div key={p.id} className="rounded-lg bg-white p-3 border border-white/60 flex items-center justify-between text-slate-900">
                      <div>
                        <div className="font-medium text-sm">{p.name}</div>
                        <div className="text-xs text-slate-500 font-mono-num">
                          คงเหลือ {p.sale_mode === "weight_kg" ? p.stock_qty.toFixed(3) : p.stock_qty} {p.unit_name}
                          {p.days_since_last_sale !== null ? ` • ไม่ขาย ${p.days_since_last_sale} วัน` : ""}
                        </div>
                      </div>
                      <button type="button" onClick={() => { setStockModal(p); setStockForm({ movement_type: "stock_in", qty: "", unit_cost: String(p.cost_price), note: "" }); }} className="rounded bg-blue-700 px-2.5 py-1 text-xs text-white hover:bg-blue-800">รับเข้า</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "movements" && (
        <DataTable<ShopStockMovementDto>
          data={movements}
          loading={loading}
          rowKey={(r) => String(r.id)}
          emptyText="ยังไม่มีประวัติการเคลื่อนไหวสต็อก"
          columns={[
            { key: "date", header: "เวลา", render: (r) => <span className="font-mono-num text-xs">{r.created_at.slice(0, 16).replace("T", " ")}</span> },
            { key: "prod", header: "สินค้า", searchValue: (r) => `${r.product_name_snapshot} ${r.movement_type} ${r.ref_id} ${r.note}`, render: (r) => r.product_name_snapshot },
            { key: "type", header: "ประเภท", render: (r) => <span className="font-mono-num text-xs">{r.movement_type}</span> },
            { key: "qty", header: "เปลี่ยนแปลง", render: (r) => <span className={`font-mono-num font-bold ${r.qty_change >= 0 ? "text-emerald-700" : "text-red-600"}`}>{r.qty_change >= 0 ? "+" : ""}{r.qty_change}</span> },
            { key: "after", header: "คงเหลือหลังทำ", render: (r) => <span className="font-mono-num">{r.qty_after}</span> },
            { key: "by", header: "ผู้บันทึก", render: (r) => r.recorded_by },
          ]}
        />
      )}

      <Modal open={catModal} title={catForm.id ? "แก้ไขหมวดหมู่สินค้า" : "เพิ่มหมวดหมู่สินค้า"} onClose={() => setCatModal(false)} onSubmit={saveCategory} footer={<ShopModalFooter onClose={() => setCatModal(false)} onSubmit={saveCategory} saving={saving} />}>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-700">รหัสหมวดหมู่ *</label>
            <input value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} placeholder="เช่น GROCERY" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ชื่อหมวดหมู่ *</label>
            <input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="เช่น ข้าวสารและอาหารแห้ง" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">คำอธิบาย</label>
            <input value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>

      <Modal open={prodModal} title={prodForm.id ? "แก้ไขข้อมูลสินค้า" : "เพิ่มสินค้าใหม่"} onClose={() => setProdModal(false)} onSubmit={saveProduct} footer={<ShopModalFooter onClose={() => setProdModal(false)} onSubmit={saveProduct} saving={saving} />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">ชื่อสินค้า *</label>
            <input value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">
              รายละเอียดสินค้า <span className="font-normal text-slate-400">(ใช้แสดงบนป้ายราคาได้ผ่านตัวแปร {"{{description}}"})</span>
            </label>
            <textarea
              rows={2}
              value={prodForm.description}
              onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
              placeholder="เช่น ขนาดบรรจุ, ส่วนผสม, แหล่งผลิต, หรือจุดเด่นสินค้า..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">บาร์โค้ด (สแกน USB ได้)</label>
            <input value={prodForm.barcode} onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">หมวดหมู่ *</label>
            <select value={prodForm.category_id} onChange={(e) => setProdForm({ ...prodForm, category_id: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">รูปแบบ / กลุ่มการขาย</label>
            <select
              value={prodForm.measure_group}
              onChange={(e) => {
                const grp = e.target.value as MeasureGroup;
                const firstUnit = UNITS_BY_GROUP[grp][0];
                setProdForm({
                  ...prodForm,
                  measure_group: grp,
                  sale_mode: grp === "unit" ? "unit" : "weight_kg",
                  base_unit: firstUnit.unit,
                  unit_name: firstUnit.shortLabel,
                });
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {(Object.keys(MEASURE_GROUP_LABELS) as MeasureGroup[]).map((g) => (
                <option key={g} value={g}>{MEASURE_GROUP_LABELS[g]}</option>
              ))}
            </select>
          </div>
          {prodForm.measure_group !== "unit" ? (
            <div>
              <label className="text-xs font-medium text-slate-700">หน่วยหลักสำหรับตั้งราคาและสต็อก</label>
              <select
                value={prodForm.base_unit}
                onChange={(e) => {
                  const u = e.target.value as MeasureUnit;
                  setProdForm({ ...prodForm, base_unit: u, unit_name: getUnitShortLabel(u) });
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {UNITS_BY_GROUP[prodForm.measure_group].map((u) => (
                  <option key={u.unit} value={u.unit}>{u.label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="text-xs font-medium text-slate-700">หน่วยนับ</label>
              <input value={prodForm.unit_name} onChange={(e) => setProdForm({ ...prodForm, unit_name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-700">ราคาทุนต่อ {prodForm.unit_name}</label>
            <input type="number" step="0.01" min="0" value={prodForm.cost_price} onChange={(e) => setProdForm({ ...prodForm, cost_price: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ราคาขายต่อ {prodForm.unit_name}</label>
            <input type="number" step="0.01" min="0" value={prodForm.sale_price} onChange={(e) => setProdForm({ ...prodForm, sale_price: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          {!prodForm.id && (
            <div>
              <label className="text-xs font-medium text-slate-700">สต็อกเริ่มต้น</label>
              <input type="number" step="0.001" min="0" value={prodForm.initial_stock} onChange={(e) => setProdForm({ ...prodForm, initial_stock: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-700">จุดแจ้งเตือนเหลือน้อย</label>
            <input type="number" step="0.001" min="0" value={prodForm.min_stock} onChange={(e) => setProdForm({ ...prodForm, min_stock: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
        </div>
      </Modal>

      <Modal open={!!stockModal} title={`ปรับปรุงสต็อก — ${stockModal?.name ?? ""}`} onClose={() => setStockModal(null)} onSubmit={saveStockAdjust} footer={<ShopModalFooter onClose={() => setStockModal(null)} onSubmit={saveStockAdjust} saving={saving} />}>
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm font-mono-num">
            คงเหลือปัจจุบัน: <span className="font-bold">{stockModal?.stock_qty}</span> {stockModal?.unit_name}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700">ประเภทรายการ</label>
              <select value={stockForm.movement_type} onChange={(e) => setStockForm({ ...stockForm, movement_type: e.target.value as typeof stockForm.movement_type })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="stock_in">รับสินค้าเข้า (+)</option>
                <option value="adjust_in">ปรับยอดเพิ่ม (+)</option>
                <option value="adjust_out">ปรับยอดลด (-)</option>
                <option value="damage">สินค้าเสียหาย/หมดอายุ (-)</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">จำนวน ({stockModal?.unit_name})</label>
              <input type="number" step="0.001" min="0.001" value={stockForm.qty} onChange={(e) => setStockForm({ ...stockForm, qty: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          </div>
          {stockForm.movement_type === "stock_in" && (
            <div>
              <label className="text-xs font-medium text-slate-700">ราคาทุนรับเข้า (คำนวณต้นทุนเฉลี่ยอัตโนมัติ)</label>
              <input type="number" step="0.01" min="0" value={stockForm.unit_cost} onChange={(e) => setStockForm({ ...stockForm, unit_cost: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
            <input value={stockForm.note} onChange={(e) => setStockForm({ ...stockForm, note: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>

      {priceTagOpen && (
        <Suspense fallback={null}>
          <QuickPrintPriceTagModal
            open={priceTagOpen}
            products={products}
            categories={categories}
            initialProduct={priceTagInitialProduct}
            shopName={shopName}
            onClose={() => setPriceTagOpen(false)}
          />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ProductImportModal
            open={importOpen}
            products={products}
            categories={categories}
            onClose={() => setImportOpen(false)}
            onImported={load}
          />
        </Suspense>
      )}
    </div>
  );
}
