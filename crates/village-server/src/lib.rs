pub mod config;
pub mod error;
pub mod middleware;
pub mod routes;
pub mod security;
pub mod services;
pub mod state;

use axum::http::{header, HeaderValue, Method};
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::{delete, get, patch, post, put};
use axum::Router;
use sqlx::migrate::Migrator;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

use crate::state::ServerState;

pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

async fn security_headers_middleware(
    req: axum::extract::Request,
    next: Next,
) -> Response {
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    res
}

pub fn build_router(state: ServerState) -> Router {
    let cors = if state.config.cors_origins.is_empty() {
        tracing::warn!("CORS_ORIGINS is empty; allowing Any origin for local development");
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(Any)
    } else {
        let origins: Vec<HeaderValue> = state
            .config
            .cors_origins
            .iter()
            .filter_map(|o| o.parse::<HeaderValue>().ok())
            .collect();
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([
                header::AUTHORIZATION,
                header::CONTENT_TYPE,
                header::ACCEPT,
                header::HeaderName::from_static("x-bootstrap-token"),
            ])
    };

    Router::new()
        .route("/health", get(routes::health::health))
        .route("/api/v1/web/config", get(routes::health::web_config))
        .route("/api/v1/setup/bootstrap", post(routes::auth::bootstrap))
        .route("/api/v1/auth/login", post(routes::auth::login))
        .route("/api/v1/auth/logout", post(routes::auth::logout))
        .route("/api/v1/auth/refresh", post(routes::auth::refresh))
        .route("/api/v1/auth/me", get(routes::auth::me))
        .route("/api/v1/auth/change-password", post(routes::auth::change_password))
        .route("/api/v1/sync/push", post(routes::sync::push_batch))
        .route("/api/v1/sync/pull", get(routes::sync::pull_events))
        .route("/api/v1/sync/stream", get(routes::sync::sse_stream))
        .route("/api/v1/dashboard", get(routes::domain::get_dashboard))
        .route("/api/v1/permissions", get(routes::rbac::list_permissions))
        .route(
            "/api/v1/roles",
            get(routes::rbac::list_roles).post(routes::rbac::create_role),
        )
        .route(
            "/api/v1/roles/{uuid}",
            put(routes::rbac::update_role).delete(routes::rbac::delete_role),
        )
        .route(
            "/api/v1/users",
            get(routes::rbac::list_users).post(routes::rbac::create_user),
        )
        .route("/api/v1/users/{uuid}", put(routes::rbac::update_user))
        .route(
            "/api/v1/users/{uuid}/reset-password",
            post(routes::rbac::reset_user_password),
        )
        .route(
            "/api/v1/zones",
            get(routes::domain::list_zones).post(routes::zones_households::create_zone),
        )
        .route(
            "/api/v1/zones/{uuid}",
            put(routes::zones_households::update_zone),
        )
        .route(
            "/api/v1/zones/{uuid}/active",
            patch(routes::zones_households::toggle_zone_active),
        )
        .route(
            "/api/v1/households",
            get(routes::domain::list_households).post(routes::zones_households::create_household),
        )
        .route(
            "/api/v1/households/{uuid}",
            get(routes::domain::get_household_detail).put(routes::zones_households::update_household),
        )
        .route(
            "/api/v1/households/{uuid}/active",
            patch(routes::zones_households::toggle_household_active),
        )
        .route(
            "/api/v1/residents",
            get(routes::domain::list_residents).post(routes::residents_certs::create_resident),
        )
        .route(
            "/api/v1/residents/{uuid}",
            put(routes::residents_certs::update_resident),
        )
        .route(
            "/api/v1/residents/{uuid}/movements",
            post(routes::residents_certs::record_resident_movement),
        )
        .route(
            "/api/v1/residents/{uuid}/reveal-national-id",
            post(routes::domain::reveal_resident_national_id),
        )
        .route("/api/v1/movements", get(routes::domain::list_movements))
        .route(
            "/api/v1/certificates",
            get(routes::domain::list_certificates).post(routes::residents_certs::issue_certificate),
        )
        .route(
            "/api/v1/certificates/{uuid}/void",
            post(routes::residents_certs::void_certificate),
        )
        .route("/api/v1/reports/demographics", get(routes::domain::get_demographics))
        .route(
            "/api/v1/settings",
            get(routes::domain::get_settings).put(routes::domain::update_settings),
        )
        .route("/api/v1/audit-logs", get(routes::domain::list_audit_logs))
        .route(
            "/api/v1/water/sizes",
            get(routes::water::list_sizes).post(routes::water_write::save_size),
        )
        .route(
            "/api/v1/water/sizes/{uuid}",
            delete(routes::water_write::delete_size),
        )
        .route(
            "/api/v1/water/rates",
            get(routes::water::list_rates).post(routes::water_write::create_rate_plan),
        )
        .route(
            "/api/v1/water/rates/{uuid}",
            put(routes::water_write::update_rate_plan).delete(routes::water_write::delete_rate_plan),
        )
        .route(
            "/api/v1/water/meters",
            get(routes::water::list_meters).post(routes::water_write::create_meter),
        )
        .route(
            "/api/v1/water/meters/{uuid}",
            put(routes::water_write::update_meter),
        )
        .route(
            "/api/v1/water/meters/{uuid}/status",
            patch(routes::water_write::toggle_meter_status),
        )
        .route(
            "/api/v1/water/meters/{uuid}/replace",
            post(routes::water_write::replace_meter),
        )
        .route("/api/v1/water/replacements", get(routes::water::list_replacements))
        .route(
            "/api/v1/water/bills",
            get(routes::water::list_bills).post(routes::water_write::create_bill),
        )
        .route(
            "/api/v1/water/bills/bulk",
            post(routes::water_write::bulk_create_bills),
        )
        .route(
            "/api/v1/water/bills/{uuid}/pay",
            post(routes::water_write::pay_bill),
        )
        .route(
            "/api/v1/water/bills/{uuid}/void",
            post(routes::water_write::void_bill),
        )
        .route("/api/v1/water/reports/monthly", get(routes::water::get_monthly_report))
        .route("/api/v1/water/scan/lookup", get(routes::water_scan::lookup_scan))
        .route("/api/v1/water/scan/record-reading", post(routes::water_scan::record_reading_scan))
        .route("/api/v1/water/scan/pay-bill", post(routes::water_scan::pay_bill_scan))
        // Village Shop REST API
        .route(
            "/api/v1/shop/settings",
            get(routes::shop::settings::get_settings).put(routes::shop::settings::update_settings),
        )
        .route(
            "/api/v1/shop/resident-candidates",
            get(routes::shop::members::list_resident_candidates),
        )
        .route(
            "/api/v1/shop/members",
            get(routes::shop::members::list_members).post(routes::shop::members::create_member),
        )
        .route(
            "/api/v1/shop/members/{id}",
            put(routes::shop::members::update_member),
        )
        .route(
            "/api/v1/shop/share-transactions",
            get(routes::shop::members::list_share_transactions)
                .post(routes::shop::members::record_share_tx),
        )
        .route(
            "/api/v1/shop/categories",
            get(routes::shop::products::list_categories)
                .post(routes::shop::products::save_category),
        )
        .route(
            "/api/v1/shop/categories/{id}/active",
            patch(routes::shop::products::toggle_category_active),
        )
        .route(
            "/api/v1/shop/products",
            get(routes::shop::products::list_products).post(routes::shop::products::save_product),
        )
        .route(
            "/api/v1/shop/products/import",
            post(routes::shop::products::bulk_import_products),
        )
        .route(
            "/api/v1/shop/products/barcode",
            get(routes::shop::products::lookup_product_by_barcode),
        )
        .route(
            "/api/v1/shop/products/{id}/active",
            patch(routes::shop::products::toggle_product_active),
        )
        .route(
            "/api/v1/shop/stock-movements",
            get(routes::shop::products::list_stock_movements)
                .post(routes::shop::products::record_stock_movement),
        )
        .route(
            "/api/v1/shop/stock-alerts",
            get(routes::shop::products::get_stock_alerts),
        )
        .route(
            "/api/v1/shop/coupons",
            get(routes::shop::coupons::list_coupons).post(routes::shop::coupons::save_coupon),
        )
        .route(
            "/api/v1/shop/coupons/{id}/active",
            patch(routes::shop::coupons::toggle_coupon_active),
        )
        .route(
            "/api/v1/shop/coupons/validate",
            post(routes::shop::coupons::validate_coupon),
        )
        .route(
            "/api/v1/shop/coupon-batches",
            get(routes::shop::coupons::list_coupon_batches)
                .post(routes::shop::coupons::generate_coupon_batch),
        )
        .route(
            "/api/v1/shop/card-templates",
            get(routes::shop::coupons::list_card_templates)
                .post(routes::shop::coupons::save_card_template),
        )
        .route(
            "/api/v1/shop/card-templates/{id}",
            delete(routes::shop::coupons::delete_card_template),
        )
        .route(
            "/api/v1/shop/price-tag-templates",
            get(routes::shop::coupons::list_price_tag_templates)
                .post(routes::shop::coupons::save_price_tag_template),
        )
        .route(
            "/api/v1/shop/price-tag-templates/{id}",
            delete(routes::shop::coupons::delete_price_tag_template),
        )
        .route(
            "/api/v1/shop/member-card-templates",
            get(routes::shop::coupons::list_member_card_templates)
                .post(routes::shop::coupons::save_member_card_template),
        )
        .route(
            "/api/v1/shop/member-card-templates/{id}",
            delete(routes::shop::coupons::delete_member_card_template),
        )
        .route(
            "/api/v1/shop/sales/checkout",
            post(routes::shop::sales::checkout_sale),
        )
        .route("/api/v1/shop/sales", get(routes::shop::sales::list_sales))
        .route(
            "/api/v1/shop/sales/{id}/void",
            post(routes::shop::sales::void_sale),
        )
        .route(
            "/api/v1/shop/sale-returns",
            get(routes::shop::sales::list_sale_returns)
                .post(routes::shop::sales::create_sale_return),
        )
        .route(
            "/api/v1/shop/credit-payments",
            get(routes::shop::sales::list_credit_payments)
                .post(routes::shop::sales::collect_credit_payment),
        )
        .route(
            "/api/v1/shop/dividends",
            get(routes::shop::dividends::list_dividend_periods),
        )
        .route(
            "/api/v1/shop/dividends/calculate",
            post(routes::shop::dividends::create_or_recalculate_dividend),
        )
        .route(
            "/api/v1/shop/dividends/{id}/approve",
            post(routes::shop::dividends::approve_dividend_period),
        )
        .route(
            "/api/v1/shop/dividend-payouts/{id}/pay",
            post(routes::shop::dividends::pay_dividend_payout),
        )
        .route(
            "/api/v1/shop/reports/summary",
            get(routes::shop::reports::get_report_summary),
        )
        // Community Fund REST API (PF14: Admin, Per-Fund RBAC & Members)
        .route(
            "/api/v1/fund/rbac-options",
            get(routes::fund::admin::list_fund_options_for_rbac),
        )
        .route(
            "/api/v1/fund/funds",
            get(routes::fund::admin::list_funds).post(routes::fund::admin::create_fund),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}",
            put(routes::fund::admin::update_fund),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/periods",
            get(routes::fund::admin::list_periods),
        )
        .route(
            "/api/v1/fund/periods",
            post(routes::fund::admin::create_period),
        )
        .route(
            "/api/v1/fund/periods/{period_id}/close",
            post(routes::fund::admin::close_period),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/cash-accounts",
            get(routes::fund::admin::list_cash_accounts),
        )
        .route(
            "/api/v1/fund/cash-accounts",
            post(routes::fund::admin::create_cash_account),
        )
        .route(
            "/api/v1/fund/capital/inject",
            post(routes::fund::admin::record_capital_injection),
        )
        .route(
            "/api/v1/fund/capital/transfer",
            post(routes::fund::admin::transfer_cash),
        )
        .route(
            "/api/v1/fund/capital/withdraw-request",
            post(routes::fund::admin::request_capital_withdrawal),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/approvals",
            get(routes::fund::admin::list_approval_requests),
        )
        .route(
            "/api/v1/fund/approvals/decide",
            post(routes::fund::admin::decide_approval_request),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/journals",
            get(routes::fund::admin::list_journal_entries),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/resident-candidates",
            get(routes::fund::members::list_resident_candidates),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/members",
            get(routes::fund::members::list_members),
        )
        .route(
            "/api/v1/fund/members/enroll",
            post(routes::fund::members::enroll_member),
        )
        .route(
            "/api/v1/fund/members/{member_id}/note",
            put(routes::fund::members::update_member_note),
        )
        .route(
            "/api/v1/fund/members/status",
            post(routes::fund::members::change_member_status),
        )
        // Community Fund REST API (PF15: Deposits, Interest, Loans, Repayments & Reports)
        .route(
            "/api/v1/fund/funds/{fund_id}/deposit-products",
            get(routes::fund::deposits::list_deposit_products),
        )
        .route(
            "/api/v1/fund/deposit-products",
            post(routes::fund::deposits::create_deposit_product),
        )
        .route(
            "/api/v1/fund/deposit-products/rates",
            post(routes::fund::deposits::add_deposit_rate),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/deposit-accounts",
            get(routes::fund::deposits::list_deposit_accounts),
        )
        .route(
            "/api/v1/fund/deposit-accounts",
            post(routes::fund::deposits::open_deposit_account),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/deposit-transactions",
            get(routes::fund::deposits::list_deposit_transactions),
        )
        .route(
            "/api/v1/fund/deposits/deposit",
            post(routes::fund::deposits::deposit_to_account),
        )
        .route(
            "/api/v1/fund/deposits/withdraw",
            post(routes::fund::deposits::withdraw_from_account),
        )
        .route(
            "/api/v1/fund/deposit-accounts/{account_id}/dormant",
            patch(routes::fund::deposits::set_deposit_dormant),
        )
        .route(
            "/api/v1/fund/interest/preview",
            post(routes::fund::interest::preview_deposit_interest),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/interest-runs",
            get(routes::fund::interest::list_interest_runs),
        )
        .route(
            "/api/v1/fund/interest/request",
            post(routes::fund::interest::request_interest_run),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/loan-products",
            get(routes::fund::loans::list_loan_products),
        )
        .route(
            "/api/v1/fund/loan-products",
            post(routes::fund::loans::create_loan_product),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/loan-applications",
            get(routes::fund::loans::list_loan_applications),
        )
        .route(
            "/api/v1/fund/loan-applications",
            post(routes::fund::loans::submit_loan_application),
        )
        .route(
            "/api/v1/fund/loan-applications/decide",
            post(routes::fund::loans::decide_loan_application),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/loan-contracts",
            get(routes::fund::loans::list_loan_contracts),
        )
        .route(
            "/api/v1/fund/loan-contracts",
            post(routes::fund::loans::create_loan_contract),
        )
        .route(
            "/api/v1/fund/loan-contracts/{contract_id}/sign",
            post(routes::fund::loans::confirm_contract_signed),
        )
        .route(
            "/api/v1/fund/loan-contracts/disburse",
            post(routes::fund::loans::disburse_loan_contract),
        )
        .route(
            "/api/v1/fund/loan-contracts/{contract_id}/schedules",
            get(routes::fund::repayments::get_loan_schedules),
        )
        .route(
            "/api/v1/fund/loan-repayments",
            post(routes::fund::repayments::record_loan_repayment),
        )
        .route(
            "/api/v1/fund/loan-contracts/{contract_id}/early-settlement",
            get(routes::fund::repayments::quote_early_settlement),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/refresh-aging",
            post(routes::fund::repayments::refresh_loan_aging),
        )
        .route(
            "/api/v1/fund/loan-contracts/{contract_id}/repayments",
            get(routes::fund::repayments::list_loan_repayments),
        )
        .route(
            "/api/v1/fund/loan-repayments/{repayment_id}/reverse-request",
            post(routes::fund::repayments::request_repayment_reversal),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/financial-summary",
            get(routes::fund::reports::get_financial_summary),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/operating-expenses",
            get(routes::fund::reports::list_operating_expenses),
        )
        .route(
            "/api/v1/fund/operating-expenses",
            post(routes::fund::reports::record_operating_expense),
        )
        .route(
            "/api/v1/fund/funds/{fund_id}/reconciliations",
            get(routes::fund::reports::list_reconciliations),
        )
        .route(
            "/api/v1/fund/reconciliations",
            post(routes::fund::reports::record_reconciliation),
        )
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(CompressionLayer::new())
        .layer(RequestBodyLimitLayer::new(10 * 1024 * 1024))
        .layer(axum::middleware::from_fn(security_headers_middleware))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use crate::security::jwt::{generate_refresh_token, hash_refresh_token, issue_access_token, verify_access_token};
    use uuid::Uuid;

    #[test]
    fn jwt_and_refresh_token_roundtrip() {
        let secret = "super-secret-key-at-least-32-characters-long";
        let uid = Uuid::now_v7();
        let tid = Uuid::now_v7();
        let token = issue_access_token(secret, uid, tid, None, 900).unwrap();
        let claims = verify_access_token(secret, &token).unwrap();
        assert_eq!(claims.sub, uid);
        assert_eq!(claims.tid, tid);

        let rt = generate_refresh_token();
        assert!(rt.len() >= 40);
        assert_eq!(hash_refresh_token(&rt).len(), 64);
    }
}
