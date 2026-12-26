import { invoke } from "@tauri-apps/api/core";
import type {
  WaterBillDto,
  WaterScanLookupResult,
  WaterScanPayInput,
  WaterScanRecordInput,
  WaterScanServerConfig,
} from "../types/models";
import { isTauriRuntime } from "./transport/runtime";

const REFRESH_KEY = "the_village_web_refresh_v1";
const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export function isPublicHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
      !h ||
      !h.includes(".") ||
      h === "localhost" ||
      h.endsWith(".localhost") ||
      h.endsWith(".local") ||
      h.endsWith(".lan") ||
      h.endsWith(".internal")
    ) {
      return false;
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

async function getAccessTokenFromRefresh(baseUrl: string): Promise<string | null> {
  const rt = localStorage.getItem(REFRESH_KEY);
  if (!rt) return null;
  try {
    const res = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token: string; refresh_token: string };
    localStorage.setItem(REFRESH_KEY, data.refresh_token);
    return data.access_token;
  } catch {
    return null;
  }
}

async function serverFetch<T>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  withAuth = true
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (withAuth) {
    const token = await getAccessTokenFromRefresh(baseUrl);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
  const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data?.error?.message) msg = data.error.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchWaterScanServerConfig(
  overrideBaseUrl?: string
): Promise<WaterScanServerConfig> {
  if (isTauriRuntime()) {
    return invoke<WaterScanServerConfig>("water_scan_server_config");
  }
  const baseUrl = (overrideBaseUrl ?? ENV_API_BASE).replace(/\/$/, "");
  // Public endpoint: do NOT rotate refresh token on boot config check
  const cfg = await serverFetch<{
    public_base_url?: string | null;
    water_scan_enabled?: boolean;
    promptpay_configured?: boolean;
  }>(baseUrl, "/api/v1/web/config", {}, false);

  return {
    public_base_url: cfg.public_base_url ?? null,
    water_scan_enabled: Boolean(cfg.water_scan_enabled),
    promptpay_configured: Boolean(cfg.promptpay_configured),
  };
}

export function lookupWaterScan(
  code: string,
  overrideBaseUrl?: string
): Promise<WaterScanLookupResult> {
  if (isTauriRuntime()) {
    return invoke<WaterScanLookupResult>("water_scan_lookup", { code: code.trim() });
  }
  const baseUrl = (overrideBaseUrl ?? ENV_API_BASE).replace(/\/$/, "");
  return serverFetch<WaterScanLookupResult>(
    baseUrl,
    `/api/v1/water/scan/lookup?code=${encodeURIComponent(code.trim())}`
  );
}

export function recordWaterReadingOnline(
  input: WaterScanRecordInput,
  overrideBaseUrl?: string
): Promise<{
  bill: WaterBillDto;
  promptpay_payload: string | null;
  promptpay_account_name: string;
}> {
  if (isTauriRuntime()) {
    return invoke("water_scan_record_reading", { input });
  }
  const baseUrl = (overrideBaseUrl ?? ENV_API_BASE).replace(/\/$/, "");
  return serverFetch(baseUrl, "/api/v1/water/scan/record-reading", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function payWaterBillOnline(
  input: WaterScanPayInput,
  overrideBaseUrl?: string
): Promise<{ bill: WaterBillDto }> {
  if (isTauriRuntime()) {
    return invoke("water_scan_pay_bill", { input });
  }
  const baseUrl = (overrideBaseUrl ?? ENV_API_BASE).replace(/\/$/, "");
  return serverFetch(baseUrl, "/api/v1/water/scan/pay-bill", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
