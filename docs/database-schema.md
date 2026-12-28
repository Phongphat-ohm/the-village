# Database Schema & Migration Architecture

ฐานข้อมูลออกแบบให้มีโครงสร้างตรงกันระหว่าง **SQLite WAL (Desktop)** และ **PostgreSQL 16+ (Cloud)** โดยใช้คอลัมน์ Sync มาตรฐาน (`uuid`, `tenant_id`, `origin_device_id`, `version`, `updated_at`) และ **Additive Migrations**

## 1. Core Domain Tables

### `village_settings`
ข้อมูลหมู่บ้านกลางและการตั้งค่าเอกสาร:
- `id` (PK = 1), `village_name`, `moo_no`, `subdistrict`, `district`, `province`, `postal_code`, `phone`
- `head_name` (ชื่อผู้ใหญ่บ้าน/ผู้ลงนาม), `head_title` (เช่น ผู้ใหญ่บ้านหมู่ที่ ...), `cert_prefix` (ค่าเริ่มต้น `CERT`)
- Sync metadata (`uuid`, `tenant_id`, `origin_device_id`, `version`, `updated_at`)

### `zones` (ทะเบียนคุ้ม/โซน)
- `id` INTEGER PK, `uuid` TEXT UNIQUE, `code` TEXT UNIQUE NOT NULL (uppercase เช่น `Z01`)
- `name` TEXT NOT NULL, `leader_name` TEXT, `description` TEXT, `is_active` INTEGER DEFAULT 1
- `created_at`, `updated_at`, sync columns

### `households` (ทะเบียนบ้านเลขที่)
- `id` INTEGER PK, `uuid` TEXT UNIQUE
- `household_code` TEXT UNIQUE NOT NULL (รันอัตโนมัติ `HH-0001` หรือ `HH-S1-0001`)
- `house_no` TEXT UNIQUE NOT NULL (บ้านเลขที่ เช่น `123/4`)
- `zone_id` INTEGER NOT NULL REFERENCES `zones(id)`
- `house_type` TEXT NOT NULL (`owned` | `rented` | `official` | `other`)
- `address_detail` TEXT, `phone` TEXT, `note` TEXT
- `is_active` INTEGER DEFAULT 1, `created_at`, `updated_at`, sync columns

### `residents` (ทะเบียนประชากร/ครัวเรือน)
- `id` INTEGER PK, `uuid` TEXT UNIQUE
- `resident_code` TEXT UNIQUE NOT NULL (รันอัตโนมัติ `RES-000001` หรือ `RES-S1-000001`)
- `household_id` INTEGER NOT NULL REFERENCES `households(id)`
- `title_name` TEXT NOT NULL, `first_name` TEXT NOT NULL, `last_name` TEXT NOT NULL
- `national_id` TEXT UNIQUE (คงไว้เพื่อ backward-compatibility และเป็น `NULL` เสมอหลัง migration — ข้อมูลจริงเข้ารหัสแล้ว)
- `national_id_encrypted` TEXT (เข้ารหัส `AES-256-GCM` พร้อม random 96-bit nonce ต่อเรคคอร์ด รูปแบบ `v1:<base64url>`)
- `national_id_hash` TEXT UNIQUE PARTIAL INDEX (`HMAC-SHA256` keyed blind index สำหรับตรวจซ้ำโดยไม่ถอดรหัสทั้งตาราง)
- `national_id_masked` TEXT (รูปแบบ PDPA เช่น `x-xxxx-xxxxx-00-1` สำหรับแสดงผลเริ่มต้น)
- `gender` TEXT NOT NULL (`male` | `female` | `other`)
- `birth_date` TEXT (ISO `YYYY-MM-DD`)
- `relation_to_head` TEXT NOT NULL (`head` | `spouse` | `child` | `parent` | `relative` | `other`)
- `status` TEXT NOT NULL (`active` | `moved_out` | `deceased`)
- `phone` TEXT, `occupation` TEXT
- `vulnerability_flags` TEXT NOT NULL DEFAULT `'[]'` (JSON array: `elderly`, `disabled`, `bedridden`, `low_income`, `child_under_6`)
- `moved_in_date` TEXT, `moved_out_date` TEXT, `note` TEXT
- `created_at`, `updated_at`, sync columns

### `resident_movements` (Append-Only Movement Log)
- `id` INTEGER PK, `uuid` TEXT UNIQUE
- `resident_id` INTEGER NOT NULL REFERENCES `residents(id)`
- `resident_name_snapshot` TEXT NOT NULL
- `movement_type` TEXT NOT NULL (`move_in` | `move_out` | `transfer_house` | `change_head` | `deceased` | `status_change`)
- `from_household_id` INTEGER REFERENCES `households(id)`, `from_house_no_snapshot` TEXT
- `to_household_id` INTEGER REFERENCES `households(id)`, `to_house_no_snapshot` TEXT
- `effective_date` TEXT NOT NULL (ISO `YYYY-MM-DD`)
- `reason` TEXT NOT NULL, `recorded_by` TEXT NOT NULL, `created_at` TEXT NOT NULL
- Sync metadata (`AppendOnly` — ห้ามแก้ไขหรือลบ)

### `certificates` (ทะเบียนหนังสือรับรอง)
- `id` INTEGER PK, `uuid` TEXT UNIQUE
- `cert_no` TEXT UNIQUE NOT NULL (`CERT-256912-0001` / `CERT-S1-256912-0001`)
- `cert_type` TEXT NOT NULL (`residency` | `household_record`)
- `resident_id` INTEGER REFERENCES `residents(id)`, `household_id` INTEGER NOT NULL REFERENCES `households(id)`
- `resident_name_snapshot` TEXT, `house_no_snapshot` TEXT NOT NULL
- `purpose` TEXT NOT NULL, `issued_date` TEXT NOT NULL
- `signer_name_snapshot` TEXT NOT NULL, `signer_title_snapshot` TEXT NOT NULL
- `status` TEXT NOT NULL (`issued` | `voided`), `void_reason` TEXT, `voided_at` TEXT, `voided_by` TEXT
- `created_by` TEXT NOT NULL, `created_at`, `updated_at`, sync columns (`StateMachine`)

## 2. Security, Audit & Sync Tables

- `roles`, `role_permissions`, `users`, `user_permission_overrides`
- `station_sequences` (`seq_key` PK, `last_value`)
- `audit_logs` (`id`, `uuid`, `username`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `created_at`)
- `error_logs` (`id`, `operation`, `username`, `message`, `created_at`)
- `device_config`, `sync_outbox`, `sync_conflicts` (Desktop SQLite)
- `tenants`, `devices`, `refresh_tokens`, `sync_events` (Cloud PostgreSQL)

## 3. ระบบประปาหมู่บ้าน (Phase 8: Waterworks Tables)

- **`water_meter_sizes`**: ขนาดมิเตอร์และค่ารักษามิเตอร์/เดือน (`1/2"`, `3/4"`, `1"`, `1.5"`, `2"` + เพิ่มเองได้)
- **`water_rate_plans`**: ชุดอัตราค่าน้ำ (`flat_per_unit` / `fixed_monthly` / `tiered` + `min_charge` + `tiers_json`)
- **`water_meters`**: ทะเบียนมิเตอร์ประปา (`MTR-0001` / `MTR-S1-0001`, 1 บ้านผูกได้หลายมิเตอร์, `last_reading`, `status`)
- **`water_meter_replacements`**: ประวัติการเปลี่ยนมิเตอร์แบบ **Append-Only** (`old_final_reading` → `new_initial_reading`, `reason`)
- **`water_bills`**: ใบแจ้งหนี้/ใบเสร็จรับเงินค่าน้ำ (`WB-256912-0001` / `WB-S1-256912-0001`, เก็บ snapshot บ้าน/เจ้าบ้าน/มิเตอร์/อัตรา + `tier_breakdown_json`, สถานะ `unpaid -> paid -> voided`, partial unique index ป้องกันออกบิลซ้ำรอบเดียวกัน)
- **PostgreSQL Cloud Migration**: `crates/village-server/migrations/0004_waterworks.sql`

## 4. แนวทางต่อยอดในอนาคต (Future Migration Readiness)

ตาราง `households` (มี `uuid`, `household_code`, `house_no`) และ `residents` (มี `uuid`, `resident_code`, `national_id`) ถูกออกแบบให้พร้อมเป็น Foreign Key หลักสำหรับโมดูลในอนาคตผ่าน Additive Migrations โดยไม่ต้องแก้ไขตารางเดิม:
- **ระบบกองทุนหมู่บ้าน (Future)**: เพิ่มตาราง `fund_types` → `fund_members (resident_id FK)` → `fund_loans` → `fund_ledger (AppendOnly)`

## 5. ระบบกองทุนร้านค้าประจำหมู่บ้าน (Phase 17–23: Village Shop Fund Tables)

เพิ่ม 14 ตารางใหม่ทั้งใน SQLite WAL (`src-tauri/src/db/migrations.rs`) และ PostgreSQL (`crates/village-server/migrations/0006_village_shop.sql`):
- **`shop_settings`**: ตั้งค่าร้านค้า ราคาหุ้น ค่าธรรมเนียมแรกเข้า วันสินค้าค้างนาน และเครื่องพิมพ์ความร้อน 58/80mm + Direct Silent Print
- **`shop_members`** & **`shop_share_transactions`** (`AppendOnly`): ทะเบียนสมาชิกร้านค้า (ผูก `residents` หรือภายนอก) หุ้น และวงเงินเชื่อ
- **`shop_categories`**, **`shop_products`** (`unit` | `weight_kg`), & **`shop_stock_movements`** (`AppendOnly`): หมวดหมู่ สินค้า คงคลัง ต้นทุนเฉลี่ยถ่วงน้ำหนัก และแจ้งเตือน 3 กลุ่ม (`out_of_stock` / `low_stock` / `stale_stock`)
- **`shop_coupons`** & **`shop_coupon_redemptions`** (`AppendOnly`): คูปองลดราคา (บาท/% ขั้นต่ำ วันหมดอายุ จำกัดสิทธิ์รวม/ต่อสมาชิก และ `stackable`) รองรับการผูกชุดแคมเปญ (`batch_id`, `batch_name`)
- **`shop_coupon_batches`** & **`shop_card_templates`** (Phase 28): ประวัติชุดคูปองหลายใบอัตโนมัติ (`sequential` / `random_alnum` / `grouped` / `numeric_random`) และแม่แบบบัตรส่วนลดแบบ Block Builder (`template_json` + `print_config_json` สำหรับพิมพ์ลง A4 แบบ 1/2/3 คอลัมน์)
- **PostgreSQL Cloud Migrations**: `0006_village_shop.sql` และ `0007_shop_measures_and_coupon_studio.sql`
- **`shop_sales`** (`StateMachine`: `completed -> voided`), **`shop_sale_items`** (`AppendOnly`): บิลขายหน้าร้าน POS พร้อม snapshot ราคาขาย/ต้นทุน/ส่วนลด
- **`shop_sale_returns`** & **`shop_sale_return_items`** (`AppendOnly`): การคืนสินค้าบางรายการพร้อมตีกลับสต็อก
- **`shop_credit_payments`** (`AppendOnly`): การรับชำระหนี้เงินเชื่อสมาชิก (เต็มหรือบางส่วน)
- **`shop_dividend_periods`** (`StateMachine`: `draft -> approved -> completed`) & **`shop_dividend_payouts`** (`unpaid -> paid`): ระบบปันผลตามหุ้นและเฉลี่ยคืนตามยอดซื้อประจำปี

## 6. ระบบกองทุนชุมชน — เงินฝากและสินเชื่อ (Phase F0–F9: Community Fund Tables — Completed)

> รายละเอียดกฎการเงินครบถ้วนดูที่ [community-fund-brs.md](./community-fund-brs.md) — เก็บยอดเงินทั้งหมดเป็นจำนวนเต็มสตางค์ (`INTEGER` / `BIGINT` satang) ปราศจาก floating-point และมีคอลัมน์ Sync มาตรฐานครบทุกตาราง

กลุ่มตาราง 20 ตาราง (`fund_*`) ใน SQLite WAL (`src-tauri/src/db/fund_migrations.rs`) และ PostgreSQL (`crates/village-server/migrations/0012_community_fund.sql`):
- **โครงสร้างกองทุนและสภาพคล่อง**: `fund_entities` (Multi-Fund), `fund_accounting_periods`, `fund_cash_accounts` (`cash` | `bank`), `fund_operating_expenses`, `fund_reconciliations`
- **สมาชิกกองทุน**: `fund_members` (`resident_id NOT NULL REFERENCES residents(id)`, `UNIQUE(fund_id, resident_id)`), `fund_member_documents` (เก็บไฟล์ใน `vault/`)
- **ระบบเงินฝากและดอกเบี้ย**: `fund_deposit_products`, `fund_deposit_rate_history` (Effective-dated), `fund_deposit_accounts`, `fund_deposit_transactions` (`AppendOnly` + `idempotency_key`), `fund_deposit_interest_runs`
- **ระบบสินเชื่อและการรับชำระ**: `fund_loan_products`, `fund_loan_applications`, `fund_loan_guarantors`, `fund_loan_collaterals`, `fund_loan_contracts` (`pending_signature -> signed -> active -> overdue -> defaulted -> closed`), `fund_loan_schedules`, `fund_loan_repayments` (`AppendOnly` + `idempotency_key`)
- **การอนุมัติและบัญชีคู่**: `fund_approval_requests` (Maker-Checker queue), `fund_journal_entries` & `fund_journal_lines` (`AppendOnly`, บังคับ `SUM(debit_satang) == SUM(credit_satang)`)
