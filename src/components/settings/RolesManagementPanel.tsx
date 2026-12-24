import { useMemo, useState } from "react";
import { Lock, Plus, Save, Trash2 } from "lucide-react";
import type { PermissionDef, RoleDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Spinner } from "../Loading";

interface RolesManagementPanelProps {
  roles: RoleDto[];
  permissions: PermissionDef[];
  canWrite: boolean;
  onChanged: () => void;
}

export function RolesManagementPanel({
  roles,
  permissions,
  canWrite,
  onChanged,
}: RolesManagementPanelProps) {
  const [selectedId, setSelectedId] = useState<number | "new">(roles[0]?.id ?? "new");
  const selectedRole = useMemo(
    () => (selectedId === "new" ? null : roles.find((r) => r.id === selectedId) ?? null),
    [roles, selectedId]
  );

  const [code, setCode] = useState(selectedRole?.code ?? "");
  const [name, setName] = useState(selectedRole?.name ?? "");
  const [description, setDescription] = useState(selectedRole?.description ?? "");
  const [selectedPerms, setSelectedPerms] = useState<string[]>(selectedRole?.permissions ?? []);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  function selectRole(role: RoleDto) {
    setSelectedId(role.id);
    setCode(role.code);
    setName(role.name);
    setDescription(role.description);
    setSelectedPerms(role.permissions);
  }

  function startNewRole() {
    setSelectedId("new");
    setCode("");
    setName("");
    setDescription("");
    setSelectedPerms(["dashboard.view"]);
  }

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, { label: string; items: PermissionDef[] }>();
    permissions.forEach((p) => {
      if (q && !`${p.key} ${p.label} ${p.group_label}`.toLowerCase().includes(q)) return;
      if (!map.has(p.group)) {
        map.set(p.group, { label: p.group_label, items: [] });
      }
      map.get(p.group)!.items.push(p);
    });
    return Array.from(map.entries());
  }, [permissions, search]);

  const isLocked = selectedRole?.is_super_admin ?? false;

  function togglePerm(key: string) {
    if (isLocked || !canWrite) return;
    setSelectedPerms((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  async function handleSave() {
    if (saving || isLocked || !canWrite) return;
    if (!name.trim() || (selectedId === "new" && !code.trim())) {
      swal.toastError("กรุณาระบุรหัสบทบาทและชื่อบทบาท");
      return;
    }
    setSaving(true);
    try {
      if (selectedId === "new") {
        const newId = await api.createRole({
          code: code.trim(),
          name: name.trim(),
          description: description.trim(),
          permissions: selectedPerms,
        });
        swal.toastSuccess("สร้างบทบาทใหม่เรียบร้อยแล้ว");
        setSelectedId(newId);
      } else {
        await api.updateRole(selectedId, {
          code,
          name: name.trim(),
          description: description.trim(),
          permissions: selectedPerms,
        });
        swal.toastSuccess("บันทึกสิทธิ์บทบาทเรียบร้อยแล้ว");
      }
      onChanged();
    } catch (err) {
      swal.alertError("บันทึกไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selectedRole || selectedRole.is_system || !canWrite) return;
    const ok = await swal.confirm({
      title: `ลบบทบาท "${selectedRole.name}"?`,
      confirmText: "ลบบทบาท",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteRole(selectedRole.id);
      swal.toastSuccess("ลบบทบาทเรียบร้อยแล้ว");
      onChanged();
      if (roles[0]) selectRole(roles[0]);
    } catch (err) {
      swal.alertError("ลบบทบาทไม่สำเร็จ", extractErrorMessage(err));
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Role List */}
      <div className="space-y-2.5 lg:col-span-4">
        {canWrite && (
          <button
            type="button"
            onClick={startNewRole}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>สร้างบทบาทใหม่ (Custom Role)</span>
          </button>
        )}

        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
          {roles.map((r) => {
            const active = selectedId === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => selectRole(r)}
                className={`flex w-full items-center justify-between px-4 py-3 text-left transition-colors ${
                  active ? "bg-blue-50 text-blue-900" : "hover:bg-slate-50"
                }`}
              >
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-bold">
                    <span>{r.name}</span>
                    {r.is_super_admin && <Lock className="h-3.5 w-3.5 text-blue-700" />}
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-500">
                    {r.code} • ผู้ใช้ {r.user_count} คน
                  </div>
                </div>
                <span className="font-mono-num rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {r.permissions.length} สิทธิ์
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Permission Matrix */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-8">
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">รหัสบทบาท</label>
            <input
              type="text"
              disabled={selectedId !== "new"}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="เช่น committee"
              className="font-mono-num h-9 w-full rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ชื่อบทบาท</label>
            <input
              type="text"
              disabled={isLocked || !canWrite}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น กรรมการหมู่บ้าน"
              className="h-9 w-full rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">คำอธิบาย</label>
            <input
              type="text"
              disabled={isLocked || !canWrite}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="h-9 w-full rounded-xl border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="mb-3 flex items-center justify-between gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาสิทธิ์การใช้งาน..."
            className="h-9 flex-1 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-600 focus:outline-none"
          />
          {isLocked && (
            <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">
              ล็อกสิทธิ์ครบทุกข้อ (super_admin)
            </span>
          )}
        </div>

        <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
          {grouped.map(([groupKey, group]) => (
            <div key={groupKey} className="rounded-xl border border-slate-200 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">{group.label}</span>
                {!isLocked && canWrite && (
                  <div className="flex gap-2 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        const keys = group.items.map((i) => i.key);
                        setSelectedPerms((prev) => Array.from(new Set([...prev, ...keys])));
                      }}
                      className="text-blue-700 hover:underline"
                    >
                      เลือกทั้งกลุ่ม
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const keys = new Set(group.items.map((i) => i.key));
                        setSelectedPerms((prev) => prev.filter((k) => !keys.has(k)));
                      }}
                      className="text-slate-500 hover:underline"
                    >
                      ล้างกลุ่ม
                    </button>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.items.map((p) => {
                  const checked = isLocked || selectedPerms.includes(p.key);
                  return (
                    <label
                      key={p.key}
                      className={`flex items-start gap-2 rounded-lg border p-2 text-xs ${
                        checked ? "border-blue-200 bg-blue-50/50" : "border-slate-100 bg-slate-50/40"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLocked || !canWrite}
                        onChange={() => togglePerm(p.key)}
                        className="mt-0.5 rounded border-slate-300 text-blue-700"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">{p.label}</div>
                        <div className="text-[11px] text-slate-500">{p.description}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {!isLocked && canWrite && (
          <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4">
            {selectedRole && !selectedRole.is_system ? (
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>ลบบทบาทนี้</span>
              </button>
            ) : (
              <div />
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {saving ? <Spinner className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              <span>บันทึกสิทธิ์บทบาท</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
