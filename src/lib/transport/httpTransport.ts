import type {
  AuditLogDto,
  CertificateDto,
  CreateUserInput,
  CreateWaterBillInput,
  DashboardSummaryDto,
  DemographicReportDto,
  HouseholdDetailDto,
  HouseholdDto,
  HouseholdInput,
  InitialSetupInput,
  IssueCertificateInput,
  MovementDto,
  PayWaterBillInput,
  PermissionDef,
  PublicBranding,
  PublicSyncStatus,
  ReplaceWaterMeterInput,
  ResidentDto,
  ResidentInput,
  ResidentMovementInput,
  RoleDto,
  RoleInput,
  SessionUser,
  SetupStatus,
  UpdateUserInput,
  UserRecordDto,
  VillageSettings,
  WaterBillDto,
  WaterMeterDto,
  WaterMeterInput,
  WaterMeterReplacementDto,
  WaterMeterSizeDto,
  WaterMeterSizeInput,
  WaterMonthlyReportDto,
  WaterRatePlanDto,
  WaterRatePlanInput,
  ZoneDto,
  ZoneInput,
} from "../../types/models";
import { setWebWriteEnabled } from "./runtime";
import type { ApiTransport } from "./types";
import {
  clearUuidRegistry,
  lookupUuid,
  normalizeCertificate,
  normalizeDashboard,
  normalizeHousehold,
  normalizeHouseholdDetail,
  normalizeMovement,
  normalizeResident,
  normalizeRole,
  normalizeUser,
  normalizeWaterBill,
  normalizeWaterMeter,
  normalizeWaterMeterSize,
  normalizeWaterRatePlan,
  normalizeWaterReplacement,
  normalizeZone,
  registerUuid,
  requireUuid,
} from "./uuidRegistry";

const REFRESH_KEY = "the_village_web_refresh_v1";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

let memoryAccessToken: string | null = null;

interface RawWebConfig {
  is_initialized: boolean;
  village_name: string;
  moo_no?: string;
  subdistrict?: string;
  district?: string;
  province?: string;
  promptpay_id?: string;
  promptpay_account_name?: string;
  read_only_mode: boolean;
  public_base_url?: string | null;
  water_scan_enabled?: boolean;
  promptpay_configured?: boolean;
  version: string;
}

interface RawUserProfile {
  id: string;
  username: string;
  full_name: string;
  role_code: string;
  role_name: string;
  is_super_admin: boolean;
  must_change_password: boolean;
  permissions: string[];
}

function toSessionUser(u: RawUserProfile): SessionUser {
  return {
    id: registerUuid(u.id),
    uuid: u.id,
    username: u.username,
    full_name: u.full_name,
    role_id: 1,
    role_code: u.role_code,
    role_name: u.role_name,
    is_super_admin: u.is_super_admin,
    must_change_password: u.must_change_password,
    permissions: u.permissions,
  };
}

function buildQuery(params: Record<string, string | boolean | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, retry401 = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (memoryAccessToken) {
    headers.set("Authorization", `Bearer ${memoryAccessToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401 && retry401) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
    memoryAccessToken = null;
    localStorage.removeItem(REFRESH_KEY);
    window.dispatchEvent(new CustomEvent("the-village:auth-expired"));
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data?.error?.message) msg = data.error.message;
    } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

async function tryRefreshToken(): Promise<boolean> {
  const rt = localStorage.getItem(REFRESH_KEY);
  if (!rt) return false;
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt }),
    });
    if (!res.ok) {
      localStorage.removeItem(REFRESH_KEY);
      memoryAccessToken = null;
      return false;
    }
    const data = (await res.json()) as { access_token: string; refresh_token: string };
    memoryAccessToken = data.access_token;
    localStorage.setItem(REFRESH_KEY, data.refresh_token);
    return true;
  } catch {
    return false;
  }
}

export function createHttpTransport(fallback: ApiTransport): ApiTransport {
  const loginFn = async (username: string, password: string): Promise<SessionUser> => {
    const res = await apiFetch<{
      access_token: string;
      refresh_token: string;
      user: RawUserProfile;
    }>(
      "/api/v1/auth/login",
      {
        method: "POST",
        body: JSON.stringify({ username, password }),
      },
      false
    );
    memoryAccessToken = res.access_token;
    localStorage.setItem(REFRESH_KEY, res.refresh_token);
    return toSessionUser(res.user);
  };

  return {
    ...fallback,
    async getSetupStatus(): Promise<SetupStatus> {
      const cfg = await apiFetch<RawWebConfig>("/api/v1/web/config");
      setWebWriteEnabled(!cfg.read_only_mode);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("the-village:web-config", {
            detail: {
              public_base_url: cfg.public_base_url ?? null,
              water_scan_enabled: Boolean(cfg.water_scan_enabled),
              promptpay_configured: Boolean(cfg.promptpay_configured),
            },
          })
        );
      }
      return {
        is_initialized: cfg.is_initialized,
        village_name: cfg.village_name,
        app_version: cfg.version,
      };
    },
    async getPublicBranding(): Promise<PublicBranding> {
      const cfg = await apiFetch<RawWebConfig>("/api/v1/web/config");
      return {
        village_name: cfg.village_name,
        moo_no: cfg.moo_no ?? "",
        subdistrict: cfg.subdistrict ?? "",
        district: cfg.district ?? "",
        province: cfg.province ?? "",
        promptpay_id: cfg.promptpay_id ?? "",
        promptpay_account_name: cfg.promptpay_account_name ?? "",
      };
    },
    async getPublicSyncStatus(): Promise<PublicSyncStatus> {
      return {
        mode: "online",
        state: "online",
        station_code: "WEB",
        pending_count: 0,
        conflict_count: 0,
        last_sync_at: null,
        last_error: null,
      };
    },
    async completeInitialSetup(input: InitialSetupInput): Promise<SessionUser> {
      await apiFetch("/api/v1/setup/bootstrap", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return loginFn(input.admin_username, input.admin_password);
    },
    login: loginFn,
    async logout(): Promise<void> {
      const rt = localStorage.getItem(REFRESH_KEY);
      try {
        await apiFetch(
          "/api/v1/auth/logout",
          {
            method: "POST",
            body: JSON.stringify({ refresh_token: rt }),
          },
          false
        );
      } catch {}
      memoryAccessToken = null;
      localStorage.removeItem(REFRESH_KEY);
      clearUuidRegistry();
    },
    async getCurrentUser(): Promise<SessionUser | null> {
      if (!memoryAccessToken && !(await tryRefreshToken())) return null;
      try {
        const u = await apiFetch<RawUserProfile>("/api/v1/auth/me");
        return toSessionUser(u);
      } catch {
        return null;
      }
    },
    async changePassword(currentPassword: string, newPassword: string): Promise<SessionUser> {
      const u = await apiFetch<RawUserProfile>("/api/v1/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      return toSessionUser(u);
    },

    // Dashboard & Reports
    async getDashboardSummary(): Promise<DashboardSummaryDto> {
      const data = await apiFetch<DashboardSummaryDto>("/api/v1/dashboard");
      return normalizeDashboard(data);
    },
    getDemographicReport: () => apiFetch<DemographicReportDto>("/api/v1/reports/demographics"),

    // Zones
    async listZones(activeOnly?: boolean): Promise<ZoneDto[]> {
      const q = buildQuery({ active_only: activeOnly ? true : undefined });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/zones${q}`);
      return rows.map(normalizeZone);
    },
    async createZone(input: ZoneInput): Promise<ZoneDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/zones", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return normalizeZone(row);
    },
    async updateZone(id: number, input: ZoneInput): Promise<ZoneDto> {
      const uuid = requireUuid(id, "คุ้ม");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/zones/${encodeURIComponent(uuid)}`,
        {
          method: "PUT",
          body: JSON.stringify(input),
        }
      );
      return normalizeZone(row);
    },
    async toggleZoneActive(id: number, isActive: boolean): Promise<void> {
      const uuid = requireUuid(id, "คุ้ม");
      await apiFetch(`/api/v1/zones/${encodeURIComponent(uuid)}/active`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: isActive }),
      });
    },

    // Households
    async listHouseholds(zoneId?: number | null, activeOnly?: boolean): Promise<HouseholdDto[]> {
      const q = buildQuery({
        zone_uuid: lookupUuid(zoneId),
        active_only: activeOnly ? true : undefined,
      });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/households${q}`);
      return rows.map(normalizeHousehold);
    },
    async getHouseholdDetail(id: number): Promise<HouseholdDetailDto> {
      const uuid = requireUuid(id, "บ้านเลขที่");
      const raw = await apiFetch<{
        household: Record<string, unknown>;
        residents: Record<string, unknown>[];
      }>(`/api/v1/households/${encodeURIComponent(uuid)}`);
      return normalizeHouseholdDetail(raw);
    },
    async createHousehold(input: HouseholdInput): Promise<HouseholdDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/households", {
        method: "POST",
        body: JSON.stringify({
          house_no: input.house_no,
          zone_uuid: requireUuid(input.zone_id, "คุ้ม"),
          house_type: input.house_type,
          address_detail: input.address_detail ?? "",
          phone: input.phone ?? "",
          note: input.note ?? "",
        }),
      });
      return normalizeHousehold(row);
    },
    async updateHousehold(id: number, input: HouseholdInput): Promise<HouseholdDto> {
      const uuid = requireUuid(id, "บ้านเลขที่");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/households/${encodeURIComponent(uuid)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            house_no: input.house_no,
            zone_uuid: requireUuid(input.zone_id, "คุ้ม"),
            house_type: input.house_type,
            address_detail: input.address_detail ?? "",
            phone: input.phone ?? "",
            note: input.note ?? "",
          }),
        }
      );
      return normalizeHousehold(row);
    },
    async toggleHouseholdActive(id: number, isActive: boolean): Promise<void> {
      const uuid = requireUuid(id, "บ้านเลขที่");
      await apiFetch(`/api/v1/households/${encodeURIComponent(uuid)}/active`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: isActive }),
      });
    },

    // Residents & Movements
    async listResidents(filter?: {
      householdId?: number | null;
      zoneId?: number | null;
      status?: string | null;
    }): Promise<ResidentDto[]> {
      const q = buildQuery({
        household_uuid: lookupUuid(filter?.householdId),
        zone_uuid: lookupUuid(filter?.zoneId),
        status: filter?.status,
      });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/residents${q}`);
      return rows.map(normalizeResident);
    },
    revealResidentNationalId: async (_id: number, uuid: string) => {
      const res = await apiFetch<{ national_id_display: string }>(
        `/api/v1/residents/${encodeURIComponent(uuid)}/reveal-national-id`,
        { method: "POST" }
      );
      return res.national_id_display;
    },
    async createResident(input: ResidentInput): Promise<ResidentDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/residents", {
        method: "POST",
        body: JSON.stringify({
          household_uuid: requireUuid(input.household_id, "บ้านเลขที่"),
          title_name: input.title_name,
          first_name: input.first_name,
          last_name: input.last_name,
          national_id: input.national_id ?? null,
          update_national_id: input.update_national_id ?? true,
          gender: input.gender,
          birth_date: input.birth_date ?? null,
          relation_to_head: input.relation_to_head,
          phone: input.phone ?? "",
          occupation: input.occupation ?? "",
          vulnerability_flags: input.vulnerability_flags ?? [],
          moved_in_date: input.moved_in_date ?? null,
          note: input.note ?? "",
        }),
      });
      return normalizeResident(row);
    },
    async updateResident(id: number, input: ResidentInput): Promise<ResidentDto> {
      const uuid = requireUuid(id, "ลูกบ้าน");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/residents/${encodeURIComponent(uuid)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            household_uuid: requireUuid(input.household_id, "บ้านเลขที่"),
            title_name: input.title_name,
            first_name: input.first_name,
            last_name: input.last_name,
            national_id: input.national_id ?? null,
            update_national_id: input.update_national_id ?? false,
            gender: input.gender,
            birth_date: input.birth_date ?? null,
            relation_to_head: input.relation_to_head,
            phone: input.phone ?? "",
            occupation: input.occupation ?? "",
            vulnerability_flags: input.vulnerability_flags ?? [],
            moved_in_date: input.moved_in_date ?? null,
            note: input.note ?? "",
          }),
        }
      );
      return normalizeResident(row);
    },
    async recordResidentMovement(input: ResidentMovementInput): Promise<ResidentDto> {
      const uuid = requireUuid(input.resident_id, "ลูกบ้าน");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/residents/${encodeURIComponent(uuid)}/movements`,
        {
          method: "POST",
          body: JSON.stringify({
            movement_type: input.movement_type,
            to_household_uuid: input.to_household_id
              ? requireUuid(input.to_household_id, "บ้านปลายทาง")
              : null,
            effective_date: input.effective_date,
            reason: input.reason,
          }),
        }
      );
      return normalizeResident(row);
    },
    async listResidentMovements(filter?: {
      movementType?: string | null;
      dateFrom?: string | null;
      dateTo?: string | null;
    }): Promise<MovementDto[]> {
      const q = buildQuery({
        movement_type: filter?.movementType,
        date_from: filter?.dateFrom,
        date_to: filter?.dateTo,
      });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/movements${q}`);
      return rows.map(normalizeMovement);
    },

    // Certificates
    async listCertificates(status?: string | null): Promise<CertificateDto[]> {
      const q = buildQuery({ status });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/certificates${q}`);
      return rows.map(normalizeCertificate);
    },
    async issueCertificate(input: IssueCertificateInput): Promise<CertificateDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/certificates", {
        method: "POST",
        body: JSON.stringify({
          cert_type: input.cert_type,
          household_uuid: requireUuid(input.household_id, "บ้านเลขที่"),
          resident_uuid: input.resident_id
            ? requireUuid(input.resident_id, "ลูกบ้าน")
            : null,
          purpose: input.purpose,
          issued_date: input.issued_date ?? null,
        }),
      });
      return normalizeCertificate(row);
    },
    async voidCertificate(id: number, reason: string): Promise<void> {
      const uuid = requireUuid(id, "หนังสือรับรอง");
      await apiFetch(`/api/v1/certificates/${encodeURIComponent(uuid)}/void`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
    },

    // RBAC (Permissions, Roles, Users)
    listPermissions: () => apiFetch<PermissionDef[]>("/api/v1/permissions"),
    async listRoles(): Promise<RoleDto[]> {
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/roles");
      return rows.map(normalizeRole);
    },
    async createRole(input: RoleInput): Promise<number> {
      const res = await apiFetch<{ uuid: string }>("/api/v1/roles", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return registerUuid(res.uuid);
    },
    async updateRole(id: number, input: RoleInput): Promise<void> {
      const uuid = requireUuid(id, "บทบาท");
      await apiFetch(`/api/v1/roles/${encodeURIComponent(uuid)}`, {
        method: "PUT",
        body: JSON.stringify(input),
      });
    },
    async deleteRole(id: number): Promise<void> {
      const uuid = requireUuid(id, "บทบาท");
      await apiFetch(`/api/v1/roles/${encodeURIComponent(uuid)}`, {
        method: "DELETE",
      });
    },
    async listUsers(): Promise<UserRecordDto[]> {
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/users");
      return rows.map(normalizeUser);
    },
    async createUser(input: CreateUserInput): Promise<number> {
      const res = await apiFetch<{ uuid: string }>("/api/v1/users", {
        method: "POST",
        body: JSON.stringify({
          username: input.username,
          full_name: input.full_name,
          role_uuid: requireUuid(input.role_id, "บทบาท"),
          temp_password: input.temp_password,
          overrides: input.overrides ?? [],
          fund_access_mode: input.fund_access_mode ?? "selected",
          allowed_fund_ids: input.allowed_fund_ids ?? [],
        }),
      });
      return registerUuid(res.uuid);
    },
    async updateUser(id: number, input: UpdateUserInput): Promise<void> {
      const uuid = requireUuid(id, "ผู้ใช้งาน");
      await apiFetch(`/api/v1/users/${encodeURIComponent(uuid)}`, {
        method: "PUT",
        body: JSON.stringify({
          full_name: input.full_name,
          role_uuid: requireUuid(input.role_id, "บทบาท"),
          is_active: input.is_active,
          overrides: input.overrides ?? [],
          fund_access_mode: input.fund_access_mode ?? "selected",
          allowed_fund_ids: input.allowed_fund_ids ?? [],
        }),
      });
    },
    async resetUserPassword(id: number, newTempPassword: string): Promise<void> {
      const uuid = requireUuid(id, "ผู้ใช้งาน");
      await apiFetch(`/api/v1/users/${encodeURIComponent(uuid)}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_temp_password: newTempPassword }),
      });
    },

    // Settings & Audit Logs
    getSettings: () => apiFetch<VillageSettings>("/api/v1/settings"),
    updateSettings: (input: VillageSettings) =>
      apiFetch<VillageSettings>("/api/v1/settings", {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    listAuditLogs: () => apiFetch<AuditLogDto[]>("/api/v1/audit-logs"),

    // Waterworks
    async listWaterMeterSizes(): Promise<WaterMeterSizeDto[]> {
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/water/sizes");
      return rows.map(normalizeWaterMeterSize);
    },
    async saveWaterMeterSize(input: WaterMeterSizeInput): Promise<WaterMeterSizeDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/water/sizes", {
        method: "POST",
        body: JSON.stringify({
          uuid: input.id ? requireUuid(input.id, "ขนาดมิเตอร์") : null,
          code: input.code,
          label: input.label,
          monthly_fee: input.monthly_fee,
        }),
      });
      return normalizeWaterMeterSize(row);
    },
    async deleteWaterMeterSize(id: number): Promise<void> {
      const uuid = requireUuid(id, "ขนาดมิเตอร์");
      await apiFetch(`/api/v1/water/sizes/${encodeURIComponent(uuid)}`, {
        method: "DELETE",
      });
    },
    async listWaterRatePlans(): Promise<WaterRatePlanDto[]> {
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/water/rates");
      return rows.map(normalizeWaterRatePlan);
    },
    async saveWaterRatePlan(id: number | null, input: WaterRatePlanInput): Promise<WaterRatePlanDto> {
      const row = id
        ? await apiFetch<Record<string, unknown>>(
            `/api/v1/water/rates/${encodeURIComponent(requireUuid(id, "อัตราค่าน้ำ"))}`,
            { method: "PUT", body: JSON.stringify(input) }
          )
        : await apiFetch<Record<string, unknown>>("/api/v1/water/rates", {
            method: "POST",
            body: JSON.stringify(input),
          });
      return normalizeWaterRatePlan(row);
    },
    async deleteWaterRatePlan(id: number): Promise<void> {
      const uuid = requireUuid(id, "อัตราค่าน้ำ");
      await apiFetch(`/api/v1/water/rates/${encodeURIComponent(uuid)}`, {
        method: "DELETE",
      });
    },
    async listWaterMeters(filter?: {
      zoneId?: number | null;
      status?: string | null;
    }): Promise<WaterMeterDto[]> {
      const q = buildQuery({
        zone_uuid: lookupUuid(filter?.zoneId),
        status: filter?.status,
      });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/water/meters${q}`);
      return rows.map(normalizeWaterMeter);
    },
    async createWaterMeter(input: WaterMeterInput): Promise<WaterMeterDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/water/meters", {
        method: "POST",
        body: JSON.stringify({
          household_uuid: requireUuid(input.household_id, "บ้านเลขที่"),
          meter_size_uuid: requireUuid(input.meter_size_id, "ขนาดมิเตอร์"),
          rate_plan_uuid: requireUuid(input.rate_plan_id, "อัตราค่าน้ำ"),
          serial_no: input.serial_no ?? "",
          initial_reading: input.initial_reading ?? 0,
          installed_date: input.installed_date ?? null,
          note: input.note ?? "",
        }),
      });
      return normalizeWaterMeter(row);
    },
    async updateWaterMeter(id: number, input: WaterMeterInput): Promise<WaterMeterDto> {
      const uuid = requireUuid(id, "มิเตอร์น้ำ");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/water/meters/${encodeURIComponent(uuid)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            household_uuid: requireUuid(input.household_id, "บ้านเลขที่"),
            meter_size_uuid: requireUuid(input.meter_size_id, "ขนาดมิเตอร์"),
            rate_plan_uuid: requireUuid(input.rate_plan_id, "อัตราค่าน้ำ"),
            serial_no: input.serial_no ?? "",
            initial_reading: input.initial_reading ?? 0,
            installed_date: input.installed_date ?? null,
            note: input.note ?? "",
          }),
        }
      );
      return normalizeWaterMeter(row);
    },
    async toggleWaterMeterStatus(
      id: number,
      status: "active" | "inactive" | "suspended"
    ): Promise<WaterMeterDto> {
      const uuid = requireUuid(id, "มิเตอร์น้ำ");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/water/meters/${encodeURIComponent(uuid)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        }
      );
      return normalizeWaterMeter(row);
    },
    async replaceWaterMeter(input: ReplaceWaterMeterInput): Promise<WaterMeterDto> {
      const uuid = requireUuid(input.meter_id, "มิเตอร์น้ำ");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/water/meters/${encodeURIComponent(uuid)}/replace`,
        {
          method: "POST",
          body: JSON.stringify({
            old_final_reading: input.old_final_reading,
            new_serial_no: input.new_serial_no ?? "",
            new_initial_reading: input.new_initial_reading,
            replaced_date: input.replaced_date,
            reason: input.reason,
          }),
        }
      );
      return normalizeWaterMeter(row);
    },
    async listWaterMeterReplacements(): Promise<WaterMeterReplacementDto[]> {
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/water/replacements");
      return rows.map(normalizeWaterReplacement);
    },
    async listWaterBills(filter?: {
      billingPeriod?: string | null;
      status?: string | null;
    }): Promise<WaterBillDto[]> {
      const q = buildQuery({
        billing_period: filter?.billingPeriod,
        status: filter?.status,
      });
      const rows = await apiFetch<Record<string, unknown>[]>(`/api/v1/water/bills${q}`);
      return rows.map(normalizeWaterBill);
    },
    async createWaterBill(input: CreateWaterBillInput): Promise<WaterBillDto> {
      const row = await apiFetch<Record<string, unknown>>("/api/v1/water/bills", {
        method: "POST",
        body: JSON.stringify({
          meter_uuid: requireUuid(input.meter_id, "มิเตอร์น้ำ"),
          billing_period: input.billing_period,
          reading_date: input.reading_date,
          curr_reading: input.curr_reading,
          is_rollover: input.is_rollover ?? false,
          dial_max: input.dial_max ?? null,
          note: input.note ?? "",
        }),
      });
      return normalizeWaterBill(row);
    },
    async bulkCreateWaterBills(inputs: CreateWaterBillInput[]): Promise<WaterBillDto[]> {
      const payload = inputs.map((inp) => ({
        meter_uuid: requireUuid(inp.meter_id, "มิเตอร์น้ำ"),
        billing_period: inp.billing_period,
        reading_date: inp.reading_date,
        curr_reading: inp.curr_reading,
        is_rollover: inp.is_rollover ?? false,
        dial_max: inp.dial_max ?? null,
        note: inp.note ?? "",
      }));
      const rows = await apiFetch<Record<string, unknown>[]>("/api/v1/water/bills/bulk", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return rows.map(normalizeWaterBill);
    },
    async payWaterBill(input: PayWaterBillInput): Promise<WaterBillDto> {
      const uuid = requireUuid(input.bill_id, "บิลค่าน้ำ");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/water/bills/${encodeURIComponent(uuid)}/pay`,
        {
          method: "POST",
          body: JSON.stringify({
            payment_method: input.payment_method,
            payment_ref: input.payment_ref ?? "",
            paid_date: input.paid_date,
          }),
        }
      );
      return normalizeWaterBill(row);
    },
    async voidWaterBill(billId: number, reason: string): Promise<WaterBillDto> {
      const uuid = requireUuid(billId, "บิลค่าน้ำ");
      const row = await apiFetch<Record<string, unknown>>(
        `/api/v1/water/bills/${encodeURIComponent(uuid)}/void`,
        {
          method: "POST",
          body: JSON.stringify({ reason }),
        }
      );
      return normalizeWaterBill(row);
    },
    getWaterMonthlyReport: (period: string) =>
      apiFetch<WaterMonthlyReportDto>(
        `/api/v1/water/reports/monthly?period=${encodeURIComponent(period)}`
      ),
  };
}
