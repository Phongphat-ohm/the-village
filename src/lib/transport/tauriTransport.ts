import { invoke } from "@tauri-apps/api/core";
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
import type { ApiTransport } from "./types";

export const tauriTransport: ApiTransport = {
  getSetupStatus: () => invoke<SetupStatus>("get_setup_status"),
  getPublicBranding: () => invoke<PublicBranding>("get_public_branding"),
  getPublicSyncStatus: () => invoke<PublicSyncStatus>("get_public_sync_status"),
  completeInitialSetup: (input: InitialSetupInput) =>
    invoke<SessionUser>("complete_initial_setup", { input }),
  completeCloudInitialSetup: (input: CloudInitialSetupInput) =>
    invoke<SessionUser>("complete_cloud_initial_setup", { input }),
  login: (username: string, password: string) =>
    invoke<SessionUser>("login", { input: { username, password } }),
  logout: () => invoke<void>("logout"),
  getCurrentUser: () => invoke<SessionUser | null>("get_current_user"),
  changePassword: (currentPassword: string, newPassword: string) =>
    invoke<SessionUser>("change_password", {
      input: { current_password: currentPassword, new_password: newPassword },
    }),
  listZones: (activeOnly = false) =>
    invoke<ZoneDto[]>("list_zones", { activeOnly }),
  createZone: (input: ZoneInput) =>
    invoke<ZoneDto>("create_zone", { input }),
  updateZone: (id: number, input: ZoneInput) =>
    invoke<ZoneDto>("update_zone", { id, input }),
  toggleZoneActive: (id: number, isActive: boolean) =>
    invoke<void>("toggle_zone_active", { id, isActive }),
  listHouseholds: (zoneId = null, activeOnly = false) =>
    invoke<HouseholdDto[]>("list_households", { zoneId, activeOnly }),
  getHouseholdDetail: (id: number) =>
    invoke<HouseholdDetailDto>("get_household_detail", { id }),
  createHousehold: (input: HouseholdInput) =>
    invoke<HouseholdDto>("create_household", { input }),
  updateHousehold: (id: number, input: HouseholdInput) =>
    invoke<HouseholdDto>("update_household", { id, input }),
  toggleHouseholdActive: (id: number, isActive: boolean) =>
    invoke<void>("toggle_household_active", { id, isActive }),
  getDashboardSummary: () =>
    invoke<DashboardSummaryDto>("get_dashboard_summary"),
  listResidents: (filter) =>
    invoke<ResidentDto[]>("list_residents", {
      householdId: filter?.householdId ?? null,
      zoneId: filter?.zoneId ?? null,
      status: filter?.status ?? null,
    }),
  revealResidentNationalId: (id: number) =>
    invoke<string>("reveal_resident_national_id", { id }),
  createResident: (input: ResidentInput) =>
    invoke<ResidentDto>("create_resident", { input }),
  updateResident: (id: number, input: ResidentInput) =>
    invoke<ResidentDto>("update_resident", { id, input }),
  recordResidentMovement: (input: ResidentMovementInput) =>
    invoke<ResidentDto>("record_resident_movement", { input }),
  listResidentMovements: (filter) =>
    invoke<MovementDto[]>("list_resident_movements", {
      movementType: filter?.movementType ?? null,
      dateFrom: filter?.dateFrom ?? null,
      dateTo: filter?.dateTo ?? null,
    }),
  listCertificates: (status = null) =>
    invoke<CertificateDto[]>("list_certificates", { status }),
  issueCertificate: (input: IssueCertificateInput) =>
    invoke<CertificateDto>("issue_certificate", { input }),
  voidCertificate: (id: number, reason: string) =>
    invoke<void>("void_certificate", { id, reason }),
  getDemographicReport: () =>
    invoke<DemographicReportDto>("get_demographic_report"),
  saveExportFile: (filename: string, bytes: Uint8Array) =>
    invoke<string>("save_export_file", { filename, bytes: Array.from(bytes) }),
  openFileInOs: (path: string) =>
    invoke<void>("open_file_in_os", { path }),
  listPermissions: () => invoke<PermissionDef[]>("list_permissions"),
  listRoles: () => invoke<RoleDto[]>("list_roles"),
  createRole: (input: RoleInput) => invoke<number>("create_role", { input }),
  updateRole: (id: number, input: RoleInput) => invoke<void>("update_role", { id, input }),
  deleteRole: (id: number) => invoke<void>("delete_role", { id }),
  listUsers: () => invoke<UserRecordDto[]>("list_users"),
  createUser: (input: CreateUserInput) => invoke<number>("create_user", { input }),
  updateUser: (id: number, input: UpdateUserInput) => invoke<void>("update_user", { id, input }),
  resetUserPassword: (id: number, newTempPassword: string) =>
    invoke<void>("reset_user_password", { id, newTempPassword }),
  getSettings: () => invoke<VillageSettings>("get_settings"),
  updateSettings: (input: VillageSettings) => invoke<VillageSettings>("update_settings", { input }),
  listAuditLogs: () => invoke<AuditLogDto[]>("list_audit_logs"),
  listErrorLogs: () => invoke<ErrorLogDto[]>("list_error_logs"),
  listBackups: () => invoke<BackupFileDto[]>("list_backups"),
  createBackup: () => invoke<BackupFileDto>("create_backup"),
  restoreBackup: (sourcePath: string) => invoke<void>("restore_backup", { sourcePath }),
  resetSystem: (input: ResetSystemInput) => invoke<void>("reset_system", { input }),
  getSyncConfig: () => invoke<SyncConfigDto>("get_sync_config"),
  configureOnlineSync: (input: ConnectOnlineSyncInput) =>
    invoke<SyncConfigDto>("configure_online_sync", { input }),
  disconnectOnlineSync: () => invoke<SyncConfigDto>("disconnect_online_sync"),
  triggerSyncNow: () => invoke<void>("trigger_sync_now"),
  listSyncConflicts: () => invoke<SyncConflictDto[]>("list_sync_conflicts"),
  resolveSyncConflict: (id: number, resolution: "resolved_local" | "resolved_remote") =>
    invoke<void>("resolve_sync_conflict", { id, resolution }),
  listWaterMeterSizes: () => invoke<WaterMeterSizeDto[]>("list_water_meter_sizes"),
  saveWaterMeterSize: (input: WaterMeterSizeInput) =>
    invoke<WaterMeterSizeDto>("save_water_meter_size", { input }),
  deleteWaterMeterSize: (id: number) =>
    invoke<void>("delete_water_meter_size", { id }),
  listWaterRatePlans: () => invoke<WaterRatePlanDto[]>("list_water_rate_plans"),
  saveWaterRatePlan: (id: number | null, input: WaterRatePlanInput) =>
    invoke<WaterRatePlanDto>("save_water_rate_plan", { id, input }),
  deleteWaterRatePlan: (id: number) =>
    invoke<void>("delete_water_rate_plan", { id }),
  listWaterMeters: (filter) =>
    invoke<WaterMeterDto[]>("list_water_meters", {
      zoneId: filter?.zoneId ?? null,
      status: filter?.status ?? null,
    }),
  createWaterMeter: (input: WaterMeterInput) =>
    invoke<WaterMeterDto>("create_water_meter", { input }),
  updateWaterMeter: (id: number, input: WaterMeterInput) =>
    invoke<WaterMeterDto>("update_water_meter", { id, input }),
  toggleWaterMeterStatus: (id: number, status: "active" | "inactive" | "suspended") =>
    invoke<WaterMeterDto>("toggle_water_meter_status", { id, status }),
  replaceWaterMeter: (input: ReplaceWaterMeterInput) =>
    invoke<WaterMeterDto>("replace_water_meter", { input }),
  listWaterMeterReplacements: () =>
    invoke<WaterMeterReplacementDto[]>("list_water_meter_replacements"),
  listWaterBills: (filter) =>
    invoke<WaterBillDto[]>("list_water_bills", {
      billingPeriod: filter?.billingPeriod ?? null,
      status: filter?.status ?? null,
    }),
  createWaterBill: (input: CreateWaterBillInput) =>
    invoke<WaterBillDto>("create_water_bill", { input }),
  bulkCreateWaterBills: (inputs: CreateWaterBillInput[]) =>
    invoke<WaterBillDto[]>("bulk_create_water_bills", { inputs }),
  payWaterBill: (input: PayWaterBillInput) =>
    invoke<WaterBillDto>("pay_water_bill", { input }),
  voidWaterBill: (billId: number, reason: string) =>
    invoke<WaterBillDto>("void_water_bill", { billId, reason }),
  getWaterMonthlyReport: (billingPeriod: string) =>
    invoke<WaterMonthlyReportDto>("get_water_monthly_report", { billingPeriod }),
};
