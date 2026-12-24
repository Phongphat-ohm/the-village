-- Domain tables on Cloud PostgreSQL 16+ mirroring Desktop SQLite schema
-- Enables authoritative Hybrid Conflict Policy sync + live Browser Web View queries

CREATE TABLE IF NOT EXISTS zones (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    leader_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS households (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    household_code TEXT NOT NULL,
    house_no TEXT NOT NULL,
    zone_uuid UUID NOT NULL REFERENCES zones(uuid),
    house_type TEXT NOT NULL DEFAULT 'owned' CHECK (house_type IN ('owned', 'rented', 'official', 'other')),
    address_detail TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, household_code),
    UNIQUE (tenant_id, house_no)
);
CREATE INDEX IF NOT EXISTS idx_pg_households_tenant_zone ON households(tenant_id, zone_uuid);

CREATE TABLE IF NOT EXISTS residents (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    resident_code TEXT NOT NULL,
    household_uuid UUID NOT NULL REFERENCES households(uuid),
    title_name TEXT NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    national_id TEXT,
    gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
    birth_date TEXT,
    relation_to_head TEXT NOT NULL CHECK (relation_to_head IN ('head', 'spouse', 'child', 'parent', 'relative', 'other')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'moved_out', 'deceased')),
    phone TEXT NOT NULL DEFAULT '',
    occupation TEXT NOT NULL DEFAULT '',
    vulnerability_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    moved_in_date TEXT,
    moved_out_date TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, resident_code)
);
CREATE INDEX IF NOT EXISTS idx_pg_residents_tenant_hh ON residents(tenant_id, household_uuid);
CREATE INDEX IF NOT EXISTS idx_pg_residents_tenant_status ON residents(tenant_id, status);

CREATE TABLE IF NOT EXISTS resident_movements (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    resident_uuid UUID NOT NULL REFERENCES residents(uuid),
    resident_name_snapshot TEXT NOT NULL,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('move_in', 'move_out', 'transfer_house', 'change_head', 'deceased', 'status_change')),
    from_household_uuid UUID REFERENCES households(uuid),
    from_house_no_snapshot TEXT,
    to_household_uuid UUID REFERENCES households(uuid),
    to_house_no_snapshot TEXT,
    effective_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_movements_tenant_date ON resident_movements(tenant_id, effective_date DESC);

CREATE TABLE IF NOT EXISTS certificates (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origin_device_id TEXT NOT NULL DEFAULT 'CLOUD',
    version BIGINT NOT NULL DEFAULT 1,
    cert_no TEXT NOT NULL,
    cert_type TEXT NOT NULL CHECK (cert_type IN ('residency', 'household_record')),
    resident_uuid UUID REFERENCES residents(uuid),
    household_uuid UUID NOT NULL REFERENCES households(uuid),
    resident_name_snapshot TEXT,
    house_no_snapshot TEXT NOT NULL,
    purpose TEXT NOT NULL,
    issued_date TEXT NOT NULL,
    signer_name_snapshot TEXT NOT NULL,
    signer_title_snapshot TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'voided')),
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    voided_by TEXT,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, cert_no)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    uuid UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_audit_tenant_created ON audit_logs(tenant_id, created_at DESC);
