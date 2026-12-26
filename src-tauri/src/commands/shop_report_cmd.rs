use rusqlite::params;
use serde::Serialize;
use tauri::State;
use village_core::shop::round2;

use crate::error::{AppError, AppResult};
use crate::security::rbac::require_any_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize)]
pub struct DailySalesPoint {
    pub date: String,
    pub revenue: f64,
    pub cost: f64,
    pub profit: f64,
    pub bill_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CategorySalesPoint {
    pub category_name: String,
    pub revenue: f64,
    pub qty_sold: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PaymentMethodPoint {
    pub method: String,
    pub amount: f64,
    pub bill_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TopProductPoint {
    pub product_name: String,
    pub unit_name: String,
    pub qty_sold: f64,
    pub revenue: f64,
    pub profit: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopReportSummary {
    pub total_revenue: f64,
    pub total_cost: f64,
    pub gross_profit: f64,
    pub total_bills: i64,
    pub total_discount: f64,
    pub total_returns: f64,
    pub total_members: i64,
    pub total_share_capital: f64,
    pub total_credit_outstanding: f64,
    pub total_inventory_value: f64,
    pub daily_sales: Vec<DailySalesPoint>,
    pub by_category: Vec<CategorySalesPoint>,
    pub by_payment_method: Vec<PaymentMethodPoint>,
    pub top_products: Vec<TopProductPoint>,
}

#[tauri::command]
pub fn get_shop_report_summary(
    state: State<'_, AppState>,
    start_date: String,
    end_date: String,
) -> AppResult<ShopReportSummary> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(&state, &conn, &["shop.reports.view", "dashboard.view"])?;

    let (total_revenue, total_cost, total_bills, total_discount, total_returns): (f64, f64, i64, f64, f64) =
        conn.query_row(
            "SELECT
                COALESCE(SUM(total_amount - returned_amount), 0),
                COALESCE(SUM(total_cost), 0),
                COUNT(*),
                COALESCE(SUM(item_discount_total + bill_discount_amount + coupon_discount_amount), 0),
                COALESCE(SUM(returned_amount), 0)
             FROM shop_sales
             WHERE status = 'completed' AND sale_date BETWEEN ?1 AND ?2",
            params![start_date, end_date],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?;

    let (total_members, total_share_capital, total_credit_outstanding): (i64, f64, f64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(share_capital), 0), COALESCE(SUM(credit_balance), 0)
         FROM shop_members WHERE status = 'active'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    let total_inventory_value: f64 = conn.query_row(
        "SELECT COALESCE(SUM(MAX(0, stock_qty) * cost_price), 0) FROM shop_products WHERE is_active = 1",
        [],
        |r| r.get(0),
    )?;

    let mut dstmt = conn.prepare(
        "SELECT sale_date,
                COALESCE(SUM(total_amount - returned_amount), 0),
                COALESCE(SUM(total_cost), 0),
                COUNT(*)
         FROM shop_sales
         WHERE status = 'completed' AND sale_date BETWEEN ?1 AND ?2
         GROUP BY sale_date ORDER BY sale_date ASC",
    )?;
    let daily_sales = dstmt
        .query_map(params![start_date, end_date], |r| {
            let rev: f64 = r.get(1)?;
            let cost: f64 = r.get(2)?;
            Ok(DailySalesPoint {
                date: r.get(0)?,
                revenue: round2(rev),
                cost: round2(cost),
                profit: round2(rev - cost),
                bill_count: r.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut cstmt = conn.prepare(
        "SELECT c.name,
                COALESCE(SUM(si.line_total), 0),
                COALESCE(SUM(si.qty - si.returned_qty), 0)
         FROM shop_sale_items si
         JOIN shop_sales s ON s.id = si.sale_id
         JOIN shop_products p ON p.id = si.product_id
         JOIN shop_categories c ON c.id = p.category_id
         WHERE s.status = 'completed' AND s.sale_date BETWEEN ?1 AND ?2
         GROUP BY c.id, c.name
         ORDER BY SUM(si.line_total) DESC",
    )?;
    let by_category = cstmt
        .query_map(params![start_date, end_date], |r| {
            Ok(CategorySalesPoint {
                category_name: r.get(0)?,
                revenue: round2(r.get(1)?),
                qty_sold: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pstmt = conn.prepare(
        "SELECT payment_method, COALESCE(SUM(total_amount - returned_amount), 0), COUNT(*)
         FROM shop_sales
         WHERE status = 'completed' AND sale_date BETWEEN ?1 AND ?2
         GROUP BY payment_method",
    )?;
    let by_payment_method = pstmt
        .query_map(params![start_date, end_date], |r| {
            Ok(PaymentMethodPoint {
                method: r.get(0)?,
                amount: round2(r.get(1)?),
                bill_count: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut tstmt = conn.prepare(
        "SELECT si.product_name_snapshot, si.unit_name_snapshot,
                COALESCE(SUM(si.qty - si.returned_qty), 0),
                COALESCE(SUM(si.line_total), 0),
                COALESCE(SUM(si.line_total - ((si.qty - si.returned_qty) * si.unit_cost_snapshot)), 0)
         FROM shop_sale_items si
         JOIN shop_sales s ON s.id = si.sale_id
         WHERE s.status = 'completed' AND s.sale_date BETWEEN ?1 AND ?2
         GROUP BY si.product_id, si.product_name_snapshot, si.unit_name_snapshot
         ORDER BY SUM(si.line_total) DESC
         LIMIT 10",
    )?;
    let top_products = tstmt
        .query_map(params![start_date, end_date], |r| {
            Ok(TopProductPoint {
                product_name: r.get(0)?,
                unit_name: r.get(1)?,
                qty_sold: r.get(2)?,
                revenue: round2(r.get(3)?),
                profit: round2(r.get(4)?),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(ShopReportSummary {
        total_revenue: round2(total_revenue),
        total_cost: round2(total_cost),
        gross_profit: round2(total_revenue - total_cost),
        total_bills,
        total_discount: round2(total_discount),
        total_returns: round2(total_returns),
        total_members,
        total_share_capital: round2(total_share_capital),
        total_credit_outstanding: round2(total_credit_outstanding),
        total_inventory_value: round2(total_inventory_value),
        daily_sales,
        by_category,
        by_payment_method,
        top_products,
    })
}
