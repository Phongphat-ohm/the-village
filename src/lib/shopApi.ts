import { invoke } from "@tauri-apps/api/core";
import { invalidateShopCache, setShopCache } from "./shopCache";
import type {
  CouponValidationResult,
  GenerateCouponBatchResult,
  ShopCardTemplateDto,
  ShopCategoryDto,
  ShopCouponBatchDto,
  ShopCouponDto,
  ShopCreditPaymentDto,
  ShopDividendPeriodDto,
  ShopMemberDto,
  ShopProductDto,
  ShopReportSummary,
  ShopResidentCandidateDto,
  ShopSaleDto,
  ShopSaleReturnDto,
  ShopSettings,
  ShopShareTxDto,
  ShopStockAlertsSummary,
  ShopStockMovementDto,
} from "../types/shop";

export const shopApi = {
  // Settings & Thermal Printer
  getSettings: () =>
    invoke<ShopSettings>("get_shop_settings").then((d) => setShopCache("settings", d)),
  updateSettings: (input: Omit<ShopSettings, "updated_at">) =>
    invoke<ShopSettings>("update_shop_settings", { input }).then((d) =>
      setShopCache("settings", d)
    ),
  listSystemPrinters: () => invoke<string[]>("list_system_printers"),
  printThermalReceiptSilent: (
    printerName: string,
    textContent: string,
    paperWidth: "58mm" | "80mm",
    copies = 1
  ) =>
    invoke<void>("print_thermal_receipt_silent", {
      printerName,
      textContent,
      paperWidth,
      copies,
    }),

  // Members & Shares
  listResidentCandidates: (includeMemberId?: number | null) =>
    invoke<ShopResidentCandidateDto[]>("list_shop_resident_candidates", {
      includeMemberId: includeMemberId ?? null,
    }),
  listMembers: () =>
    invoke<ShopMemberDto[]>("list_shop_members").then((d) => setShopCache("members", d)),
  createMember: (input: {
    resident_id: number | null;
    full_name?: string;
    phone?: string;
    address_note?: string;
    joined_date?: string;
    registration_fee_paid?: number;
    initial_share_units?: number;
    credit_limit?: number;
    note?: string;
  }) =>
    invoke<ShopMemberDto>("create_shop_member", { input }).then((d) => {
      invalidateShopCache(["members", "share_txs"]);
      return d;
    }),
  updateMember: (input: {
    id: number;
    resident_id: number | null;
    full_name?: string;
    phone?: string;
    address_note?: string;
    credit_limit: number;
    status: "active" | "inactive" | "resigned";
    note?: string;
  }) =>
    invoke<ShopMemberDto>("update_shop_member", { input }).then((d) => {
      invalidateShopCache(["members"]);
      return d;
    }),
  recordShareTx: (input: {
    member_id: number;
    tx_type: "buy" | "withdraw";
    units: number;
    tx_date?: string;
    note?: string;
  }) =>
    invoke<ShopShareTxDto>("record_shop_share_tx", { input }).then((d) => {
      invalidateShopCache(["members", "share_txs"]);
      return d;
    }),
  listShareTransactions: (memberId?: number | null) =>
    invoke<ShopShareTxDto[]>("list_shop_share_transactions", {
      memberId: memberId ?? null,
    }).then((d) => (!memberId ? setShopCache("share_txs", d) : d)),

  // Categories, Products & Inventory
  listCategories: () =>
    invoke<ShopCategoryDto[]>("list_shop_categories").then((d) => setShopCache("categories", d)),
  saveCategory: (input: {
    id?: number | null;
    code: string;
    name: string;
    description?: string;
  }) =>
    invoke<ShopCategoryDto>("save_shop_category", { input }).then((d) => {
      invalidateShopCache(["categories", "products"]);
      return d;
    }),
  toggleCategoryActive: (id: number) =>
    invoke<boolean>("toggle_shop_category_active", { id }).then((d) => {
      invalidateShopCache(["categories"]);
      return d;
    }),

  listProducts: (includeInactive = true) =>
    invoke<ShopProductDto[]>("list_shop_products", { includeInactive }).then((d) =>
      setShopCache(includeInactive ? "products_all" : "products_active", d)
    ),
  lookupProductByBarcode: (code: string) =>
    invoke<ShopProductDto | null>("lookup_shop_product_by_barcode", { code }),
  saveProduct: (input: {
    id?: number | null;
    barcode?: string | null;
    name: string;
    description?: string;
    category_id: number;
    sale_mode: "unit" | "weight_kg";
    measure_group?: "unit" | "weight" | "volume" | "length";
    base_unit?: "unit" | "kg" | "kheed" | "g" | "l" | "ml" | "m" | "cm";
    unit_name: string;
    cost_price: number;
    sale_price: number;
    initial_stock?: number;
    min_stock: number;
    stale_days_override?: number | null;
  }) =>
    invoke<ShopProductDto>("save_shop_product", { input }).then((d) => {
      invalidateShopCache(["products", "categories", "movements"]);
      return d;
    }),
  toggleProductActive: (id: number) =>
    invoke<boolean>("toggle_shop_product_active", { id }).then((d) => {
      invalidateShopCache(["products"]);
      return d;
    }),

  recordStockMovement: (input: {
    product_id: number;
    movement_type: "stock_in" | "adjust_in" | "adjust_out" | "damage";
    qty: number;
    unit_cost?: number | null;
    note?: string;
  }) =>
    invoke<ShopStockMovementDto>("record_shop_stock_movement", { input }).then((d) => {
      invalidateShopCache(["products", "movements"]);
      return d;
    }),
  listStockMovements: (productId?: number | null) =>
    invoke<ShopStockMovementDto[]>("list_shop_stock_movements", {
      productId: productId ?? null,
    }).then((d) => (!productId ? setShopCache("movements", d) : d)),
  getStockAlerts: () => invoke<ShopStockAlertsSummary>("get_shop_stock_alerts"),

  // Coupons
  listCoupons: () =>
    invoke<ShopCouponDto[]>("list_shop_coupons").then((d) => setShopCache("coupons", d)),
  saveCoupon: (input: {
    id?: number | null;
    code: string;
    name: string;
    discount_type: "fixed" | "percent";
    discount_value: number;
    max_discount_amount?: number | null;
    min_purchase: number;
    start_date?: string | null;
    end_date?: string | null;
    max_uses?: number | null;
    max_uses_per_member?: number | null;
    stackable: boolean;
  }) =>
    invoke<ShopCouponDto>("save_shop_coupon", { input }).then((d) => {
      invalidateShopCache(["coupons"]);
      return d;
    }),
  toggleCouponActive: (id: number) =>
    invoke<boolean>("toggle_shop_coupon_active", { id }).then((d) => {
      invalidateShopCache(["coupons"]);
      return d;
    }),
  generateCouponBatch: (input: {
    batch_name: string;
    prefix: string;
    code_pattern: "sequential" | "random_alnum" | "grouped" | "numeric_random";
    count: number;
    seq_start?: number;
    discount_type: "fixed" | "percent";
    discount_value: number;
    max_discount_amount?: number | null;
    min_purchase: number;
    start_date?: string | null;
    end_date?: string | null;
    max_uses_per_coupon?: number | null;
    max_uses_per_member?: number | null;
    stackable: boolean;
  }) =>
    invoke<GenerateCouponBatchResult>("generate_shop_coupon_batch", { input }).then((d) => {
      invalidateShopCache(["coupons", "coupon_batches"]);
      return d;
    }),
  listCouponBatches: () =>
    invoke<ShopCouponBatchDto[]>("list_shop_coupon_batches").then((d) =>
      setShopCache("coupon_batches", d)
    ),
  listCardTemplates: () =>
    invoke<ShopCardTemplateDto[]>("list_shop_card_templates").then((d) =>
      setShopCache("card_templates", d)
    ),
  saveCardTemplate: (input: {
    id?: number | null;
    name: string;
    description?: string;
    template_json: string;
    print_config_json: string;
    is_default?: boolean;
  }) =>
    invoke<ShopCardTemplateDto>("save_shop_card_template", { input }).then((d) => {
      invalidateShopCache(["card_templates"]);
      return d;
    }),
  deleteCardTemplate: (id: number) =>
    invoke<void>("delete_shop_card_template", { id }).then((d) => {
      invalidateShopCache(["card_templates"]);
      return d;
    }),
  validateCoupon: (
    code: string,
    eligibleAmount: number,
    memberId: number | null,
    hasOtherDiscount: boolean
  ) =>
    invoke<CouponValidationResult>("validate_shop_coupon", {
      code,
      eligibleAmount,
      memberId,
      hasOtherDiscount,
    }),

  // POS Checkout
  checkoutSale: (input: {
    member_id: number | null;
    items: Array<{
      product_id: number;
      qty: number;
      discount_type: "none" | "fixed" | "percent";
      discount_value: number;
    }>;
    bill_discount_type: "none" | "fixed" | "percent";
    bill_discount_value: number;
    coupon_code: string | null;
    payment_method: "cash" | "transfer" | "credit";
    paid_amount: number;
    transfer_ref?: string;
    note?: string;
  }) =>
    invoke<ShopSaleDto>("checkout_shop_sale", { input }).then((d) => {
      invalidateShopCache(["products", "sales", "members", "coupons", "movements"]);
      return d;
    }),

  // Sales History, Void, Partial Return & Credit Collection
  listSales: (startDate?: string, endDate?: string) =>
    invoke<ShopSaleDto[]>("list_shop_sales", {
      startDate: startDate ?? null,
      endDate: endDate ?? null,
    }).then((d) => (!startDate && !endDate ? setShopCache("sales", d) : d)),
  voidSale: (saleId: number, reason: string) =>
    invoke<ShopSaleDto>("void_shop_sale", { saleId, reason }).then((d) => {
      invalidateShopCache(["sales", "products", "members", "coupons", "movements"]);
      return d;
    }),
  createSaleReturn: (input: {
    sale_id: number;
    reason: string;
    refund_method: "cash" | "transfer" | "credit_deduct";
    items: Array<{ sale_item_id: number; qty: number }>;
  }) =>
    invoke<ShopSaleReturnDto>("create_shop_sale_return", { input }).then((d) => {
      invalidateShopCache(["sales", "sale_returns", "products", "members", "movements"]);
      return d;
    }),
  listSaleReturns: () =>
    invoke<ShopSaleReturnDto[]>("list_shop_sale_returns").then((d) =>
      setShopCache("sale_returns", d)
    ),
  collectCreditPayment: (input: {
    member_id: number;
    amount: number;
    payment_method: "cash" | "transfer";
    transfer_ref?: string;
    note?: string;
  }) =>
    invoke<ShopCreditPaymentDto>("collect_shop_credit_payment", { input }).then((d) => {
      invalidateShopCache(["members", "credit_payments"]);
      return d;
    }),
  listCreditPayments: (memberId?: number | null) =>
    invoke<ShopCreditPaymentDto[]>("list_shop_credit_payments", {
      memberId: memberId ?? null,
    }).then((d) => (!memberId ? setShopCache("credit_payments", d) : d)),

  // Dividends
  listDividendPeriods: () =>
    invoke<ShopDividendPeriodDto[]>("list_shop_dividend_periods").then((d) =>
      setShopCache("dividend_periods", d)
    ),
  createOrRecalculateDividend: (input: {
    fiscal_year_be: number;
    start_date: string;
    end_date: string;
    share_dividend_rate_pct: number;
    patronage_refund_rate_pct: number;
    note?: string;
  }) =>
    invoke<ShopDividendPeriodDto>("create_or_recalculate_shop_dividend", {
      input,
    }).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),
  approveDividendPeriod: (periodId: number) =>
    invoke<ShopDividendPeriodDto>("approve_shop_dividend_period", { periodId }).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),
  payDividendPayout: (payoutId: number, payoutMethod: "cash" | "transfer") =>
    invoke<ShopDividendPeriodDto>("pay_shop_dividend_payout", {
      payoutId,
      payoutMethod,
    }).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),

  // Reports
  getReportSummary: (startDate: string, endDate: string) =>
    invoke<ShopReportSummary>("get_shop_report_summary", {
      startDate,
      endDate,
    }),

  // Price Tag Templates (Phase 30)
  listPriceTagTemplates: () =>
    invoke<ShopCardTemplateDto[]>("list_shop_price_tag_templates").then((d) =>
      setShopCache("price_tag_templates", d)
    ),
  savePriceTagTemplate: (input: {
    id?: number | null;
    name: string;
    description?: string;
    template_json: string;
    print_config_json: string;
    is_default?: boolean;
  }) =>
    invoke<ShopCardTemplateDto>("save_shop_price_tag_template", { input }).then((d) => {
      invalidateShopCache(["price_tag_templates"]);
      return d;
    }),
  deletePriceTagTemplate: (id: number) =>
    invoke<void>("delete_shop_price_tag_template", { id }).then((d) => {
      invalidateShopCache(["price_tag_templates"]);
      return d;
    }),
};
