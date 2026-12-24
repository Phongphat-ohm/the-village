import { useCallback, useEffect, useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DemographicReportDto, SessionUser, WaterMonthlyReportDto } from "../types/models";
import { api } from "../lib/api";
import { exportHouseholds, exportResidents, exportWaterBills } from "../lib/exportExcel";
import {
  currentBillingPeriod,
  extractErrorMessage,
  formatCurrency,
  formatNumber,
  formatThaiBillingPeriod,
} from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { PageLoader, Spinner } from "../components/Loading";

interface ReportsPageProps {
  user: SessionUser;
}

const PIE_COLORS = ["#1d4ed8", "#0284c7", "#0f766e", "#d97706", "#94a3b8"];

export default function ReportsPage({ user }: ReportsPageProps) {
  const canExport = hasPermission(user, "reports.export");
  const canExportWater = hasPermission(user, "water.reports.export");
  const [report, setReport] = useState<DemographicReportDto | null>(null);
  const [waterPeriod, setWaterPeriod] = useState(currentBillingPeriod());
  const [waterReport, setWaterReport] = useState<WaterMonthlyReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [data, wData] = await Promise.all([
        api.getDemographicReport(),
        hasPermission(user, "water.view")
          ? api.getWaterMonthlyReport(waterPeriod).catch(() => null)
          : Promise.resolve(null),
      ]);
      setReport(data);
      setWaterReport(wData);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, waterPeriod]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleExport(kind: "households" | "residents" | "elderly", format: "xlsx" | "csv") {
    if (exporting) return;
    setExporting(`${kind}-${format}`);
    try {
      let savedPath: string | null = null;
      if (kind === "households") {
        const list = await api.listHouseholds(null, false);
        savedPath = await exportHouseholds(list, format);
      } else if (kind === "residents") {
        const list = await api.listResidents({ status: "active" });
        savedPath = await exportResidents(list, format, "residents_active");
      } else {
        const list = await api.listResidents({ status: "active" });
        const elderly = list.filter((r) => (r.age_years ?? 0) >= 60);
        savedPath = await exportResidents(elderly, format, "residents_elderly_60plus");
      }
      if (savedPath) {
        swal.toastSuccess(`ส่งออกไฟล์เรียบร้อย: ${savedPath}`);
      } else {
        swal.toastSuccess("ดาวน์โหลดไฟล์เรียบร้อยแล้ว");
      }
    } catch (err) {
      swal.alertError("ส่งออกข้อมูลไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setExporting(null);
    }
  }

  if (loading || !report) {
    return <PageLoader label="กำลังประมวลผลรายงานสถิติประชากร..." />;
  }

  async function handleExportWater(kind: "all" | "unpaid", format: "xlsx" | "csv") {
    if (exporting) return;
    setExporting(`water-${kind}-${format}`);
    try {
      const list = await api.listWaterBills({
        billingPeriod: waterPeriod,
        status: kind === "unpaid" ? "unpaid" : undefined,
      });
      const prefix =
        kind === "unpaid" ? `water_unpaid_${waterPeriod}` : `water_bills_${waterPeriod}`;
      const savedPath = await exportWaterBills(list, waterPeriod, format, prefix);
      if (savedPath) swal.toastSuccess(`ส่งออกไฟล์เรียบร้อย: ${savedPath}`);
      else swal.toastSuccess("ดาวน์โหลดไฟล์เรียบร้อยแล้ว");
    } catch (err) {
      swal.alertError("ส่งออกข้อมูลประปาไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">รายงานสถิติประชากรและส่งออกข้อมูล</h1>
          <p className="text-xs text-slate-600">
            วิเคราะห์โครงสร้างประชากรแยกตามคุ้ม ช่วงอายุ เพศ และกลุ่มเปราะบาง พร้อมส่งออก Excel/CSV
          </p>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
        {[
          { label: "ครัวเรือนใช้งาน", val: report.total_households, unit: "หลัง" },
          { label: "ประชากรอาศัยจริง", val: report.total_active_residents, unit: "คน" },
          { label: "เพศชาย", val: report.male_count, unit: "คน" },
          { label: "เพศหญิง", val: report.female_count, unit: "คน" },
          { label: "อื่น ๆ", val: report.other_gender_count, unit: "คน" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"
          >
            <div className="text-xs font-semibold text-slate-600">{item.label}</div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono-num text-2xl font-bold text-slate-900">
                {formatNumber(item.val)}
              </span>
              <span className="text-xs text-slate-500">{item.unit}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7">
          <h2 className="mb-4 text-sm font-bold text-slate-900">
            จำนวนครัวเรือนและประชากรแยกตามคุ้ม / โซน
          </h2>
          {report.by_zone.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500">
              ยังไม่มีข้อมูลคุ้มในระบบ
            </div>
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.by_zone}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="zone_name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="households" name="ครัวเรือน" fill="#64748b" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="residents" name="ประชากร" fill="#1d4ed8" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-5">
          <h2 className="mb-4 text-sm font-bold text-slate-900">สัดส่วนประชากรตามช่วงอายุ</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={report.by_age_band}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="45%"
                  outerRadius={84}
                  label={({ value }) => (value ? String(value) : "")}
                >
                  {report.by_age_band.map((entry, idx) => (
                    <Cell key={entry.key} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Vulnerability Breakdown */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-bold text-slate-900">
          สรุปกลุ่มเปราะบางและผู้ได้รับสวัสดิการ
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {report.by_vulnerability.map((v) => (
            <div key={v.key} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-xs font-medium text-slate-600">{v.label}</div>
              <div className="font-mono-num mt-1 text-xl font-bold text-blue-800">
                {formatNumber(v.count)} <span className="text-xs font-normal text-slate-500">คน</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Export Section */}
      {canExport && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-blue-700" />
            <h2 className="text-sm font-bold text-slate-900">
              ส่งออกไฟล์ทะเบียนข้อมูล (เคารพสิทธิ์ PDPA เลขบัตรประชาชน)
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {[
              {
                kind: "households" as const,
                title: "ทะเบียนบ้านเลขที่ทั้งหมด",
                desc: "รหัสครัวเรือน บ้านเลขที่ คุ้ม เจ้าบ้าน จำนวนสมาชิก",
              },
              {
                kind: "residents" as const,
                title: "ทะเบียนประชากรอาศัยจริง",
                desc: "รายชื่อลูกบ้าน เลขบัตร (ตามสิทธิ์) วันเกิด อายุ อาชีพ",
              },
              {
                kind: "elderly" as const,
                title: "รายชื่อผู้สูงอายุ (60 ปีขึ้นไป)",
                desc: "คัดกรองเฉพาะผู้สูงอายุสำหรับงานเบี้ยยังชีพและสวัสดิการ",
              },
            ].map((card) => (
              <div
                key={card.kind}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-4"
              >
                <div>
                  <div className="text-sm font-bold text-slate-900">{card.title}</div>
                  <div className="mt-1 text-xs text-slate-600">{card.desc}</div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => handleExport(card.kind, "xlsx")}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {exporting === `${card.kind}-xlsx` ? (
                      <Spinner className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => handleExport(card.kind, "csv")}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Phase 8: Village Waterworks Monthly Summary & Export */}
      {waterReport && (
        <div className="space-y-4 rounded-2xl border border-blue-200/80 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                รายงานสรุปประปาหมู่บ้าน ({formatThaiBillingPeriod(waterPeriod)})
              </h2>
              <p className="text-xs text-slate-600">
                ยอดใช้น้ำ ยอดเก็บได้ และยอดค้างชำระแยกตามคุ้ม พร้อมส่งออก Excel/CSV
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={waterPeriod}
                onChange={(e) => setWaterPeriod(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono-num"
              />
              {canExportWater && (
                <>
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => handleExportWater("all", "xlsx")}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" /> บิลทั้งหมด (.xlsx)
                  </button>
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => handleExportWater("unpaid", "xlsx")}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" /> ค้างชำระ (.xlsx)
                  </button>
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => handleExportWater("all", "csv")}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    CSV
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-600">หน่วยใช้น้ำรวม</div>
              <div className="font-mono-num text-xl font-bold text-blue-800">
                {formatNumber(waterReport.total_units)} หน่วย
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-600">ยอดเรียกเก็บรวม</div>
              <div className="font-mono-num text-xl font-bold text-slate-900">
                {formatCurrency(waterReport.total_billed)} บ.
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <div className="text-xs text-emerald-800">เก็บเงินได้แล้ว ({waterReport.paid_bills} บิล)</div>
              <div className="font-mono-num text-xl font-bold text-emerald-800">
                {formatCurrency(waterReport.total_paid)} บ.
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <div className="text-xs text-amber-800">ค้างชำระ ({waterReport.unpaid_bills} บิล)</div>
              <div className="font-mono-num text-xl font-bold text-amber-800">
                {formatCurrency(waterReport.total_unpaid)} บ.
              </div>
            </div>
          </div>

          {waterReport.by_zone.length > 0 && (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={waterReport.by_zone}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="zone_name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="paid_amount" name="เก็บได้แล้ว (บาท)" fill="#059669" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="unpaid_amount" name="ค้างชำระ (บาท)" fill="#d97706" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
