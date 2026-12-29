-- Phase F9: Community Fund Management Module (20 normalized tables)
-- Monetary columns use exact BIGINT satang (100 satang = 1.00 THB) — zero floating-point.

CREATE TABLE IF NOT EXISTS fund_entities (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    fiscal_start_month INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_start_month BETWEEN 1 AND 12),
    fiscal_start_day INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_start_day BETWEEN 1 AND 31),
    entry_fee_satang BIGINT NOT NULL DEFAULT 0 CHECK (entry_fee_satang >= 0),
    reserve_policy_type TEXT NOT NULL DEFAULT 'percent_of_deposits' CHECK (reserve_policy_type IN ('none', 'percent_of_deposits', 'fixed_amount')),
    reserve_policy_value BIGINT NOT NULL DEFAULT 2000 CHECK (reserve_policy_value >= 0),
    withdrawal_approval_threshold_satang BIGINT NOT NULL DEFAULT 1000000 CHECK (withdrawal_approval_threshold_satang >= 0),
    npl_days_threshold INTEGER NOT NULL DEFAULT 90 CHECK (npl_days_threshold >= 1),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS fund_accounting_periods (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    period_label TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    closed_by TEXT,
    closed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(fund_id, period_label)
);

CREATE TABLE IF NOT EXISTS fund_cash_accounts (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL CHECK (account_type IN ('cash', 'bank')),
    bank_name TEXT NOT NULL DEFAULT '',
    account_no TEXT NOT NULL DEFAULT '',
    balance_satang BIGINT NOT NULL DEFAULT 0 CHECK (balance_satang >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(fund_id, code)
);

CREATE TABLE IF NOT EXISTS fund_members (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    resident_id UUID NOT NULL REFERENCES residents(uuid),
    member_no TEXT NOT NULL,
    joined_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'resigned', 'deceased')),
    exit_date TEXT,
    exit_reason TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(fund_id, resident_id),
    UNIQUE(fund_id, member_no)
);

CREATE TABLE IF NOT EXISTS fund_member_documents (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    member_id BIGINT NOT NULL REFERENCES fund_members(id),
    doc_type TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    vault_rel_path TEXT NOT NULL,
    encrypted_sha256 TEXT NOT NULL DEFAULT '',
    uploaded_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_deposit_products (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    archetype TEXT NOT NULL CHECK (archetype IN ('savings', 'special_commitment')),
    min_opening_satang BIGINT NOT NULL DEFAULT 0 CHECK (min_opening_satang >= 0),
    min_balance_satang BIGINT NOT NULL DEFAULT 0 CHECK (min_balance_satang >= 0),
    max_withdrawals_per_month INTEGER,
    lock_days INTEGER NOT NULL DEFAULT 0 CHECK (lock_days >= 0),
    interest_basis TEXT NOT NULL DEFAULT 'actual_365' CHECK (interest_basis IN ('actual_365', 'actual_actual')),
    posting_cycle TEXT NOT NULL DEFAULT 'annual' CHECK (posting_cycle IN ('monthly', 'semi_annual', 'annual')),
    wht_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (wht_rate_bps BETWEEN 0 AND 10000),
    dormant_after_days INTEGER NOT NULL DEFAULT 365 CHECK (dormant_after_days >= 1),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(fund_id, code)
);

CREATE TABLE IF NOT EXISTS fund_deposit_rate_history (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    product_id BIGINT NOT NULL REFERENCES fund_deposit_products(id),
    annual_rate_bps INTEGER NOT NULL CHECK (annual_rate_bps >= 0),
    effective_date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(product_id, effective_date)
);

CREATE TABLE IF NOT EXISTS fund_deposit_accounts (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    member_id BIGINT NOT NULL REFERENCES fund_members(id),
    product_id BIGINT NOT NULL REFERENCES fund_deposit_products(id),
    account_no TEXT NOT NULL UNIQUE,
    balance_satang BIGINT NOT NULL DEFAULT 0 CHECK (balance_satang >= 0),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dormant', 'closed')),
    opened_date TEXT NOT NULL,
    last_activity_date TEXT NOT NULL,
    last_interest_date TEXT,
    closed_date TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_journal_entries (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    entry_no TEXT NOT NULL UNIQUE,
    entry_date TEXT NOT NULL,
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    description TEXT NOT NULL,
    total_satang BIGINT NOT NULL CHECK (total_satang > 0),
    reversed_entry_id BIGINT REFERENCES fund_journal_entries(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_journal_lines (
    id BIGSERIAL PRIMARY KEY,
    journal_entry_id BIGINT NOT NULL REFERENCES fund_journal_entries(id),
    account_code TEXT NOT NULL,
    account_name TEXT NOT NULL,
    debit_satang BIGINT NOT NULL DEFAULT 0 CHECK (debit_satang >= 0),
    credit_satang BIGINT NOT NULL DEFAULT 0 CHECK (credit_satang >= 0),
    CHECK ((debit_satang > 0 AND credit_satang = 0) OR (debit_satang = 0 AND credit_satang > 0))
);

CREATE TABLE IF NOT EXISTS fund_deposit_transactions (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    account_id BIGINT NOT NULL REFERENCES fund_deposit_accounts(id),
    tx_no TEXT NOT NULL UNIQUE,
    tx_date TEXT NOT NULL,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('deposit', 'withdrawal', 'interest', 'wht', 'reversal')),
    channel TEXT NOT NULL CHECK (channel IN ('cash', 'bank', 'system', 'loan_disbursement', 'loan_repayment')),
    cash_account_id BIGINT REFERENCES fund_cash_accounts(id),
    amount_satang BIGINT NOT NULL CHECK (amount_satang > 0),
    balance_after_satang BIGINT NOT NULL CHECK (balance_after_satang >= 0),
    reference_note TEXT NOT NULL DEFAULT '',
    reversed_tx_id BIGINT REFERENCES fund_deposit_transactions(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    journal_entry_id BIGINT NOT NULL REFERENCES fund_journal_entries(id),
    created_by TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_deposit_interest_runs (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    product_id BIGINT NOT NULL REFERENCES fund_deposit_products(id),
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    total_gross_satang BIGINT NOT NULL DEFAULT 0,
    total_wht_satang BIGINT NOT NULL DEFAULT 0,
    total_net_satang BIGINT NOT NULL DEFAULT 0,
    accounts_count INTEGER NOT NULL DEFAULT 0,
    breakdown_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'posted', 'rejected')),
    created_by TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(product_id, period_start, period_end)
);

CREATE TABLE IF NOT EXISTS fund_loan_products (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    interest_method TEXT NOT NULL CHECK (interest_method IN ('reducing_pmt', 'reducing_equal_principal', 'flat_rate')),
    annual_rate_bps INTEGER NOT NULL CHECK (annual_rate_bps >= 0),
    interest_basis TEXT NOT NULL DEFAULT 'actual_365' CHECK (interest_basis IN ('actual_365', 'actual_actual')),
    min_amount_satang BIGINT NOT NULL CHECK (min_amount_satang > 0),
    max_amount_satang BIGINT NOT NULL CHECK (max_amount_satang >= min_amount_satang),
    min_term INTEGER NOT NULL DEFAULT 1,
    max_term INTEGER NOT NULL DEFAULT 60,
    allowed_frequencies_json TEXT NOT NULL DEFAULT '["monthly"]',
    min_membership_days INTEGER NOT NULL DEFAULT 0,
    max_deposit_multiplier_bps INTEGER,
    max_active_contracts_per_member INTEGER NOT NULL DEFAULT 1,
    required_guarantors INTEGER NOT NULL DEFAULT 0,
    max_guarantees_per_member INTEGER NOT NULL DEFAULT 2,
    grace_period_days INTEGER NOT NULL DEFAULT 5,
    penalty_type TEXT NOT NULL DEFAULT 'none' CHECK (penalty_type IN ('none', 'percent_per_annum', 'fixed_per_installment')),
    penalty_value BIGINT NOT NULL DEFAULT 0,
    early_rebate_bps INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(fund_id, code)
);

CREATE TABLE IF NOT EXISTS fund_loan_applications (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    app_no TEXT NOT NULL UNIQUE,
    member_id BIGINT NOT NULL REFERENCES fund_members(id),
    product_id BIGINT NOT NULL REFERENCES fund_loan_products(id),
    requested_amount_satang BIGINT NOT NULL CHECK (requested_amount_satang > 0),
    requested_term INTEGER NOT NULL CHECK (requested_term >= 1),
    repayment_frequency TEXT NOT NULL,
    custom_due_dates_json TEXT,
    purpose TEXT NOT NULL DEFAULT '',
    eligibility_snapshot_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'approved', 'partially_approved', 'rejected')),
    approved_amount_satang BIGINT,
    approved_term INTEGER,
    decision_reason TEXT NOT NULL DEFAULT '',
    created_by_user_id UUID NOT NULL REFERENCES users(id),
    created_by TEXT NOT NULL,
    decided_by_user_id UUID REFERENCES users(id),
    decided_by TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_loan_contracts (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    contract_no TEXT NOT NULL UNIQUE,
    application_id BIGINT NOT NULL UNIQUE REFERENCES fund_loan_applications(id),
    member_id BIGINT NOT NULL REFERENCES fund_members(id),
    product_id BIGINT NOT NULL REFERENCES fund_loan_products(id),
    principal_satang BIGINT NOT NULL CHECK (principal_satang > 0),
    outstanding_principal_satang BIGINT NOT NULL CHECK (outstanding_principal_satang >= 0),
    advance_credit_satang BIGINT NOT NULL DEFAULT 0 CHECK (advance_credit_satang >= 0),
    terms_snapshot_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending_signature' CHECK (status IN ('pending_signature', 'signed', 'active', 'overdue', 'defaulted', 'closed')),
    signed_date TEXT,
    signed_doc_vault_path TEXT,
    disbursed_date TEXT,
    disbursement_channel TEXT,
    disbursement_cash_account_id BIGINT REFERENCES fund_cash_accounts(id),
    disbursement_deposit_account_id BIGINT REFERENCES fund_deposit_accounts(id),
    disbursement_journal_id BIGINT REFERENCES fund_journal_entries(id),
    maturity_date TEXT,
    closed_date TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_loan_guarantors (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    application_id BIGINT NOT NULL REFERENCES fund_loan_applications(id),
    contract_id BIGINT REFERENCES fund_loan_contracts(id),
    guarantor_member_id BIGINT NOT NULL REFERENCES fund_members(id),
    guaranteed_amount_satang BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_loan_collaterals (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    application_id BIGINT NOT NULL REFERENCES fund_loan_applications(id),
    contract_id BIGINT REFERENCES fund_loan_contracts(id),
    collateral_type TEXT NOT NULL,
    description TEXT NOT NULL,
    appraised_value_satang BIGINT NOT NULL DEFAULT 0 CHECK (appraised_value_satang >= 0),
    vault_doc_path TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_loan_schedules (
    id BIGSERIAL PRIMARY KEY,
    contract_id BIGINT NOT NULL REFERENCES fund_loan_contracts(id),
    installment_no INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    principal_due_satang BIGINT NOT NULL,
    interest_due_satang BIGINT NOT NULL,
    paid_principal_satang BIGINT NOT NULL DEFAULT 0,
    paid_interest_satang BIGINT NOT NULL DEFAULT 0,
    paid_penalty_satang BIGINT NOT NULL DEFAULT 0,
    remaining_principal_after_satang BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'partial', 'paid', 'waived')),
    UNIQUE(contract_id, installment_no)
);

CREATE TABLE IF NOT EXISTS fund_loan_repayments (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    contract_id BIGINT NOT NULL REFERENCES fund_loan_contracts(id),
    receipt_no TEXT NOT NULL UNIQUE,
    payment_date TEXT NOT NULL,
    payment_type TEXT NOT NULL CHECK (payment_type IN ('regular', 'early_settlement', 'reversal')),
    channel TEXT NOT NULL CHECK (channel IN ('cash', 'bank', 'deposit_account')),
    cash_account_id BIGINT REFERENCES fund_cash_accounts(id),
    source_deposit_account_id BIGINT REFERENCES fund_deposit_accounts(id),
    total_paid_satang BIGINT NOT NULL CHECK (total_paid_satang > 0),
    alloc_penalty_satang BIGINT NOT NULL DEFAULT 0,
    alloc_interest_satang BIGINT NOT NULL DEFAULT 0,
    alloc_principal_satang BIGINT NOT NULL DEFAULT 0,
    alloc_advance_satang BIGINT NOT NULL DEFAULT 0,
    reversed_repayment_id BIGINT REFERENCES fund_loan_repayments(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    journal_entry_id BIGINT NOT NULL REFERENCES fund_journal_entries(id),
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_approval_requests (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    request_no TEXT NOT NULL UNIQUE,
    request_type TEXT NOT NULL CHECK (request_type IN (
        'capital_withdrawal', 'deposit_withdrawal', 'deposit_closure',
        'interest_run', 'loan_application', 'repayment_rebate', 'tx_reversal'
    )),
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    amount_satang BIGINT NOT NULL DEFAULT 0 CHECK (amount_satang >= 0),
    payload_json TEXT NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    maker_user_id UUID NOT NULL REFERENCES users(id),
    maker_username TEXT NOT NULL,
    checker_user_id UUID REFERENCES users(id),
    checker_username TEXT,
    checker_note TEXT NOT NULL DEFAULT '',
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_operating_expenses (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    expense_no TEXT NOT NULL UNIQUE,
    expense_date TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    cash_account_id BIGINT NOT NULL REFERENCES fund_cash_accounts(id),
    amount_satang BIGINT NOT NULL CHECK (amount_satang > 0),
    journal_entry_id BIGINT NOT NULL REFERENCES fund_journal_entries(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fund_reconciliations (
    id BIGSERIAL PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL DEFAULT 'local',
    origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
    version BIGINT NOT NULL DEFAULT 1,
    fund_id BIGINT NOT NULL REFERENCES fund_entities(id),
    cash_account_id BIGINT NOT NULL REFERENCES fund_cash_accounts(id),
    reconcile_date TEXT NOT NULL,
    ledger_balance_satang BIGINT NOT NULL,
    counted_balance_satang BIGINT NOT NULL,
    variance_satang BIGINT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fund_periods_fund ON fund_accounting_periods(fund_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_cash_fund ON fund_cash_accounts(fund_id, is_active);
CREATE INDEX IF NOT EXISTS idx_fund_members_fund ON fund_members(fund_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_dep_acc_member ON fund_deposit_accounts(fund_id, member_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_dep_tx_acc_date ON fund_deposit_transactions(account_id, tx_date);
CREATE INDEX IF NOT EXISTS idx_fund_loan_app_fund ON fund_loan_applications(fund_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_loan_con_fund ON fund_loan_contracts(fund_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_loan_sched_con ON fund_loan_schedules(contract_id, due_date);
CREATE INDEX IF NOT EXISTS idx_fund_loan_rep_con ON fund_loan_repayments(contract_id, id);
CREATE INDEX IF NOT EXISTS idx_fund_approvals_fund ON fund_approval_requests(fund_id, status);
CREATE INDEX IF NOT EXISTS idx_fund_journal_fund_date ON fund_journal_entries(fund_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_fund_journal_lines_entry ON fund_journal_lines(journal_entry_id);
