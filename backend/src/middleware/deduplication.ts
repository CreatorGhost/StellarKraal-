import { createHash } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { createClient, type RedisClientType } from 'redis';
import logger from '../utils/logger';

export interface DedupeEntry {
  status: number;
  body: unknown;
  createdAt: number;
}

/**
 * Pluggable storage backend for the request deduplication cache.
 * Implementations must expire entries after the configured window.
 */
export interface DeduplicationStore {
  get(key: string): Promise<DedupeEntry | undefined>;
  set(key: string, entry: DedupeEntry, ttlMs: number): Promise<void>;
  clear(): Promise<void>;
}

export const DEDUPE_TTL_MS = 5_000;

/** In-memory store used for tests and as a fallback when Redis is unavailable. */
export class MemoryDeduplicationStore implements DeduplicationStore {
  private readonly cache = new Map<string, DedupeEntry>();

  async get(key: string): Promise<DedupeEntry | undefined> {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.createdAt >= DEDUPE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    return entry;
  }

  async set(key: string, entry: DedupeEntry, ttlMs: number): Promise<void> {
    this.cache.set(key, entry);
    const timer = setTimeout(() => {
      const current = this.cache.get(key);
      if (current && current.createdAt === entry.createdAt) {
        this.cache.delete(key);
      }
    }, ttlMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  async clear(): Promise<void> {
    this.cache.clear();
  }
}

/** Redis-backed store shared across processes, with native key expiry. */
export class RedisDeduplicationStore implements DeduplicationStore {
  private client: RedisClientType | null = null;
  private connectPromise: Promise<RedisClientType | null> | null = null;

  constructor(
    private readonly url: string = process.env.REDIS_URL ?? '',
    private readonly keyPrefix: string = 'dedupe:'
  ) {}

  private async getClient(): Promise<RedisClientType | null> {
    if (!this.url) return null;
    if (this.client?.isReady) return this.client;
    if (!this.connectPromise) {
      const client = createClient({ url: this.url }) as RedisClientType;
      client.on('error', (error: Error) =>
        logger.warn('dedupe_redis_error', { error: error.message })
      );
      this.connectPromise = client
        .connect()
        .then(() => {
          this.client = client;
          return client;
        })
        .catch((error: unknown) => {
          logger.warn('dedupe_redis_unavailable', {
            error: error instanceof Error ? error.message : String(error),
          });
          this.connectPromise = null;
          return null;
        });
    }
    return this.connectPromise;
  }

  async get(key: string): Promise<DedupeEntry | undefined> {
    const client = await this.getClient();
    if (!client) return undefined;
    const raw = await client.get(this.keyPrefix + key);
    if (raw === null) return undefined;
    try {
      return JSON.parse(raw) as DedupeEntry;
    } catch {
      return undefined;
    }
  }

  async set(key: string, entry: DedupeEntry, ttlMs: number): Promise<void> {
    const client = await this.getClient();
    if (!client) return;
    await client.set(this.keyPrefix + key, JSON.stringify(entry), {
      PX: Math.max(1, ttlMs),
    });
  }

  async clear(): Promise<void> {
    const client = await this.getClient();
    if (!client) return;
    const keys = await client.keys(`${this.keyPrefix}*`);
    if (keys.length > 0) await client.del(keys);
  }
}

const memoryStore = new MemoryDeduplicationStore();
let store: DeduplicationStore = memoryStore;

/** Replace the active deduplication store (e.g. Redis in production, memory in tests). */
export function setDeduplicationStore(next: DeduplicationStore): void {
  store = next;
}

export function getDeduplicationStore(): DeduplicationStore {
  return store;
}

/**
 * Select the production store: Redis when REDIS_URL is configured, otherwise
 * the in-memory store. Called at startup so tests keep the memory store.
 */
export function initDeduplicationStore(): DeduplicationStore {
  if (process.env.REDIS_URL) {
    store = new RedisDeduplicationStore(process.env.REDIS_URL);
  }
  return store;
}

function dedupeKey(publicKey: string, body: unknown): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(body ?? {}))
    .digest('hex');
  return `${publicKey}:${hash}`;
}

/**
 * Deduplicates identical concurrent POST requests within a 5-second window.
 * Keyed by authenticated wallet address + SHA-256 of the request body.
 * Returns the cached response immediately for duplicates without re-processing.
 * @param req - Express request object.
 * @param res - Express response object.
 * @param next - Next middleware callback.
 * @returns void
 */
export function deduplicationMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'POST') return next();
  const contentType = req.headers['content-type'];
  const contentTypeValue = Array.isArray(contentType) ? contentType[0] : contentType;
  if (
    typeof contentTypeValue === 'string' &&
    contentTypeValue.toLowerCase().startsWith('multipart/form-data')
  ) {
    return next();
  }

  const user = (req as any).user as { publicKey?: string } | undefined;
  if (!user?.publicKey) return next();

  const key = dedupeKey(user.publicKey, req.body);

  store
    .get(key)
    .then((cached) => {
      if (cached) {
        res.setHeader('X-Deduplicated', 'true');
        res.status(cached.status).json(cached.body);
        return;
      }

      const originalJson = res.json.bind(res);
      res.json = (body: unknown) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          void store
            .set(key, { status: res.statusCode, body, createdAt: Date.now() }, DEDUPE_TTL_MS)
            .catch((error: unknown) =>
              logger.warn('dedupe_store_set_failed', {
                error: error instanceof Error ? error.message : String(error),
              })
            );
        }
        return originalJson(body);
      };

      next();
    })
    .catch((error: unknown) => {
      logger.warn('dedupe_store_get_failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      next();
    });
}

/** Exported for testing only — clears the deduplication cache. */
export function _resetDeduplicationCache(): void {
  void store.clear();
}
