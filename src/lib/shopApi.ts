import { invoke } from "@tauri-apps/api/core";
import { invalidateShopCache, setShopCache } from "./shopCache";
import { apiFetch } from "./transport/httpTransport";
import { isTauriRuntime } from "./transport/runtime";
import { lookupUuid, registerOptionalUuid, registerUuid } from "./transport/uuidRegistry";
import type {
  BulkImportProductsInput,
  BulkImportProductsResult,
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

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : "";
}

type RawWebMember = ShopMemberDto & { resident_uuid?: string | null };
type RawWebCandidate = ShopResidentCandidateDto & { uuid?: string };

function normalizeWebMember(m: RawWebMember): ShopMemberDto {
  const resident_id = m.resident_uuid
    ? registerOptionalUuid(m.resident_uuid)
    : m.resident_id ?? null;
  return {
    ...m,
    resident_id,
  };
}

function normalizeWebCandidate(c: RawWebCandidate): ShopResidentCandidateDto {
  return {
    ...c,
    id: c.uuid ? registerUuid(c.uuid) : c.id,
  };
}

export const shopApi = {
  // Settings & Thermal Printer
  getSettings: () =>
    (isTauriRuntime()
      ? invoke<ShopSettings>("get_shop_settings")
      : apiFetch<ShopSettings>("/api/v1/shop/settings")
    ).then((d) => setShopCache("settings", d)),

  updateSettings: (input: Omit<ShopSettings, "updated_at">) =>
    (isTauriRuntime()
      ? invoke<ShopSettings>("update_shop_settings", { input })
      : apiFetch<ShopSettings>("/api/v1/shop/settings", {
          method: "PUT",
          body: JSON.stringify(input),
        })
    ).then((d) => setShopCache("settings", d)),

  listSystemPrinters: () =>
    isTauriRuntime() ? invoke<string[]>("list_system_printers") : Promise.resolve<string[]>([]),

  printThermalReceiptSilent: (
    printerName: string,
    textContent: string,
    paperWidth: "58mm" | "80mm",
    copies = 1
  ) => {
    if (!isTauriRuntime()) {
      return Promise.reject(
        new Error(
          "การพิมพ์ตรงไปยังเครื่องพิมพ์ความร้อน (Silent Print) ใช้งานได้เฉพาะบนแอป Desktop กรุณาใช้การพิมพ์ใบเสร็จผ่านเบราว์เซอร์แทน"
        )
      );
    }
    return invoke<void>("print_thermal_receipt_silent", {
      printerName,
      textContent,
      paperWidth,
      copies,
    });
  },

  // Members & Shares
  listResidentCandidates: (includeMemberId?: number | null) =>
    isTauriRuntime()
      ? invoke<ShopResidentCandidateDto[]>("list_shop_resident_candidates", {
          includeMemberId: includeMemberId ?? null,
        })
      : apiFetch<RawWebCandidate[]>(
          `/api/v1/shop/resident-candidates${buildQuery({ include_member_id: includeMemberId })}`
        ).then((rows) => rows.map(normalizeWebCandidate)),

  listMembers: () =>
    (isTauriRuntime()
      ? invoke<ShopMemberDto[]>("list_shop_members")
      : apiFetch<RawWebMember[]>("/api/v1/shop/members").then((rows) =>
          rows.map(normalizeWebMember)
        )
    ).then((d) => setShopCache("members", d)),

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
    (isTauriRuntime()
      ? invoke<ShopMemberDto>("create_shop_member", { input })
      : apiFetch<RawWebMember>("/api/v1/shop/members", {
          method: "POST",
          body: JSON.stringify({
            resident_uuid: lookupUuid(input.resident_id),
            full_name: input.full_name,
            phone: input.phone,
            address_note: input.address_note,
            joined_date: input.joined_date,
            registration_fee_paid: input.registration_fee_paid,
            initial_share_units: input.initial_share_units,
            credit_limit: input.credit_limit,
            note: input.note,
          }),
        }).then(normalizeWebMember)
    ).then((d) => {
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
    (isTauriRuntime()
      ? invoke<ShopMemberDto>("update_shop_member", { input })
      : apiFetch<RawWebMember>(`/api/v1/shop/members/${input.id}`, {
          method: "PUT",
          body: JSON.stringify({
            resident_uuid: lookupUuid(input.resident_id),
            full_name: input.full_name,
            phone: input.phone,
            address_note: input.address_note,
            credit_limit: input.credit_limit,
            status: input.status,
            note: input.note,
          }),
        }).then(normalizeWebMember)
    ).then((d) => {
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
    (isTauriRuntime()
      ? invoke<ShopShareTxDto>("record_shop_share_tx", { input })
      : apiFetch<ShopShareTxDto>("/api/v1/shop/share-transactions", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["members", "share_txs"]);
      return d;
    }),

  listShareTransactions: (memberId?: number | null) =>
    (isTauriRuntime()
      ? invoke<ShopShareTxDto[]>("list_shop_share_transactions", {
          memberId: memberId ?? null,
        })
      : apiFetch<ShopShareTxDto[]>(
          `/api/v1/shop/share-transactions${buildQuery({ member_id: memberId })}`
        )
    ).then((d) => (!memberId ? setShopCache("share_txs", d) : d)),

  // Categories, Products & Inventory
  listCategories: () =>
    (isTauriRuntime()
      ? invoke<ShopCategoryDto[]>("list_shop_categories")
      : apiFetch<ShopCategoryDto[]>("/api/v1/shop/categories")
    ).then((d) => setShopCache("categories", d)),

  saveCategory: (input: {
    id?: number | null;
    code: string;
    name: string;
    description?: string;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopCategoryDto>("save_shop_category", { input })
      : apiFetch<ShopCategoryDto>("/api/v1/shop/categories", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["categories", "products"]);
      return d;
    }),

  toggleCategoryActive: (id: number) =>
    (isTauriRuntime()
      ? invoke<boolean>("toggle_shop_category_active", { id })
      : apiFetch<boolean>(`/api/v1/shop/categories/${id}/active`, {
          method: "PATCH",
        })
    ).then((d) => {
      invalidateShopCache(["categories"]);
      return d;
    }),

  listProducts: (includeInactive = true) =>
    (isTauriRuntime()
      ? invoke<ShopProductDto[]>("list_shop_products", { includeInactive })
      : apiFetch<ShopProductDto[]>(
          `/api/v1/shop/products${buildQuery({ include_inactive: includeInactive })}`
        )
    ).then((d) => setShopCache(includeInactive ? "products_all" : "products_active", d)),

  lookupProductByBarcode: (code: string) =>
    isTauriRuntime()
      ? invoke<ShopProductDto | null>("lookup_shop_product_by_barcode", { code })
      : apiFetch<ShopProductDto | null>(
          `/api/v1/shop/products/barcode${buildQuery({ code })}`
        ),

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
    (isTauriRuntime()
      ? invoke<ShopProductDto>("save_shop_product", { input })
      : apiFetch<ShopProductDto>("/api/v1/shop/products", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["products", "categories", "movements"]);
      return d;
    }),

  bulkImportProducts: (input: BulkImportProductsInput) =>
    (isTauriRuntime()
      ? invoke<BulkImportProductsResult>("bulk_import_shop_products", { input })
      : apiFetch<BulkImportProductsResult>("/api/v1/shop/products/import", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["products", "categories", "movements"]);
      return d;
    }),

  toggleProductActive: (id: number) =>
    (isTauriRuntime()
      ? invoke<boolean>("toggle_shop_product_active", { id })
      : apiFetch<boolean>(`/api/v1/shop/products/${id}/active`, {
          method: "PATCH",
        })
    ).then((d) => {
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
    (isTauriRuntime()
      ? invoke<ShopStockMovementDto>("record_shop_stock_movement", { input })
      : apiFetch<ShopStockMovementDto>("/api/v1/shop/stock-movements", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["products", "movements"]);
      return d;
    }),

  listStockMovements: (productId?: number | null) =>
    (isTauriRuntime()
      ? invoke<ShopStockMovementDto[]>("list_shop_stock_movements", {
          productId: productId ?? null,
        })
      : apiFetch<ShopStockMovementDto[]>(
          `/api/v1/shop/stock-movements${buildQuery({ product_id: productId })}`
        )
    ).then((d) => (!productId ? setShopCache("movements", d) : d)),

  getStockAlerts: () =>
    isTauriRuntime()
      ? invoke<ShopStockAlertsSummary>("get_shop_stock_alerts")
      : apiFetch<ShopStockAlertsSummary>("/api/v1/shop/stock-alerts"),

  // Coupons
  listCoupons: () =>
    (isTauriRuntime()
      ? invoke<ShopCouponDto[]>("list_shop_coupons")
      : apiFetch<ShopCouponDto[]>("/api/v1/shop/coupons")
    ).then((d) => setShopCache("coupons", d)),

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
    (isTauriRuntime()
      ? invoke<ShopCouponDto>("save_shop_coupon", { input })
      : apiFetch<ShopCouponDto>("/api/v1/shop/coupons", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["coupons"]);
      return d;
    }),

  toggleCouponActive: (id: number) =>
    (isTauriRuntime()
      ? invoke<boolean>("toggle_shop_coupon_active", { id })
      : apiFetch<boolean>(`/api/v1/shop/coupons/${id}/active`, {
          method: "PATCH",
        })
    ).then((d) => {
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
    (isTauriRuntime()
      ? invoke<GenerateCouponBatchResult>("generate_shop_coupon_batch", { input })
      : apiFetch<GenerateCouponBatchResult>("/api/v1/shop/coupon-batches", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["coupons", "coupon_batches"]);
      return d;
    }),

  listCouponBatches: () =>
    (isTauriRuntime()
      ? invoke<ShopCouponBatchDto[]>("list_shop_coupon_batches")
      : apiFetch<ShopCouponBatchDto[]>("/api/v1/shop/coupon-batches")
    ).then((d) => setShopCache("coupon_batches", d)),

  listCardTemplates: () =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto[]>("list_shop_card_templates")
      : apiFetch<ShopCardTemplateDto[]>("/api/v1/shop/card-templates")
    ).then((d) => setShopCache("card_templates", d)),

  saveCardTemplate: (input: {
    id?: number | null;
    name: string;
    description?: string;
    template_json: string;
    print_config_json: string;
    is_default?: boolean;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto>("save_shop_card_template", { input })
      : apiFetch<ShopCardTemplateDto>("/api/v1/shop/card-templates", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["card_templates"]);
      return d;
    }),

  deleteCardTemplate: (id: number) =>
    (isTauriRuntime()
      ? invoke<void>("delete_shop_card_template", { id })
      : apiFetch<void>(`/api/v1/shop/card-templates/${id}`, {
          method: "DELETE",
        })
    ).then((d) => {
      invalidateShopCache(["card_templates"]);
      return d;
    }),

  validateCoupon: (
    code: string,
    eligibleAmount: number,
    memberId: number | null,
    hasOtherDiscount: boolean
  ) =>
    isTauriRuntime()
      ? invoke<CouponValidationResult>("validate_shop_coupon", {
          code,
          eligibleAmount,
          memberId,
          hasOtherDiscount,
        })
      : apiFetch<CouponValidationResult>("/api/v1/shop/coupons/validate", {
          method: "POST",
          body: JSON.stringify({
            code,
            eligible_amount: eligibleAmount,
            member_id: memberId,
            has_other_discount: hasOtherDiscount,
          }),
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
    (isTauriRuntime()
      ? invoke<ShopSaleDto>("checkout_shop_sale", { input })
      : apiFetch<ShopSaleDto>("/api/v1/shop/sales/checkout", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["products", "sales", "members", "coupons", "movements"]);
      return d;
    }),

  // Sales History, Void, Partial Return & Credit Collection
  listSales: (startDate?: string, endDate?: string) =>
    (isTauriRuntime()
      ? invoke<ShopSaleDto[]>("list_shop_sales", {
          startDate: startDate ?? null,
          endDate: endDate ?? null,
        })
      : apiFetch<ShopSaleDto[]>(
          `/api/v1/shop/sales${buildQuery({ start_date: startDate, end_date: endDate })}`
        )
    ).then((d) => (!startDate && !endDate ? setShopCache("sales", d) : d)),

  voidSale: (saleId: number, reason: string) =>
    (isTauriRuntime()
      ? invoke<ShopSaleDto>("void_shop_sale", { saleId, reason })
      : apiFetch<ShopSaleDto>(`/api/v1/shop/sales/${saleId}/void`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        })
    ).then((d) => {
      invalidateShopCache(["sales", "products", "members", "coupons", "movements"]);
      return d;
    }),

  createSaleReturn: (input: {
    sale_id: number;
    reason: string;
    refund_method: "cash" | "transfer" | "credit_deduct";
    items: Array<{ sale_item_id: number; qty: number }>;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopSaleReturnDto>("create_shop_sale_return", { input })
      : apiFetch<ShopSaleReturnDto>("/api/v1/shop/sale-returns", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["sales", "sale_returns", "products", "members", "movements"]);
      return d;
    }),

  listSaleReturns: () =>
    (isTauriRuntime()
      ? invoke<ShopSaleReturnDto[]>("list_shop_sale_returns")
      : apiFetch<ShopSaleReturnDto[]>("/api/v1/shop/sale-returns")
    ).then((d) => setShopCache("sale_returns", d)),

  collectCreditPayment: (input: {
    member_id: number;
    amount: number;
    payment_method: "cash" | "transfer";
    transfer_ref?: string;
    note?: string;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopCreditPaymentDto>("collect_shop_credit_payment", { input })
      : apiFetch<ShopCreditPaymentDto>("/api/v1/shop/credit-payments", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["members", "credit_payments"]);
      return d;
    }),

  listCreditPayments: (memberId?: number | null) =>
    (isTauriRuntime()
      ? invoke<ShopCreditPaymentDto[]>("list_shop_credit_payments", {
          memberId: memberId ?? null,
        })
      : apiFetch<ShopCreditPaymentDto[]>(
          `/api/v1/shop/credit-payments${buildQuery({ member_id: memberId })}`
        )
    ).then((d) => (!memberId ? setShopCache("credit_payments", d) : d)),

  // Dividends
  listDividendPeriods: () =>
    (isTauriRuntime()
      ? invoke<ShopDividendPeriodDto[]>("list_shop_dividend_periods")
      : apiFetch<ShopDividendPeriodDto[]>("/api/v1/shop/dividends")
    ).then((d) => setShopCache("dividend_periods", d)),

  createOrRecalculateDividend: (input: {
    fiscal_year_be: number;
    start_date: string;
    end_date: string;
    share_dividend_rate_pct: number;
    patronage_refund_rate_pct: number;
    note?: string;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopDividendPeriodDto>("create_or_recalculate_shop_dividend", {
          input,
        })
      : apiFetch<ShopDividendPeriodDto>("/api/v1/shop/dividends/calculate", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),

  approveDividendPeriod: (periodId: number) =>
    (isTauriRuntime()
      ? invoke<ShopDividendPeriodDto>("approve_shop_dividend_period", { periodId })
      : apiFetch<ShopDividendPeriodDto>(`/api/v1/shop/dividends/${periodId}/approve`, {
          method: "POST",
        })
    ).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),

  payDividendPayout: (payoutId: number, payoutMethod: "cash" | "transfer") =>
    (isTauriRuntime()
      ? invoke<ShopDividendPeriodDto>("pay_shop_dividend_payout", {
          payoutId,
          payoutMethod,
        })
      : apiFetch<ShopDividendPeriodDto>(`/api/v1/shop/dividend-payouts/${payoutId}/pay`, {
          method: "POST",
          body: JSON.stringify({ payout_method: payoutMethod }),
        })
    ).then((d) => {
      invalidateShopCache(["dividend_periods"]);
      return d;
    }),

  // Reports
  getReportSummary: (startDate: string, endDate: string) =>
    isTauriRuntime()
      ? invoke<ShopReportSummary>("get_shop_report_summary", {
          startDate,
          endDate,
        })
      : apiFetch<ShopReportSummary>(
          `/api/v1/shop/reports/summary${buildQuery({ start_date: startDate, end_date: endDate })}`
        ),

  // Price Tag Templates (Phase 30)
  listPriceTagTemplates: () =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto[]>("list_shop_price_tag_templates")
      : apiFetch<ShopCardTemplateDto[]>("/api/v1/shop/price-tag-templates")
    ).then((d) => setShopCache("price_tag_templates", d)),

  savePriceTagTemplate: (input: {
    id?: number | null;
    name: string;
    description?: string;
    template_json: string;
    print_config_json: string;
    is_default?: boolean;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto>("save_shop_price_tag_template", { input })
      : apiFetch<ShopCardTemplateDto>("/api/v1/shop/price-tag-templates", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["price_tag_templates"]);
      return d;
    }),

  deletePriceTagTemplate: (id: number) =>
    (isTauriRuntime()
      ? invoke<void>("delete_shop_price_tag_template", { id })
      : apiFetch<void>(`/api/v1/shop/price-tag-templates/${id}`, {
          method: "DELETE",
        })
    ).then((d) => {
      invalidateShopCache(["price_tag_templates"]);
      return d;
    }),

  // Member Card Templates (Phase 33)
  listMemberCardTemplates: () =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto[]>("list_shop_member_card_templates")
      : apiFetch<ShopCardTemplateDto[]>("/api/v1/shop/member-card-templates")
    ).then((d) => setShopCache("member_card_templates", d)),

  saveMemberCardTemplate: (input: {
    id?: number | null;
    name: string;
    description?: string;
    template_json: string;
    print_config_json: string;
    is_default?: boolean;
  }) =>
    (isTauriRuntime()
      ? invoke<ShopCardTemplateDto>("save_shop_member_card_template", { input })
      : apiFetch<ShopCardTemplateDto>("/api/v1/shop/member-card-templates", {
          method: "POST",
          body: JSON.stringify(input),
        })
    ).then((d) => {
      invalidateShopCache(["member_card_templates"]);
      return d;
    }),

  deleteMemberCardTemplate: (id: number) =>
    (isTauriRuntime()
      ? invoke<void>("delete_shop_member_card_template", { id })
      : apiFetch<void>(`/api/v1/shop/member-card-templates/${id}`, {
          method: "DELETE",
        })
    ).then((d) => {
      invalidateShopCache(["member_card_templates"]);
      return d;
    }),
};
