export interface SessionUser {
  id: number;
  uuid: string;
  username: string;
  full_name: string;
  role_id: number;
  role_code: string;
  role_name: string;
  is_super_admin: boolean;
  must_change_password: boolean;
  permissions: string[];
}

export interface SetupStatus {
  is_initialized: boolean;
  village_name: string;
  app_version: string;
}

export interface PublicBranding {
  village_name: string;
  moo_no: string;
  subdistrict: string;
  district: string;
  province: string;
}

export interface PublicSyncStatus {
  mode: "offline" | "online" | string;
  state: "offline" | "syncing" | "online" | "error" | string;
  station_code: string;
  pending_count: number;
  conflict_count: number;
  last_sync_at: string | null;
  last_error: string | null;
}

export interface VillageSettings {
  village_name: string;
  moo_no: string;
  subdistrict: string;
  district: string;
  province: string;
  postal_code: string;
  phone: string;
  head_name: string;
  head_title: string;
  cert_prefix: string;
}

export interface InitialSetupInput {
  village_name: string;
  moo_no: string;
  subdistrict: string;
  district: string;
  province: string;
  head_name: string;
  admin_username: string;
  admin_full_name: string;
  admin_password: string;
  cert_prefix?: string;
  first_zone_code?: string;
  first_zone_name?: string;
}

export interface ZoneDto {
  id: number;
  uuid: string;
  code: string;
  name: string;
  leader_name: string;
  description: string;
  is_active: boolean;
  household_count: number;
  resident_count: number;
  created_at: string;
  updated_at: string;
}

export interface HouseholdDto {
  id: number;
  uuid: string;
  household_code: string;
  house_no: string;
  zone_id: number;
  zone_code: string;
  zone_name: string;
  house_type: "owned" | "rented" | "official" | "other";
  address_detail: string;
  phone: string;
  note: string;
  is_active: boolean;
  head_resident_id: number | null;
  head_full_name: string | null;
  active_resident_count: number;
  created_at: string;
  updated_at: string;
}

export interface ResidentDto {
  id: number;
  uuid: string;
  resident_code: string;
  household_id: number;
  household_code: string;
  house_no: string;
  zone_id: number;
  zone_name: string;
  title_name: string;
  first_name: string;
  last_name: string;
  full_name: string;
  national_id_display: string;
  national_id_masked: boolean;
  has_national_id: boolean;
  gender: "male" | "female" | "other";
  birth_date: string | null;
  age_years: number | null;
  relation_to_head: "head" | "spouse" | "child" | "parent" | "relative" | "other";
  status: "active" | "moved_out" | "deceased";
  phone: string;
  occupation: string;
  vulnerability_flags: string[];
  moved_in_date: string | null;
  moved_out_date: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface MovementDto {
  id: number;
  uuid: string;
  resident_id: number;
  resident_name_snapshot: string;
  movement_type: "move_in" | "move_out" | "transfer_house" | "change_head" | "deceased" | "status_change";
  from_household_id: number | null;
  from_house_no_snapshot: string | null;
  to_household_id: number | null;
  to_house_no_snapshot: string | null;
  effective_date: string;
  reason: string;
  recorded_by: string;
  created_at: string;
}

export interface CertificateDto {
  id: number;
  uuid: string;
  cert_no: string;
  cert_type: "residency" | "household_record";
  resident_id: number | null;
  household_id: number;
  resident_name_snapshot: string | null;
  house_no_snapshot: string;
  purpose: string;
  issued_date: string;
  signer_name_snapshot: string;
  signer_title_snapshot: string;
  status: "issued" | "voided";
  void_reason: string | null;
  voided_at: string | null;
  voided_by: string | null;
  created_by: string;
  created_at: string;
}

export interface ZoneInput {
  code: string;
  name: string;
  leader_name?: string;
  description?: string;
}

export interface HouseholdInput {
  house_no: string;
  zone_id: number;
  house_type: "owned" | "rented" | "official" | "other";
  address_detail?: string;
  phone?: string;
  note?: string;
}

export interface HouseholdDetailDto {
  household: HouseholdDto;
  residents: ResidentDto[];
}

export interface DashboardSummaryDto {
  active_zones: number;
  active_households: number;
  active_residents: number;
  elderly_count: number;
  certificates_this_month: number;
  recent_movements: MovementDto[];
}

export interface ResidentInput {
  household_id: number;
  title_name: string;
  first_name: string;
  last_name: string;
  national_id?: string;
  update_national_id?: boolean;
  gender: "male" | "female" | "other";
  birth_date?: string;
  relation_to_head: "head" | "spouse" | "child" | "parent" | "relative" | "other";
  phone?: string;
  occupation?: string;
  vulnerability_flags?: string[];
  moved_in_date?: string;
  note?: string;
}

export interface ResidentMovementInput {
  resident_id: number;
  movement_type: "move_in" | "move_out" | "transfer_house" | "change_head" | "deceased" | "status_change";
  to_household_id?: number | null;
  effective_date: string;
  reason: string;
}

export interface IssueCertificateInput {
  cert_type: "residency" | "household_record";
  household_id: number;
  resident_id?: number | null;
  purpose: string;
  issued_date?: string;
}

export interface ZoneStatDto {
  zone_code: string;
  zone_name: string;
  households: number;
  residents: number;
}

export interface LabelCountDto {
  key: string;
  label: string;
  count: number;
}

export interface DemographicReportDto {
  total_households: number;
  total_active_residents: number;
  male_count: number;
  female_count: number;
  other_gender_count: number;
  by_zone: ZoneStatDto[];
  by_age_band: LabelCountDto[];
  by_vulnerability: LabelCountDto[];
}

export interface PermissionDef {
  key: string;
  group: string;
  group_label: string;
  label: string;
  description: string;
  default_village_head: boolean;
  default_registrar: boolean;
}

export interface RoleDto {
  id: number;
  code: string;
  name: string;
  description: string;
  is_system: boolean;
  is_super_admin: boolean;
  permissions: string[];
  user_count: number;
}

export interface UserOverrideDto {
  permission_key: string;
  effect: "grant" | "deny";
}

export interface UserRecordDto {
  id: number;
  username: string;
  full_name: string;
  role_id: number;
  role_code: string;
  role_name: string;
  is_super_admin: boolean;
  is_active: boolean;
  must_change_password: boolean;
  overrides: UserOverrideDto[];
  created_at: string;
}

export interface RoleInput {
  code: string;
  name: string;
  description?: string;
  permissions: string[];
}

export interface CreateUserInput {
  username: string;
  full_name: string;
  role_id: number;
  temp_password: string;
  overrides?: UserOverrideDto[];
}

export interface UpdateUserInput {
  full_name: string;
  role_id: number;
  is_active: boolean;
  overrides: UserOverrideDto[];
}

export interface AuditLogDto {
  id: number;
  username: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_json: string | null;
  after_json: string | null;
  created_at: string;
}

export interface ErrorLogDto {
  id: number;
  operation: string;
  username: string;
  message: string;
  created_at: string;
}

export interface BackupFileDto {
  filename: string;
  path: string;
  size_bytes: number;
  modified_at: string;
}

export interface ResetSystemInput {
  tier: "operational" | "factory";
  confirmation_phrase: string;
  admin_password: string;
}

export interface SyncConfigDto {
  mode: "offline" | "online" | string;
  station_code: string;
  server_url: string;
  last_cursor: number;
  last_sync_at: string | null;
  last_error: string | null;
  pending_count: number;
  conflict_count: number;
}

export interface SyncConflictDto {
  id: number;
  uuid: string;
  entity_type: string;
  entity_uuid: string;
  local_json: string;
  remote_json: string;
  reason: string;
  status: "open" | "resolved_local" | "resolved_remote" | string;
  created_at: string;
}

export interface ConnectOnlineSyncInput {
  server_url: string;
  station_code: string;
  username: string;
  password: string;
}

export type AppTab =
  | "dashboard"
  | "households"
  | "residents"
  | "movements"
  | "certificates"
  | "reports"
  | "zones"
  | "access"
  | "settings";
