import { Request, Response, NextFunction } from 'express';
import { createHash } from 'crypto';
import { db } from '../db';
import { insertAuditEntry } from '../services/audit';

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

interface IdempotencyRow {
  id: number;
  idempotency_key: string;
  request_hash: string;
  status: number;
  body: string;
  created_at: string;
  expires_at: string;
}

export interface IdempotencyOptions {
  /** When true, requests without a non-empty Idempotency-Key are rejected with 400. */
  required?: boolean;
}

interface InFlightEntry {
  requestHash: string;
  promise: Promise<{ status: number; body: unknown } | null>;
  resolve: (value: { status: number; body: unknown } | null) => void;
}

// Tracks requests currently being processed so concurrent duplicates do not
// execute the handler twice.
const inFlight = new Map<string, InFlightEntry>();

/**
 * Build the storage key for an idempotency entry, scoped by key, route and user
 * so that the same key used on different endpoints or by different users does
 * not collide.
 * @param key - The idempotency key supplied by the client.
 * @param req - The incoming Express request.
 * @returns The scoped storage key.
 */
function scopedKey(key: string, req: Request): string {
  const route = `${req.method}:${req.baseUrl || ''}${req.route?.path ?? req.path}`;
  const userId = (req as Request & { user?: { id?: string } }).user?.id ?? 'anonymous';
  return `${key}:${route}:${userId}`;
}
=======

/**
 * Compute a stable hash of the request (method + path + body) so that
 * reuse of the same key with a different payload can be detected.
 * @param req - The incoming Express request.
 * @returns Hex-encoded SHA-256 hash of the request signature.
 */
function computeRequestHash(req: Request): string {
  const body = req.body !== undefined ? JSON.stringify(req.body) : '';
  const signature = `${req.method}:${req.originalUrl || req.path}:${body}`;
  return createHash('sha256').update(signature).digest('hex');
}

/**
 * Look up a non-expired idempotency row for the given key.
 * @param key - The idempotency key supplied by the client.
 * @returns The stored row, or undefined if absent or expired.
 */
async function findIdempotencyRow(key: string): Promise<IdempotencyRow | undefined> {
  const row = await db<IdempotencyRow>('idempotency_keys')
    .where({ idempotency_key: key })
    .where('expires_at', '>', new Date().toISOString())
    .first();
  return row;
}

/**
 * Persist a response snapshot for the given idempotency key.
 * @param key - The idempotency key supplied by the client.
 * @param requestHash - Hash of the originating request.
 * @param status - HTTP status code of the response.
 * @param body - Response body to cache.
 */
async function persistIdempotencyRow(
  key: string,
  requestHash: string,
  status: number,
  body: unknown,
): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TTL_MS);
  await db('idempotency_keys')
    .insert({
      idempotency_key: key,
      request_hash: requestHash,
      status,
      body: JSON.stringify(body),
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .onConflict('idempotency_key')
    .ignore();
}

/**
 * Delete idempotency rows whose TTL has elapsed.
 */
export async function cleanupExpiredIdempotencyKeys(): Promise<void> {
  try {
    await db('idempotency_keys')
      .where('expires_at', '<=', new Date().toISOString())
      .del();
  } catch (err) {
    // Cleanup failures should not crash the process; log and continue.
    // eslint-disable-next-line no-console
    console.error('Failed to clean up expired idempotency keys:', err);
  }
}

// Schedule periodic cleanup of expired rows. Guard against multiple timers
// being registered when the module is re-imported (e.g. in tests).
const cleanupTimer = setInterval(cleanupExpiredIdempotencyKeys, CLEANUP_INTERVAL_MS);
if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

/**
 * Send a cached response body, parsing JSON where possible.
 * @param res - The Express response.
 * @param status - HTTP status code to send.
 * @param body - Cached body (string or already-parsed value).
 */
function sendCachedResponse(res: Response, status: number, body: unknown): void {
  res.status(status);
  if (typeof body === 'string') {
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(body);
    } catch {
      parsedBody = body;
    }
    res.json(parsedBody);
    return;
  }
  res.json(body);
}

/**
 * Express middleware implementing database-backed idempotency for endpoints
 * that accept an `Idempotency-Key` header.
 *
 * - On a duplicate request within the TTL window, the original response is
 *   replayed with an `X-Idempotent-Replayed: true` header.
 * - On a miss, the response is captured and persisted with a 24h expiry.
 * - Concurrent duplicates wait for the in-flight request and receive its result
 *   instead of executing the handler twice.
 * - When the header is absent, the request proceeds unchanged but an audit
 *   entry is written flagging the missing key (unless `required` is set, in
 *   which case the request is rejected with 400).
 *
 * @param options - Middleware configuration.
 * @returns The Express middleware function.
 */
export function idempotencyMiddleware(
  options: IdempotencyOptions = {},
): (req: Request, res: Response, next: NextFunction) => void {
  const { required = false } = options;

  return function idempotencyHandler(req: Request, res: Response, next: NextFunction): void {
    const rawKey = req.header('Idempotency-Key');
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';

    if (!key) {
      // Missing key is flagged in the audit log.
      void insertAuditEntry({
        action: 'collateral.register.missing_idempotency_key',
        actor: (req as Request & { user?: { id?: string } }).user?.id ?? null,
        metadata: {
          method: req.method,
          path: req.originalUrl || req.path,
          flagged: 'missing_idempotency_key',
        },
      }).catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.error('Failed to write audit entry for missing idempotency key:', err);
      });

      if (required) {
        res.status(400).json({ error: 'Idempotency-Key header is required' });
        return;
      }
      next();
      return;
    }

    const requestHash = computeRequestHash(req);
    const storageKey = scopedKey(key, req);

    // If an identical request is already in flight, wait for its result.
    const pending = inFlight.get(storageKey);
    if (pending) {
      if (pending.requestHash !== requestHash) {
        res.status(422).json({
          error: 'Idempotency key reused with a different request payload',
        });
        return;
      }
      pending.promise
        .then((result) => {
          if (result) {
            res.setHeader('X-Idempotent-Replayed', 'true');
            sendCachedResponse(res, result.status, result.body);
          } else {
            res.status(409).json({ error: 'Request with this Idempotency-Key is still in progress' });
          }
        })
        .catch(() => {
          res.status(409).json({ error: 'Request with this Idempotency-Key is still in progress' });
        });
      return;
    }

    findIdempotencyRow(storageKey)
      .then((existing) => {
        if (existing) {
          if (existing.request_hash !== requestHash) {
            res.status(422).json({
              error: 'Idempotency key reused with a different request payload',
            });
            return;
          }
          res.setHeader('X-Idempotent-Replayed', 'true');
          sendCachedResponse(res, existing.status, existing.body);
          return;
        }

        // Register this request as in-flight before invoking the handler.
        let resolveInFlight: (value: { status: number; body: unknown } | null) => void = () => {};
        const inFlightPromise = new Promise<{ status: number; body: unknown } | null>((resolve) => {
          resolveInFlight = resolve;
        });
        inFlight.set(storageKey, {
          requestHash,
          promise: inFlightPromise,
          resolve: resolveInFlight,
        });

        const releaseInFlight = (value: { status: number; body: unknown } | null): void => {
          const entry = inFlight.get(storageKey);
          if (entry && entry.promise === inFlightPromise) {
            inFlight.delete(storageKey);
          }
          resolveInFlight(value);
        };

        // Wrap res.json to capture and persist the outgoing response.
        const originalJson = res.json.bind(res);
        let persisted = false;

        res.json = function patchedJson(body: unknown): Response {
          if (!persisted) {
            persisted = true;
            const status = res.statusCode;
            // Only persist successful (2xx) responses; failures should be retryable.
            if (status >= 200 && status < 300) {
              void persistIdempotencyRow(storageKey, requestHash, status, body)
                .then(() => releaseInFlight({ status, body }))
                .catch((err: unknown) => {
                  // eslint-disable-next-line no-console
                  console.error('Failed to persist idempotency response:', err);
                  releaseInFlight({ status, body });
                });
            } else {
              releaseInFlight(null);
            }
          }
          return originalJson(body);
        };

        // Ensure the in-flight entry is released if the handler ends without res.json.
        res.on('finish', () => {
          if (!persisted) {
            persisted = true;
            releaseInFlight(null);
          }
        });

        next();
      })
      .catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.error('Idempotency lookup failed:', err);
        res.status(500).json({ error: 'Idempotency check failed' });
      });
  };
}

export default idempotencyMiddleware;