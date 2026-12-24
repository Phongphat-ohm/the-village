import type {
  CertificateDto,
  DashboardSummaryDto,
  DemographicReportDto,
  HouseholdDetailDto,
  HouseholdDto,
  HouseholdInput,
  InitialSetupInput,
  IssueCertificateInput,
  MovementDto,
  PublicBranding,
  PublicSyncStatus,
  ResidentDto,
  ResidentInput,
  ResidentMovementInput,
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
  // Phase 3: Residents & Movements
  listResidents(filter?: {
    householdId?: number | null;
    zoneId?: number | null;
    status?: string | null;
  }): Promise<ResidentDto[]>;
  createResident(input: ResidentInput): Promise<ResidentDto>;
  updateResident(id: number, input: ResidentInput): Promise<ResidentDto>;
  recordResidentMovement(input: ResidentMovementInput): Promise<ResidentDto>;
  listResidentMovements(filter?: {
    movementType?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  }): Promise<MovementDto[]>;
  // Phase 4: Certificates, Reports & Exports
  listCertificates(status?: string | null): Promise<CertificateDto[]>;
  issueCertificate(input: IssueCertificateInput): Promise<CertificateDto>;
  voidCertificate(id: number, reason: string): Promise<void>;
  getDemographicReport(): Promise<DemographicReportDto>;
  saveExportFile(filename: string, bytes: Uint8Array): Promise<string>;
  openFileInOs(path: string): Promise<void>;
}
