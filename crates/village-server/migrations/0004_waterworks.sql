-- Phase 8: Village Waterworks Module Tables (PostgreSQL 16+)
-- Mirroring Desktop SQLite schema with tenant isolation & UUID primary keys.

CREATE TABLE IF NOT EXISTS water_meter_sizes (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    code TEXT NOT NULL,
    label TEXT NOT NULL,
    monthly_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS water_rate_plans (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('flat_per_unit', 'fixed_monthly', 'tiered')),
    flat_rate_per_unit DOUBLE PRECISION NOT NULL DEFAULT 0,
    fixed_monthly_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    min_charge DOUBLE PRECISION NOT NULL DEFAULT 0,
    tiers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    description TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS water_meters (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    meter_code TEXT NOT NULL,
    serial_no TEXT NOT NULL DEFAULT '',
    household_uuid UUID NOT NULL REFERENCES households(uuid),
    meter_size_uuid UUID NOT NULL REFERENCES water_meter_sizes(uuid),
    rate_plan_uuid UUID NOT NULL REFERENCES water_rate_plans(uuid),
    last_reading BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
    installed_date TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, meter_code)
);
CREATE INDEX IF NOT EXISTS idx_pg_water_meters_tenant_hh ON water_meters(tenant_id, household_uuid);

CREATE TABLE IF NOT EXISTS water_meter_replacements (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    meter_uuid UUID NOT NULL REFERENCES water_meters(uuid),
    meter_code_snapshot TEXT NOT NULL,
    house_no_snapshot TEXT NOT NULL,
    old_serial_no TEXT NOT NULL DEFAULT '',
    old_final_reading BIGINT NOT NULL DEFAULT 0,
    new_serial_no TEXT NOT NULL DEFAULT '',
    new_initial_reading BIGINT NOT NULL DEFAULT 0,
    replaced_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS water_bills (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    bill_no TEXT NOT NULL,
    meter_uuid UUID NOT NULL REFERENCES water_meters(uuid),
    household_uuid UUID NOT NULL REFERENCES households(uuid),
    house_no_snapshot TEXT NOT NULL,
    zone_name_snapshot TEXT NOT NULL,
    owner_name_snapshot TEXT NOT NULL,
    meter_code_snapshot TEXT NOT NULL,
    meter_size_snapshot TEXT NOT NULL,
    rate_plan_name_snapshot TEXT NOT NULL,
    billing_period TEXT NOT NULL,
    reading_date TEXT NOT NULL,
    prev_reading BIGINT NOT NULL,
    curr_reading BIGINT NOT NULL,
    is_rollover BOOLEAN NOT NULL DEFAULT FALSE,
    units_used BIGINT NOT NULL,
    water_charge DOUBLE PRECISION NOT NULL,
    maintenance_fee DOUBLE PRECISION NOT NULL,
    total_amount DOUBLE PRECISION NOT NULL,
    tier_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'voided')),
    payment_method TEXT,
    payment_ref TEXT,
    paid_date TEXT,
    paid_by TEXT,
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    voided_by TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, bill_no)
);
CREATE INDEX IF NOT EXISTS idx_pg_water_bills_tenant_period ON water_bills(tenant_id, billing_period);
CREATE INDEX IF NOT EXISTS idx_pg_water_bills_tenant_status ON water_bills(tenant_id, status);
