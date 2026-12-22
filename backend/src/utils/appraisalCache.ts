import logger from "./logger";
import { LRUCache } from "./lruCache";
import { cacheHits, cacheMisses, cacheEvictions } from "../metrics";

export interface CacheEntry {
  value: number;
  cachedAt: number;
  stale: boolean;
}

const DEFAULT_MAX_ENTRIES = 1000;

const cache = new LRUCache<string, CacheEntry>(DEFAULT_MAX_ENTRIES, (key) => {
  cacheEvictions.inc({ cache: "appraisal" });
  logger.debug("appraisal_cache_evicted", { collateralId: key });
});
let ttlMs = 5 * 60 * 1000; // default 5 minutes

/**
 * Override the default cache TTL (5 minutes).
 * @param ms - New TTL in milliseconds.
 * @example configureCacheTTL(60_000); // 1 minute
 */
export function configureCacheTTL(ms: number): void {
  ttlMs = ms;
}

/**
 * Override the maximum number of entries retained in the cache.
 * @param maxEntries - Maximum number of cached appraisals.
 */
export function configureCacheMaxEntries(maxEntries: number): void {
  cache.setMaxEntries(maxEntries);
}
=======

/**
 * Retrieve a cached appraisal value for a collateral ID.
 * Marks the entry as stale if it has exceeded the TTL but does not evict it.
 * @param collateralId - The collateral record ID.
 * @returns The {@link CacheEntry} (possibly stale), or `null` on cache miss.
 */
export function getAppraisal(collateralId: string): CacheEntry | null {
  const entry = cache.get(collateralId);
  if (!entry) {
    cacheMisses.inc({ cache: "appraisal" });
    logger.debug("appraisal_cache_miss", { collateralId });
    return null;
  }
  const age = Date.now() - entry.cachedAt;
  if (age > ttlMs) {
    // Return a copy with stale: true — do not mutate the stored entry
    cacheMisses.inc({ cache: "appraisal" });
    logger.debug("appraisal_cache_stale", { collateralId, ageMs: age });
    return { ...entry, stale: true };
  }
  cacheHits.inc({ cache: "appraisal" });
  logger.debug("appraisal_cache_hit", { collateralId, ageMs: age });
  return { ...entry, stale: false };
}

/**
 * Store or update an appraisal value in the cache.
 * @param collateralId - The collateral record ID.
 * @param value - Oracle-appraised value to cache.
 * @returns void
 */
export function setAppraisal(collateralId: string, value: number): void {
  cache.set(collateralId, { value, cachedAt: Date.now(), stale: false });
}

/**
 * Invalidate a single collateral's cached appraisal.
 * Call when an oracle price update is detected for a specific asset.
 * @param collateralId - The collateral record ID to invalidate.
 * @returns void
 */
export function invalidateAppraisal(collateralId: string): void {
  const deleted = cache.delete(collateralId);
  if (deleted) {
    logger.info("appraisal_cache_invalidated", { collateralId });
  }
}

/**
 * Invalidate all cached appraisals.
 * Call on a global oracle price update event.
 * @returns void
 */
export function invalidateAll(): void {
  const size = cache.size;
  cache.clear();
  logger.info("appraisal_cache_invalidated_all", { count: size });
}

/**
 * Exposed for testing only.
 * @returns The current number of entries in the cache.
 */
export function _cacheSize(): number {
  return cache.size;
}
