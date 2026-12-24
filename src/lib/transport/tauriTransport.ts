import { invoke } from "@tauri-apps/api/core";
import type {
  InitialSetupInput,
  PublicBranding,
  PublicSyncStatus,
  SessionUser,
  SetupStatus,
} from "../../types/models";
import type { ApiTransport } from "./types";

export const tauriTransport: ApiTransport = {
  getSetupStatus: () => invoke<SetupStatus>("get_setup_status"),
  getPublicBranding: () => invoke<PublicBranding>("get_public_branding"),
  getPublicSyncStatus: () => invoke<PublicSyncStatus>("get_public_sync_status"),
  completeInitialSetup: (input: InitialSetupInput) =>
    invoke<SessionUser>("complete_initial_setup", { input }),
  login: (username: string, password: string) =>
    invoke<SessionUser>("login", { input: { username, password } }),
  logout: () => invoke<void>("logout"),
  getCurrentUser: () => invoke<SessionUser | null>("get_current_user"),
  changePassword: (currentPassword: string, newPassword: string) =>
    invoke<SessionUser>("change_password", {
      input: { current_password: currentPassword, new_password: newPassword },
    }),
};
