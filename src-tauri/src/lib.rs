pub mod commands;
pub mod db;
pub mod error;
pub mod security;
pub mod state;
pub mod sync;

use tauri::Manager;

use crate::db::{ensure_daily_backup, open_connection, AppPaths};
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let base_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            let paths = AppPaths::from_base_dir(base_dir)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            let pii_cipher = security::keystore::load_or_create_cipher(&paths.vault_dir)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            let conn = open_connection(&paths.db_file)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            db::migrations::migrate_legacy_plaintext_pii(&conn, &pii_cipher)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;

            // Daily online backup in background thread
            let db_file = paths.db_file.clone();
            let backups_dir = paths.backups_dir.clone();
            std::thread::spawn(move || {
                let _ = ensure_daily_backup(&db_file, &backups_dir);
            });

            app.manage(AppState::new(conn, paths, pii_cipher));
            sync::worker::spawn_sync_worker(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::setup_cmd::get_setup_status,
            commands::setup_cmd::get_public_branding,
            commands::setup_cmd::get_public_sync_status,
            commands::setup_cmd::complete_initial_setup,
            commands::setup_cmd::complete_cloud_initial_setup,
            commands::auth_cmd::login,
            commands::auth_cmd::logout,
            commands::auth_cmd::get_current_user,
            commands::auth_cmd::change_password,
            commands::zone_cmd::list_zones,
            commands::zone_cmd::create_zone,
            commands::zone_cmd::update_zone,
            commands::zone_cmd::toggle_zone_active,
            commands::household_cmd::list_households,
            commands::household_cmd::get_household_detail,
            commands::household_cmd::create_household,
            commands::household_cmd::update_household,
            commands::household_cmd::toggle_household_active,
            commands::household_cmd::get_dashboard_summary,
            commands::resident_cmd::list_residents,
            commands::resident_cmd::reveal_resident_national_id,
            commands::resident_cmd::create_resident,
            commands::resident_cmd::update_resident,
            commands::resident_cmd::record_resident_movement,
            commands::resident_cmd::list_resident_movements,
            commands::certificate_cmd::list_certificates,
            commands::certificate_cmd::issue_certificate,
            commands::certificate_cmd::void_certificate,
            commands::report_cmd::get_demographic_report,
            commands::report_cmd::save_export_file,
            commands::report_cmd::open_file_in_os,
            commands::role_cmd::list_permissions,
            commands::role_cmd::list_roles,
            commands::role_cmd::create_role,
            commands::role_cmd::update_role,
            commands::role_cmd::delete_role,
            commands::role_cmd::list_users,
            commands::role_cmd::create_user,
            commands::role_cmd::update_user,
            commands::role_cmd::reset_user_password,
            commands::system_cmd::get_settings,
            commands::system_cmd::update_settings,
            commands::system_cmd::list_audit_logs,
            commands::system_cmd::list_error_logs,
            commands::system_cmd::list_backups,
            commands::system_cmd::create_backup,
            commands::system_cmd::restore_backup,
            commands::system_cmd::reset_system,
            commands::sync_cmd::get_sync_config,
            commands::sync_cmd::configure_online_sync,
            commands::sync_cmd::disconnect_online_sync,
            commands::sync_cmd::trigger_sync_now,
            commands::sync_cmd::list_sync_conflicts,
            commands::sync_cmd::resolve_sync_conflict,
            commands::water_cmd::list_water_meter_sizes,
            commands::water_cmd::save_water_meter_size,
            commands::water_cmd::delete_water_meter_size,
            commands::water_cmd::list_water_rate_plans,
            commands::water_cmd::save_water_rate_plan,
            commands::water_cmd::delete_water_rate_plan,
            commands::water_cmd::list_water_meters,
            commands::water_cmd::create_water_meter,
            commands::water_cmd::update_water_meter,
            commands::water_cmd::toggle_water_meter_status,
            commands::water_cmd::replace_water_meter,
            commands::water_cmd::list_water_meter_replacements,
            commands::water_cmd::list_water_bills,
            commands::water_cmd::create_water_bill,
            commands::water_cmd::bulk_create_water_bills,
            commands::water_cmd::pay_water_bill,
            commands::water_cmd::void_water_bill,
            commands::water_cmd::get_water_monthly_report,
            commands::water_scan_cmd::water_scan_server_config,
            commands::water_scan_cmd::water_scan_lookup,
            commands::water_scan_cmd::water_scan_record_reading,
            commands::water_scan_cmd::water_scan_pay_bill,
            commands::shop_settings_cmd::get_shop_settings,
            commands::shop_settings_cmd::update_shop_settings,
            commands::shop_settings_cmd::list_system_printers,
            commands::shop_settings_cmd::print_thermal_receipt_silent,
            commands::shop_member_cmd::list_shop_resident_candidates,
            commands::shop_member_cmd::list_shop_members,
            commands::shop_member_cmd::create_shop_member,
            commands::shop_member_cmd::update_shop_member,
            commands::shop_member_cmd::record_shop_share_tx,
            commands::shop_member_cmd::list_shop_share_transactions,
            commands::shop_product_cmd::list_shop_categories,
            commands::shop_product_cmd::save_shop_category,
            commands::shop_product_cmd::toggle_shop_category_active,
            commands::shop_product_cmd::list_shop_products,
            commands::shop_product_cmd::lookup_shop_product_by_barcode,
            commands::shop_product_cmd::save_shop_product,
            commands::shop_product_cmd::bulk_import_shop_products,
            commands::shop_product_cmd::toggle_shop_product_active,
            commands::shop_product_cmd::record_shop_stock_movement,
            commands::shop_product_cmd::list_shop_stock_movements,
            commands::shop_product_cmd::get_shop_stock_alerts,
            commands::shop_coupon_cmd::list_shop_coupons,
            commands::shop_coupon_cmd::save_shop_coupon,
            commands::shop_coupon_cmd::toggle_shop_coupon_active,
            commands::shop_coupon_cmd::validate_shop_coupon,
            commands::shop_coupon_cmd::generate_shop_coupon_batch,
            commands::shop_coupon_cmd::list_shop_coupon_batches,
            commands::shop_coupon_cmd::list_shop_card_templates,
            commands::shop_coupon_cmd::save_shop_card_template,
            commands::shop_coupon_cmd::delete_shop_card_template,
            commands::shop_price_tag_cmd::list_shop_price_tag_templates,
            commands::shop_price_tag_cmd::save_shop_price_tag_template,
            commands::shop_price_tag_cmd::delete_shop_price_tag_template,
            commands::shop_member_card_cmd::list_shop_member_card_templates,
            commands::shop_member_card_cmd::save_shop_member_card_template,
            commands::shop_member_card_cmd::delete_shop_member_card_template,
            commands::shop_pos_cmd::checkout_shop_sale,
            commands::shop_sales_cmd::list_shop_sales,
            commands::shop_sales_cmd::void_shop_sale,
            commands::shop_sales_cmd::create_shop_sale_return,
            commands::shop_sales_cmd::list_shop_sale_returns,
            commands::shop_sales_cmd::collect_shop_credit_payment,
            commands::shop_sales_cmd::list_shop_credit_payments,
            commands::shop_dividend_cmd::list_shop_dividend_periods,
            commands::shop_dividend_cmd::create_or_recalculate_shop_dividend,
            commands::shop_dividend_cmd::approve_shop_dividend_period,
            commands::shop_dividend_cmd::pay_shop_dividend_payout,
            commands::shop_report_cmd::get_shop_report_summary,
            commands::fund::fund_admin_cmd::list_fund_options_for_rbac,
            commands::fund::fund_admin_cmd::list_funds,
            commands::fund::fund_admin_cmd::create_fund,
            commands::fund::fund_admin_cmd::update_fund,
            commands::fund::fund_admin_cmd::list_fund_periods,
            commands::fund::fund_admin_cmd::create_fund_period,
            commands::fund::fund_admin_cmd::close_fund_period,
            commands::fund::fund_admin_cmd::list_fund_cash_accounts,
            commands::fund::fund_admin_cmd::create_fund_cash_account,
            commands::fund::fund_admin_cmd::record_fund_capital_injection,
            commands::fund::fund_admin_cmd::transfer_fund_cash,
            commands::fund::fund_admin_cmd::request_fund_capital_withdrawal,
            commands::fund::fund_admin_cmd::list_fund_approval_requests,
            commands::fund::fund_admin_cmd::decide_fund_approval_request,
            commands::fund::fund_admin_cmd::list_fund_journal_entries,
            commands::fund::fund_member_cmd::list_fund_resident_candidates,
            commands::fund::fund_member_cmd::list_fund_members,
            commands::fund::fund_member_cmd::enroll_fund_member,
            commands::fund::fund_member_cmd::update_fund_member_note,
            commands::fund::fund_member_cmd::change_fund_member_status,
            commands::fund::fund_deposit_cmd::list_fund_deposit_products,
            commands::fund::fund_deposit_cmd::create_fund_deposit_product,
            commands::fund::fund_deposit_cmd::add_fund_deposit_rate,
            commands::fund::fund_deposit_cmd::list_fund_deposit_accounts,
            commands::fund::fund_deposit_cmd::list_fund_deposit_transactions,
            commands::fund::fund_deposit_cmd::open_fund_deposit_account,
            commands::fund::fund_deposit_cmd::deposit_to_fund_account,
            commands::fund::fund_deposit_cmd::withdraw_from_fund_account,
            commands::fund::fund_deposit_cmd::set_fund_deposit_dormant,
            commands::fund::fund_interest_cmd::preview_fund_deposit_interest,
            commands::fund::fund_interest_cmd::list_fund_deposit_interest_runs,
            commands::fund::fund_interest_cmd::request_fund_deposit_interest_run,
            commands::fund::fund_loan_cmd::list_fund_loan_products,
            commands::fund::fund_loan_cmd::create_fund_loan_product,
            commands::fund::fund_loan_cmd::list_fund_loan_applications,
            commands::fund::fund_loan_cmd::submit_fund_loan_application,
            commands::fund::fund_loan_cmd::decide_fund_loan_application,
            commands::fund::fund_loan_cmd::list_fund_loan_contracts,
            commands::fund::fund_loan_cmd::create_fund_loan_contract,
            commands::fund::fund_loan_cmd::confirm_fund_loan_contract_signed,
            commands::fund::fund_loan_cmd::disburse_fund_loan_contract,
            commands::fund::fund_loan_cmd::get_fund_loan_schedules,
            commands::fund::fund_repayment_cmd::record_fund_loan_repayment,
            commands::fund::fund_repayment_cmd::quote_fund_early_settlement,
            commands::fund::fund_repayment_cmd::refresh_fund_loan_aging,
            commands::fund::fund_repayment_cmd::list_fund_loan_repayments,
            commands::fund::fund_repayment_cmd::request_fund_loan_repayment_reversal,
            commands::fund::fund_report_cmd::get_fund_financial_summary,
            commands::fund::fund_report_cmd::record_fund_operating_expense,
            commands::fund::fund_report_cmd::list_fund_operating_expenses,
            commands::fund::fund_report_cmd::record_fund_reconciliation,
            commands::fund::fund_report_cmd::list_fund_reconciliations,
        ])
        .run(tauri::generate_context!())
        .expect("error while running The Village desktop application");
}
