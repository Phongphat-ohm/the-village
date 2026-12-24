import { useCallback, useEffect, useState } from "react";
import { Building2, FileBadge, HeartHandshake, MapPin, Users } from "lucide-react";
import type { AppTab, DashboardSummaryDto, MovementDto } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatNumber, formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { MasterDataReadinessBanner } from "../components/MasterDataReadinessBanner";

interface DashboardPageProps {
  orgName: string;
  onNavigate: (tab: AppTab) => void;
}

const MOVEMENT_LABEL: Record<string, { label: string; cls: string }> = {
  move_in: { label: "ย้ายเข้า", cls: "bg-blue-100 text-blue-800" },
  move_out: { label: "ย้ายออก", cls: "bg-slate-100 text-slate-700" },
  transfer_house: { label: "ย้ายบ้านเลขที่", cls: "bg-amber-100 text-amber-800" },
  change_head: { label: "เปลี่ยนเจ้าบ้าน", cls: "bg-blue-100 text-blue-800" },
  deceased: { label: "แจ้งเสียชีวิต", cls: "bg-red-100 text-red-700" },
  status_change: { label: "เปลี่ยนสถานะ", cls: "bg-amber-100 text-amber-800" },
};

export function DashboardPage({ orgName, onNavigate }: DashboardPageProps) {
  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getDashboardSummary();
      setSummary(data);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const kpis = [
    {
      label: "คุ้ม / โซน",
      value: summary?.active_zones ?? 0,
      unit: "คุ้ม",
      Icon: MapPin,
      accent: "bg-slate-100 text-slate-700",
      tab: "zones" as AppTab,
    },
    {
      label: "บ้านเลขที่ใช้งาน",
      value: summary?.active_households ?? 0,
      unit: "หลัง",
      Icon: Building2,
      accent: "bg-blue-100 text-blue-700",
      tab: "households" as AppTab,
    },
    {
      label: "ประชากรอาศัยจริง",
      value: summary?.active_residents ?? 0,
      unit: "คน",
      Icon: Users,
      accent: "bg-emerald-100 text-emerald-700",
      tab: "residents" as AppTab,
    },
    {
      label: "ผู้สูงอายุ (60+ ปี)",
      value: summary?.elderly_count ?? 0,
      unit: "คน",
      Icon: HeartHandshake,
      accent: "bg-amber-100 text-amber-700",
      tab: "reports" as AppTab,
    },
    {
      label: "หนังสือรับรองเดือนนี้",
      value: summary?.certificates_this_month ?? 0,
      unit: "ฉบับ",
      Icon: FileBadge,
      accent: "bg-blue-100 text-blue-700",
      tab: "certificates" as AppTab,
    },
  ];

  const movementCols: ColumnDef<MovementDto>[] = [
    {
      key: "effective_date",
      header: "วันที่มีผล",
      sortable: true,
      sortValue: (m) => m.effective_date,
      className: "font-mono-num whitespace-nowrap",
      render: (m) => formatThaiDate(m.effective_date),
    },
    {
      key: "movement_type",
      header: "ประเภท",
      render: (m) => {
        const meta = MOVEMENT_LABEL[m.movement_type] ?? {
          label: m.movement_type,
          cls: "bg-slate-100 text-slate-700",
        };
        return (
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.cls}`}>
            {meta.label}
          </span>
        );
      },
    },
    {
      key: "resident_name_snapshot",
      header: "ชื่อลูกบ้าน",
      render: (m) => <span className="font-semibold text-slate-900">{m.resident_name_snapshot}</span>,
    },
    {
      key: "houses",
      header: "บ้านเลขที่",
      className: "font-mono-num text-xs",
      render: (m) =>
        m.from_house_no_snapshot && m.to_house_no_snapshot
          ? `${m.from_house_no_snapshot} → ${m.to_house_no_snapshot}`
          : m.to_house_no_snapshot || m.from_house_no_snapshot || "-",
    },
    {
      key: "reason",
      header: "เหตุผล / หมายเหตุ",
      render: (m) => <span className="text-xs text-slate-600">{m.reason}</span>,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">ภาพรวมหมู่บ้าน — {orgName}</h1>
        <p className="text-xs text-slate-600">
          สรุปจำนวนครัวเรือน ประชากร และความเคลื่อนไหวล่าสุดในระบบทะเบียน
        </p>
      </div>

      {summary && (
        <MasterDataReadinessBanner
          activeZones={summary.active_zones}
          activeHouseholds={summary.active_households}
          onNavigate={onNavigate}
        />
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((k) => {
          const Icon = k.Icon;
          return (
            <button
              key={k.label}
              type="button"
              onClick={() => onNavigate(k.tab)}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-xs transition-colors hover:border-blue-300"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">{k.label}</span>
                <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${k.accent}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="font-mono-num text-2xl font-bold text-slate-900">
                  {loading ? "—" : formatNumber(k.value)}
                </span>
                <span className="text-xs text-slate-500">{k.unit}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Recent Movements */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">ความเคลื่อนไหวประชากรล่าสุด</h2>
          <button
            type="button"
            onClick={() => onNavigate("movements")}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            ดูประวัติทั้งหมด →
          </button>
        </div>
        <DataTable
          data={summary?.recent_movements ?? []}
          columns={movementCols}
          rowKey={(m) => m.id}
          loading={loading}
          searchable={false}
          emptyText="ยังไม่มีประวัติการย้ายเข้า-ย้ายออกในระบบ"
          defaultPageSize={10}
        />
      </div>
    </div>
  );
}
