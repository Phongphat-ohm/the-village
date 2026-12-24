import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Droplets, Pencil, Plus, Power, QrCode } from "lucide-react";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { WaterMeterFormModal } from "../components/water/WaterMeterFormModal";
import { WaterMeterQrModal } from "../components/water/WaterMeterQrModal";
import { WaterMeterReplaceModal } from "../components/water/WaterMeterReplaceModal";
import { api } from "../lib/api";
import { extractErrorMessage, formatCurrency, formatThaiDate } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { useCapabilities } from "../lib/transport/runtime";
import type {
  HouseholdDto,
  PublicBranding,
  SessionUser,
  WaterMeterDto,
  WaterMeterReplacementDto,
  WaterMeterSizeDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../types/models";

interface Props {
  user: SessionUser;
  branding?: PublicBranding | null;
}

export function WaterMetersPage({ user, branding = null }: Props) {
  const [tab, setTab] = useState<"meters" | "replacements">("meters");
  const [loading, setLoading] = useState(true);
  const [meters, setMeters] = useState<WaterMeterDto[]>([]);
  const [households, setHouseholds] = useState<HouseholdDto[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [sizes, setSizes] = useState<WaterMeterSizeDto[]>([]);
  const [ratePlans, setRatePlans] = useState<WaterRatePlanDto[]>([]);
  const [replacements, setReplacements] = useState<WaterMeterReplacementDto[]>([]);
  const [zoneFilter, setZoneFilter] = useState("all");

  const [meterModalOpen, setMeterModalOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [editingMeter, setEditingMeter] = useState<WaterMeterDto | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<WaterMeterDto | null>(null);

  const readOnly = useCapabilities().readOnlyMode;
  const canManageMeters = !readOnly && hasPermission(user, "water.meters.manage");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mList, hList, zList, sList, rList, repList] = await Promise.all([
        api.listWaterMeters(),
        api.listHouseholds(),
        api.listZones(),
        api.listWaterMeterSizes(),
        api.listWaterRatePlans(),
        readOnly ? Promise.resolve([]) : api.listWaterMeterReplacements(),
      ]);
      setMeters(mList);
      setHouseholds(hList);
      setZones(zList);
      setSizes(sList);
      setRatePlans(rList);
      setReplacements(repList);
    } catch (err) {
      await swal.alertError("โหลดข้อมูลทะเบียนมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [readOnly]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleToggleStatus(m: WaterMeterDto) {
    const next = m.status === "active" ? "inactive" : "active";
    const ok = await swal.confirm({
      title: next === "inactive" ? "ปิดใช้งานมิเตอร์?" : "เปิดใช้งานมิเตอร์อีกครั้ง?",
      text: `มิเตอร์ ${m.meter_code} (บ้านเลขที่ ${m.house_no})`,
      danger: next === "inactive",
    });
    if (!ok) return;
    try {
      await api.toggleWaterMeterStatus(m.id, next);
      swal.toastSuccess("อัปเดตสถานะมิเตอร์แล้ว");
      void loadAll();
    } catch (err) {
      await swal.alertError("อัปเดตสถานะไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const filteredMeters =
    zoneFilter === "all" ? meters : meters.filter((m) => String(m.zone_id) === zoneFilter);

  const meterColumns: ColumnDef<WaterMeterDto>[] = [
    {
      key: "meter_code",
      header: "รหัสมิเตอร์",
      sortValue: (r) => r.meter_code,
      searchValue: (r) => `${r.meter_code} ${r.serial_no}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-bold text-blue-800">{r.meter_code}</div>
          {r.serial_no && (
            <div className="font-mono-num text-[11px] text-slate-500">S/N: {r.serial_no}</div>
          )}
        </div>
      ),
    },
    {
      key: "house_no",
      header: "บ้านเลขที่ / คุ้ม",
      sortValue: (r) => `${r.zone_code}-${r.house_no}`,
      searchValue: (r) => `${r.house_no} ${r.zone_name} ${r.head_full_name ?? ""}`,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">บ้านเลขที่ {r.house_no}</div>
          <div className="text-xs text-slate-500">
            {r.zone_name}
            {r.head_full_name ? ` • ${r.head_full_name}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "size",
      header: "ขนาด / ค่ารักษา",
      sortValue: (r) => r.meter_monthly_fee,
      render: (r) => (
        <div>
          <div className="text-sm font-medium text-slate-800">{r.meter_size_label}</div>
          <div className="font-mono-num text-xs text-slate-500">
            {formatCurrency(r.meter_monthly_fee)} บาท/เดือน
          </div>
        </div>
      ),
    },
    {
      key: "rate",
      header: "อัตราค่าน้ำ",
      sortValue: (r) => r.rate_plan_name,
      render: (r) => (
        <div>
          <div className="text-sm text-slate-800">{r.rate_plan_name}</div>
          <div className="text-[11px] text-slate-500">
            {r.pricing_mode === "tiered"
              ? "ขั้นบันได"
              : r.pricing_mode === "fixed_monthly"
                ? "เหมาจ่ายรายเดือน"
                : "คงที่ต่อหน่วย"}
          </div>
        </div>
      ),
    },
    {
      key: "last_reading",
      header: "เลขล่าสุด",
      align: "right",
      sortValue: (r) => r.last_reading,
      render: (r) => (
        <span className="font-mono-num font-semibold text-slate-900">
          {r.last_reading.toLocaleString("th-TH")}
        </span>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) =>
        r.status === "active" ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            ใช้งานปกติ
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            ปิดใช้งาน
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (r) =>
        canManageMeters ? (
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => {
                setEditingMeter(r);
                setMeterModalOpen(true);
              }}
              title="แก้ไขมิเตอร์"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-blue-700"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setReplaceTarget(r)}
              title="เปลี่ยนมิเตอร์"
              className="rounded-lg p-1.5 text-amber-700 hover:bg-amber-50"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleToggleStatus(r)}
              title={r.status === "active" ? "ปิดใช้งาน" : "เปิดใช้งาน"}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-red-700"
            >
              <Power className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">อ่านอย่างเดียว</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Droplets className="h-5 w-5 text-blue-700" />
            ทะเบียนมิเตอร์น้ำประปา
          </h2>
          <p className="text-sm text-slate-500">
            ลงทะเบียนและดูแลมิเตอร์ประจำบ้าน (รองรับหลายมิเตอร์ต่อบ้าน) พร้อมประวัติการเปลี่ยนมิเตอร์
          </p>
        </div>
        {tab === "meters" && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQrModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <QrCode className="h-4 w-4 text-blue-700" /> พิมพ์สติกเกอร์ QR มิเตอร์
            </button>
            {canManageMeters && (
              <button
                type="button"
                onClick={() => {
                  setEditingMeter(null);
                  setMeterModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
              >
                <Plus className="h-4 w-4" /> ลงทะเบียนมิเตอร์ใหม่
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
        {(
          [
            ["meters", `มิเตอร์ที่ลงทะเบียน (${meters.length})`],
            ["replacements", `ประวัติการเปลี่ยนมิเตอร์ (${replacements.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
              tab === k
                ? "bg-white text-blue-800 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "meters" && (
        <DataTable<WaterMeterDto>
          data={filteredMeters}
          rowKey={(r) => r.id}
          loading={loading}
          columns={meterColumns}
          emptyText="ยังไม่มีมิเตอร์ประปาลงทะเบียนในระบบ"
          searchPlaceholder="ค้นหารหัสมิเตอร์, บ้านเลขที่, ชื่อเจ้าบ้าน..."
          filterSlot={
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="all">ทุกคุ้ม</option>
              {zones.map((z) => (
                <option key={z.id} value={String(z.id)}>
                  {z.name}
                </option>
              ))}
            </select>
          }
        />
      )}

      {tab === "replacements" && (
        <DataTable<WaterMeterReplacementDto>
          data={replacements}
          rowKey={(r) => r.id}
          loading={loading}
          emptyText="ยังไม่มีประวัติการเปลี่ยนมิเตอร์"
          searchPlaceholder="ค้นหารหัสมิเตอร์, บ้านเลขที่, เหตุผล..."
          columns={[
            {
              key: "date",
              header: "วันที่เปลี่ยน",
              sortValue: (r) => r.replaced_date,
              render: (r) => (
                <span className="font-mono-num">{formatThaiDate(r.replaced_date)}</span>
              ),
            },
            {
              key: "meter",
              header: "รหัสมิเตอร์ / บ้าน",
              searchValue: (r) => `${r.meter_code} ${r.house_no} ${r.reason}`,
              render: (r) => (
                <span className="font-mono-num font-semibold">
                  {r.meter_code} (บ้าน {r.house_no})
                </span>
              ),
            },
            {
              key: "reading",
              header: "เลขเดิม → เลขใหม่",
              render: (r) => (
                <span className="font-mono-num">
                  {r.old_final_reading} → {r.new_initial_reading}
                </span>
              ),
            },
            { key: "reason", header: "เหตุผล", render: (r) => r.reason },
            { key: "by", header: "ผู้บันทึก", render: (r) => r.recorded_by },
          ]}
        />
      )}

      <WaterMeterFormModal
        open={meterModalOpen}
        onClose={() => setMeterModalOpen(false)}
        editing={editingMeter}
        households={households}
        sizes={sizes}
        ratePlans={ratePlans}
        onSaved={loadAll}
      />
      <WaterMeterReplaceModal
        open={!!replaceTarget}
        onClose={() => setReplaceTarget(null)}
        meter={replaceTarget}
        onSaved={loadAll}
      />
      <WaterMeterQrModal
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        meters={meters}
        zones={zones}
        branding={branding}
      />
    </div>
  );
}
