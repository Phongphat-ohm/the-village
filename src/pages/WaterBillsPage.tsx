import { useCallback, useEffect, useState } from "react";
import { Ban, Banknote, ClipboardList, Droplets, FileSpreadsheet, Printer } from "lucide-react";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { WaterBatchPrintModal } from "../components/water/WaterBatchPrintModal";
import { WaterBulkReadingModal } from "../components/water/WaterBulkReadingModal";
import { WaterPayBillModal } from "../components/water/WaterPayBillModal";
import { WaterReadingSheetModal } from "../components/water/WaterReadingSheetModal";
import { WaterReceiptModal } from "../components/water/WaterReceiptModal";
import { api } from "../lib/api";
import {
  currentBillingPeriod,
  extractErrorMessage,
  formatCurrency,
  formatThaiBillingPeriod,
  formatThaiDate,
} from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { swal } from "../lib/swal";
import { useCapabilities } from "../lib/transport/runtime";
import type {
  PublicBranding,
  SessionUser,
  WaterBillDto,
  WaterMeterDto,
  WaterMonthlyReportDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../types/models";

interface Props {
  user: SessionUser;
  branding: PublicBranding | null;
}

export function WaterBillsPage({ user, branding }: Props) {
  const [period, setPeriod] = useState(currentBillingPeriod());
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [bills, setBills] = useState<WaterBillDto[]>([]);
  const [meters, setMeters] = useState<WaterMeterDto[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [ratePlans, setRatePlans] = useState<WaterRatePlanDto[]>([]);
  const [summary, setSummary] = useState<WaterMonthlyReportDto | null>(null);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [batchPrintOpen, setBatchPrintOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<WaterBillDto | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<WaterBillDto | null>(null);

  const readOnly = useCapabilities().readOnlyMode;
  const canRead = !readOnly && hasPermission(user, "water.readings.create");
  const canPay = !readOnly && hasPermission(user, "water.bills.pay");
  const canVoid = !readOnly && hasPermission(user, "water.bills.void");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bList, mList, zList, rList, rep] = await Promise.all([
        api.listWaterBills({ billingPeriod: period }),
        api.listWaterMeters(),
        api.listZones(),
        api.listWaterRatePlans(),
        api.getWaterMonthlyReport(period),
      ]);
      setBills(bList);
      setMeters(mList);
      setZones(zList);
      setRatePlans(rList);
      setSummary(rep);
    } catch (err) {
      await swal.alertError("โหลดข้อมูลบิลค่าน้ำไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleVoid(bill: WaterBillDto) {
    const reason = await swal.promptReason(
      `ยกเลิกบิล ${bill.bill_no}`,
      "กรุณาระบุเหตุผลการยกเลิกบิล/ใบเสร็จค่าน้ำ"
    );
    if (!reason) return;
    try {
      await api.voidWaterBill(bill.id, reason);
      swal.toastSuccess(`ยกเลิกบิล ${bill.bill_no} เรียบร้อยแล้ว`);
      void loadData();
    } catch (err) {
      await swal.alertError("ยกเลิกบิลไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const filteredBills =
    statusFilter === "all" ? bills : bills.filter((b) => b.status === statusFilter);

  const columns: ColumnDef<WaterBillDto>[] = [
    {
      key: "bill_no",
      header: "เลขที่บิล",
      sortValue: (r) => r.bill_no,
      searchValue: (r) => `${r.bill_no} ${r.meter_code} ${r.house_no_snapshot}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-bold text-blue-800">{r.bill_no}</div>
          <div className="font-mono-num text-[11px] text-slate-500">
            มิเตอร์: {r.meter_code}
          </div>
        </div>
      ),
    },
    {
      key: "house",
      header: "บ้านเลขที่ / ผู้ใช้น้ำ",
      sortValue: (r) => r.house_no_snapshot,
      searchValue: (r) => `${r.house_no_snapshot} ${r.owner_name_snapshot} ${r.zone_name_snapshot}`,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">
            บ้าน {r.house_no_snapshot} ({r.zone_name_snapshot})
          </div>
          <div className="text-xs text-slate-500">{r.owner_name_snapshot}</div>
        </div>
      ),
    },
    {
      key: "reading",
      header: "เลขมิเตอร์ / หน่วยใช้",
      align: "right",
      sortValue: (r) => r.units_used,
      render: (r) => (
        <div>
          <div className="font-mono-num text-xs text-slate-600">
            {r.prev_reading} → {r.curr_reading}
          </div>
          <div className="font-mono-num font-semibold text-slate-900">
            {r.units_used.toLocaleString("th-TH")} หน่วย
          </div>
        </div>
      ),
    },
    {
      key: "total",
      header: "ยอดรวมสุทธิ (บาท)",
      align: "right",
      sortValue: (r) => r.total_amount,
      render: (r) => (
        <div>
          <div className="font-mono-num font-bold text-slate-900">
            {formatCurrency(r.total_amount)}
          </div>
          <div className="font-mono-num text-[11px] text-slate-500">
            น้ำ {formatCurrency(r.water_charge)} + รักษา {formatCurrency(r.maintenance_fee)}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) =>
        r.status === "paid" ? (
          <div>
            <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
              ชำระแล้ว
            </span>
            {r.paid_date && (
              <div className="mt-0.5 font-mono-num text-[11px] text-slate-500">
                {formatThaiDate(r.paid_date)}
              </div>
            )}
          </div>
        ) : r.status === "voided" ? (
          <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
            ยกเลิก
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            รอชำระ
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (r) => (
        <div className="flex justify-end gap-1">
          {canPay && r.status === "unpaid" && (
            <button
              type="button"
              onClick={() => setPayTarget(r)}
              title="รับชำระเงิน"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Banknote className="h-3.5 w-3.5" /> ชำระ
            </button>
          )}
          <button
            type="button"
            onClick={() => setReceiptTarget(r)}
            title="พิมพ์ A5 แนวนอน"
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
          >
            <Printer className="h-3.5 w-3.5" /> A5
          </button>
          {canVoid && r.status !== "voided" && (
            <button
              type="button"
              onClick={() => handleVoid(r)}
              title="ยกเลิกบิล"
              className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
            >
              <Ban className="h-4 w-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Droplets className="h-5 w-5 text-blue-700" />
            จดมิเตอร์และบิลค่าน้ำประปา
          </h2>
          <p className="text-sm text-slate-500">
            รอบบิล {formatThaiBillingPeriod(period)} • พิมพ์ใบจด A4 ลงพื้นที่, กรอกเลขรายคุ้ม และพิมพ์ใบเสร็จ A5 แนวนอน
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num"
          />
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100"
          >
            <FileSpreadsheet className="h-4 w-4" /> ใบจดมิเตอร์ (A4)
          </button>
          <button
            type="button"
            disabled={bills.length === 0}
            onClick={() => setBatchPrintOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Printer className="h-4 w-4 text-blue-700" /> พิมพ์ใบแจ้งหนี้แบบชุด
          </button>
          {canRead && (
            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              <ClipboardList className="h-4 w-4" /> จดมิเตอร์รายคุ้ม
            </button>
          )}
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["จดแล้ว / มิเตอร์", `${summary.billed_meters} / ${summary.active_meters}`, "text-slate-900"],
            ["หน่วยใช้น้ำรวม", `${summary.total_units.toLocaleString("th-TH")} หน่วย`, "text-blue-800"],
            ["ยอดเรียกเก็บรวม", `${formatCurrency(summary.total_billed)} บ.`, "text-slate-900"],
            ["เก็บเงินได้แล้ว", `${formatCurrency(summary.total_paid)} บ.`, "text-emerald-700"],
            ["ค้างชำระ", `${formatCurrency(summary.total_unpaid)} บ.`, "text-amber-700"],
          ].map(([label, val, cls]) => (
            <div key={label} className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">{label}</div>
              <div className={`mt-1 font-mono-num text-lg font-bold ${cls}`}>{val}</div>
            </div>
          ))}
        </div>
      )}

      <DataTable<WaterBillDto>
        data={filteredBills}
        rowKey={(r) => r.id}
        loading={loading}
        columns={columns}
        emptyText={`ยังไม่มีบิลค่าน้ำประปาสำหรับรอบ ${formatThaiBillingPeriod(period)}`}
        searchPlaceholder="ค้นหาเลขที่บิล, รหัสมิเตอร์, บ้านเลขที่, เจ้าบ้าน..."
        filterSlot={
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="all">ทุกสถานะ</option>
            <option value="unpaid">รอชำระ</option>
            <option value="paid">ชำระแล้ว</option>
            <option value="voided">ยกเลิก</option>
          </select>
        }
      />

      <WaterReadingSheetModal
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        billingPeriod={period}
        meters={meters}
        zones={zones}
        branding={branding}
      />
      <WaterBatchPrintModal
        open={batchPrintOpen}
        onClose={() => setBatchPrintOpen(false)}
        billingPeriod={period}
        bills={bills}
        zones={zones}
        branding={branding}
      />
      <WaterBulkReadingModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        billingPeriod={period}
        meters={meters}
        zones={zones}
        ratePlans={ratePlans}
        existingBills={bills}
        onSaved={loadData}
      />
      <WaterPayBillModal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        bill={payTarget}
        onPaid={(paidBill) => {
          void loadData();
          setReceiptTarget(paidBill);
        }}
      />
      <WaterReceiptModal
        open={!!receiptTarget}
        onClose={() => setReceiptTarget(null)}
        bill={receiptTarget}
        branding={branding}
      />
    </div>
  );
}
