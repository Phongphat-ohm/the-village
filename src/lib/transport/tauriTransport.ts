import { invoke } from "@tauri-apps/api/core";
import type {
  DashboardSummaryDto,
  HouseholdDetailDto,
  HouseholdDto,
  HouseholdInput,
  InitialSetupInput,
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
};
