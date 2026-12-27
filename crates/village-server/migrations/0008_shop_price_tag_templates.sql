-- Phase 30: Product Price Tag Templates (separated from coupon card templates)
CREATE TABLE IF NOT EXISTS shop_price_tag_templates (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    template_json TEXT NOT NULL,
    print_config_json TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
