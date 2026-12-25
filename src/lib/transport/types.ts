import type {
  AuditLogDto,
  BackupFileDto,
  CertificateDto,
  CloudInitialSetupInput,
  ConnectOnlineSyncInput,
  CreateUserInput,
  DashboardSummaryDto,
  DemographicReportDto,
  ErrorLogDto,
  HouseholdDetailDto,
  HouseholdDto,
  HouseholdInput,
  InitialSetupInput,
  IssueCertificateInput,
  MovementDto,
  PermissionDef,
  PublicBranding,
  PublicSyncStatus,
  ResetSystemInput,
  ResidentDto,
  ResidentInput,
  ResidentMovementInput,
  RoleDto,
  RoleInput,
  SessionUser,
  SetupStatus,
  SyncConfigDto,
  SyncConflictDto,
  UpdateUserInput,
  UserRecordDto,
  VillageSettings,
  CreateWaterBillInput,
  PayWaterBillInput,
  ReplaceWaterMeterInput,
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
  completeCloudInitialSetup(input: CloudInitialSetupInput): Promise<SessionUser>;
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
  revealResidentNationalId(id: number, uuid: string): Promise<string>;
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
  // Phase 5: Access Control & Settings
  listPermissions(): Promise<PermissionDef[]>;
  listRoles(): Promise<RoleDto[]>;
  createRole(input: RoleInput): Promise<number>;
  updateRole(id: number, input: RoleInput): Promise<void>;
  deleteRole(id: number): Promise<void>;
  listUsers(): Promise<UserRecordDto[]>;
  createUser(input: CreateUserInput): Promise<number>;
  updateUser(id: number, input: UpdateUserInput): Promise<void>;
  resetUserPassword(id: number, newTempPassword: string): Promise<void>;
  getSettings(): Promise<VillageSettings>;
  updateSettings(input: VillageSettings): Promise<VillageSettings>;
  listAuditLogs(): Promise<AuditLogDto[]>;
  listErrorLogs(): Promise<ErrorLogDto[]>;
  listBackups(): Promise<BackupFileDto[]>;
  createBackup(): Promise<BackupFileDto>;
  restoreBackup(sourcePath: string): Promise<void>;
  resetSystem(input: ResetSystemInput): Promise<void>;
  // Cloud Sync
  getSyncConfig(): Promise<SyncConfigDto>;
  configureOnlineSync(input: ConnectOnlineSyncInput): Promise<SyncConfigDto>;
  disconnectOnlineSync(): Promise<SyncConfigDto>;
  triggerSyncNow(): Promise<void>;
  listSyncConflicts(): Promise<SyncConflictDto[]>;
  resolveSyncConflict(id: number, resolution: "resolved_local" | "resolved_remote"): Promise<void>;
  // Phase 8: Village Waterworks
  listWaterMeterSizes(): Promise<WaterMeterSizeDto[]>;
  saveWaterMeterSize(input: WaterMeterSizeInput): Promise<WaterMeterSizeDto>;
  deleteWaterMeterSize(id: number): Promise<void>;
  listWaterRatePlans(): Promise<WaterRatePlanDto[]>;
  saveWaterRatePlan(id: number | null, input: WaterRatePlanInput): Promise<WaterRatePlanDto>;
  deleteWaterRatePlan(id: number): Promise<void>;
  listWaterMeters(filter?: { zoneId?: number | null; status?: string | null }): Promise<WaterMeterDto[]>;
  createWaterMeter(input: WaterMeterInput): Promise<WaterMeterDto>;
  updateWaterMeter(id: number, input: WaterMeterInput): Promise<WaterMeterDto>;
  toggleWaterMeterStatus(id: number, status: "active" | "inactive" | "suspended"): Promise<WaterMeterDto>;
  replaceWaterMeter(input: ReplaceWaterMeterInput): Promise<WaterMeterDto>;
  listWaterMeterReplacements(): Promise<WaterMeterReplacementDto[]>;
  listWaterBills(filter?: { billingPeriod?: string | null; status?: string | null }): Promise<WaterBillDto[]>;
  createWaterBill(input: CreateWaterBillInput): Promise<WaterBillDto>;
  bulkCreateWaterBills(inputs: CreateWaterBillInput[]): Promise<WaterBillDto[]>;
  payWaterBill(input: PayWaterBillInput): Promise<WaterBillDto>;
  voidWaterBill(billId: number, reason: string): Promise<WaterBillDto>;
  getWaterMonthlyReport(billingPeriod: string): Promise<WaterMonthlyReportDto>;
}
