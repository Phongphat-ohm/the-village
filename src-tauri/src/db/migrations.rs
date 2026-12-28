use chrono::Utc;
use rusqlite::{params, Connection};
use uuid::Uuid;
use village_core::auth::{
    all_permission_keys, default_registrar_permissions, default_shop_manager_permissions,
    default_shop_staff_permissions, default_village_head_permissions,
};
use village_core::crypto::PiiCipher;

use crate::error::AppResult;

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS village_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            village_name TEXT NOT NULL DEFAULT 'หมู่บ้านตัวอย่าง',
            moo_no TEXT NOT NULL DEFAULT '',
            subdistrict TEXT NOT NULL DEFAULT '',
            district TEXT NOT NULL DEFAULT '',
            province TEXT NOT NULL DEFAULT '',
            postal_code TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            head_name TEXT NOT NULL DEFAULT '',
            head_title TEXT NOT NULL DEFAULT 'ผู้ใหญ่บ้าน',
            cert_prefix TEXT NOT NULL DEFAULT 'CERT',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS roles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            is_system INTEGER NOT NULL DEFAULT 0,
            is_super_admin INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS role_permissions (
            role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            permission_key TEXT NOT NULL,
            PRIMARY KEY (role_id, permission_key)
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role_id INTEGER NOT NULL REFERENCES roles(id),
            is_active INTEGER NOT NULL DEFAULT 1,
            must_change_password INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_permission_overrides (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            permission_key TEXT NOT NULL,
            effect TEXT NOT NULL CHECK (effect IN ('grant', 'deny')),
            PRIMARY KEY (user_id, permission_key)
        );

        CREATE TABLE IF NOT EXISTS zones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            leader_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS households (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            household_code TEXT NOT NULL UNIQUE,
            house_no TEXT NOT NULL UNIQUE,
            zone_id INTEGER NOT NULL REFERENCES zones(id),
            house_type TEXT NOT NULL DEFAULT 'owned' CHECK (house_type IN ('owned', 'rented', 'official', 'other')),
            address_detail TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_households_zone ON households(zone_id);

        CREATE TABLE IF NOT EXISTS residents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            resident_code TEXT NOT NULL UNIQUE,
            household_id INTEGER NOT NULL REFERENCES households(id),
            title_name TEXT NOT NULL,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            national_id TEXT UNIQUE,
            national_id_encrypted TEXT,
            national_id_hash TEXT,
            national_id_masked TEXT,
            gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
            birth_date TEXT,
            relation_to_head TEXT NOT NULL CHECK (relation_to_head IN ('head', 'spouse', 'child', 'parent', 'relative', 'other')),
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'moved_out', 'deceased')),
            phone TEXT NOT NULL DEFAULT '',
            occupation TEXT NOT NULL DEFAULT '',
            vulnerability_flags TEXT NOT NULL DEFAULT '[]',
            moved_in_date TEXT,
            moved_out_date TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_residents_household ON residents(household_id);
        CREATE INDEX IF NOT EXISTS idx_residents_status ON residents(status);

        CREATE TABLE IF NOT EXISTS resident_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            resident_id INTEGER NOT NULL REFERENCES residents(id),
            resident_name_snapshot TEXT NOT NULL,
            movement_type TEXT NOT NULL CHECK (movement_type IN ('move_in', 'move_out', 'transfer_house', 'change_head', 'deceased', 'status_change')),
            from_household_id INTEGER REFERENCES households(id),
            from_house_no_snapshot TEXT,
            to_household_id INTEGER REFERENCES households(id),
            to_house_no_snapshot TEXT,
            effective_date TEXT NOT NULL,
            reason TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_movements_resident ON resident_movements(resident_id);
        CREATE INDEX IF NOT EXISTS idx_movements_date ON resident_movements(effective_date);

        CREATE TABLE IF NOT EXISTS certificates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            cert_no TEXT NOT NULL UNIQUE,
            cert_type TEXT NOT NULL CHECK (cert_type IN ('residency', 'household_record')),
            resident_id INTEGER REFERENCES residents(id),
            household_id INTEGER NOT NULL REFERENCES households(id),
            resident_name_snapshot TEXT,
            house_no_snapshot TEXT NOT NULL,
            purpose TEXT NOT NULL,
            issued_date TEXT NOT NULL,
            signer_name_snapshot TEXT NOT NULL,
            signer_title_snapshot TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'voided')),
            void_reason TEXT,
            voided_at TEXT,
            voided_by TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_certificates_household ON certificates(household_id);

        CREATE TABLE IF NOT EXISTS station_sequences (
            seq_key TEXT PRIMARY KEY,
            last_value INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            username TEXT NOT NULL,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            before_json TEXT,
            after_json TEXT,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

        CREATE TABLE IF NOT EXISTS error_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            operation TEXT NOT NULL,
            username TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS device_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            mode TEXT NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline', 'online')),
            station_code TEXT NOT NULL DEFAULT 'S1',
            device_id TEXT NOT NULL,
            server_url TEXT NOT NULL DEFAULT '',
            tenant_id TEXT NOT NULL DEFAULT 'local',
            access_token TEXT NOT NULL DEFAULT '',
            refresh_token TEXT NOT NULL DEFAULT '',
            last_cursor INTEGER NOT NULL DEFAULT 0,
            last_sync_at TEXT,
            last_error TEXT
        );

        CREATE TABLE IF NOT EXISTS sync_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL UNIQUE,
            entity_type TEXT NOT NULL,
            entity_uuid TEXT NOT NULL,
            operation TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            synced_at TEXT
        );

        CREATE TABLE IF NOT EXISTS sync_conflicts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            entity_type TEXT NOT NULL,
            entity_uuid TEXT NOT NULL,
            local_json TEXT NOT NULL,
            remote_json TEXT NOT NULL,
            reason TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved_local', 'resolved_remote')),
            created_at TEXT NOT NULL,
            resolved_at TEXT,
            resolved_by TEXT
        );

        -- Phase 8: Village Waterworks Tables
        CREATE TABLE IF NOT EXISTS water_meter_sizes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL,
            monthly_fee REAL NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS water_rate_plans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('flat_per_unit', 'fixed_monthly', 'tiered')),
            flat_rate_per_unit REAL NOT NULL DEFAULT 0,
            fixed_monthly_amount REAL NOT NULL DEFAULT 0,
            min_charge REAL NOT NULL DEFAULT 0,
            tiers_json TEXT NOT NULL DEFAULT '[]',
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS water_meters (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            meter_code TEXT NOT NULL UNIQUE,
            serial_no TEXT NOT NULL DEFAULT '',
            household_id INTEGER NOT NULL REFERENCES households(id),
            meter_size_id INTEGER NOT NULL REFERENCES water_meter_sizes(id),
            rate_plan_id INTEGER NOT NULL REFERENCES water_rate_plans(id),
            last_reading INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
            installed_date TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_water_meters_household ON water_meters(household_id);
        CREATE INDEX IF NOT EXISTS idx_water_meters_status ON water_meters(status);

        CREATE TABLE IF NOT EXISTS water_meter_replacements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            meter_id INTEGER NOT NULL REFERENCES water_meters(id),
            meter_code_snapshot TEXT NOT NULL,
            house_no_snapshot TEXT NOT NULL,
            old_serial_no TEXT NOT NULL DEFAULT '',
            old_final_reading INTEGER NOT NULL DEFAULT 0,
            new_serial_no TEXT NOT NULL DEFAULT '',
            new_initial_reading INTEGER NOT NULL DEFAULT 0,
            replaced_date TEXT NOT NULL,
            reason TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_water_replacements_meter ON water_meter_replacements(meter_id);

        CREATE TABLE IF NOT EXISTS water_bills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            bill_no TEXT NOT NULL UNIQUE,
            meter_id INTEGER NOT NULL REFERENCES water_meters(id),
            household_id INTEGER NOT NULL REFERENCES households(id),
            house_no_snapshot TEXT NOT NULL,
            zone_name_snapshot TEXT NOT NULL,
            owner_name_snapshot TEXT NOT NULL,
            meter_code_snapshot TEXT NOT NULL,
            meter_size_snapshot TEXT NOT NULL,
            rate_plan_name_snapshot TEXT NOT NULL,
            billing_period TEXT NOT NULL,
            reading_date TEXT NOT NULL,
            prev_reading INTEGER NOT NULL,
            curr_reading INTEGER NOT NULL,
            is_rollover INTEGER NOT NULL DEFAULT 0,
            units_used INTEGER NOT NULL,
            water_charge REAL NOT NULL,
            maintenance_fee REAL NOT NULL,
            total_amount REAL NOT NULL,
            tier_breakdown_json TEXT NOT NULL DEFAULT '[]',
            status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'voided')),
            payment_method TEXT,
            payment_ref TEXT,
            paid_date TEXT,
            paid_by TEXT,
            void_reason TEXT,
            voided_at TEXT,
            voided_by TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_water_bills_period ON water_bills(billing_period);
        CREATE INDEX IF NOT EXISTS idx_water_bills_meter ON water_bills(meter_id);
        CREATE INDEX IF NOT EXISTS idx_water_bills_status ON water_bills(status);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_water_bills_unique_active_period
            ON water_bills(meter_id, billing_period)
            WHERE status <> 'voided';

        -- Phase 17: Village Shop Fund Tables (14 tables)
        CREATE TABLE IF NOT EXISTS shop_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            shop_name TEXT NOT NULL DEFAULT 'ร้านค้ากองทุนหมู่บ้าน',
            share_price REAL NOT NULL DEFAULT 100,
            registration_fee REAL NOT NULL DEFAULT 0,
            default_credit_limit REAL NOT NULL DEFAULT 0,
            allow_negative_stock INTEGER NOT NULL DEFAULT 0,
            stale_stock_days INTEGER NOT NULL DEFAULT 60,
            receipt_paper_width TEXT NOT NULL DEFAULT '80mm' CHECK (receipt_paper_width IN ('58mm', '80mm')),
            auto_print_receipt INTEGER NOT NULL DEFAULT 0,
            silent_print_enabled INTEGER NOT NULL DEFAULT 0,
            printer_name TEXT NOT NULL DEFAULT '',
            receipt_copies INTEGER NOT NULL DEFAULT 1,
            receipt_header TEXT NOT NULL DEFAULT 'ขอบคุณที่อุดหนุนร้านค้าชุมชน',
            receipt_footer TEXT NOT NULL DEFAULT 'โปรดตรวจสอบสินค้าก่อนออกจากร้าน',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            member_code TEXT NOT NULL UNIQUE,
            resident_id INTEGER REFERENCES residents(id),
            full_name TEXT NOT NULL,
            phone TEXT NOT NULL DEFAULT '',
            address_note TEXT NOT NULL DEFAULT '',
            joined_date TEXT NOT NULL,
            registration_fee_paid REAL NOT NULL DEFAULT 0,
            share_units INTEGER NOT NULL DEFAULT 0,
            share_capital REAL NOT NULL DEFAULT 0,
            credit_limit REAL NOT NULL DEFAULT 0,
            credit_balance REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'resigned')),
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_members_resident
            ON shop_members(resident_id) WHERE resident_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_shop_members_status ON shop_members(status);

        CREATE TABLE IF NOT EXISTS shop_share_transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            tx_no TEXT NOT NULL UNIQUE,
            member_id INTEGER NOT NULL REFERENCES shop_members(id),
            member_name_snapshot TEXT NOT NULL,
            tx_type TEXT NOT NULL CHECK (tx_type IN ('buy', 'withdraw')),
            units INTEGER NOT NULL,
            price_per_unit REAL NOT NULL,
            amount REAL NOT NULL,
            tx_date TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_share_tx_member ON shop_share_transactions(member_id);

        CREATE TABLE IF NOT EXISTS shop_categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            sku TEXT NOT NULL UNIQUE,
            barcode TEXT,
            name TEXT NOT NULL,
            category_id INTEGER NOT NULL REFERENCES shop_categories(id),
            sale_mode TEXT NOT NULL DEFAULT 'unit' CHECK (sale_mode IN ('unit', 'weight_kg')),
            unit_name TEXT NOT NULL DEFAULT 'ชิ้น',
            cost_price REAL NOT NULL DEFAULT 0,
            sale_price REAL NOT NULL DEFAULT 0,
            stock_qty REAL NOT NULL DEFAULT 0,
            min_stock REAL NOT NULL DEFAULT 0,
            stale_days_override INTEGER,
            last_sold_at TEXT,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_products_barcode
            ON shop_products(barcode) WHERE barcode IS NOT NULL AND TRIM(barcode) <> '';
        CREATE INDEX IF NOT EXISTS idx_shop_products_category ON shop_products(category_id);
        CREATE INDEX IF NOT EXISTS idx_shop_products_active ON shop_products(is_active);

        CREATE TABLE IF NOT EXISTS shop_stock_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            product_id INTEGER NOT NULL REFERENCES shop_products(id),
            product_name_snapshot TEXT NOT NULL,
            movement_type TEXT NOT NULL CHECK (movement_type IN ('stock_in', 'sale', 'adjust_in', 'adjust_out', 'damage', 'void_reversal', 'return_in')),
            qty_change REAL NOT NULL,
            qty_after REAL NOT NULL,
            unit_cost REAL NOT NULL DEFAULT 0,
            ref_type TEXT NOT NULL DEFAULT '',
            ref_id TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_stock_mov_product ON shop_stock_movements(product_id);
        CREATE INDEX IF NOT EXISTS idx_shop_stock_mov_date ON shop_stock_movements(created_at);

        CREATE TABLE IF NOT EXISTS shop_coupons (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            discount_type TEXT NOT NULL CHECK (discount_type IN ('fixed', 'percent')),
            discount_value REAL NOT NULL,
            max_discount_amount REAL,
            min_purchase REAL NOT NULL DEFAULT 0,
            start_date TEXT,
            end_date TEXT,
            max_uses INTEGER,
            max_uses_per_member INTEGER,
            used_count INTEGER NOT NULL DEFAULT 0,
            stackable INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_sales (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            receipt_no TEXT NOT NULL UNIQUE,
            sale_date TEXT NOT NULL,
            member_id INTEGER REFERENCES shop_members(id),
            member_code_snapshot TEXT,
            member_name_snapshot TEXT,
            subtotal REAL NOT NULL DEFAULT 0,
            item_discount_total REAL NOT NULL DEFAULT 0,
            bill_discount_type TEXT NOT NULL DEFAULT 'none' CHECK (bill_discount_type IN ('none', 'fixed', 'percent')),
            bill_discount_value REAL NOT NULL DEFAULT 0,
            bill_discount_amount REAL NOT NULL DEFAULT 0,
            coupon_id INTEGER REFERENCES shop_coupons(id),
            coupon_code_snapshot TEXT,
            coupon_discount_amount REAL NOT NULL DEFAULT 0,
            total_amount REAL NOT NULL DEFAULT 0,
            total_cost REAL NOT NULL DEFAULT 0,
            returned_amount REAL NOT NULL DEFAULT 0,
            payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'transfer', 'credit')),
            payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
            paid_amount REAL NOT NULL DEFAULT 0,
            change_amount REAL NOT NULL DEFAULT 0,
            transfer_ref TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided')),
            void_reason TEXT,
            voided_at TEXT,
            voided_by TEXT,
            cashier_username TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_sales_date ON shop_sales(sale_date);
        CREATE INDEX IF NOT EXISTS idx_shop_sales_member ON shop_sales(member_id);
        CREATE INDEX IF NOT EXISTS idx_shop_sales_status ON shop_sales(status);

        CREATE TABLE IF NOT EXISTS shop_sale_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            sale_id INTEGER NOT NULL REFERENCES shop_sales(id),
            product_id INTEGER NOT NULL REFERENCES shop_products(id),
            product_sku_snapshot TEXT NOT NULL,
            product_name_snapshot TEXT NOT NULL,
            sale_mode_snapshot TEXT NOT NULL,
            unit_name_snapshot TEXT NOT NULL,
            qty REAL NOT NULL,
            unit_price REAL NOT NULL,
            unit_cost_snapshot REAL NOT NULL DEFAULT 0,
            discount_type TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'fixed', 'percent')),
            discount_value REAL NOT NULL DEFAULT 0,
            discount_amount REAL NOT NULL DEFAULT 0,
            line_total REAL NOT NULL,
            returned_qty REAL NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_shop_sale_items_sale ON shop_sale_items(sale_id);
        CREATE INDEX IF NOT EXISTS idx_shop_sale_items_product ON shop_sale_items(product_id);

        CREATE TABLE IF NOT EXISTS shop_coupon_redemptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            coupon_id INTEGER NOT NULL REFERENCES shop_coupons(id),
            sale_id INTEGER NOT NULL REFERENCES shop_sales(id),
            member_id INTEGER REFERENCES shop_members(id),
            discount_amount REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'reversed')),
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_coupon_red_coupon ON shop_coupon_redemptions(coupon_id);
        CREATE INDEX IF NOT EXISTS idx_shop_coupon_red_member ON shop_coupon_redemptions(member_id);

        CREATE TABLE IF NOT EXISTS shop_sale_returns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            return_no TEXT NOT NULL UNIQUE,
            sale_id INTEGER NOT NULL REFERENCES shop_sales(id),
            receipt_no_snapshot TEXT NOT NULL,
            member_id INTEGER REFERENCES shop_members(id),
            return_date TEXT NOT NULL,
            reason TEXT NOT NULL,
            refund_method TEXT NOT NULL CHECK (refund_method IN ('cash', 'transfer', 'credit_deduct')),
            total_refund_amount REAL NOT NULL,
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_returns_sale ON shop_sale_returns(sale_id);

        CREATE TABLE IF NOT EXISTS shop_sale_return_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            return_id INTEGER NOT NULL REFERENCES shop_sale_returns(id),
            sale_item_id INTEGER NOT NULL REFERENCES shop_sale_items(id),
            product_id INTEGER NOT NULL REFERENCES shop_products(id),
            product_name_snapshot TEXT NOT NULL,
            qty_returned REAL NOT NULL,
            unit_refund_amount REAL NOT NULL,
            line_refund_total REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_credit_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            payment_no TEXT NOT NULL UNIQUE,
            member_id INTEGER NOT NULL REFERENCES shop_members(id),
            member_name_snapshot TEXT NOT NULL,
            payment_date TEXT NOT NULL,
            payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'transfer')),
            transfer_ref TEXT NOT NULL DEFAULT '',
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_shop_credit_pay_member ON shop_credit_payments(member_id);

        CREATE TABLE IF NOT EXISTS shop_dividend_periods (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            period_code TEXT NOT NULL UNIQUE,
            fiscal_year_be INTEGER NOT NULL,
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            share_dividend_rate_pct REAL NOT NULL DEFAULT 0,
            patronage_refund_rate_pct REAL NOT NULL DEFAULT 0,
            total_share_capital REAL NOT NULL DEFAULT 0,
            total_eligible_purchases REAL NOT NULL DEFAULT 0,
            total_share_dividend REAL NOT NULL DEFAULT 0,
            total_patronage_refund REAL NOT NULL DEFAULT 0,
            grand_total_payout REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'completed')),
            approved_by TEXT,
            approved_at TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_dividend_payouts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            period_id INTEGER NOT NULL REFERENCES shop_dividend_periods(id),
            member_id INTEGER NOT NULL REFERENCES shop_members(id),
            member_code_snapshot TEXT NOT NULL,
            member_name_snapshot TEXT NOT NULL,
            share_units_snapshot INTEGER NOT NULL DEFAULT 0,
            share_capital_snapshot REAL NOT NULL DEFAULT 0,
            eligible_purchase_amount REAL NOT NULL DEFAULT 0,
            share_dividend_amount REAL NOT NULL DEFAULT 0,
            patronage_refund_amount REAL NOT NULL DEFAULT 0,
            total_payout REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid')),
            paid_at TEXT,
            paid_by TEXT,
            payout_method TEXT,
            updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_div_payout_unique
            ON shop_dividend_payouts(period_id, member_id);

        -- Phase 28: Coupon Batches & Custom Block Card Templates
        CREATE TABLE IF NOT EXISTS shop_coupon_batches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            batch_name TEXT NOT NULL,
            prefix TEXT NOT NULL DEFAULT '',
            code_pattern TEXT NOT NULL,
            total_generated INTEGER NOT NULL DEFAULT 0,
            discount_type TEXT NOT NULL CHECK (discount_type IN ('fixed', 'percent')),
            discount_value REAL NOT NULL,
            min_purchase REAL NOT NULL DEFAULT 0,
            start_date TEXT,
            end_date TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shop_card_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            template_json TEXT NOT NULL,
            print_config_json TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        -- Phase 30: Product Price Tag Templates (isolated from coupon card templates)
        CREATE TABLE IF NOT EXISTS shop_price_tag_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            template_json TEXT NOT NULL,
            print_config_json TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        -- Phase 33: Member Card Templates (CR80 2-sided front/back)
        CREATE TABLE IF NOT EXISTS shop_member_card_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT NOT NULL UNIQUE,
            tenant_id TEXT NOT NULL DEFAULT 'local',
            origin_device_id TEXT NOT NULL DEFAULT 'LOCAL',
            version INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            template_json TEXT NOT NULL,
            print_config_json TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        "#,
    )?;

    ensure_pii_columns(conn)?;
    ensure_promptpay_columns(conn)?;
    ensure_shop_measure_columns(conn)?;
    ensure_shop_coupon_studio_columns(conn)?;
    ensure_default_rows(conn)?;
    super::fund_migrations::run_fund_migrations(conn)?;
    Ok(())
}

/// Phase 28: Additive migration adding batch_id and batch_name to shop_coupons.
fn ensure_shop_coupon_studio_columns(conn: &Connection) -> AppResult<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(shop_coupons)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "batch_id") {
        conn.execute(
            "ALTER TABLE shop_coupons ADD COLUMN batch_id INTEGER REFERENCES shop_coupon_batches(id)",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "batch_name") {
        conn.execute(
            "ALTER TABLE shop_coupons ADD COLUMN batch_name TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

/// Phase 26: Additive migration adding multi-unit measure columns to shop_products.
fn ensure_shop_measure_columns(conn: &Connection) -> AppResult<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(shop_products)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "measure_group") {
        conn.execute(
            "ALTER TABLE shop_products ADD COLUMN measure_group TEXT NOT NULL DEFAULT 'unit'",
            [],
        )?;
        conn.execute(
            "UPDATE shop_products SET measure_group = 'weight' WHERE sale_mode = 'weight_kg'",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "base_unit") {
        conn.execute(
            "ALTER TABLE shop_products ADD COLUMN base_unit TEXT NOT NULL DEFAULT 'unit'",
            [],
        )?;
        conn.execute(
            "UPDATE shop_products SET base_unit = 'kg' WHERE sale_mode = 'weight_kg'",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "description") {
        conn.execute(
            "ALTER TABLE shop_products ADD COLUMN description TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

/// Additive migration for existing databases: adds PromptPay QR receiver settings columns.
fn ensure_promptpay_columns(conn: &Connection) -> AppResult<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(village_settings)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "promptpay_id") {
        conn.execute(
            "ALTER TABLE village_settings ADD COLUMN promptpay_id TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "promptpay_account_name") {
        conn.execute(
            "ALTER TABLE village_settings ADD COLUMN promptpay_account_name TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

/// Additive migration for existing databases: adds AEAD/blind-index/masked National ID columns.
fn ensure_pii_columns(conn: &Connection) -> AppResult<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(residents)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "national_id_encrypted") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_encrypted TEXT", [])?;
    }
    if !cols.iter().any(|c| c == "national_id_hash") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_hash TEXT", [])?;
    }
    if !cols.iter().any(|c| c == "national_id_masked") {
        conn.execute("ALTER TABLE residents ADD COLUMN national_id_masked TEXT", [])?;
    }
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_residents_national_id_hash
         ON residents(national_id_hash) WHERE national_id_hash IS NOT NULL",
        [],
    )?;
    Ok(())
}

/// One-time automatic migration: encrypts any legacy plaintext `residents.national_id`
/// and plaintext `device_config` sync tokens at rest, then wipes plaintext columns.
pub fn migrate_legacy_plaintext_pii(conn: &Connection, cipher: &PiiCipher) -> AppResult<()> {
    let legacy_rows: Vec<(i64, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, national_id FROM residents
             WHERE national_id IS NOT NULL AND TRIM(national_id) <> ''",
        )?;
        let rows: Vec<(i64, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    for (id, raw_nid) in legacy_rows {
        let digits: String = raw_nid.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() == 13 {
            let protected = cipher.protect_national_id(&digits)?;
            conn.execute(
                "UPDATE residents
                 SET national_id_encrypted = ?1,
                     national_id_hash = ?2,
                     national_id_masked = ?3,
                     national_id = NULL
                 WHERE id = ?4",
                params![
                    protected.encrypted,
                    protected.blind_index,
                    protected.masked,
                    id
                ],
            )?;
        }
    }

    // Encrypt legacy plaintext sync tokens in device_config
    if let Ok((at, rt)) = conn.query_row(
        "SELECT access_token, refresh_token FROM device_config WHERE id = 1",
        [],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    ) {
        let new_at = if !at.is_empty() && !PiiCipher::is_encrypted(&at) {
            Some(cipher.encrypt_string(&at)?)
        } else {
            None
        };
        let new_rt = if !rt.is_empty() && !PiiCipher::is_encrypted(&rt) {
            Some(cipher.encrypt_string(&rt)?)
        } else {
            None
        };
        if new_at.is_some() || new_rt.is_some() {
            conn.execute(
                "UPDATE device_config SET access_token = ?1, refresh_token = ?2 WHERE id = 1",
                params![new_at.unwrap_or(at), new_rt.unwrap_or(rt)],
            )?;
        }
    }

    Ok(())
}

fn ensure_default_rows(conn: &Connection) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();

    conn.execute(
        "INSERT OR IGNORE INTO village_settings (id, uuid, updated_at) VALUES (1, ?1, ?2)",
        params![Uuid::now_v7().to_string(), now],
    )?;

    conn.execute(
        "INSERT OR IGNORE INTO device_config (id, mode, station_code, device_id) VALUES (1, 'offline', 'S1', ?1)",
        params![Uuid::now_v7().to_string()],
    )?;

    // Ensure default system roles exist (NEVER seed any user or password!)
    let roles_seed: &[(&str, &str, &str, i64, Vec<&str>)] = &[
        (
            "super_admin",
            "ผู้ดูแลระบบสูงสุด",
            "สิทธิ์ครบทุกฟังก์ชันในระบบ รวมถึงจัดการผู้ใช้และสำรองข้อมูล",
            1,
            all_permission_keys(),
        ),
        (
            "village_head",
            "ผู้ใหญ่บ้าน / คณะกรรมการ",
            "ดูทะเบียนทั้งหมด ดูเลขบัตรเต็ม ออก/ยกเลิกหนังสือรับรอง และดูรายงาน",
            0,
            default_village_head_permissions(),
        ),
        (
            "registrar",
            "เจ้าหน้าที่ทะเบียน",
            "จัดการคุ้ม บ้านเลขที่ ประชากร ย้ายเข้า-ออก และออกใบทะเบียน/หนังสือรับรอง",
            0,
            default_registrar_permissions(),
        ),
        (
            "shop_manager",
            "ผู้จัดการร้านค้าหมู่บ้าน",
            "บริหารกองทุนร้านค้า สมาชิก หุ้น สินค้า คูปอง ปันผล และรายงานครบวงจร",
            0,
            default_shop_manager_permissions(),
        ),
        (
            "shop_staff",
            "พนักงานขาย (POS)",
            "ขายสินค้าหน้าจอ POS สแกนบาร์โค้ด ดูสต็อก และรับชำระเงินเชื่อสมาชิก",
            0,
            default_shop_staff_permissions(),
        ),
    ];

    for (code, name, desc, is_super, perms) in roles_seed {
        let existing_id: Option<i64> = conn
            .query_row("SELECT id FROM roles WHERE code = ?1", params![code], |r| r.get(0))
            .ok();

        let role_id = if let Some(id) = existing_id {
            id
        } else {
            conn.execute(
                "INSERT INTO roles (uuid, code, name, description, is_system, is_super_admin, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)",
                params![Uuid::now_v7().to_string(), code, name, desc, is_super, now],
            )?;
            let id = conn.last_insert_rowid();
            for perm in perms {
                conn.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![id, perm],
                )?;
            }
            id
        };

        // Keep super_admin always synced with any newly added permissions
        if *is_super == 1 {
            for perm in perms {
                conn.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                    params![role_id, perm],
                )?;
            }
        }
    }

    ensure_water_defaults(conn, &now)?;
    ensure_shop_defaults(conn, &now)?;
    Ok(())
}

fn ensure_shop_defaults(conn: &Connection, now: &str) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO shop_settings (id, uuid, updated_at) VALUES (1, ?1, ?2)",
        params![Uuid::now_v7().to_string(), now],
    )?;

    // Grant new shop.* default permissions to existing village_head without overwriting custom revokes
    for (role_code, perms) in [("village_head", default_village_head_permissions())] {
        if let Ok(role_id) = conn.query_row(
            "SELECT id FROM roles WHERE code = ?1 AND is_system = 1",
            params![role_code],
            |r| r.get::<_, i64>(0),
        ) {
            for perm in perms {
                if perm.starts_with("shop.") {
                    conn.execute(
                        "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                        params![role_id, perm],
                    )?;
                }
            }
        }
    }
    Ok(())
}

fn ensure_water_defaults(conn: &Connection, _now: &str) -> AppResult<()> {
    // Grant new water.* default permissions to existing system roles without overwriting custom revokes
    for (role_code, perms) in [
        ("village_head", default_village_head_permissions()),
        ("registrar", default_registrar_permissions()),
    ] {
        if let Ok(role_id) = conn.query_row(
            "SELECT id FROM roles WHERE code = ?1 AND is_system = 1",
            params![role_code],
            |r| r.get::<_, i64>(0),
        ) {
            for perm in perms {
                if perm.starts_with("water.") {
                    conn.execute(
                        "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?1, ?2)",
                        params![role_id, perm],
                    )?;
                }
            }
        }
    }

    Ok(())
}
