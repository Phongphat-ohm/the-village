import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Edit2, Eye, Plus, Power } from "lucide-react";
import type { HouseholdDto, SessionUser, ZoneDto } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatNumber } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { Autocomplete } from "../components/Autocomplete";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { HouseholdDetailModal } from "../components/households/HouseholdDetailModal";
import { HouseholdFormModal } from "../components/households/HouseholdFormModal";

interface HouseholdsPageProps {
  user: SessionUser;
}

const HOUSE_TYPE_LABEL: Record<string, string> = {
  owned: "บ้านส่วนตัว",
  rented: "บ้านเช่า",
  official: "บ้านพักราชการ",
  other: "อื่น ๆ",
};

export function HouseholdsPage({ user }: HouseholdsPageProps) {
  const caps = useCapabilities();
  const canCreate = caps.canWrite && hasPermission(user, "households.create");
  const canEdit = caps.canWrite && hasPermission(user, "households.edit");
  const canDeactivate = caps.canWrite && hasPermission(user, "households.deactivate");
  const searchRef = useRef<HTMLInputElement>(null);

  const [households, setHouseholds] = useState<HouseholdDto[]>([]);
  const [zones, setZones] = useState<ZoneDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [zoneFilter, setZoneFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | "inactive">("active");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<HouseholdDto | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [hhList, zoneList] = await Promise.all([
        api.listHouseholds(null, false),
        api.listZones(false),
      ]);
      setHouseholds(hhList);
      setZones(zoneList);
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
      if (formOpen || detailId !== null) return;
      if ((e.key === "F2" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n")) && canCreate) {
        e.preventDefault();
        setEditing(null);
        setFormOpen(true);
      } else if (e.key === "F3" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formOpen, detailId, canCreate]);

  const zoneOptions = useMemo(
    () =>
      zones.map((z) => ({
        value: z.id,
        label: z.name,
        sublabel: z.code,
        keywords: `${z.code} ${z.name}`,
      })),
    [zones]
  );

  const filtered = useMemo(() => {
    return households.filter((h) => {
      if (zoneFilter !== null && h.zone_id !== zoneFilter) return false;
      if (statusFilter === "active" && !h.is_active) return false;
      if (statusFilter === "inactive" && h.is_active) return false;
      return true;
    });
  }, [households, zoneFilter, statusFilter]);

  async function handleToggle(h: HouseholdDto) {
    const next = !h.is_active;
    const ok = await swal.confirm({
      title: next ? `เปิดใช้งานบ้านเลขที่ ${h.house_no}?` : `ปิดใช้งานบ้านเลขที่ ${h.house_no}?`,
      text: next
        ? "บ้านเลขที่นี้จะกลับมาใช้งานในระบบทะเบียนได้อีกครั้ง"
        : "ไม่สามารถปิดใช้งานได้หากยังมีประชากรอาศัยอยู่",
      confirmText: next ? "เปิดใช้งาน" : "ปิดใช้งาน",
      danger: !next,
    });
    if (!ok) return;
    try {
      await api.toggleHouseholdActive(h.id, next);
      swal.toastSuccess(next ? "เปิดใช้งานบ้านเลขที่เรียบร้อยแล้ว" : "ปิดใช้งานบ้านเลขที่เรียบร้อยแล้ว");
      loadData();
    } catch (err) {
      swal.alertError("ดำเนินการไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const columns: ColumnDef<HouseholdDto>[] = [
    {
      key: "household_code",
      header: "รหัสครัวเรือน",
      sortable: true,
      sortValue: (h) => h.household_code,
      className: "font-mono-num text-xs font-semibold text-blue-800",
      render: (h) => h.household_code,
    },
    {
      key: "house_no",
      header: "บ้านเลขที่",
      sortable: true,
      sortValue: (h) => h.house_no,
      searchValue: (h) => `${h.house_no} ${h.address_detail}`,
      render: (h) => (
        <div>
          <div className="font-mono-num font-bold text-slate-900">{h.house_no}</div>
          {h.address_detail && (
            <div className="max-w-[240px] truncate text-xs text-slate-500">{h.address_detail}</div>
          )}
        </div>
      ),
    },
    {
      key: "zone_name",
      header: "คุ้ม / โซน",
      sortable: true,
      sortValue: (h) => h.zone_code,
      searchValue: (h) => `${h.zone_code} ${h.zone_name}`,
      render: (h) => (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700">
          <span className="font-mono-num rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600">
            {h.zone_code}
          </span>
          <span>{h.zone_name}</span>
        </span>
      ),
    },
    {
      key: "head_full_name",
      header: "เจ้าบ้าน",
      sortable: true,
      sortValue: (h) => h.head_full_name ?? "",
      render: (h) =>
        h.head_full_name ? (
          <span className="font-medium text-slate-900">{h.head_full_name}</span>
        ) : (
          <span className="text-xs text-amber-700">ยังไม่ระบุเจ้าบ้าน</span>
        ),
    },
    {
      key: "house_type",
      header: "ประเภท",
      sortable: true,
      sortValue: (h) => h.house_type,
      render: (h) => (
        <span className="text-xs text-slate-600">
          {HOUSE_TYPE_LABEL[h.house_type] ?? h.house_type}
        </span>
      ),
    },
    {
      key: "active_resident_count",
      header: "สมาชิก",
      align: "right",
      sortable: true,
      sortValue: (h) => h.active_resident_count,
      className: "font-mono-num font-semibold",
      render: (h) => `${formatNumber(h.active_resident_count)} คน`,
    },
    {
      key: "is_active",
      header: "สถานะ",
      align: "center",
      sortable: true,
      sortValue: (h) => (h.is_active ? 1 : 0),
      render: (h) =>
        h.is_active ? (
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
      render: (h) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDetailId(h.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>ดูสมาชิก</span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setEditing(h);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </button>
          )}
          {canDeactivate && (
            <button
              type="button"
              onClick={() => handleToggle(h)}
              title={h.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
              className={`inline-flex items-center rounded-lg border p-1.5 ${
                h.is_active
                  ? "border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
              }`}
            >
              <Power className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ทะเบียนบ้านเลขที่และครัวเรือน</h1>
          <p className="text-xs text-slate-600">
            จัดการข้อมูลบ้านเลขที่ รหัสครัวเรือน และตรวจสอบสมาชิกในแต่ละหลัง
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>เพิ่มบ้านเลขที่</span>
            <kbd className="hidden rounded bg-blue-800 px-1.5 py-0.5 font-mono-num text-[10px] text-blue-100 sm:inline">
              F2
            </kbd>
          </button>
        )}
      </div>

      <DataTable
        data={filtered}
        columns={columns}
        rowKey={(h) => h.id}
        loading={loading}
        searchInputRef={searchRef}
        searchPlaceholder="ค้นหาบ้านเลขที่, รหัสครัวเรือน, เจ้าบ้าน... (F3)"
        emptyText="ยังไม่มีข้อมูลบ้านเลขที่ในระบบ"
        filterSlot={
          <>
            <Autocomplete
              options={zoneOptions}
              value={zoneFilter}
              onChange={(val) => setZoneFilter(val ? Number(val) : null)}
              placeholder="ทุกคุ้ม / โซน"
              ariaLabel="กรองตามคุ้ม"
              size="sm"
              className="w-44"
            />
            <select
              aria-label="กรองตามสถานะบ้าน"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "active" | "all" | "inactive")}
              className="h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="active">เฉพาะที่ใช้งาน</option>
              <option value="all">ทุกสถานะ</option>
              <option value="inactive">ปิดใช้งาน</option>
            </select>
          </>
        }
      />

      <HouseholdFormModal
        open={formOpen}
        editing={editing}
        zones={zones}
        onClose={() => setFormOpen(false)}
        onSaved={loadData}
      />

      <HouseholdDetailModal householdId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
