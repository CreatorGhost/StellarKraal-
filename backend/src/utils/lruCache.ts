/**
 * Minimal in-memory LRU cache with per-entry TTL support.
 *
 * Entries are evicted when:
 *  - the cache exceeds `maxEntries` (least-recently-used first), or
 *  - the entry's TTL has elapsed (checked lazily on access).
 *
 * A `now` function can be injected so TTL behaviour is testable with a
 * mocked clock.
 */
export interface LRUCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

export class LRUCache<K = string, V = unknown> {
  readonly maxEntries: number;
  readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<K, CacheEntry<V>>();

  constructor({ maxEntries = 500, ttlMs = 60 * 60 * 1000, now = Date.now }: LRUCacheOptions = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new Error('maxEntries must be a positive integer');
    }
    if (typeof ttlMs !== 'number' || ttlMs <= 0) {
      throw new Error('ttlMs must be a positive number');
    }
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  /**
   * Retrieve a value if present and not expired.
   * Refreshes recency on hit. Expired entries are removed.
   */
  get(key: K): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;

    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }

    // Refresh recency: delete + re-insert moves key to the end.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  /**
   * Store a value with the cache's default TTL.
   */
  set(key: K, value: V, ttlMs: number = this.ttlMs): this {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, { value, expiresAt: this.now() + ttlMs });
    this.evictIfNeeded();
    return this;
  }

  has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }

  private evictIfNeeded(): void {
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }
}
