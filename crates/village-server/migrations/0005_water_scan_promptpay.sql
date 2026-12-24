ALTER TABLE village_settings
    ADD COLUMN IF NOT EXISTS promptpay_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS promptpay_account_name TEXT NOT NULL DEFAULT '';
