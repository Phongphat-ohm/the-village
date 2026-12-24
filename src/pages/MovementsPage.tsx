import { useCallback, useEffect, useState } from "react";
import type { MovementDto } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatThaiDate, formatThaiDateTime } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { ThaiDateInput } from "../components/ThaiDateInput";

const MOVEMENT_META: Record<string, { label: string; cls: string }> = {
  move_in: { label: "ย้ายเข้า", cls: "bg-blue-100 text-blue-800" },
  move_out: { label: "ย้ายออก", cls: "bg-slate-100 text-slate-700" },
  transfer_house: { label: "ย้ายบ้านเลขที่", cls: "bg-amber-100 text-amber-800" },
  change_head: { label: "เปลี่ยนเจ้าบ้าน", cls: "bg-blue-100 text-blue-800" },
  deceased: { label: "แจ้งเสียชีวิต", cls: "bg-red-100 text-red-700" },
  status_change: { label: "เปลี่ยนสถานะ", cls: "bg-amber-100 text-amber-800" },
};

export function MovementsPage() {
  const [rows, setRows] = useState<MovementDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [movementType, setMovementType] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listResidentMovements({
        movementType: movementType === "all" ? null : movementType,
        dateFrom: dateFrom || null,
        dateTo: dateTo || null,
      });
      setRows(list);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [movementType, dateFrom, dateTo]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const columns: ColumnDef<MovementDto>[] = [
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
      sortable: true,
      sortValue: (m) => m.movement_type,
      render: (m) => {
        const meta = MOVEMENT_META[m.movement_type] ?? {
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
      header: "ชื่อลูกบ้าน (Snapshot)",
      sortable: true,
      sortValue: (m) => m.resident_name_snapshot,
      render: (m) => <span className="font-semibold text-slate-900">{m.resident_name_snapshot}</span>,
    },
    {
      key: "houses",
      header: "บ้านเลขที่เดิม → ปลายทาง",
      className: "font-mono-num text-xs whitespace-nowrap",
      searchValue: (m) => `${m.from_house_no_snapshot ?? ""} ${m.to_house_no_snapshot ?? ""}`,
      render: (m) =>
        m.from_house_no_snapshot && m.to_house_no_snapshot
          ? `${m.from_house_no_snapshot} → ${m.to_house_no_snapshot}`
          : m.to_house_no_snapshot
            ? `→ ${m.to_house_no_snapshot}`
            : m.from_house_no_snapshot
              ? `${m.from_house_no_snapshot} →`
              : "-",
    },
    {
      key: "reason",
      header: "เหตุผล / หมายเหตุ",
      render: (m) => <span className="text-xs text-slate-700">{m.reason}</span>,
    },
    {
      key: "recorded_by",
      header: "ผู้บันทึก / เวลา",
      className: "whitespace-nowrap text-xs",
      render: (m) => (
        <div>
          <div className="font-semibold text-slate-800">{m.recorded_by}</div>
          <div className="font-mono-num text-[11px] text-slate-500">
            {formatThaiDateTime(m.created_at)}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">ประวัติการย้ายเข้า-ย้ายออกและเปลี่ยนเจ้าบ้าน</h1>
        <p className="text-xs text-slate-600">
          บันทึกแบบ Append-Only เก็บชื่อและบ้านเลขที่ ณ วันที่เกิดรายการเพื่อใช้อ้างอิงย้อนหลัง
        </p>
      </div>

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(m) => m.id}
        loading={loading}
        searchPlaceholder="ค้นหาชื่อลูกบ้าน, บ้านเลขที่, เหตุผล..."
        emptyText="ไม่พบประวัติการเคลื่อนไหวในช่วงเวลาที่เลือก"
        filterSlot={
          <>
            <select
              aria-label="กรองตามประเภทความเคลื่อนไหว"
              value={movementType}
              onChange={(e) => setMovementType(e.target.value)}
              className="h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">ทุกประเภท</option>
              <option value="move_in">ย้ายเข้า</option>
              <option value="transfer_house">ย้ายบ้านเลขที่</option>
              <option value="change_head">เปลี่ยนเจ้าบ้าน</option>
              <option value="move_out">ย้ายออก</option>
              <option value="deceased">แจ้งเสียชีวิต</option>
            </select>
            <ThaiDateInput
              value={dateFrom}
              onChange={setDateFrom}
              placeholder="ตั้งแต่วันที่"
              size="sm"
              className="w-40"
            />
            <ThaiDateInput
              value={dateTo}
              onChange={setDateTo}
              placeholder="ถึงวันที่"
              size="sm"
              className="w-40"
            />
          </>
        }
      />
    </div>
  );
}
