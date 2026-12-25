import { createHttpTransport } from "./transport/httpTransport";
import { isTauriRuntime } from "./transport/runtime";
import { tauriTransport } from "./transport/tauriTransport";
import type { ApiTransport } from "./transport/types";

// Phase 6 will add HttpApiTransport for Browser Web View (`pnpm build:web`).
const fallbackWebTransport: ApiTransport = {
  getSetupStatus: async () => ({
    is_initialized: true,
    village_name: "The Village (Web Preview)",
    app_version: "0.1.0",
  }),
  getPublicBranding: async () => ({
    village_name: "The Village",
    moo_no: "",
    subdistrict: "",
    district: "",
    province: "",
  }),
  getPublicSyncStatus: async () => ({
    mode: "offline",
    state: "offline",
    station_code: "WEB",
    pending_count: 0,
    conflict_count: 0,
    last_sync_at: null,
    last_error: null,
  }),
  completeInitialSetup: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server ในเฟส 6 สำหรับโหมด Web View");
  },
  completeCloudInitialSetup: async () => {
    throw new Error("ฟังก์ชันนี้ใช้ได้เฉพาะบนแอป Desktop เท่านั้น");
  },
  login: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server ในเฟส 6 สำหรับโหมด Web View");
  },
  logout: async () => {},
  getCurrentUser: async () => null,
  changePassword: async () => {
    throw new Error("ไม่สามารถเปลี่ยนรหัสผ่านในโหมด Web Preview ได้");
  },
  listZones: async () => [],
  createZone: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  updateZone: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  toggleZoneActive: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  listHouseholds: async () => [],
  getHouseholdDetail: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  createHousehold: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  updateHousehold: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  toggleHouseholdActive: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  getDashboardSummary: async () => ({
    active_zones: 0,
    active_households: 0,
    active_residents: 0,
    elderly_count: 0,
    certificates_this_month: 0,
    recent_movements: [],
  }),
  listResidents: async () => [],
  revealResidentNationalId: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  createResident: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  updateResident: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  recordResidentMovement: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  listResidentMovements: async () => [],
  listCertificates: async () => [],
  issueCertificate: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  voidCertificate: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  getDemographicReport: async () => ({
    total_households: 0,
    total_active_residents: 0,
    male_count: 0,
    female_count: 0,
    other_gender_count: 0,
    by_zone: [],
    by_age_band: [],
    by_vulnerability: [],
  }),
  saveExportFile: async () => "",
  openFileInOs: async () => {},
  listPermissions: async () => [],
  listRoles: async () => [],
  createRole: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  updateRole: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  deleteRole: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  listUsers: async () => [],
  createUser: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  updateUser: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  resetUserPassword: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  getSettings: async () => ({
    village_name: "The Village",
    moo_no: "",
    subdistrict: "",
    district: "",
    province: "",
    postal_code: "",
    phone: "",
    head_name: "",
    head_title: "ผู้ใหญ่บ้าน",
    cert_prefix: "CERT",
  }),
  updateSettings: async () => {
    throw new Error("กรุณาเชื่อมต่อ Cloud Server");
  },
  listAuditLogs: async () => [],
  listErrorLogs: async () => [],
  listBackups: async () => [],
  createBackup: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  restoreBackup: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  resetSystem: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  getSyncConfig: async () => ({
    mode: "offline",
    station_code: "WEB",
    server_url: "",
    last_cursor: 0,
    last_sync_at: null,
    last_error: null,
    pending_count: 0,
    conflict_count: 0,
  }),
  configureOnlineSync: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  disconnectOnlineSync: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  triggerSyncNow: async () => {},
  listSyncConflicts: async () => [],
  resolveSyncConflict: async () => {},
  listWaterMeterSizes: async () => [],
  saveWaterMeterSize: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  deleteWaterMeterSize: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  listWaterRatePlans: async () => [],
  saveWaterRatePlan: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  deleteWaterRatePlan: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  listWaterMeters: async () => [],
  createWaterMeter: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  updateWaterMeter: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  toggleWaterMeterStatus: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  replaceWaterMeter: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  listWaterMeterReplacements: async () => [],
  listWaterBills: async () => [],
  createWaterBill: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  bulkCreateWaterBills: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  payWaterBill: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  voidWaterBill: async () => {
    throw new Error("ใช้งานได้เฉพาะบน Desktop App");
  },
  getWaterMonthlyReport: async (period: string) => ({
    billing_period: period,
    active_meters: 0,
    billed_meters: 0,
    paid_bills: 0,
    unpaid_bills: 0,
    voided_bills: 0,
    total_units: 0,
    total_billed: 0,
    total_paid: 0,
    total_unpaid: 0,
    by_zone: [],
  }),
};

export const api: ApiTransport = isTauriRuntime()
  ? tauriTransport
  : createHttpTransport(fallbackWebTransport);
