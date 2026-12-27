use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use village_core::shop::round2;

use crate::error::ApiResult;
use crate::middleware::auth::AuthContext;
use crate::state::ServerState;

#[derive(Debug, Deserialize)]
pub struct ShopReportQuery {
    pub start_date: String,
    pub end_date: String,
}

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

pub async fn get_report_summary(
    State(state): State<ServerState>,
    ctx: AuthContext,
    Query(q): Query<ShopReportQuery>,
) -> ApiResult<Json<ShopReportSummary>> {
    ctx.require_any_permission(&["shop.reports.view", "dashboard.view"])?;
    let tid = ctx.tenant_id.to_string();

    let sales_agg = sqlx::query(
        "SELECT
            COALESCE(SUM(total_amount - returned_amount), 0)::double precision AS total_revenue,
            COALESCE(SUM(total_cost), 0)::double precision AS total_cost,
            COUNT(*) AS total_bills,
            COALESCE(SUM(item_discount_total + bill_discount_amount + coupon_discount_amount), 0)::double precision AS total_discount,
            COALESCE(SUM(returned_amount), 0)::double precision AS total_returns
         FROM shop_sales
         WHERE tenant_id = $1 AND status = 'completed' AND sale_date BETWEEN $2 AND $3",
    )
    .bind(&tid)
    .bind(&q.start_date)
    .bind(&q.end_date)
    .fetch_one(&state.pool)
    .await?;

    let total_revenue: f64 = sales_agg.get("total_revenue");
    let total_cost: f64 = sales_agg.get("total_cost");
    let total_bills: i64 = sales_agg.get("total_bills");
    let total_discount: f64 = sales_agg.get("total_discount");
    let total_returns: f64 = sales_agg.get("total_returns");

    let mem_agg = sqlx::query(
        "SELECT COUNT(*) AS total_members,
                COALESCE(SUM(share_capital), 0)::double precision AS total_share_capital,
                COALESCE(SUM(credit_balance), 0)::double precision AS total_credit_outstanding
         FROM shop_members WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(&tid)
    .fetch_one(&state.pool)
    .await?;

    let total_members: i64 = mem_agg.get("total_members");
    let total_share_capital: f64 = mem_agg.get("total_share_capital");
    let total_credit_outstanding: f64 = mem_agg.get("total_credit_outstanding");

    let total_inventory_value: f64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(GREATEST(0, stock_qty) * cost_price), 0)::double precision
         FROM shop_products WHERE tenant_id = $1 AND is_active = TRUE",
    )
    .bind(&tid)
    .fetch_one(&state.pool)
    .await?;

    let daily_rows = sqlx::query(
        "SELECT sale_date,
                COALESCE(SUM(total_amount - returned_amount), 0)::double precision AS rev,
                COALESCE(SUM(total_cost), 0)::double precision AS cost,
                COUNT(*) AS cnt
         FROM shop_sales
         WHERE tenant_id = $1 AND status = 'completed' AND sale_date BETWEEN $2 AND $3
         GROUP BY sale_date ORDER BY sale_date ASC",
    )
    .bind(&tid)
    .bind(&q.start_date)
    .bind(&q.end_date)
    .fetch_all(&state.pool)
    .await?;

    let daily_sales = daily_rows
        .into_iter()
        .map(|r| {
            let rev: f64 = r.get("rev");
            let cost: f64 = r.get("cost");
            DailySalesPoint {
                date: r.get("sale_date"),
                revenue: round2(rev),
                cost: round2(cost),
                profit: round2(rev - cost),
                bill_count: r.get("cnt"),
            }
        })
        .collect();

    let cat_rows = sqlx::query(
        "SELECT COALESCE(c.name, 'ทั่วไป') AS category_name,
                COALESCE(SUM(si.line_total), 0)::double precision AS rev,
                COALESCE(SUM(si.qty - si.returned_qty), 0)::double precision AS qty_sold
         FROM shop_sale_items si
         JOIN shop_sales s ON s.uuid = si.sale_uuid AND s.tenant_id = si.tenant_id
         LEFT JOIN shop_products p ON p.uuid = si.product_uuid AND p.tenant_id = si.tenant_id
         LEFT JOIN shop_categories c ON c.uuid = p.category_uuid AND c.tenant_id = si.tenant_id
         WHERE si.tenant_id = $1 AND s.status = 'completed' AND s.sale_date BETWEEN $2 AND $3
         GROUP BY COALESCE(c.name, 'ทั่วไป')
         ORDER BY SUM(si.line_total) DESC",
    )
    .bind(&tid)
    .bind(&q.start_date)
    .bind(&q.end_date)
    .fetch_all(&state.pool)
    .await?;

    let by_category = cat_rows
        .into_iter()
        .map(|r| CategorySalesPoint {
            category_name: r.get("category_name"),
            revenue: round2(r.get("rev")),
            qty_sold: r.get("qty_sold"),
        })
        .collect();

    let pay_rows = sqlx::query(
        "SELECT payment_method,
                COALESCE(SUM(total_amount - returned_amount), 0)::double precision AS amt,
                COUNT(*) AS cnt
         FROM shop_sales
         WHERE tenant_id = $1 AND status = 'completed' AND sale_date BETWEEN $2 AND $3
         GROUP BY payment_method",
    )
    .bind(&tid)
    .bind(&q.start_date)
    .bind(&q.end_date)
    .fetch_all(&state.pool)
    .await?;

    let by_payment_method = pay_rows
        .into_iter()
        .map(|r| PaymentMethodPoint {
            method: r.get("payment_method"),
            amount: round2(r.get("amt")),
            bill_count: r.get("cnt"),
        })
        .collect();

    let top_rows = sqlx::query(
        "SELECT si.product_name_snapshot, si.unit_name_snapshot,
                COALESCE(SUM(si.qty - si.returned_qty), 0)::double precision AS qty_sold,
                COALESCE(SUM(si.line_total), 0)::double precision AS rev,
                COALESCE(SUM(si.line_total - ((si.qty - si.returned_qty) * si.unit_cost_snapshot)), 0)::double precision AS profit
         FROM shop_sale_items si
         JOIN shop_sales s ON s.uuid = si.sale_uuid AND s.tenant_id = si.tenant_id
         WHERE si.tenant_id = $1 AND s.status = 'completed' AND s.sale_date BETWEEN $2 AND $3
         GROUP BY si.product_uuid, si.product_name_snapshot, si.unit_name_snapshot
         ORDER BY SUM(si.line_total) DESC
         LIMIT 10",
    )
    .bind(&tid)
    .bind(&q.start_date)
    .bind(&q.end_date)
    .fetch_all(&state.pool)
    .await?;

    let top_products = top_rows
        .into_iter()
        .map(|r| TopProductPoint {
            product_name: r.get("product_name_snapshot"),
            unit_name: r.get("unit_name_snapshot"),
            qty_sold: r.get("qty_sold"),
            revenue: round2(r.get("rev")),
            profit: round2(r.get("profit")),
        })
        .collect();

    Ok(Json(ShopReportSummary {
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
    }))
}
