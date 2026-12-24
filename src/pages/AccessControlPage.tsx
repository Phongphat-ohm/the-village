import { useCallback, useEffect, useState } from "react";
import type { PermissionDef, RoleDto, SessionUser } from "../types/models";
import { api } from "../lib/api";
import { extractErrorMessage } from "../lib/format";
import { hasPermission } from "../lib/permissions";
import { useCapabilities } from "../lib/transport/runtime";
import { swal } from "../lib/swal";
import { PageLoader } from "../components/Loading";
import { RolesManagementPanel } from "../components/settings/RolesManagementPanel";
import { UsersManagementPanel } from "../components/settings/UsersManagementPanel";

interface AccessControlPageProps {
  user: SessionUser;
}

export function AccessControlPage({ user }: AccessControlPageProps) {
  const caps = useCapabilities();
  const canUsers = hasPermission(user, "settings.users");
  const canRoles = hasPermission(user, "settings.roles");

  const [tab, setTab] = useState<"users" | "roles">(canUsers ? "users" : "roles");
  const [roles, setRoles] = useState<RoleDto[]>([]);
  const [permissions, setPermissions] = useState<PermissionDef[]>([]);
  const [loading, setLoading] = useState(true);

  const loadMeta = useCallback(async () => {
    setLoading(true);
    try {
      const [rList, pList] = await Promise.all([api.listRoles(), api.listPermissions()]);
      setRoles(rList);
      setPermissions(pList);
    } catch (err) {
      swal.toastError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">จัดการผู้ใช้งานและสิทธิ์ (RBAC)</h1>
          <p className="text-xs text-slate-600">
            กำหนดบทบาทการทำงาน สิทธิ์เปิดดูเลขบัตรประชาชน PDPA และสิทธิ์รายบุคคล (3-State Override)
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-200/80 p-1 text-xs font-semibold">
          {canUsers && (
            <button
              type="button"
              onClick={() => setTab("users")}
              className={`rounded-lg px-4 py-1.5 transition-colors ${
                tab === "users" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              ผู้ใช้งาน ({roles.reduce((s, r) => s + r.user_count, 0)})
            </button>
          )}
          {canRoles && (
            <button
              type="button"
              onClick={() => setTab("roles")}
              className={`rounded-lg px-4 py-1.5 transition-colors ${
                tab === "roles" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              บทบาทและสิทธิ์ ({roles.length})
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <PageLoader label="กำลังโหลดข้อมูลสิทธิ์การใช้งาน..." />
      ) : tab === "users" ? (
        <UsersManagementPanel
          roles={roles}
          permissions={permissions}
          canWrite={caps.canWrite && canUsers}
        />
      ) : (
        <RolesManagementPanel
          roles={roles}
          permissions={permissions}
          canWrite={caps.canWrite && canRoles}
          onChanged={loadMeta}
        />
      )}
    </div>
  );
}
