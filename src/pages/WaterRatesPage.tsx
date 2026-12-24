import { useCallback, useEffect, useState } from "react";
import { Plus, Ruler, Settings2, SlidersHorizontal, Trash2 } from "lucide-react";
import { DataTable } from "../components/DataTable";
import { WaterRatePlanModal } from "../components/water/WaterRatePlanModal";
import { api } from "../lib/api";
import { extractErrorMessage, formatCurrency } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { useCapabilities } from "../lib/transport/runtime";
import type { SessionUser, WaterMeterSizeDto, WaterRatePlanDto } from "../types/models";

interface Props {
  user: SessionUser;
}

export function WaterRatesPage({ user }: Props) {
  const [loading, setLoading] = useState(true);
  const [sizes, setSizes] = useState<WaterMeterSizeDto[]>([]);
  const [ratePlans, setRatePlans] = useState<WaterRatePlanDto[]>([]);

  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [editingRate, setEditingRate] = useState<WaterRatePlanDto | null>(null);

  const [sizeCode, setSizeCode] = useState("");
  const [sizeLabel, setSizeLabel] = useState("");
  const [sizeFee, setSizeFee] = useState("10");
  const [savingSize, setSavingSize] = useState(false);

  const readOnly = useCapabilities().readOnlyMode;
  const canManageRates = !readOnly && hasPermission(user, "water.rates.manage");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sList, rList] = await Promise.all([
        api.listWaterMeterSizes(),
        api.listWaterRatePlans(),
      ]);
      setSizes(sList);
      setRatePlans(rList);
    } catch (err) {
      await swal.alertError("โหลดข้อมูลอัตราค่าน้ำไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAddSize() {
    if (savingSize) return;
    if (!sizeCode.trim() || !sizeLabel.trim()) {
      swal.toastError("กรุณากรอกรหัสและชื่อขนาดมิเตอร์");
      return;
    }
    setSavingSize(true);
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
    } finally {
      setSavingSize(false);
    }
  }

  async function handleDeleteRatePlan(r: WaterRatePlanDto) {
    const ok = await swal.confirm({
      title: `ลบชุดอัตรา "${r.name}"?`,
      text: `รหัส ${r.code} — ระบบจะตรวจสอบก่อนว่าไม่มีมิเตอร์อ้างอิงอยู่ และบันทึกการลบลง Audit Log`,
      confirmText: "ยืนยันลบ",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteWaterRatePlan(r.id);
      swal.toastSuccess(`ลบชุดอัตรา ${r.code} เรียบร้อยแล้ว`);
      void loadAll();
    } catch (err) {
      await swal.alertError("ไม่สามารถลบชุดอัตราค่าน้ำได้", extractErrorMessage(err));
    }
  }

  async function handleDeleteSize(s: WaterMeterSizeDto) {
    const ok = await swal.confirm({
      title: `ลบขนาดมิเตอร์ "${s.label}"?`,
      text: `รหัส ${s.code} — ระบบจะตรวจสอบก่อนว่าไม่มีมิเตอร์อ้างอิงอยู่ และบันทึกการลบลง Audit Log`,
      confirmText: "ยืนยันลบ",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteWaterMeterSize(s.id);
      swal.toastSuccess(`ลบขนาดมิเตอร์ ${s.code} เรียบร้อยแล้ว`);
      void loadAll();
    } catch (err) {
      await swal.alertError("ไม่สามารถลบขนาดมิเตอร์ได้", extractErrorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <SlidersHorizontal className="h-5 w-5 text-blue-700" />
            อัตราค่าน้ำและขนาดมิเตอร์
          </h2>
          <p className="text-sm text-slate-500">
            ตั้งค่าสูตรคำนวณค่าน้ำ (อัตราคงที่ / เหมาจ่าย / ขั้นบันได) และค่ารักษามิเตอร์ตามขนาดท่อ
          </p>
        </div>
        {canManageRates && (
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
      </div>

      {/* Section 1: Rate Plans */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">
            1. ชุดอัตราค่าน้ำ ({ratePlans.length} ชุด)
          </h3>
          {!canManageRates && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              ต้องมีสิทธิ์ water.rates.manage เพื่อแก้ไข
            </span>
          )}
        </div>
        <DataTable<WaterRatePlanDto>
          data={ratePlans}
          rowKey={(r) => r.id}
          loading={loading}
          emptyText="ยังไม่มีชุดอัตราค่าน้ำ"
          searchPlaceholder="ค้นหารหัสหรือชื่อชุดอัตราค่าน้ำ..."
          columns={[
            {
              key: "code",
              header: "รหัส",
              sortValue: (r) => r.code,
              searchValue: (r) => `${r.code} ${r.name}`,
              render: (r) => (
                <span className="font-mono-num font-bold text-blue-800">{r.code}</span>
              ),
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
              header: "รูปแบบคำนวณ",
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
              key: "detail",
              header: "รายละเอียดอัตรา",
              render: (r) => (
                <span className="font-mono-num text-xs text-slate-700">
                  {r.pricing_mode === "fixed_monthly"
                    ? `${formatCurrency(r.fixed_monthly_amount)} บ./เดือน`
                    : r.pricing_mode === "flat_per_unit"
                      ? `${formatCurrency(r.flat_rate_per_unit)} บ./หน่วย`
                      : `${r.tiers.length} ช่วงขั้นบันได`}
                </span>
              ),
            },
            {
              key: "min",
              header: "ขั้นต่ำ (บาท)",
              align: "right",
              sortValue: (r) => r.min_charge,
              render: (r) => (
                <span className="font-mono-num">{formatCurrency(r.min_charge)}</span>
              ),
            },
            {
              key: "act",
              header: "จัดการ",
              align: "right",
              render: (r) =>
                canManageRates ? (
                  <div className="flex justify-end gap-1.5">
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
                    <button
                      type="button"
                      onClick={() => handleDeleteRatePlan(r)}
                      title="ลบชุดอัตราค่าน้ำ"
                      className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">อ่านอย่างเดียว</span>
                ),
            },
          ]}
        />
      </section>

      {/* Section 2: Meter Sizes & Maintenance Fees */}
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <Ruler className="h-4 w-4 text-blue-700" />
          2. ขนาดมิเตอร์และค่ารักษามิเตอร์รายเดือน ({sizes.length} ขนาด)
        </h3>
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
              placeholder="ค่ารักษา/เดือน (บาท)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
            <button
              type="button"
              disabled={savingSize}
              onClick={handleAddSize}
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {savingSize ? "กำลังบันทึก..." : "เพิ่มขนาดมิเตอร์"}
            </button>
          </div>
        )}
        <DataTable<WaterMeterSizeDto>
          data={sizes}
          rowKey={(r) => r.id}
          loading={loading}
          emptyText="ยังไม่มีข้อมูลขนาดมิเตอร์"
          searchPlaceholder="ค้นหารหัสหรือขนาดมิเตอร์..."
          columns={[
            {
              key: "code",
              header: "รหัส",
              sortValue: (r) => r.code,
              searchValue: (r) => `${r.code} ${r.label}`,
              render: (r) => <span className="font-mono-num font-semibold">{r.code}</span>,
            },
            {
              key: "label",
              header: "ขนาดมิเตอร์ / ท่อ",
              sortValue: (r) => r.label,
              render: (r) => <span className="font-medium text-slate-900">{r.label}</span>,
            },
            {
              key: "fee",
              header: "ค่ารักษามิเตอร์/เดือน (บาท)",
              align: "right",
              sortValue: (r) => r.monthly_fee,
              render: (r) => (
                <span className="font-mono-num font-semibold text-slate-900">
                  {formatCurrency(r.monthly_fee)}
                </span>
              ),
            },
            ...(canManageRates
              ? [
                  {
                    key: "act",
                    header: "จัดการ",
                    align: "right" as const,
                    render: (r: WaterMeterSizeDto) => (
                      <button
                        type="button"
                        onClick={() => handleDeleteSize(r)}
                        title="ลบขนาดมิเตอร์"
                        className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </section>

      <WaterRatePlanModal
        open={rateModalOpen}
        onClose={() => setRateModalOpen(false)}
        editing={editingRate}
        onSaved={loadAll}
      />
    </div>
  );
}
