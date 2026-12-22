/**
 * Collateral appraisal service with in-memory LRU caching.
 *
 * Appraisals are expensive to compute off-chain, so results are cached by
 * collateral ID. The cache is bounded (configurable max entries), evicts the
 * least-recently-used entry when full, and expires entries after a TTL
 * (default 1 hour). Entries are invalidated whenever the collateral is updated.
 */

export const DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_MAX_ENTRIES = 500;

export interface AppraisalCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface AppraisalCacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class AppraisalCache<T = unknown> {
  readonly ttlMs: number;
  readonly maxEntries: number;
  private readonly now: () => number;
  // Map preserves insertion order; we re-insert on access to track LRU.
  private readonly store = new Map<string, AppraisalCacheEntry<T>>();

  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    now = () => Date.now(),
  }: AppraisalCacheOptions = {}) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
  }

  get(collateralId: string): T | undefined {
    const entry = this.store.get(collateralId);
    if (!entry) return undefined;

    if (this.now() >= entry.expiresAt) {
      this.store.delete(collateralId);
      return undefined;
    }

    // Refresh recency.
    this.store.delete(collateralId);
    this.store.set(collateralId, entry);
    return entry.value;
  }

  set(collateralId: string, value: T): void {
    if (this.store.has(collateralId)) {
      this.store.delete(collateralId);
    }

    this.store.set(collateralId, {
      value,
      expiresAt: this.now() + this.ttlMs,
    });

    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  invalidate(collateralId: string): void {
    this.store.delete(collateralId);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

export type ComputeAppraisal<T, C = unknown> = (
  collateralId: string,
  collateral: C
) => T | Promise<T>;

export interface AppraisalServiceOptions<T, C = unknown> {
  computeAppraisal: ComputeAppraisal<T, C>;
  cacheOptions?: AppraisalCacheOptions;
}

export class AppraisalService<T = unknown, C = unknown> {
  private readonly computeAppraisal: ComputeAppraisal<T, C>;
  readonly cache: AppraisalCache<T>;

  constructor({ computeAppraisal, cacheOptions = {} }: AppraisalServiceOptions<T, C>) {
    if (typeof computeAppraisal !== 'function') {
      throw new TypeError('computeAppraisal must be a function');
    }
    this.computeAppraisal = computeAppraisal;
    this.cache = new AppraisalCache<T>(cacheOptions);
  }

  /**
   * Return the appraisal for a collateral, using the cache when possible.
   * A cache hit avoids recomputation; a miss triggers a fresh appraisal.
   */
  async getAppraisal(collateralId: string, collateral: C): Promise<T> {
    const cached = this.cache.get(collateralId);
    if (cached !== undefined) {
      return cached;
    }

    const appraisal = await this.computeAppraisal(collateralId, collateral);
    this.cache.set(collateralId, appraisal);
    return appraisal;
  }

  /**
   * Invalidate the cached appraisal for a collateral. Call this whenever the
   * collateral is updated so stale appraisals are not served.
   */
  invalidate(collateralId: string): void {
    this.cache.invalidate(collateralId);
  }
}
