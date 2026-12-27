/**
 * Lightweight in-memory Stale-While-Revalidate cache for Village Shop pages.
 * Allows switching between Shop tabs (POS, Products, Members, Sales, Coupons, Studio, Dividends)
 * with 0ms instant render while fresh data revalidates silently in the background.
 */

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

const store = new Map<string, CacheEntry<unknown>>();

export function getShopCache<T>(key: string): T | null {
  const entry = store.get(key);
  return entry ? (entry.data as T) : null;
}

export function setShopCache<T>(key: string, data: T): T {
  store.set(key, { data, updatedAt: Date.now() });
  return data;
}

export function invalidateShopCache(prefixes?: string[]): void {
  if (!prefixes || prefixes.length === 0) {
    store.clear();
    return;
  }
  for (const key of Array.from(store.keys())) {
    if (prefixes.some((p) => key.startsWith(p))) {
      store.delete(key);
    }
  }
}
