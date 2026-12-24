import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Edit2, Plus, Power } from "lucide-react";
import type { SessionUser, ZoneDto } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatNumber } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { ZoneFormModal } from "../components/zones/ZoneFormModal";

interface ZonesPageProps {
  user: SessionUser;
}

export function ZonesPage({ user }: ZonesPageProps) {
  const caps = useCapabilities();
  const canManage = caps.canWrite && hasPermission(user, "zones.manage");
  const searchRef = useRef<HTMLInputElement>(null);

  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("active");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ZoneDto | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listZones(false);
      setZones(list);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpen) return;
      if ((e.key === "F2" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n")) && canManage) {
        e.preventDefault();
        setEditing(null);
        setModalOpen(true);
      } else if (e.key === "F3" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, canManage]);

  const filtered = useMemo(() => {
    if (statusFilter === "active") return zones.filter((z) => z.is_active);
    if (statusFilter === "inactive") return zones.filter((z) => !z.is_active);
    return zones;
  }, [zones, statusFilter]);

  async function handleToggle(zone: ZoneDto) {
    const next = !zone.is_active;
    const ok = await swal.confirm({
      title: next ? `เปิดใช้งานคุ้ม ${zone.name}?` : `ปิดใช้งานคุ้ม ${zone.name}?`,
      text: next
        ? "คุ้มนี้จะสามารถเลือกใช้งานในการลงทะเบียนบ้านเลขที่ได้อีกครั้ง"
        : "คุ้มที่ปิดใช้งานจะไม่สามารถเลือกเพิ่มบ้านเลขที่ใหม่ได้",
      confirmText: next ? "เปิดใช้งาน" : "ปิดใช้งาน",
      danger: !next,
    });
    if (!ok) return;
    try {
      await api.toggleZoneActive(zone.id, next);
      swal.toastSuccess(next ? "เปิดใช้งานคุ้มเรียบร้อยแล้ว" : "ปิดใช้งานคุ้มเรียบร้อยแล้ว");
      loadData();
    } catch (err) {
      swal.alertError("ดำเนินการไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const columns: ColumnDef<ZoneDto>[] = [
    {
      key: "code",
      header: "รหัสคุ้ม",
      sortable: true,
      sortValue: (z) => z.code,
      className: "font-mono-num font-semibold text-blue-800",
      render: (z) => z.code,
    },
    {
      key: "name",
      header: "ชื่อคุ้ม / โซน",
      sortable: true,
      sortValue: (z) => z.name,
      searchValue: (z) => `${z.name} ${z.description}`,
      render: (z) => (
        <div>
          <div className="font-semibold text-slate-900">{z.name}</div>
          {z.description && <div className="text-xs text-slate-500">{z.description}</div>}
        </div>
      ),
    },
    {
      key: "leader_name",
      header: "หัวหน้าคุ้ม",
      sortable: true,
      sortValue: (z) => z.leader_name,
      render: (z) => z.leader_name || <span className="text-slate-400">-</span>,
    },
    {
      key: "household_count",
      header: "บ้านเลขที่",
      align: "right",
      sortable: true,
      sortValue: (z) => z.household_count,
      className: "font-mono-num",
      render: (z) => formatNumber(z.household_count),
    },
    {
      key: "resident_count",
      header: "ประชากร",
      align: "right",
      sortable: true,
      sortValue: (z) => z.resident_count,
      className: "font-mono-num",
      render: (z) => formatNumber(z.resident_count),
    },
    {
      key: "is_active",
      header: "สถานะ",
      align: "center",
      sortable: true,
      sortValue: (z) => (z.is_active ? 1 : 0),
      render: (z) =>
        z.is_active ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            ใช้งาน
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
            ปิดใช้งาน
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (z) =>
        canManage ? (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setEditing(z);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggle(z)}
              title={z.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
              className={`inline-flex items-center rounded-lg border p-1.5 ${
                z.is_active
                  ? "border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
              }`}
            >
              <Power className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">-</span>
        ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ข้อมูลคุ้ม / โซนภายในหมู่บ้าน</h1>
          <p className="text-xs text-slate-600">
            แบ่งกลุ่มบ้านเลขที่และประชากรตามคุ้มเพื่อใช้วิเคราะห์สถิติและบริหารจัดการ
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>เพิ่มคุ้มใหม่</span>
            <kbd className="hidden rounded bg-blue-800 px-1.5 py-0.5 font-mono-num text-[10px] text-blue-100 sm:inline">
              F2
            </kbd>
          </button>
        )}
      </div>

      <DataTable
        data={filtered}
        columns={columns}
        rowKey={(z) => z.id}
        loading={loading}
        searchInputRef={searchRef}
        searchPlaceholder="ค้นหารหัสคุ้ม, ชื่อคุ้ม, หัวหน้าคุ้ม... (F3)"
        emptyText="ยังไม่มีข้อมูลคุ้มในระบบ"
        filterSlot={
          <select
            aria-label="กรองตามสถานะคุ้ม"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "inactive")}
            className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="active">เฉพาะคุ้มที่ใช้งาน</option>
            <option value="all">ทุกสถานะ</option>
            <option value="inactive">ปิดใช้งาน</option>
          </select>
        }
      />

      <ZoneFormModal
        open={modalOpen}
        editing={editing}
        onClose={() => setModalOpen(false)}
        onSaved={loadData}
      />
    </div>
  );
}
