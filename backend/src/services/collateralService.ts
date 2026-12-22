/**
 * Collateral business logic — decoupled from HTTP layer for v1/v2 reuse.
 */
import { Address, nativeToScVal } from '@stellar/stellar-sdk';
import { z } from 'zod';
import { stellarPublicKeySchema } from '../validators/stellar';
import { getCollateral } from '../db/store';
import { buildContractTx } from './contractTx';

/**
 * Zod schema that validates a single collateral registration payload.
 * Enforces that `owner` is a valid Stellar public key, `animal_type` is a
 * non-empty string, and `count` / `appraised_value` are positive integers.
 */
export const registerCollateralSchema = z.object({
  owner: stellarPublicKeySchema,
  animal_type: z.string().min(1),
  count: z.number().int().positive(),
  appraised_value: z.number().int().positive(),
});

/** Inferred TypeScript type for a validated single collateral registration payload. */
export type RegisterCollateralInput = z.infer<typeof registerCollateralSchema>;

/**
 * Zod schema that validates a batch collateral registration payload.
 * Enforces that `items` contains between 1 and 50 valid
 * {@link registerCollateralSchema} entries.
 */
export const batchRegisterCollateralSchema = z.object({
  items: z
    .array(registerCollateralSchema)
    .min(1, 'items must contain at least one entry')
    .max(50, 'items must not exceed 50 entries per batch'),
});

/** Inferred TypeScript type for a validated batch collateral registration payload. */
export type BatchRegisterCollateralInput = z.infer<typeof batchRegisterCollateralSchema>;

/**
 * Zod schema that validates a partial collateral update payload.
 * Only `weight`, `healthStatus`, and `notes` are patchable. At least one of
 * these fields must be present.
 */
export const patchCollateralSchema = z
  .object({
    weight: z.number().positive().optional(),
    healthStatus: z.string().min(1).optional(),
    notes: z.string().optional(),
  })
  .refine(
    (data) =>
      data.weight !== undefined ||
      data.healthStatus !== undefined ||
      data.notes !== undefined,
    { message: 'at least one patchable field (weight, healthStatus, notes) is required' }
  );

/** Inferred TypeScript type for a validated partial collateral update payload. */
export type PatchCollateralInput = z.infer<typeof patchCollateralSchema>;

/**
 * Builds a `register_livestock` Soroban contract transaction for a single animal
 * registration.
 *
 * @param input - Validated collateral registration payload (see
 *   {@link registerCollateralSchema}).
 * @returns Unsigned XDR transaction envelope ready for client-side signing.
 * @throws If the RPC simulation or transaction preparation fails.
 */
export async function registerCollateral(input: RegisterCollateralInput): Promise<{ xdr: string }> {
  const { owner, animal_type, count, appraised_value } = input;
  const xdrTx = await buildContractTx(owner, 'register_livestock', [
    new Address(owner).toScVal(),
    nativeToScVal(animal_type, { type: 'symbol' }),
    nativeToScVal(count, { type: 'u32' }),
    nativeToScVal(BigInt(appraised_value), { type: 'i128' }),
  ]);
  return { xdr: xdrTx };
}

/**
 * Builds `register_livestock` transactions for multiple collateral items in one
 * call, using {@link registerCollateral} for each item and resolving all
 * promises concurrently.
 *
 * @param input - Validated batch payload containing 1–50 registration items
 *   (see {@link batchRegisterCollateralSchema}).
 * @returns An object whose `results` array contains one `{ xdr }` entry per
 *   input item, in the same order as the input.
 * @throws If any individual RPC simulation or transaction preparation fails.
 */
export async function batchRegisterCollateral(
  input: BatchRegisterCollateralInput
): Promise<{ results: Array<{ xdr: string }> }> {
  const results = await Promise.all(input.items.map((item) => registerCollateral(item)));
  return { results };
}

/**
 * Fetches a collateral record from the local off-chain database by its ID.
 *
 * @param id - Collateral record identifier (stringified integer primary key).
 * @returns The collateral record object, or `undefined` if no record with that
 *   ID exists.
 */
export function getCollateralById(id: string) {
  return getCollateral(id);
}

/**
 * Applies a partial update to a collateral record.
 *
 * Only the owner of the collateral or an admin may patch it. When `weight` or
 * `healthStatus` changes, a new appraisal is queued (value-affecting fields).
 *
 * @param id - Collateral record identifier.
 * @param patch - Validated partial update payload (see {@link patchCollateralSchema}).
 * @param actor - The requesting principal: `{ address, isAdmin }`.
 * @returns The updated collateral record and whether an appraisal was queued.
 * @throws `CollateralNotFoundError` if no record exists.
 * @throws `CollateralForbiddenError` if the actor is neither owner nor admin.
 */
export async function patchCollateral(
  id: string,
  patch: PatchCollateralInput,
  actor: { address: string; isAdmin: boolean }
): Promise<{ collateral: Record<string, unknown>; appraisalQueued: boolean }> {
  const existing = getCollateral(id);
  if (!existing) {
    throw new CollateralNotFoundError(id);
  }

  const owner = (existing as Record<string, unknown>).owner;
  if (!actor.isAdmin && owner !== actor.address) {
    throw new CollateralForbiddenError(id);
  }

  const record = existing as Record<string, unknown>;
  let appraisalQueued = false;

  if (patch.weight !== undefined && patch.weight !== record.weight) {
    record.weight = patch.weight;
    appraisalQueued = true;
  }
  if (patch.healthStatus !== undefined && patch.healthStatus !== record.healthStatus) {
    record.healthStatus = patch.healthStatus;
    appraisalQueued = true;
  }
  if (patch.notes !== undefined) {
    record.notes = patch.notes;
  }

  if (appraisalQueued) {
    record.appraisalStatus = 'queued';
  }

  return { collateral: record, appraisalQueued };
}

/** Default TTL for cached appraisals (1 hour). */
export const DEFAULT_TTL_MS = 60 * 60 * 1000;

/** Default maximum number of cached appraisals. */
export const DEFAULT_MAX_ENTRIES = 1000;

/**
 * Bounded in-memory LRU cache with per-entry TTL, used to memoize expensive
 * off-chain collateral appraisals by collateral ID.
 */
export class LruAppraisalCache<T = unknown> {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly store = new Map<string, { value: T; expiresAt: number }>();

  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    now = () => Date.now(),
  }: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new Error('maxEntries must be a positive integer');
    }
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error('ttlMs must be a positive number');
    }
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): T {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    return value;
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

/** Minimal repository contract required by {@link CollateralService}. */
export interface CollateralRepository<T = Record<string, unknown>> {
  findById(id: string): Promise<T | null | undefined>;
  update(id: string, updates: Partial<T>): Promise<T>;
}

/**
 * Collateral service with an in-memory LRU appraisal cache (TTL 1 hour).
 *
 * Appraisals are expensive to compute off-chain, so results are cached by
 * collateral ID. The cache is bounded, evicts the least-recently-used entry
 * when full, expires entries after a TTL, and is invalidated whenever the
 * underlying collateral is updated.
 */
export class CollateralService<T = Record<string, unknown>> {
  private readonly repository: CollateralRepository<T>;
  private readonly appraise: (collateral: T) => Promise<unknown> | unknown;
  readonly cache: LruAppraisalCache<unknown>;

  constructor({
    repository,
    appraise,
    cacheOptions = {},
  }: {
    repository: CollateralRepository<T>;
    appraise: (collateral: T) => Promise<unknown> | unknown;
    cacheOptions?: { ttlMs?: number; maxEntries?: number; now?: () => number };
  }) {
    if (!repository) throw new Error('repository is required');
    if (typeof appraise !== 'function') throw new Error('appraise function is required');
    this.repository = repository;
    this.appraise = appraise;
    this.cache = new LruAppraisalCache<unknown>(cacheOptions);
  }

  /**
   * Return the appraisal for a collateral, using the cache when possible.
   * A cache hit avoids recomputation; a miss triggers a fresh appraisal.
   */
  async getAppraisal(collateralId: string): Promise<unknown> {
    const cached = this.cache.get(collateralId);
    if (cached !== undefined) {
      return cached;
    }

    const collateral = await this.repository.findById(collateralId);
    if (!collateral) {
      throw new Error(`Collateral not found: ${collateralId}`);
    }

    const appraisal = await this.appraise(collateral);
    this.cache.set(collateralId, appraisal);
    return appraisal;
  }

  /**
   * Update a collateral and invalidate its cached appraisal so the next read
   * recomputes against the new state.
   */
  async updateCollateral(collateralId: string, updates: Partial<T>): Promise<T> {
    const updated = await this.repository.update(collateralId, updates);
    this.cache.delete(collateralId);
    return updated;
  }

  invalidate(collateralId: string): boolean {
    return this.cache.delete(collateralId);
  }
}

/** Error thrown when a collateral record cannot be found. */
export class CollateralNotFoundError extends Error {
  constructor(id: string) {
    super(`collateral ${id} not found`);
    this.name = 'CollateralNotFoundError';
  }
}

/** Error thrown when an actor is not permitted to modify a collateral record. */
export class CollateralForbiddenError extends Error {
  constructor(id: string) {
    super(`not authorized to modify collateral ${id}`);
    this.name = 'CollateralForbiddenError';
  }
}
