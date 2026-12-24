import type {
  DashboardSummaryDto,
  HouseholdDetailDto,
  HouseholdDto,
  HouseholdInput,
  InitialSetupInput,
  PublicBranding,
  PublicSyncStatus,
  SessionUser,
  SetupStatus,
  ZoneDto,
  ZoneInput,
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
  // Phase 2: Zones, Households & Dashboard
  listZones(activeOnly?: boolean): Promise<ZoneDto[]>;
  createZone(input: ZoneInput): Promise<ZoneDto>;
  updateZone(id: number, input: ZoneInput): Promise<ZoneDto>;
  toggleZoneActive(id: number, isActive: boolean): Promise<void>;
  listHouseholds(zoneId?: number | null, activeOnly?: boolean): Promise<HouseholdDto[]>;
  getHouseholdDetail(id: number): Promise<HouseholdDetailDto>;
  createHousehold(input: HouseholdInput): Promise<HouseholdDto>;
  updateHousehold(id: number, input: HouseholdInput): Promise<HouseholdDto>;
  toggleHouseholdActive(id: number, isActive: boolean): Promise<void>;
  getDashboardSummary(): Promise<DashboardSummaryDto>;
}
