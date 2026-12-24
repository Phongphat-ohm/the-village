import type {
  InitialSetupInput,
  PublicBranding,
  PublicSyncStatus,
  SessionUser,
  SetupStatus,
} from "../../types/models";

export interface RuntimeCapabilities {
  isDesktop: boolean;
  readOnlyMode: boolean;
  canWrite: boolean;
  canExportFiles: boolean;
  canManageSync: boolean;
  canBackupRestore: boolean;
}

export interface ApiTransport {
  getSetupStatus(): Promise<SetupStatus>;
  getPublicBranding(): Promise<PublicBranding>;
  getPublicSyncStatus(): Promise<PublicSyncStatus>;
  completeInitialSetup(input: InitialSetupInput): Promise<SessionUser>;
  login(username: string, password: string): Promise<SessionUser>;
  logout(): Promise<void>;
  getCurrentUser(): Promise<SessionUser | null>;
  changePassword(currentPassword: string, newPassword: string): Promise<SessionUser>;
}
