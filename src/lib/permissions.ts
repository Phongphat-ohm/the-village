import type { AppTab, SessionUser } from "../types/models";

export const TAB_PERMISSION_MAP: Record<AppTab, string[]> = {
  dashboard: ["dashboard.view"],
  households: ["households.view"],
  residents: ["residents.view"],
  movements: ["movements.view"],
  certificates: ["certificates.view"],
  water_scan: ["water.view", "water.readings.create", "water.bills.pay"],
  water_meters: ["water.view"],
  water_rates: ["water.view", "water.rates.manage"],
  water_bills: ["water.view"],
  shop_pos: ["shop.pos"],
  shop_members: ["shop.members.view"],
  shop_products: ["shop.products.view"],
  shop_coupons: ["shop.coupons.manage"],
  shop_studio: ["shop.products.view", "shop.products.manage", "shop.coupons.manage"],
  shop_sales: ["shop.sales.view"],
  shop_dividends: ["shop.dividends.manage"],
  shop_reports: ["shop.reports.view"],
  fund_manage: ["fund.view", "fund.manage"],
  fund_members: ["fund.members.view", "fund.members.manage"],
  fund_deposits: ["fund.deposits.view", "fund.deposits.transact", "fund.deposits.products.manage"],
  fund_loans: ["fund.loans.view", "fund.loans.apply", "fund.loans.approve", "fund.loans.disburse"],
  fund_reports: ["fund.reports.view", "fund.reports.export", "fund.accounting.reconcile"],
  reports: ["reports.view", "water.reports.export"],
  zones: ["zones.view"],
  access: ["settings.users", "settings.roles"],
  settings: [
    "settings.general",
    "settings.audit",
    "settings.backup",
    "settings.sync",
    "settings.reset",
    "shop.settings",
  ],
};

export function hasPermission(user: SessionUser | null, key: string): boolean {
  if (!user) return false;
  return user.is_super_admin || user.permissions.includes(key);
}

export function hasAnyPermission(user: SessionUser | null, keys: string[]): boolean {
  if (!user) return false;
  if (user.is_super_admin) return true;
  return keys.some((k) => user.permissions.includes(k));
}

export function canAccessTab(user: SessionUser | null, tab: AppTab): boolean {
  if (!user) return false;
  if (tab === "settings") return true; // All logged-in users can change their own password
  return hasAnyPermission(user, TAB_PERMISSION_MAP[tab]);
}
