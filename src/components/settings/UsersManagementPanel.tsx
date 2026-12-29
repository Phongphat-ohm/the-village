import { useCallback, useEffect, useMemo, useState } from "react";
import { Edit2, KeyRound, Plus } from "lucide-react";
import type {
  PermissionDef,
  RoleDto,
  UserOverrideDto,
  UserRecordDto,
} from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { fundApi } from "../../lib/fundApi";
import { swal } from "../../lib/swal";
import type { FundEntityDto } from "../../types/fund";
import { Autocomplete } from "../Autocomplete";
import { DataTable, type ColumnDef } from "../DataTable";
import { Spinner } from "../Loading";
import { Modal } from "../Modal";

interface UsersManagementPanelProps {
  roles: RoleDto[];
  permissions: PermissionDef[];
  canWrite: boolean;
}

export function UsersManagementPanel({
  roles,
  permissions,
  canWrite,
}: UsersManagementPanelProps) {
  const [users, setUsers] = useState<UserRecordDto[]>([]);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRecordDto | null>(null);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [roleId, setRoleId] = useState<number | null>(null);
  const [tempPassword, setTempPassword] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [fundAccessMode, setFundAccessMode] = useState<"all" | "selected">("selected");
  const [allowedFundIds, setAllowedFundIds] = useState<number[]>([]);
  const [overrideMap, setOverrideMap] = useState<Record<string, "grant" | "deny">>({});
  const [showOverrides, setShowOverrides] = useState(false);
  const [overrideSearch, setOverrideSearch] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const [uList, fList] = await Promise.all([
        api.listUsers(),
        fundApi.listFundOptionsForRbac().catch(() => [] as FundEntityDto[]),
      ]);
      setUsers(uList);
      setFunds(fList);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const roleOptions = useMemo(
    () =>
      roles.map((r) => ({
        value: r.id,
        label: r.name,
        sublabel: r.code,
        keywords: `${r.code} ${r.name}`,
      })),
    [roles]
  );

  function openCreate() {
    setEditing(null);
    setUsername("");
    setFullName("");
    setRoleId(roles.find((r) => r.code === "registrar")?.id ?? roles[0]?.id ?? null);
    setTempPassword("");
    setIsActive(true);
    setFundAccessMode("selected");
    setAllowedFundIds([]);
    setOverrideMap({});
    setShowOverrides(false);
    setOverrideSearch("");
    setOnlyChanged(false);
    setModalOpen(true);
  }

  function openEdit(u: UserRecordDto) {
    setEditing(u);
    setUsername(u.username);
    setFullName(u.full_name);
    setRoleId(u.role_id);
    setTempPassword("");
    setIsActive(u.is_active);
    setFundAccessMode(u.fund_access_mode === "all" ? "all" : "selected");
    setAllowedFundIds(u.allowed_fund_ids ?? []);
    const map: Record<string, "grant" | "deny"> = {};
    u.overrides.forEach((o) => {
      map[o.permission_key] = o.effect;
    });
    setOverrideMap(map);
    setShowOverrides(u.overrides.length > 0);
    setOverrideSearch("");
    setOnlyChanged(false);
    setModalOpen(true);
  }

  async function handleSave() {
    if (saving || !roleId) return;
    if (!fullName.trim()) {
      swal.toastError("กรุณาระบุชื่อ-นามสกุล");
      return;
    }
    const overrides: UserOverrideDto[] = Object.entries(overrideMap).map(([key, effect]) => ({
      permission_key: key,
      effect,
    }));
    setSaving(true);
    try {
      if (editing) {
        await api.updateUser(editing.id, {
          full_name: fullName.trim(),
          role_id: roleId,
          is_active: isActive,
          overrides,
          fund_access_mode: fundAccessMode,
          allowed_fund_ids: fundAccessMode === "selected" ? allowedFundIds : [],
        });
        swal.toastSuccess("อัปเดตข้อมูลผู้ใช้เรียบร้อยแล้ว");
      } else {
        if (!username.trim() || tempPassword.length < 6) {
          swal.toastError("กรุณาระบุชื่อผู้ใช้และรหัสผ่านชั่วคราวอย่างน้อย 6 ตัวอักษร");
          setSaving(false);
          return;
        }
        await api.createUser({
          username: username.trim(),
          full_name: fullName.trim(),
          role_id: roleId,
          temp_password: tempPassword,
          overrides,
          fund_access_mode: fundAccessMode,
          allowed_fund_ids: fundAccessMode === "selected" ? allowedFundIds : [],
        });
        swal.toastSuccess("สร้างบัญชีผู้ใช้ใหม่เรียบร้อยแล้ว (บังคับเปลี่ยนรหัสผ่านเมื่อล็อกอิน)");
      }
      setModalOpen(false);
      loadUsers();
    } catch (err) {
      swal.alertError("บันทึกไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleResetPassword(u: UserRecordDto) {
    const temp = await swal.promptReason(
      `รีเซ็ตรหัสผ่านของ ${u.username}`,
      "กรอกรหัสผ่านชั่วคราวใหม่ (อย่างน้อย 6 ตัวอักษร)..."
    );
    if (!temp) return;
    try {
      await api.resetUserPassword(u.id, temp);
      swal.toastSuccess("รีเซ็ตรหัสผ่านเรียบร้อยแล้ว (ผู้ใช้ต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบ)");
      loadUsers();
    } catch (err) {
      swal.alertError("รีเซ็ตรหัสผ่านไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  const filteredPermissions = useMemo(() => {
    const q = overrideSearch.trim().toLowerCase();
    return permissions.filter((p) => {
      if (onlyChanged && !overrideMap[p.key]) return false;
      if (!q) return true;
      return `${p.key} ${p.label} ${p.group_label}`.toLowerCase().includes(q);
    });
  }, [permissions, overrideSearch, onlyChanged, overrideMap]);

  const columns: ColumnDef<UserRecordDto>[] = [
    {
      key: "username",
      header: "ชื่อผู้ใช้",
      sortable: true,
      sortValue: (u) => u.username,
      className: "font-mono-num font-semibold text-slate-900",
      render: (u) => u.username,
    },
    {
      key: "full_name",
      header: "ชื่อ-นามสกุล",
      sortable: true,
      sortValue: (u) => u.full_name,
      render: (u) => (
        <div>
          <div className="font-semibold text-slate-900">{u.full_name}</div>
          {u.must_change_password && (
            <span className="text-[11px] font-semibold text-amber-700">
              รอเปลี่ยนรหัสผ่านครั้งแรก
            </span>
          )}
        </div>
      ),
    },
    {
      key: "role_name",
      header: "บทบาท",
      sortable: true,
      sortValue: (u) => u.role_name,
      render: (u) => (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            u.is_super_admin ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-700"
          }`}
        >
          {u.role_name}
        </span>
      ),
    },
    {
      key: "overrides",
      header: "สิทธิ์เฉพาะบุคคล",
      align: "center",
      className: "font-mono-num text-xs",
      render: (u) =>
        u.overrides.length > 0 ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
            ปรับ {u.overrides.length} สิทธิ์
          </span>
        ) : (
          <span className="text-slate-400">ตามบทบาท</span>
        ),
    },
    {
      key: "fund_scope",
      header: "สิทธิ์กองทุน",
      align: "center",
      className: "font-mono-num text-xs",
      render: (u) =>
        u.is_super_admin || u.fund_access_mode === "all" ? (
          <span className="inline-flex rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-blue-800">
            ทุกกองทุน
          </span>
        ) : (u.allowed_fund_ids?.length ?? 0) > 0 ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
            {u.allowed_fund_ids.length} กองทุน
          </span>
        ) : (
          <span className="text-slate-400">ไม่ระบุ</span>
        ),
    },
    {
      key: "is_active",
      header: "สถานะ",
      align: "center",
      render: (u) =>
        u.is_active ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            ใช้งาน
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
            ระงับใช้งาน
          </span>
        ),
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (u) =>
        canWrite ? (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => openEdit(u)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>แก้ไข</span>
            </button>
            <button
              type="button"
              onClick={() => handleResetPassword(u)}
              title="รีเซ็ตรหัสผ่าน"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>รีเซ็ตรหัส</span>
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">-</span>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>เพิ่มผู้ใช้งานใหม่</span>
          </button>
        </div>
      )}

      <DataTable
        data={users}
        columns={columns}
        rowKey={(u) => u.id}
        loading={loading}
        searchPlaceholder="ค้นหาชื่อผู้ใช้, ชื่อ-นามสกุล, บทบาท..."
        emptyText="ไม่พบบัญชีผู้ใช้งาน"
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `แก้ไขผู้ใช้: ${editing.username}` : "สร้างบัญชีผู้ใช้งานใหม่"}
        subtitle="ผู้ใช้ใหม่จะถูกบังคับให้เปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก"
        maxWidth="2xl"
        onSubmit={handleSave}
        footer={
          <>
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {saving && <Spinner className="h-3.5 w-3.5" />}
              <span>บันทึกข้อมูล</span>
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                ชื่อผู้ใช้ (Username) <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                disabled={!!editing}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                ชื่อ-นามสกุล <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">บทบาทหลัก</label>
              <Autocomplete
                options={roleOptions}
                value={roleId}
                onChange={(v) => setRoleId(v ? Number(v) : null)}
                clearable={false}
                ariaLabel="เลือกบทบาท"
              />
            </div>
            {!editing ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  รหัสผ่านชั่วคราว (อย่างน้อย 6 ตัวอักษร) <span className="text-red-600">*</span>
                </label>
                <input
                  type="password"
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>เปิดใช้งานบัญชีนี้</span>
                </label>
              </div>
            )}
          </div>

          {/* Per-Fund RBAC Scope */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                สิทธิ์เข้าถึงกองทุนชุมชน (Per-Fund Access Scope)
              </span>
              {roles.find((r) => r.id === roleId)?.is_super_admin && (
                <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                  super_admin เข้าถึงได้ทุกกองทุนเสมอ
                </span>
              )}
            </div>
            {!roles.find((r) => r.id === roleId)?.is_super_admin && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-4 text-xs font-medium text-slate-700">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="fundAccessMode"
                      checked={fundAccessMode === "selected"}
                      onChange={() => setFundAccessMode("selected")}
                    />
                    <span>เลือกเฉพาะกองทุนที่กำหนด (แนะนำ)</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="fundAccessMode"
                      checked={fundAccessMode === "all"}
                      onChange={() => setFundAccessMode("all")}
                    />
                    <span>เข้าถึงได้ทุกกองทุน</span>
                  </label>
                </div>

                {fundAccessMode === "selected" && (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2.5">
                    {funds.length === 0 ? (
                      <div className="text-xs text-slate-400">ยังไม่มีกองทุนชุมชนในระบบ</div>
                    ) : (
                      funds.map((f) => {
                        const checked = allowedFundIds.includes(f.id);
                        return (
                          <label
                            key={f.id}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAllowedFundIds((prev) =>
                                  checked ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-700"
                            />
                            <span className="font-mono-num font-semibold text-blue-700">{f.code}</span>
                            <span className="text-slate-800">{f.name}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3-State Override Matrix */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowOverrides((s) => !s)}
                className="text-xs font-bold text-blue-800 hover:underline"
              >
                {showOverrides ? "ซ่อน" : "แสดง"}ตารางปรับสิทธิ์รายบุคคล (3-State Override:{" "}
                {Object.keys(overrideMap).length} รายการ)
              </button>
            </div>

            {showOverrides && (
              <div className="mt-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={overrideSearch}
                    onChange={(e) => setOverrideSearch(e.target.value)}
                    placeholder="ค้นหาสิทธิ์..."
                    className="h-8 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={onlyChanged}
                      onChange={(e) => setOnlyChanged(e.target.checked)}
                    />
                    <span>เฉพาะที่ปรับเปลี่ยน</span>
                  </label>
                </div>

                <div className="max-h-56 divide-y divide-slate-200/70 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                  {filteredPermissions.map((p) => {
                    const state = overrideMap[p.key] ?? "inherit";
                    return (
                      <div
                        key={p.key}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-800">{p.label}</div>
                          <div className="font-mono-num text-[11px] text-slate-500">
                            {p.group_label} • {p.key}
                          </div>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                          {(["inherit", "grant", "deny"] as const).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => {
                                setOverrideMap((prev) => {
                                  const next = { ...prev };
                                  if (opt === "inherit") delete next[p.key];
                                  else next[p.key] = opt;
                                  return next;
                                });
                              }}
                              className={`rounded-md px-2 py-1 ${
                                state === opt
                                  ? opt === "grant"
                                    ? "bg-emerald-600 text-white"
                                    : opt === "deny"
                                      ? "bg-red-600 text-white"
                                      : "bg-slate-700 text-white"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              {opt === "inherit" ? "ตามบทบาท" : opt === "grant" ? "อนุญาต" : "ห้าม"}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
