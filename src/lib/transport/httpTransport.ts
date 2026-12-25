import type {
  CertificateDto,
  DashboardSummaryDto,
  DemographicReportDto,
  HouseholdDto,
  MovementDto,
  PublicBranding,
  PublicSyncStatus,
  ResidentDto,
  SessionUser,
  SetupStatus,
  VillageSettings,
  WaterBillDto,
  WaterMeterDto,
  WaterMeterSizeDto,
  WaterMonthlyReportDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../../types/models";
import { setWebWriteEnabled } from "./runtime";
import type { ApiTransport } from "./types";

const REFRESH_KEY = "the_village_web_refresh_v1";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

let memoryAccessToken: string | null = null;

async function apiFetch<T>(path: string, init: RequestInit = {}, retry401 = true): Promise<T> {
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
  return {
    ...fallback,
    async getSetupStatus(): Promise<SetupStatus> {
      const cfg = await apiFetch<{
        is_initialized: boolean;
        village_name: string;
        read_only_mode: boolean;
        public_base_url?: string | null;
        water_scan_enabled?: boolean;
        promptpay_configured?: boolean;
        version: string;
      }>("/api/v1/web/config");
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
      const cfg = await apiFetch<{ village_name: string }>("/api/v1/web/config");
      return {
        village_name: cfg.village_name,
        moo_no: "",
        subdistrict: "",
        district: "",
        province: "",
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
    async login(username: string, password: string): Promise<SessionUser> {
      const res = await apiFetch<{
        access_token: string;
        refresh_token: string;
        user: {
          id: string;
          username: string;
          full_name: string;
          role_code: string;
          role_name: string;
          is_super_admin: boolean;
          must_change_password: boolean;
          permissions: string[];
        };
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
      return {
        id: 1,
        uuid: res.user.id,
        username: res.user.username,
        full_name: res.user.full_name,
        role_id: 1,
        role_code: res.user.role_code,
        role_name: res.user.role_name,
        is_super_admin: res.user.is_super_admin,
        must_change_password: res.user.must_change_password,
        permissions: res.user.permissions,
      };
    },
    async logout(): Promise<void> {
      memoryAccessToken = null;
      localStorage.removeItem(REFRESH_KEY);
    },
    async getCurrentUser(): Promise<SessionUser | null> {
      if (!memoryAccessToken && !(await tryRefreshToken())) return null;
      try {
        const u = await apiFetch<{
          id: string;
          username: string;
          full_name: string;
          role_code: string;
          role_name: string;
          is_super_admin: boolean;
          must_change_password: boolean;
          permissions: string[];
        }>("/api/v1/auth/me");
        return {
          id: 1,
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
      } catch {
        return null;
      }
    },
    getDashboardSummary: () => apiFetch<DashboardSummaryDto>("/api/v1/dashboard"),
    listZones: () => apiFetch<ZoneDto[]>("/api/v1/zones"),
    listHouseholds: () => apiFetch<HouseholdDto[]>("/api/v1/households"),
    listResidents: () => apiFetch<ResidentDto[]>("/api/v1/residents"),
    revealResidentNationalId: async (_id: number, uuid: string) => {
      const res = await apiFetch<{ national_id_display: string }>(
        `/api/v1/residents/${encodeURIComponent(uuid)}/reveal-national-id`,
        { method: "POST" }
      );
      return res.national_id_display;
    },
    listResidentMovements: () => apiFetch<MovementDto[]>("/api/v1/movements"),
    listCertificates: () => apiFetch<CertificateDto[]>("/api/v1/certificates"),
    getDemographicReport: () => apiFetch<DemographicReportDto>("/api/v1/reports/demographics"),
    getSettings: () => apiFetch<VillageSettings>("/api/v1/settings"),
    listWaterMeterSizes: () => apiFetch<WaterMeterSizeDto[]>("/api/v1/water/sizes"),
    listWaterRatePlans: () => apiFetch<WaterRatePlanDto[]>("/api/v1/water/rates"),
    listWaterMeters: () => apiFetch<WaterMeterDto[]>("/api/v1/water/meters"),
    listWaterBills: () => apiFetch<WaterBillDto[]>("/api/v1/water/bills"),
    getWaterMonthlyReport: (period: string) =>
      apiFetch<WaterMonthlyReportDto>(`/api/v1/water/reports/monthly?period=${encodeURIComponent(period)}`),
  };
}
