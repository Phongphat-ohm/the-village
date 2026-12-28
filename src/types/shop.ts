export interface ShopSettings {
  shop_name: string;
  share_price: number;
  registration_fee: number;
  default_credit_limit: number;
  allow_negative_stock: boolean;
  stale_stock_days: number;
  receipt_paper_width: "58mm" | "80mm";
  auto_print_receipt: boolean;
  silent_print_enabled: boolean;
  printer_name: string;
  receipt_copies: number;
  receipt_header: string;
  receipt_footer: string;
  updated_at: string;
}

export interface ShopMemberDto {
  id: number;
  uuid: string;
  member_code: string;
  resident_id: number | null;
  resident_code: string | null;
  house_no: string | null;
  zone_name: string | null;
  full_name: string;
  phone: string;
  address_note: string;
  joined_date: string;
  registration_fee_paid: number;
  share_units: number;
  share_capital: number;
  credit_limit: number;
  credit_balance: number;
  status: "active" | "inactive" | "resigned";
  note: string;
  created_at: string;
  updated_at: string;
}

export interface ShopResidentCandidateDto {
  id: number;
  resident_code: string;
  full_name: string;
  house_no: string;
  zone_name: string;
  phone: string;
  address_summary: string;
}

export interface ShopShareTxDto {
  id: number;
  uuid: string;
  tx_no: string;
  member_id: number;
  member_name_snapshot: string;
  tx_type: "buy" | "withdraw";
  units: number;
  price_per_unit: number;
  amount: number;
  tx_date: string;
  note: string;
  recorded_by: string;
  created_at: string;
}

export interface ShopCategoryDto {
  id: number;
  uuid: string;
  code: string;
  name: string;
  description: string;
  is_active: boolean;
  product_count: number;
  updated_at: string;
}

export interface ShopProductDto {
  id: number;
  uuid: string;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number;
  category_name: string;
  sale_mode: "unit" | "weight_kg";
  measure_group: "unit" | "weight" | "volume" | "length";
  base_unit: "unit" | "kg" | "kheed" | "g" | "l" | "ml" | "m" | "cm";
  unit_name: string;
  cost_price: number;
  sale_price: number;
  stock_qty: number;
  min_stock: number;
  stale_days_override: number | null;
  last_sold_at: string | null;
  alert_status: "out_of_stock" | "low_stock" | "stale_stock" | "normal";
  days_since_last_sale: number | null;
  is_active: boolean;
  updated_at: string;
}

export interface ShopStockMovementDto {
  id: number;
  uuid: string;
  product_id: number;
  product_name_snapshot: string;
  movement_type:
    | "stock_in"
    | "sale"
    | "adjust_in"
    | "adjust_out"
    | "damage"
    | "void_reversal"
    | "return_in";
  qty_change: number;
  qty_after: number;
  unit_cost: number;
  ref_type: string;
  ref_id: string;
  note: string;
  recorded_by: string;
  created_at: string;
}

export interface ShopStockAlertsSummary {
  out_of_stock: ShopProductDto[];
  low_stock: ShopProductDto[];
  stale_stock: ShopProductDto[];
}

export interface ShopCouponDto {
  id: number;
  uuid: string;
  code: string;
  name: string;
  batch_id?: number | null;
  batch_name?: string;
  discount_type: "fixed" | "percent";
  discount_value: number;
  max_discount_amount: number | null;
  min_purchase: number;
  start_date: string | null;
  end_date: string | null;
  max_uses: number | null;
  max_uses_per_member: number | null;
  used_count: number;
  stackable: boolean;
  is_active: boolean;
  updated_at: string;
}

export interface ShopCouponBatchDto {
  id: number;
  uuid: string;
  batch_name: string;
  prefix: string;
  code_pattern: "sequential" | "random_alnum" | "grouped" | "numeric_random" | string;
  total_generated: number;
  discount_type: "fixed" | "percent";
  discount_value: number;
  min_purchase: number;
  start_date: string | null;
  end_date: string | null;
  created_by: string;
  created_at: string;
}

export interface GenerateCouponBatchResult {
  batch: ShopCouponBatchDto;
  coupons: ShopCouponDto[];
}

export interface ShopCardTemplateDto {
  id: number;
  uuid: string;
  name: string;
  description: string;
  template_json: string;
  print_config_json: string;
  is_default: boolean;
  updated_at: string;
}

export interface CouponValidationResult {
  coupon: ShopCouponDto;
  discount_amount: number;
}

export interface ShopSaleItemDto {
  id: number;
  product_id: number;
  product_sku_snapshot: string;
  product_name_snapshot: string;
  sale_mode_snapshot: "unit" | "weight_kg";
  unit_name_snapshot: string;
  qty: number;
  unit_price: number;
  unit_cost_snapshot: number;
  discount_type: "none" | "fixed" | "percent";
  discount_value: number;
  discount_amount: number;
  line_total: number;
  returned_qty: number;
}

export interface ShopSaleDto {
  id: number;
  uuid: string;
  receipt_no: string;
  sale_date: string;
  member_id: number | null;
  member_code_snapshot: string | null;
  member_name_snapshot: string | null;
  subtotal: number;
  item_discount_total: number;
  bill_discount_type: "none" | "fixed" | "percent";
  bill_discount_value: number;
  bill_discount_amount: number;
  coupon_id: number | null;
  coupon_code_snapshot: string | null;
  coupon_discount_amount: number;
  total_amount: number;
  total_cost: number;
  returned_amount: number;
  payment_method: "cash" | "transfer" | "credit";
  payment_status: "paid" | "unpaid" | "partial";
  paid_amount: number;
  change_amount: number;
  transfer_ref: string;
  status: "completed" | "voided";
  void_reason: string | null;
  voided_at: string | null;
  voided_by: string | null;
  cashier_username: string;
  note: string;
  created_at: string;
  items: ShopSaleItemDto[];
}

export interface ShopSaleReturnDto {
  id: number;
  return_no: string;
  sale_id: number;
  receipt_no_snapshot: string;
  member_id: number | null;
  return_date: string;
  reason: string;
  refund_method: "cash" | "transfer" | "credit_deduct";
  total_refund_amount: number;
  recorded_by: string;
  created_at: string;
}

export interface ShopCreditPaymentDto {
  id: number;
  payment_no: string;
  member_id: number;
  member_name_snapshot: string;
  payment_date: string;
  payment_method: "cash" | "transfer";
  transfer_ref: string;
  amount: number;
  balance_before: number;
  balance_after: number;
  note: string;
  recorded_by: string;
  created_at: string;
}

export interface ShopDividendPayoutDto {
  id: number;
  period_id: number;
  member_id: number;
  member_code_snapshot: string;
  member_name_snapshot: string;
  share_units_snapshot: number;
  share_capital_snapshot: number;
  eligible_purchase_amount: number;
  share_dividend_amount: number;
  patronage_refund_amount: number;
  total_payout: number;
  status: "unpaid" | "paid";
  paid_at: string | null;
  paid_by: string | null;
  payout_method: string | null;
}

export interface ShopDividendPeriodDto {
  id: number;
  uuid: string;
  period_code: string;
  fiscal_year_be: number;
  start_date: string;
  end_date: string;
  share_dividend_rate_pct: number;
  patronage_refund_rate_pct: number;
  total_share_capital: number;
  total_eligible_purchases: number;
  total_share_dividend: number;
  total_patronage_refund: number;
  grand_total_payout: number;
  status: "draft" | "approved" | "completed";
  approved_by: string | null;
  approved_at: string | null;
  note: string;
  created_by: string;
  created_at: string;
  payouts: ShopDividendPayoutDto[];
}

export interface DailySalesPoint {
  date: string;
  revenue: number;
  cost: number;
  profit: number;
  bill_count: number;
}

export interface CategorySalesPoint {
  category_name: string;
  revenue: number;
  qty_sold: number;
}

export interface PaymentMethodPoint {
  method: string;
  amount: number;
  bill_count: number;
}

export interface TopProductPoint {
  product_name: string;
  unit_name: string;
  qty_sold: number;
  revenue: number;
  profit: number;
}

export interface ShopReportSummary {
  total_revenue: number;
  total_cost: number;
  gross_profit: number;
  total_bills: number;
  total_discount: number;
  total_returns: number;
  total_members: number;
  total_share_capital: number;
  total_credit_outstanding: number;
  total_inventory_value: number;
  daily_sales: DailySalesPoint[];
  by_category: CategorySalesPoint[];
  by_payment_method: PaymentMethodPoint[];
  top_products: TopProductPoint[];
}

export interface BulkImportProductRowInput {
  barcode?: string | null;
  name: string;
  description?: string;
  category_name?: string;
  sale_mode?: "unit" | "weight_kg";
  measure_group?: "unit" | "weight" | "volume" | "length";
  base_unit?: "unit" | "kg" | "kheed" | "g" | "l" | "ml" | "m" | "cm";
  unit_name?: string;
  cost_price?: number;
  sale_price: number;
  initial_stock?: number;
  min_stock?: number;
  stale_days_override?: number | null;
}

export interface BulkImportProductsInput {
  rows: BulkImportProductRowInput[];
  duplicate_mode: "skip" | "update";
  default_category_id: number;
  auto_create_categories: boolean;
  add_stock_on_update: boolean;
}

export interface BulkImportProductsResult {
  inserted_count: number;
  updated_count: number;
  skipped_duplicate_count: number;
  skipped_invalid_count: number;
  created_categories_count: number;
  created_category_names: string[];
  errors: string[];
}
