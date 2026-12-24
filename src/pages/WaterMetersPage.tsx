import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Droplets, Pencil, Plus, Power, Settings2 } from "lucide-react";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { WaterMeterFormModal } from "../components/water/WaterMeterFormModal";
import { WaterMeterReplaceModal } from "../components/water/WaterMeterReplaceModal";
import { WaterRatePlanModal } from "../components/water/WaterRatePlanModal";
import { api } from "../lib/api";
import { extractErrorMessage, formatCurrency, formatThaiDate } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { useCapabilities } from "../lib/transport/runtime";
import type {
  HouseholdDto,
  SessionUser,
  WaterMeterDto,
  WaterMeterReplacementDto,
  WaterMeterSizeDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../types/models";

interface Props {
  user: SessionUser;
}

export function WaterMetersPage({ user }: Props) {
  const [tab, setTab] = useState<"meters" | "rates" | "sizes" | "replacements">("meters");
  const [loading, setLoading] = useState(true);
  const [meters, setMeters] = useState<WaterMeterDto[]>([]);
  const [households, setHouseholds] = useState<HouseholdDto[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [sizes, setSizes] = useState<WaterMeterSizeDto[]>([]);
  const [ratePlans, setRatePlans] = useState<WaterRatePlanDto[]>([]);
  const [replacements, setReplacements] = useState<WaterMeterReplacementDto[]>([]);
  const [zoneFilter, setZoneFilter] = useState("all");

  const [meterModalOpen, setMeterModalOpen] = useState(false);
  const [editingMeter, setEditingMeter] = useState<WaterMeterDto | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<WaterMeterDto | null>(null);
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [editingRate, setEditingRate] = useState<WaterRatePlanDto | null>(null);

  const [sizeCode, setSizeCode] = useState("");
  const [sizeLabel, setSizeLabel] = useState("");
  const [sizeFee, setSizeFee] = useState("10");

  const readOnly = useCapabilities().readOnlyMode;
  const canManageMeters = !readOnly && hasPermission(user, "water.meters.manage");
  const canManageRates = !readOnly && hasPermission(user, "water.rates.manage");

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

  async function handleAddSize() {
    if (!sizeCode.trim() || !sizeLabel.trim()) {
      swal.toastError("กรุณากรอกรหัสและชื่อขนาดมิเตอร์");
      return;
    }
    try {
      await api.saveWaterMeterSize({
        code: sizeCode.trim(),
        label: sizeLabel.trim(),
        monthly_fee: Number(sizeFee || "0"),
      });
      setSizeCode("");
      setSizeLabel("");
      setSizeFee("10");
      swal.toastSuccess("บันทึกขนาดมิเตอร์เรียบร้อยแล้ว");
      void loadAll();
    } catch (err) {
      await swal.alertError("บันทึกขนาดมิเตอร์ไม่สำเร็จ", extractErrorMessage(err));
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
            ทะเบียนมิเตอร์และอัตราค่าน้ำประปา
          </h2>
          <p className="text-sm text-slate-500">
            ลงทะเบียนมิเตอร์ (รองรับหลายมิเตอร์ต่อบ้าน), กำหนดขนาดท่อ และชุดอัตราค่าน้ำแบบตายตัว/ขั้นบันได
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageRates && tab === "rates" && (
            <button
              type="button"
              onClick={() => {
                setEditingRate(null);
                setRateModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" /> เพิ่มชุดอัตราค่าน้ำ
            </button>
          )}
          {canManageMeters && tab === "meters" && (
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
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
        {(
          [
            ["meters", `ทะเบียนมิเตอร์ (${meters.length})`],
            ["rates", `ชุดอัตราค่าน้ำ (${ratePlans.length})`],
            ["sizes", `ขนาดมิเตอร์ (${sizes.length})`],
            ["replacements", `ประวัติเปลี่ยนมิเตอร์ (${replacements.length})`],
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

      {tab === "rates" && (
        <DataTable<WaterRatePlanDto>
          data={ratePlans}
          rowKey={(r) => r.id}
          loading={loading}
          emptyText="ยังไม่มีชุดอัตราค่าน้ำ"
          columns={[
            {
              key: "code",
              header: "รหัส",
              sortValue: (r) => r.code,
              searchValue: (r) => `${r.code} ${r.name}`,
              render: (r) => <span className="font-mono-num font-bold text-blue-800">{r.code}</span>,
            },
            {
              key: "name",
              header: "ชื่อชุดอัตรา",
              sortValue: (r) => r.name,
              render: (r) => (
                <div>
                  <div className="font-semibold text-slate-900">{r.name}</div>
                  <div className="text-xs text-slate-500">{r.description || "-"}</div>
                </div>
              ),
            },
            {
              key: "mode",
              header: "รูปแบบ",
              render: (r) => (
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                  {r.pricing_mode === "tiered"
                    ? "ขั้นบันได"
                    : r.pricing_mode === "fixed_monthly"
                      ? "เหมาจ่ายรายเดือน"
                      : "อัตราคงที่ต่อหน่วย"}
                </span>
              ),
            },
            {
              key: "min",
              header: "ขั้นต่ำ (บาท)",
              align: "right",
              render: (r) => <span className="font-mono-num">{formatCurrency(r.min_charge)}</span>,
            },
            {
              key: "act",
              header: "จัดการ",
              align: "right",
              render: (r) =>
                canManageRates ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRate(r);
                      setRateModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Settings2 className="h-3.5 w-3.5" /> แก้ไข
                  </button>
                ) : null,
            },
          ]}
        />
      )}

      {tab === "sizes" && (
        <div className="space-y-4">
          {canManageRates && (
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <input
                type="text"
                value={sizeCode}
                onChange={(e) => setSizeCode(e.target.value.toUpperCase())}
                placeholder="รหัส เช่น M-3IN"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
              />
              <input
                type="text"
                value={sizeLabel}
                onChange={(e) => setSizeLabel(e.target.value)}
                placeholder="ชื่อขนาด เช่น 3 นิ้ว"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={sizeFee}
                onChange={(e) => setSizeFee(e.target.value)}
                placeholder="ค่ารักษา/เดือน"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
              <button
                type="button"
                onClick={handleAddSize}
                className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
              >
                เพิ่มขนาดมิเตอร์
              </button>
            </div>
          )}
          <DataTable<WaterMeterSizeDto>
            data={sizes}
            rowKey={(r) => r.id}
            loading={loading}
            emptyText="ยังไม่มีข้อมูลขนาดมิเตอร์"
            columns={[
              {
                key: "code",
                header: "รหัส",
                sortValue: (r) => r.code,
                render: (r) => <span className="font-mono-num font-semibold">{r.code}</span>,
              },
              { key: "label", header: "ขนาดมิเตอร์", sortValue: (r) => r.label, render: (r) => r.label },
              {
                key: "fee",
                header: "ค่ารักษามิเตอร์/เดือน (บาท)",
                align: "right",
                sortValue: (r) => r.monthly_fee,
                render: (r) => <span className="font-mono-num font-semibold">{formatCurrency(r.monthly_fee)}</span>,
              },
            ]}
          />
        </div>
      )}

      {tab === "replacements" && (
        <DataTable<WaterMeterReplacementDto>
          data={replacements}
          rowKey={(r) => r.id}
          loading={loading}
          emptyText="ยังไม่มีประวัติการเปลี่ยนมิเตอร์"
          columns={[
            {
              key: "date",
              header: "วันที่เปลี่ยน",
              sortValue: (r) => r.replaced_date,
              render: (r) => <span className="font-mono-num">{formatThaiDate(r.replaced_date)}</span>,
            },
            {
              key: "meter",
              header: "รหัสมิเตอร์ / บ้าน",
              searchValue: (r) => `${r.meter_code} ${r.house_no}`,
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
      <WaterRatePlanModal
        open={rateModalOpen}
        onClose={() => setRateModalOpen(false)}
        editing={editingRate}
        onSaved={loadAll}
      />
    </div>
  );
}
