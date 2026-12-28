# Architecture & API Reference

## 1. 3-Crate Rust Workspace + Dual-Target Frontend

- **`crates/village-core`**: Pure Rust shared library (ไม่มี GUI/HTTP dependency)
  - `auth.rs`: Argon2id hashing/verification, `PERMISSIONS` catalog, 3 default roles (`super_admin`, `village_head`, `registrar`), RBAC helpers
  - `crypto.rs`: `PiiCipher` (`AES-256-GCM` + `HMAC-SHA256` blind index) และ `redact_pii` สำหรับปิดบังเลขบัตร 13 หลัก/โทเค็น/รหัสผ่านก่อนลง Log
  - `validation.rs`: ตรวจ Thai National ID 13-digit Mod-11 checksum, PDPA masking (`x-xxxx-xxxxx-12-3`), string/enum/date validation
  - `demographics.rs`: คำนวณอายุ, ช่วงวัย (0–5, 6–14, 15–59, 60+), สรุปสถิติตามคุ้ม/เพศ/กลุ่มเปราะบาง
  - `water.rs`: เครื่องคำนวณค่าน้ำประปา (คงที่ต่อหน่วย / เหมาจ่ายรายเดือน / ขั้นบันได Progressive + ขั้นต่ำ + ครบรอบมิเตอร์ + ปัดเศษ 2 ตำแหน่ง)
  - `fund/`: เครื่องคำนวณกองทุนชุมชนแบบ Decimal-safe (`rust_decimal` + `i64` satang, ปราศจาก floating-point): `money.rs`, `models.rs`, `interest.rs` (ดอกเบี้ยเงินฝากรายวัน + ปีอธิกสุรทิน + Effective Date + WHT), `loan_math.rs` (Reducing PMT / Equal Principal / Flat Rate, ค่าปรับ, Waterfall, Advance Installment, Early Settlement, Aging/NPL), `eligibility.rs` (คุณสมบัติผู้กู้/ผู้ค้ำ/เงินสำรอง/Maker-Checker), `ledger.rs` (Double-Entry `Dr == Cr` + Reversal)
  - `sync_rules.rs`: State machines (`certificates`: `issued -> voided`, `water_bills`: `unpaid -> paid -> voided`) และ Hybrid Conflict Policy (`AppendOnly` / `StateMachine` / `LastWriteWins`)
  - `models.rs` & `error.rs`: Shared DTOs และ `CoreError` ข้อความภาษาไทย
- **`src-tauri`**: Tauri v2 Desktop Backend
  - SQLite WAL (`rusqlite` bundled + backup), Dev `.dev` vs Release data dir isolation, `with_transaction` (`IMMEDIATE`), Dual Error Log (`logs/error.log` + `error_logs`), Daily Auto Backup thread
  - Transactional Outbox (`db/outbox.rs`) + Tokio Background Sync Worker (`sync/worker.rs`)
- **`crates/village-server`**: Axum 0.8 + SQLx 0.8 (PostgreSQL 16+, `tls-rustls`)
  - HS256 JWT (15m) + 32-byte rotating SHA-256 refresh tokens (30d)
  - 3 Auth extractors (`AuthContext`, `AuthContextAllowPasswordChange`, `SseAuthContext`) + `ensure_web_write_allowed(web_write_enabled)`
  - Per-tenant SSE broadcaster (`GET /api/v1/sync/stream`) + `examples/dev_server.rs` (`postgresql_embedded`)
- **`src/` (React 19 + TS 5.8 + Vite 6 + Tailwind v4)**:
  - Transport Adapter (`src/lib/transport/`): `TauriTransport` (Desktop) และ `HttpApiTransport` (Web View, Read-Only default)

## 2. RBAC Permission Catalog (`PERMISSIONS`)

| Group | Permissions |
| :--- | :--- |
| **ภาพรวม** | `dashboard.view` |
| **ข้อมูลคุ้ม/โซน** | `zones.view`, `zones.manage` |
| **ทะเบียนบ้านเลขที่** | `households.view`, `households.create`, `households.edit`, `households.deactivate` |
| **ทะเบียนประชากร** | `residents.view`, `residents.view_national_id`, `residents.create`, `residents.edit`, `residents.move` |
| **ประวัติย้ายเข้า-ออก** | `movements.view` |
| **หนังสือรับรอง** | `certificates.view`, `certificates.issue`, `certificates.void` |
| **รายงานและส่งออก** | `reports.view`, `reports.export` |
| **ระบบประปาหมู่บ้าน** | `water.view`, `water.meters.manage`, `water.rates.manage`, `water.readings.create`, `water.bills.pay`, `water.bills.void`, `water.reports.export` |
| **กองทุนร้านค้าหมู่บ้าน** | `shop.pos`, `shop.members.view`, `shop.members.manage`, `shop.products.view`, `shop.products.manage`, `shop.stock.adjust`, `shop.coupons.manage`, `shop.sales.view`, `shop.sales.void`, `shop.credit.collect`, `shop.dividends.manage`, `shop.reports.view`, `shop.reports.export`, `shop.settings` |
| **กองทุนชุมชน (Phase F0–F9)** | `fund.view`, `fund.manage`, `fund.members.view`, `fund.members.manage`, `fund.deposits.view`, `fund.deposits.transact`, `fund.deposits.products.manage`, `fund.deposits.interest.run`, `fund.loans.view`, `fund.loans.products.manage`, `fund.loans.apply`, `fund.loans.approve`, `fund.loans.disburse`, `fund.loans.repay`, `fund.approvals.act`, `fund.transactions.reverse`, `fund.accounting.reconcile`, `fund.reports.view`, `fund.reports.export` |
| **ตั้งค่าและระบบ** | `settings.general`, `settings.users`, `settings.roles`, `settings.audit`, `settings.backup`, `settings.sync`, `settings.reset` |

## 3. Tauri IPC Commands & Cloud REST API Inventory

> อัปเดตให้ตรงกับโค้ดจริงในทุกเฟส (Phase 1–6)

| กลุ่มคำสั่ง | Tauri IPC (`src-tauri/src/commands/`) | Cloud REST (`crates/village-server/src/routes/`) |
| :--- | :--- | :--- |
| **Setup & Branding** | `get_setup_status`, `get_public_branding`, `complete_initial_setup`, `complete_cloud_initial_setup` | `GET /health`, `GET /api/v1/web/config` (รวมข้อมูลที่อยู่หมู่บ้าน), `POST /api/v1/setup/bootstrap` |
| **Auth** | `login`, `logout`, `get_current_user`, `change_password` | `POST /api/v1/auth/login`, `/refresh`, `/logout`, `GET /me`, `POST /change-password` (อนุญาตได้แม้ Read-Only) |
| **Roles & Users** | `list_permissions`, `list_roles`, `create_role`, `update_role`, `delete_role`, `list_users`, `create_user`, `update_user`, `reset_user_password` | `GET /api/v1/permissions`, `GET/POST /api/v1/roles`, `PUT/DELETE /api/v1/roles/{uuid}`, `GET/POST /api/v1/users`, `PUT /api/v1/users/{uuid}`, `POST /api/v1/users/{uuid}/reset-password` |
| **Zones** | `list_zones`, `create_zone`, `update_zone`, `toggle_zone_active` | `GET/POST /api/v1/zones`, `PUT /api/v1/zones/{uuid}`, `PATCH /api/v1/zones/{uuid}/active` |
| **Households** | `list_households`, `get_household_detail`, `create_household`, `update_household`, `toggle_household_active` | `GET/POST /api/v1/households`, `GET/PUT /api/v1/households/{uuid}`, `PATCH /api/v1/households/{uuid}/active` |
| **Residents & Movements** | `list_residents` (masked เสมอ), `reveal_resident_national_id` (On-Demand + `PII_REVEAL` audit), `create_resident`, `update_resident`, `record_resident_movement`, `list_resident_movements` | `GET/POST /api/v1/residents` (masked), `PUT /api/v1/residents/{uuid}`, `POST /api/v1/residents/{uuid}/movements`, `POST /api/v1/residents/{uuid}/reveal-national-id`, `GET /api/v1/movements` |
| **Certificates** | `list_certificates`, `issue_certificate`, `void_certificate` | `GET/POST /api/v1/certificates`, `POST /api/v1/certificates/{uuid}/void` |
| **Dashboard & Reports** | `get_dashboard_summary`, `get_demographic_report`, `save_export_file`, `open_file_in_os` | `GET /api/v1/dashboard`, `GET /api/v1/reports/demographics` |
| **System & Backup** | `get_settings`, `update_settings`, `list_audit_logs`, `list_error_logs`, `create_backup`, `list_backups`, `restore_backup`, `reset_system` | `GET/PUT /api/v1/settings`, `GET /api/v1/audit-logs` |
| **Cloud Sync** | `get_public_sync_status`, `get_sync_config`, `configure_online_sync`, `trigger_sync_now`, `list_sync_conflicts`, `resolve_sync_conflict`, `resync_from_cloud` | `POST /api/v1/sync/push`, `GET /api/v1/sync/pull`, `GET /api/v1/sync/stream` |
| **Waterworks (Phase 8)** | `list_water_meter_sizes`, `save_water_meter_size`, `list_water_rate_plans`, `save_water_rate_plan`, `list_water_meters`, `create_water_meter`, `update_water_meter`, `toggle_water_meter_status`, `replace_water_meter`, `list_water_meter_replacements`, `list_water_bills`, `create_water_bill`, `bulk_create_water_bills`, `pay_water_bill`, `void_water_bill`, `get_water_monthly_report` | `GET/POST /api/v1/water/sizes`, `DELETE /api/v1/water/sizes/{uuid}`, `GET/POST /api/v1/water/rates`, `PUT/DELETE /api/v1/water/rates/{uuid}`, `GET/POST /api/v1/water/meters`, `PUT /api/v1/water/meters/{uuid}`, `PATCH /api/v1/water/meters/{uuid}/status`, `POST /api/v1/water/meters/{uuid}/replace`, `GET /api/v1/water/replacements`, `GET/POST /api/v1/water/bills`, `POST /api/v1/water/bills/bulk`, `POST /api/v1/water/bills/{uuid}/pay`, `POST /api/v1/water/bills/{uuid}/void`, `GET /api/v1/water/reports/monthly`, `/api/v1/water/scan/*` |

| **Village Shop (Phase 17–28)** | `get_shop_settings`, `update_shop_settings`, `list_system_printers`, `print_thermal_receipt_silent`, `list_shop_resident_candidates`, `list_shop_members`, `create_shop_member`, `update_shop_member`, `record_shop_share_tx`, `list_shop_share_transactions`, `list_shop_categories`, `save_shop_category`, `toggle_shop_category_active`, `list_shop_products`, `lookup_shop_product_by_barcode`, `save_shop_product`, `toggle_shop_product_active`, `record_shop_stock_movement`, `list_shop_stock_movements`, `get_shop_stock_alerts`, `list_shop_coupons`, `save_shop_coupon`, `toggle_shop_coupon_active`, `generate_shop_coupon_batch`, `list_shop_coupon_batches`, `list_shop_card_templates`, `save_shop_card_template`, `delete_shop_card_template`, `validate_shop_coupon`, `checkout_shop_sale`, `list_shop_sales`, `void_shop_sale`, `create_shop_sale_return`, `list_shop_sale_returns`, `collect_shop_credit_payment`, `list_shop_credit_payments`, `list_shop_dividend_periods`, `create_or_recalculate_shop_dividend`, `approve_shop_dividend_period`, `pay_shop_dividend_payout`, `get_shop_report_summary` | PostgreSQL migrations `0006_village_shop.sql`, `0007_shop_measures_and_coupon_studio.sql` |
| **Community Fund (Phase F0–F9)** | `list_funds`, `create_fund`, `update_fund`, `list_fund_periods`, `create_fund_period`, `close_fund_period`, `list_fund_cash_accounts`, `create_fund_cash_account`, `record_fund_capital_injection`, `transfer_fund_cash`, `request_fund_capital_withdrawal`, `list_fund_approval_requests`, `decide_fund_approval_request`, `list_fund_journal_entries`, `list_fund_resident_candidates`, `list_fund_members`, `enroll_fund_member`, `update_fund_member_note`, `change_fund_member_status`, `list_fund_deposit_products`, `create_fund_deposit_product`, `add_fund_deposit_rate`, `list_fund_deposit_accounts`, `list_fund_deposit_transactions`, `open_fund_deposit_account`, `deposit_to_fund_account`, `withdraw_from_fund_account`, `set_fund_deposit_dormant`, `preview_fund_deposit_interest`, `list_fund_deposit_interest_runs`, `request_fund_deposit_interest_run`, `list_fund_loan_products`, `create_fund_loan_product`, `list_fund_loan_applications`, `submit_fund_loan_application`, `decide_fund_loan_application`, `list_fund_loan_contracts`, `create_fund_loan_contract`, `confirm_fund_loan_contract_signed`, `disburse_fund_loan_contract`, `get_fund_loan_schedules`, `record_fund_loan_repayment`, `quote_fund_early_settlement`, `refresh_fund_loan_aging`, `list_fund_loan_repayments`, `request_fund_loan_repayment_reversal`, `get_fund_financial_summary`, `record_fund_operating_expense`, `list_fund_operating_expenses`, `record_fund_reconciliation`, `list_fund_reconciliations` | PostgreSQL migration `0012_community_fund.sql` |
