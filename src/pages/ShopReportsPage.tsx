import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FileSpreadsheet, PieChart as PieIcon } from "lucide-react";
import type { ShopReportSummary } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache, setShopCache } from "../lib/shopCache";
import { formatBaht, paymentMethodLabel } from "../lib/pdfShopReceipt";
import { exportShopReportExcel } from "../lib/exportShopExcel";
import { swal } from "../lib/swal";
import { ThaiDateInput } from "../components/ThaiDateInput";

const CHART_COLORS = ["#1d4ed8", "#059669", "#d97706", "#7c3aed", "#dc2626", "#0891b2"];

export default function ShopReportsPage() {
  const now = new Date();
  const [startDate, setStartDate] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`);
  const [endDate, setEndDate] = useState(now.toISOString().slice(0, 10));
  const [summary, setSummary] = useState<ShopReportSummary | null>(
    () =>
      getShopCache<ShopReportSummary>(
        `report_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01_${now.toISOString().slice(0, 10)}`
      )
  );

  const load = useCallback(async () => {
    try {
      const data = await shopApi.getReportSummary(startDate, endDate);
      setShopCache(`report_${startDate}_${endDate}`, data);
      setSummary(data);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  }, [startDate, endDate]);

  useEffect(() => {
    load();
  }, [load]);

  const paymentData =
    summary?.by_payment_method.map((p) => ({
      name: paymentMethodLabel(p.method),
      value: p.amount,
    })) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <PieIcon className="h-5 w-5 text-blue-700" />
            รายงานและกราฟวิเคราะห์ร้านค้า
          </h1>
          <p className="text-sm text-slate-500">สรุปยอดขาย กำไรขั้นต้น หมวดหมู่ ช่องทางชำระเงิน และสินค้าขายดี Top 10</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-36"><ThaiDateInput value={startDate} onChange={setStartDate} /></div>
          <span className="text-sm text-slate-400">ถึง</span>
          <div className="w-36"><ThaiDateInput value={endDate} onChange={setEndDate} /></div>
          {summary && (
            <button
              type="button"
              onClick={() => exportShopReportExcel(summary)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-4 w-4" /> ส่งออก Excel
            </button>
          )}
        </div>
      </div>

      {summary && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">ยอดขายสุทธิ (บาท)</div>
              <div className="mt-1 text-2xl font-bold font-mono-num text-blue-700">{formatBaht(summary.total_revenue)}</div>
              <div className="text-xs text-slate-400 font-mono-num">{summary.total_bills} บิล</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">กำไรขั้นต้น (บาท)</div>
              <div className="mt-1 text-2xl font-bold font-mono-num text-emerald-700">{formatBaht(summary.gross_profit)}</div>
              <div className="text-xs text-slate-400 font-mono-num">ต้นทุน {formatBaht(summary.total_cost)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">มูลค่าสต็อกคงคลัง (บาท)</div>
              <div className="mt-1 text-2xl font-bold font-mono-num text-slate-900">{formatBaht(summary.total_inventory_value)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">ลูกหนี้เงินเชื่อคงค้าง (บาท)</div>
              <div className="mt-1 text-2xl font-bold font-mono-num text-amber-700">{formatBaht(summary.total_credit_outstanding)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold text-slate-900 mb-3">แนวโน้มยอดขายและกำไรขั้นต้นรายวัน</h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={summary.daily_sales}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="revenue" name="ยอดขาย" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                    <Line type="monotone" dataKey="profit" name="กำไรขั้นต้น" stroke="#059669" strokeWidth={2} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold text-slate-900 mb-3">สัดส่วนยอดขายตามช่องทางชำระเงิน</h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={paymentData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label>
                      {paymentData.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold text-slate-900 mb-3">ยอดขายตามหมวดหมู่สินค้า</h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.by_category}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="category_name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="revenue" name="ยอดขาย (บาท)" fill="#0891b2" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold text-slate-900 mb-3">สินค้าขายดี 10 อันดับแรก (บาท)</h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.top_products} layout="vertical" margin={{ left: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="product_name" width={110} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="revenue" name="ยอดขาย" fill="#7c3aed" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
