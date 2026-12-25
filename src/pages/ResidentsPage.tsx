import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Edit2, Eye, EyeOff, Plus, Shield } from "lucide-react";
import type { HouseholdDto, ResidentDto, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage, formatThaiDate } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { Autocomplete } from "../components/Autocomplete";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { ResidentFormModal } from "../components/residents/ResidentFormModal";
import { ResidentMoveModal } from "../components/residents/ResidentMoveModal";

interface ResidentsPageProps {
  user: SessionUser;
}

const RELATION_LABEL: Record<string, string> = {
  head: "เจ้าบ้าน",
  spouse: "คู่สมรส",
  child: "บุตร",
  parent: "บิดา/มารดา",
  relative: "ญาติ",
  other: "ผู้อาศัย",
};

export function ResidentsPage({ user }: ResidentsPageProps) {
  const caps = useCapabilities();
  const canCreate = caps.canWrite && hasPermission(user, "residents.create");
  const canEdit = caps.canWrite && hasPermission(user, "residents.edit");
  const canMove = caps.canWrite && hasPermission(user, "residents.move");
  const canViewNid = hasPermission(user, "residents.view_national_id");
  const searchRef = useRef<HTMLInputElement>(null);

  const [residents, setResidents] = useState<ResidentDto[]>([]);
  const [households, setHouseholds] = useState<HouseholdDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [householdFilter, setHouseholdFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | "moved_out" | "deceased">("active");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ResidentDto | null>(null);
  const [moving, setMoving] = useState<ResidentDto | null>(null);
  // PDPA: Unmasked National IDs are kept in-memory only and fetched on-demand with audit logging
  const [revealedNids, setRevealedNids] = useState<Record<string, string>>({});
  const [revealingUuid, setRevealingUuid] = useState<string | null>(null);

  const handleToggleRevealNid = useCallback(
    async (r: ResidentDto) => {
      if (revealedNids[r.uuid]) {
        setRevealedNids((prev) => {
          const next = { ...prev };
          delete next[r.uuid];
          return next;
        });
        return;
      }
      setRevealingUuid(r.uuid);
      try {
        const fullNid = await api.revealResidentNationalId(r.id, r.uuid);
        setRevealedNids((prev) => ({ ...prev, [r.uuid]: fullNid }));
      } catch (err) {
        swal.toastError(extractErrorMessage(err));
      } finally {
        setRevealingUuid(null);
      }
    },
    [revealedNids]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [resList, hhList] = await Promise.all([
        api.listResidents({ status: statusFilter === "all" ? null : statusFilter }),
        api.listHouseholds(null, false),
      ]);
      setResidents(resList);
      setHouseholds(hhList);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (formOpen || moving !== null) return;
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
  }, [formOpen, moving, canCreate]);

  const householdOptions = useMemo(
    () =>
      households.map((h) => ({
        value: h.id,
        label: `บ้านเลขที่ ${h.house_no}`,
        sublabel: `${h.household_code} • ${h.zone_name}`,
        keywords: `${h.house_no} ${h.household_code} ${h.zone_name}`,
      })),
    [households]
  );

  const filtered = useMemo(() => {
    if (householdFilter === null) return residents;
    return residents.filter((r) => r.household_id === householdFilter);
  }, [residents, householdFilter]);

  const columns: ColumnDef<ResidentDto>[] = [
    {
      key: "resident_code",
      header: "รหัสลูกบ้าน",
      sortable: true,
      sortValue: (r) => r.resident_code,
      className: "font-mono-num text-xs font-semibold text-blue-800 whitespace-nowrap",
      render: (r) => r.resident_code,
    },
    {
      key: "full_name",
      header: "ชื่อ-นามสกุล",
      sortable: true,
      sortValue: (r) => `${r.first_name} ${r.last_name}`,
      searchValue: (r) => `${r.full_name} ${r.phone} ${r.occupation}`,
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
            <span>{r.full_name}</span>
            {r.relation_to_head === "head" && (
              <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                เจ้าบ้าน
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500">
            {RELATION_LABEL[r.relation_to_head] ?? r.relation_to_head}
            {r.occupation ? ` • ${r.occupation}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "house_no",
      header: "บ้านเลขที่",
      sortable: true,
      sortValue: (r) => r.house_no,
      searchValue: (r) => `${r.house_no} ${r.zone_name}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-bold text-slate-900">{r.house_no}</div>
          <div className="text-xs text-slate-500">{r.zone_name}</div>
        </div>
      ),
    },
    {
      key: "national_id_display",
      header: "เลขบัตรประชาชน",
      className: "font-mono-num text-xs whitespace-nowrap",
      searchValue: (r) => revealedNids[r.uuid] ?? r.national_id_display,
      render: (r) => {
        const revealed = revealedNids[r.uuid];
        const isBusy = revealingUuid === r.uuid;
        return (
          <div className="inline-flex items-center gap-1.5">
            <span className={revealed ? "font-semibold text-blue-900" : "text-slate-500"}>
              {revealed ?? r.national_id_display}
            </span>
            {canViewNid && r.has_national_id && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleToggleRevealNid(r)}
                title={revealed ? "ซ่อนเลขบัตรประชาชน" : "เปิดดูเลขบัตรประชาชนเต็ม (บันทึก Audit Log)"}
                aria-label={revealed ? "ซ่อนเลขบัตรประชาชน" : "เปิดดูเลขบัตรประชาชนเต็ม"}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50"
              >
                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
        );
      },
    },
    {
      key: "age_years",
      header: "วันเกิด / อายุ",
      align: "right",
      sortable: true,
      sortValue: (r) => r.age_years ?? -1,
      className: "font-mono-num whitespace-nowrap",
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">
            {r.age_years !== null ? `${r.age_years} ปี` : "-"}
          </div>
          {r.birth_date && (
            <div className="text-[11px] text-slate-500">{formatThaiDate(r.birth_date)}</div>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      align: "center",
      sortable: true,
      sortValue: (r) => r.status,
      render: (r) =>
        r.status === "active" ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            อาศัยอยู่
          </span>
        ) : r.status === "deceased" ? (
          <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
            เสียชีวิต
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
            ย้ายออก
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setEditing(r);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </button>
          )}
          {canMove && (
            <button
              type="button"
              onClick={() => setMoving(r)}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>ย้าย/สถานะ</span>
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
          <h1 className="text-xl font-bold text-slate-900">ทะเบียนประชากร / ลูกบ้าน</h1>
          <p className="flex items-center gap-1.5 text-xs text-slate-600">
            <span>จัดการข้อมูลประชากร ตรวจสอบเลขบัตรประชาชน 13 หลัก และความสัมพันธ์ในครัวเรือน</span>
            {!canViewNid && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                <Shield className="h-3 w-3 text-blue-700" />
                ปิดบังเลขบัตรตาม PDPA
              </span>
            )}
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
            <span>เพิ่มลูกบ้าน</span>
            <kbd className="hidden rounded bg-blue-800 px-1.5 py-0.5 font-mono-num text-[10px] text-blue-100 sm:inline">
              F2
            </kbd>
          </button>
        )}
      </div>

      <DataTable
        data={filtered}
        columns={columns}
        rowKey={(r) => r.id}
        loading={loading}
        searchInputRef={searchRef}
        searchPlaceholder="ค้นหาชื่อ-นามสกุล, รหัสลูกบ้าน, บ้านเลขที่, อาชีพ... (F3)"
        emptyText="ยังไม่มีข้อมูลประชากรตามเงื่อนไขที่เลือก"
        filterSlot={
          <>
            <Autocomplete
              options={householdOptions}
              value={householdFilter}
              onChange={(val) => setHouseholdFilter(val ? Number(val) : null)}
              placeholder="ทุกบ้านเลขที่"
              ariaLabel="กรองตามบ้านเลขที่"
              size="sm"
              className="w-48"
            />
            <select
              aria-label="กรองตามสถานะประชากร"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "active" | "all" | "moved_out" | "deceased")
              }
              className="h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="active">อาศัยอยู่</option>
              <option value="all">ทุกสถานะ</option>
              <option value="moved_out">ย้ายออก</option>
              <option value="deceased">เสียชีวิต</option>
            </select>
          </>
        }
      />

      <ResidentFormModal
        open={formOpen}
        editing={editing}
        households={households}
        onClose={() => setFormOpen(false)}
        onSaved={loadData}
      />

      <ResidentMoveModal
        resident={moving}
        households={households}
        onClose={() => setMoving(null)}
        onSaved={loadData}
      />
    </div>
  );
}
