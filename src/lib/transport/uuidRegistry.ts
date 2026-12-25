import type {
  CertificateDto,
  DashboardSummaryDto,
  HouseholdDetailDto,
  HouseholdDto,
  MovementDto,
  ResidentDto,
  RoleDto,
  UserRecordDto,
  WaterBillDto,
  WaterMeterDto,
  WaterMeterReplacementDto,
  WaterMeterSizeDto,
  WaterRatePlanDto,
  ZoneDto,
} from "../../types/models";

const uuidToId = new Map<string, number>();
const idToUuid = new Map<number, string>();
let nextId = 1;

/** Clears cached UUID mappings (e.g. on logout). */
export function clearUuidRegistry(): void {
  uuidToId.clear();
  idToUuid.clear();
  nextId = 1;
}

/** Registers a UUID string and returns a deterministic positive integer ID for the session. */
export function registerUuid(uuid: string | null | undefined): number {
  if (!uuid) return 0;
  const key = uuid.trim().toLowerCase();
  const existing = uuidToId.get(key);
  if (existing !== undefined) return existing;
  const assigned = nextId++;
  uuidToId.set(key, assigned);
  idToUuid.set(assigned, key);
  return assigned;
}

export function registerOptionalUuid(uuid: string | null | undefined): number | null {
  if (!uuid) return null;
  return registerUuid(uuid);
}

export function lookupUuid(id: number | null | undefined): string | null {
  if (id === null || id === undefined || id <= 0) return null;
  return idToUuid.get(id) ?? null;
}

export function requireUuid(id: number, label: string): string {
  const uuid = idToUuid.get(id);
  if (!uuid) {
    throw new Error(`ไม่พบรหัสอ้างอิง${label} กรุณารีเฟรชหน้าแล้วลองใหม่อีกครั้ง`);
  }
  return uuid;
}

type RawRecord = Record<string, unknown>;

export function normalizeZone(raw: RawRecord): ZoneDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as ZoneDto),
    id: registerUuid(uuid),
    uuid,
  };
}

export function normalizeHousehold(raw: RawRecord): HouseholdDto {
  const uuid = String(raw.uuid ?? "");
  const zoneUuid = raw.zone_uuid as string | undefined;
  const headUuid = raw.head_resident_uuid as string | null | undefined;
  return {
    ...(raw as unknown as HouseholdDto),
    id: registerUuid(uuid),
    uuid,
    zone_id: registerUuid(zoneUuid),
    head_resident_id: registerOptionalUuid(headUuid),
  };
}

export function normalizeResident(raw: RawRecord): ResidentDto {
  const uuid = String(raw.uuid ?? "");
  const hhUuid = raw.household_uuid as string | undefined;
  const zoneUuid = raw.zone_uuid as string | undefined;
  return {
    ...(raw as unknown as ResidentDto),
    id: registerUuid(uuid),
    uuid,
    household_id: registerUuid(hhUuid),
    zone_id: registerUuid(zoneUuid),
  };
}

export function normalizeHouseholdDetail(raw: {
  household: RawRecord;
  residents: RawRecord[];
}): HouseholdDetailDto {
  return {
    household: normalizeHousehold(raw.household),
    residents: (raw.residents ?? []).map(normalizeResident),
  };
}

export function normalizeMovement(raw: RawRecord): MovementDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as MovementDto),
    id: registerUuid(uuid),
    uuid,
    resident_id: registerUuid(raw.resident_uuid as string | undefined),
    from_household_id: registerOptionalUuid(raw.from_household_uuid as string | null | undefined),
    to_household_id: registerOptionalUuid(raw.to_household_uuid as string | null | undefined),
  };
}

export function normalizeDashboard(raw: DashboardSummaryDto): DashboardSummaryDto {
  return {
    ...raw,
    recent_movements: (raw.recent_movements ?? []).map((m) =>
      normalizeMovement(m as unknown as RawRecord)
    ),
  };
}

export function normalizeCertificate(raw: RawRecord): CertificateDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as CertificateDto),
    id: registerUuid(uuid),
    uuid,
    resident_id: registerOptionalUuid(raw.resident_uuid as string | null | undefined),
    household_id: registerUuid(raw.household_uuid as string | undefined),
  };
}

export function normalizeRole(raw: RawRecord): RoleDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as RoleDto),
    id: registerUuid(uuid),
  };
}

export function normalizeUser(raw: RawRecord): UserRecordDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as UserRecordDto),
    id: registerUuid(uuid),
    role_id: registerUuid(raw.role_uuid as string | undefined),
  };
}

export function normalizeWaterMeterSize(raw: RawRecord): WaterMeterSizeDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as WaterMeterSizeDto),
    id: registerUuid(uuid),
    uuid,
  };
}

export function normalizeWaterRatePlan(raw: RawRecord): WaterRatePlanDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as WaterRatePlanDto),
    id: registerUuid(uuid),
    uuid,
  };
}

export function normalizeWaterMeter(raw: RawRecord): WaterMeterDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as WaterMeterDto),
    id: registerUuid(uuid),
    uuid,
    household_id: registerUuid(raw.household_uuid as string | undefined),
    zone_id: registerUuid(raw.zone_uuid as string | undefined),
    meter_size_id: registerUuid(raw.meter_size_uuid as string | undefined),
    rate_plan_id: registerUuid(raw.rate_plan_uuid as string | undefined),
  };
}

export function normalizeWaterReplacement(raw: RawRecord): WaterMeterReplacementDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as WaterMeterReplacementDto),
    id: registerUuid(uuid),
    uuid,
    meter_id: registerUuid(raw.meter_uuid as string | undefined),
  };
}

export function normalizeWaterBill(raw: RawRecord): WaterBillDto {
  const uuid = String(raw.uuid ?? "");
  return {
    ...(raw as unknown as WaterBillDto),
    id: registerUuid(uuid),
    uuid,
    meter_id: registerUuid(raw.meter_uuid as string | undefined),
    household_id: registerUuid(raw.household_uuid as string | undefined),
  };
}
