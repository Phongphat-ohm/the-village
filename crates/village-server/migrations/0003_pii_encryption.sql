-- PDPA High-Sensitivity PII Encryption Columns for PostgreSQL
-- Stores AES-256-GCM ciphertext, keyed HMAC-SHA256 blind index, and pre-masked display string.

ALTER TABLE residents ADD COLUMN IF NOT EXISTS national_id_encrypted TEXT;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS national_id_hash TEXT;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS national_id_masked TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_residents_tenant_nid_hash
    ON residents(tenant_id, national_id_hash)
    WHERE national_id_hash IS NOT NULL;
