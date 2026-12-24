import { useSyncExternalStore } from "react";
import type { RuntimeCapabilities } from "./types";

export function isTauriRuntime(): boolean {
  if (import.meta.env.VITE_APP_TARGET === "web") {
    return false;
  }
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let currentCapabilities: RuntimeCapabilities = isTauriRuntime()
  ? {
      isDesktop: true,
      readOnlyMode: false,
      canWrite: true,
      canExportFiles: true,
      canManageSync: true,
      canBackupRestore: true,
    }
  : {
      isDesktop: false,
      readOnlyMode: true,
      canWrite: false,
      canExportFiles: true,
      canManageSync: false,
      canBackupRestore: false,
    };

const listeners = new Set<() => void>();

export function setWebWriteEnabled(enabled: boolean): void {
  if (isTauriRuntime()) return;
  currentCapabilities = {
    isDesktop: false,
    readOnlyMode: !enabled,
    canWrite: enabled,
    canExportFiles: true,
    canManageSync: false,
    canBackupRestore: false,
  };
  listeners.forEach((fn) => fn());
}

export function getCapabilities(): RuntimeCapabilities {
  return currentCapabilities;
}

export function useCapabilities(): RuntimeCapabilities {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => currentCapabilities
  );
}
