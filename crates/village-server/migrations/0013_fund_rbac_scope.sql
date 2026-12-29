-- Phase PF10: Per-Fund RBAC Scoping

ALTER TABLE users
ADD COLUMN IF NOT EXISTS fund_access_mode TEXT NOT NULL DEFAULT 'selected'
CHECK (fund_access_mode IN ('all', 'selected'));

CREATE TABLE IF NOT EXISTS user_fund_access (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, fund_id)
);

CREATE INDEX IF NOT EXISTS idx_user_fund_access_user ON user_fund_access(user_id);
