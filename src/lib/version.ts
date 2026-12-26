export interface VersionDisplayInfo {
  label: string;
  clientVersion: string;
  backendVersion: string | null;
  tooltip: string;
  isMismatch: boolean;
}

/** Returns the frontend version injected automatically from `package.json` at build time. */
export function getClientVersion(): string {
  return (import.meta.env.VITE_APP_VERSION || "0.0.0").replace(/^v/, "");
}

function cleanVersion(v?: string | null): string | null {
  if (!v) return null;
  const trimmed = v.trim().replace(/^v/, "");
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Formats the version badge for both Desktop and Browser Web View.
 * - Desktop: shows `v{backendVersion || clientVersion}`.
 * - Web: shows `v{clientVersion}` when matching (or API version unavailable),
 *   and `Web v{clientVersion} • API v{backendVersion}` if they differ.
 */
export function resolveVersionInfo(
  backendVersion?: string | null,
  isDesktop = false
): VersionDisplayInfo {
  const clientVersion = getClientVersion();
  const apiVer = cleanVersion(backendVersion);

  if (isDesktop) {
    const active = apiVer || clientVersion;
    return {
      label: `v${active}`,
      clientVersion,
      backendVersion: apiVer,
      tooltip: `The Village Desktop v${active}`,
      isMismatch: false,
    };
  }

  if (apiVer && apiVer !== clientVersion) {
    return {
      label: `Web v${clientVersion} • API v${apiVer}`,
      clientVersion,
      backendVersion: apiVer,
      tooltip: `เวอร์ชันหน้าเว็บ (v${clientVersion}) ไม่ตรงกับ Cloud API (v${apiVer}) — ลองรีเฟรชหน้าเว็บหรืออัปเดตให้ตรงกัน`,
      isMismatch: true,
    };
  }

  const active = apiVer || clientVersion;
  return {
    label: `v${active}`,
    clientVersion,
    backendVersion: apiVer,
    tooltip: `The Village Web View v${active}`,
    isMismatch: false,
  };
}
