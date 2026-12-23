import { h2h } from './h2h.js';
const CACHE_MS = 60_000;
const cache = new Map();
export async function getCatalog(type = '') {
  const key = type || 'all';
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.data;
  const result = await h2h.pricelist(type || undefined);
  const rows = Array.isArray(result.data) ? result.data : [];
  cache.set(key, { at: Date.now(), data: rows });
  return rows;
}
export function storePrice(providerPrice) { return Math.max(0, Number(providerPrice || 0)) + Math.max(0, Number(process.env.STORE_MARGIN || 0)); }
