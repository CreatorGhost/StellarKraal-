/**
 * Integration tests for cursor-based pagination on GET /api/v1/collateral.
 * Closes #1350.
 */
import request from 'supertest';
import express, { Express } from 'express';
import { v1Router } from './routes/v1';
import { insertCollateral } from './db/store';

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock('./utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
  createRequestLogger: jest.fn(() => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

jest.mock('./middleware/rateLimit', () => {
  const noop = (_req: any, _res: any, next: any) => next();
  return { globalLimiter: noop, authLimiter: noop, writeLimiter: noop, readLimiter: noop };
});

jest.mock('./utils/connectionPool', () => ({
  pool: {
    run: jest.fn().mockImplementation((fn: any) =>
      fn({ getHealth: jest.fn().mockResolvedValue({ status: 'healthy' }) })
    ),
    stats: jest.fn().mockReturnValue({ size: 2, available: 2, inUse: 0, min: 2, max: 10 }),
  },
  PoolExhaustedError: class PoolExhaustedError extends Error {},
}));

jest.mock('./utils/rpcClient', () => ({
  __esModule: true,
  default: {
    getHealth: jest.fn().mockResolvedValue({ status: 'healthy' }),
  },
}));

jest.mock('./middleware/idempotency', () => ({
  idempotencyMiddleware: (_req: any, _res: any, next: any) => next(),
}));

// idempotency.ts imports '../db' which doesn't exist on disk; stub it so the
// module graph resolves without an actual database connection.
jest.mock('../db', () => ({ db: { query: jest.fn() } }), { virtual: true });

jest.mock('@stellar/stellar-sdk', () => ({
  StrKey: {
    isValidEd25519PublicKey: (key: string) =>
      typeof key === 'string' && key.length === 56 && key.startsWith('G'),
  },
  Networks: { TESTNET: 'Test SDF Network ; September 2015' },
  BASE_FEE: '100',
  Contract: jest.fn(),
  TransactionBuilder: jest.fn(),
  Address: jest.fn(),
  nativeToScVal: jest.fn(),
  xdr: { ScVal: { scvVec: jest.fn(), scvVoid: jest.fn() } },
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const OWNER = 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', v1Router);
  return app;
}

/** Seed a collateral record with a specific createdAt so sort order is deterministic. */
function seedCollateralAt(id: string, createdAt: string, ownerId = OWNER) {
  const record = insertCollateral({
    id,
    owner: ownerId,
    animal_type: 'cattle',
    count: 2,
    appraised_value: 500_000,
  });
  Object.assign(record, { createdAt });
  return record;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GET /api/v1/collateral — cursor-based pagination (#1350)', () => {
  let app: Express;

  beforeEach(() => {
    app = createApp();

    // Seed 5 collateral records with descending timestamps
    const base = new Date('2026-10-01T00:00:00.000Z').getTime();
    for (let i = 1; i <= 5; i++) {
      const ts = new Date(base + (5 - i) * 1_000).toISOString(); // col-1 is newest
      seedCollateralAt(`cc-col-${i}`, ts);
    }
  });

  // ── Response shape ───────────────────────────────────────────────────────────

  it('returns cursor mode fields when cursor= param is provided', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=2');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('paginationMode', 'cursor');
    expect(res.body).toHaveProperty('data');
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body).toHaveProperty('nextCursor');
    expect(res.body).toHaveProperty('hasMore');
    expect(res.body).toHaveProperty('totalCount');
    expect(typeof res.body.totalCount).toBe('number');
  });

  it('returns offset mode fields when no cursor param is present', async () => {
    const res = await request(app).get('/api/v1/collateral?page=1&limit=2');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('paginationMode', 'offset');
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('page', 1);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.hasMore).toBe(false);
  });

  // ── Page size defaults ───────────────────────────────────────────────────────

  it('defaults limit to 20 in cursor mode', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=');
    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(20);
  });

  it('respects limit param (max 100) in cursor mode', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeLessThanOrEqual(2);
    expect(res.body.limit).toBe(2);
  });

  it('returns 400 for limit > 100', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=101');
    expect(res.status).toBe(400);
  });

  it('returns 400 for limit=0', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=0');
    expect(res.status).toBe(400);
  });

  // ── Forward pagination ───────────────────────────────────────────────────────

  it('paginates forward through all records without duplicates', async () => {
    const seenIds: string[] = [];
    let cursor: string | undefined = '';
    let iterations = 0;

    while (iterations < 10) {
      const url = `/api/v1/collateral?cursor=${encodeURIComponent(cursor ?? '')}&limit=2`;
      const res = await request(app).get(url);

      expect(res.status).toBe(200);
      const ids: string[] = res.body.data.map((c: any) => c.id);
      seenIds.push(...ids);

      if (!res.body.hasMore || !res.body.nextCursor) break;
      cursor = res.body.nextCursor;
      iterations++;
    }

    const seededIds = seenIds.filter((id) => id.startsWith('cc-col-'));
    expect(seededIds.length).toBe(5);
    expect(new Set(seededIds).size).toBe(5); // no duplicates
  });

  it('last page has hasMore=false and nextCursor=null', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=100');

    expect(res.status).toBe(200);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.nextCursor).toBeNull();
  });

  it('nextCursor is non-null when hasMore is true', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=2');

    expect(res.status).toBe(200);
    expect(res.body.hasMore).toBe(true);
    expect(res.body.nextCursor).not.toBeNull();
  });

  // ── Invalid / garbage cursor ─────────────────────────────────────────────────

  it('treats a garbage cursor as first page (graceful degradation)', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=!!!notbase64!!!&limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('paginationMode', 'cursor');
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  // ── Offset mode (backward compat) ────────────────────────────────────────────

  it('offset mode returns total and page', async () => {
    const res = await request(app).get('/api/v1/collateral?page=1&limit=2');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('page', 1);
  });

  it('returns 400 for page=0 in offset mode', async () => {
    const res = await request(app).get('/api/v1/collateral?page=0');
    expect(res.status).toBe(400);
  });

  // ── totalCount ───────────────────────────────────────────────────────────────

  it('totalCount reflects total matching records regardless of page size', async () => {
    // We seeded at least 5 records; limit=2 should still report all 5
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=2');

    expect(res.status).toBe(200);
    expect(res.body.totalCount).toBeGreaterThanOrEqual(5);
  });

  // ── api_version header ───────────────────────────────────────────────────────

  it('response includes api_version: v1', async () => {
    const res = await request(app).get('/api/v1/collateral?cursor=&limit=5');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('api_version', 'v1');
  });
});
