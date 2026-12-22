/**
 * Integration tests for JWT refresh token rotation (closes #1347).
 *
 * Tests the full HTTP round-trip through POST /auth/refresh, covering:
 *   - Successful rotation: old token consumed, new token issued
 *   - Reuse detection: replayed old token is rejected with 401
 *   - Expiry: expired tokens are rejected with 401
 *   - Missing token: 400 when no token supplied
 *   - Cookie-based delivery: refresh token accepted via httpOnly cookie
 *   - Concurrent rotation: exactly one of two simultaneous requests succeeds
 */
import request from 'supertest';
import express, { Express } from 'express';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { withDbConnection } from './db/database';
import { authRouter } from './middleware/auth';
import { hashRefreshToken } from './utils/tokenBlocklist';
import { insertRefreshToken } from './db/refreshTokens';

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock('./utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('./config', () => ({
  config: {
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-min-32-chars-padding!!',
    JWT_KEYS: undefined,
    ACCESS_TTL_MS: '900000',
    REFRESH_TTL_MS: '604800000',
    ADMIN_API_KEY: 'test-admin-key',
  },
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  return app;
}

/** Issue a raw refresh token and store its hash in the database. */
async function seedRefreshToken(
  rawToken: string,
  publicKey: string,
  expiresAt: number
): Promise<void> {
  await insertRefreshToken(hashRefreshToken(rawToken), publicKey, expiresAt);
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('POST /auth/refresh — JWT refresh token rotation (#1347)', () => {
  const TTL = 7 * 24 * 60 * 60 * 1000; // 7 days in ms
  const WALLET = 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR';
  let app: Express;
  let dbDir: string;
  const originalDbFile = process.env.DB_FILE;

  beforeEach(async () => {
    // Point every test at a fresh SQLite file
    dbDir = mkdtempSync(path.join(tmpdir(), 'stellarkraal-auth-refresh-'));
    process.env.DB_FILE = path.join(dbDir, 'tokens.sqlite3');

    const schema = readFileSync(
      path.join(__dirname, '../migrations/sqls/20261016000000-add-refresh-tokens-up.sql'),
      'utf8'
    );
    await withDbConnection(async (db) => {
      for (const stmt of schema.split(';').filter((s) => s.trim())) {
        await db.query(stmt);
      }
    });

    app = createApp();
  });

  afterEach(() => {
    if (originalDbFile === undefined) delete process.env.DB_FILE;
    else process.env.DB_FILE = originalDbFile;
    rmSync(dbDir, { recursive: true, force: true });
  });

  // ── Happy path ───────────────────────────────────────────────────────────────

  it('rotates a valid refresh token and returns a new access token and refresh token', async () => {
    const rawToken = 'valid-raw-token-hex-0000000000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    const res = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rawToken });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('accessToken');
    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.accessToken.split('.').length).toBe(3); // JWT structure
    expect(res.body).toHaveProperty('refreshToken');
    expect(typeof res.body.refreshToken).toBe('string');
    expect(res.body).toHaveProperty('expiresIn');
    expect(typeof res.body.expiresIn).toBe('number');
  });

  it('issues a different refresh token on each rotation (token is rotated, not reissued)', async () => {
    const rawToken = 'token-rotation-check-0000000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    const res = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rawToken });

    expect(res.status).toBe(200);
    expect(res.body.refreshToken).not.toBe(rawToken);
  });

  // ── Reuse detection ──────────────────────────────────────────────────────────

  it('rejects a replayed (already-rotated) refresh token with 401', async () => {
    const rawToken = 'one-time-use-token-0000000000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    // First use — should succeed
    const first = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rawToken });
    expect(first.status).toBe(200);

    // Replay — should fail
    const second = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rawToken });
    expect(second.status).toBe(401);
    expect(second.body).toHaveProperty('error');
  });

  it('returns INVALID_TOKEN error code on reuse attempt', async () => {
    const rawToken = 'reuse-error-code-token-00000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    await request(app).post('/auth/refresh').send({ refreshToken: rawToken });
    const res = await request(app).post('/auth/refresh').send({ refreshToken: rawToken });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('INVALID_TOKEN');
  });

  // ── Expiry ───────────────────────────────────────────────────────────────────

  it('rejects an expired refresh token with 401', async () => {
    const rawToken = 'expired-token-00000000000000000000000000000000000000000000000';
    // Store with expiry in the past
    await seedRefreshToken(rawToken, WALLET, Date.now() - 1);

    const res = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: rawToken });

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
  });

  // ── Missing / malformed token ─────────────────────────────────────────────────

  it('returns 400 when no refresh token is supplied', async () => {
    const res = await request(app).post('/auth/refresh').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('MISSING_TOKEN');
  });

  it('returns 400 for a whitespace-only token string', async () => {
    const res = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: '   ' });
    expect(res.status).toBe(400);
  });

  it('returns 401 for an unknown (never-issued) token', async () => {
    const res = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: 'completely-unknown-token-that-was-never-seeded-00000000' });
    expect(res.status).toBe(401);
  });

  // ── Cookie-based delivery ────────────────────────────────────────────────────

  it('accepts the refresh token from the httpOnly cookie', async () => {
    const rawToken = 'cookie-based-token-000000000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    const res = await request(app)
      .post('/auth/refresh')
      .set('Cookie', `refreshToken=${rawToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('accessToken');
  });

  it('prefers body token over cookie when both are present', async () => {
    const bodyToken = 'body-token-00000000000000000000000000000000000000000000000';
    const cookieToken = 'cookie-token-0000000000000000000000000000000000000000000';
    await seedRefreshToken(bodyToken, WALLET, Date.now() + TTL);
    // cookieToken is not seeded — if it were used, the request would fail

    const res = await request(app)
      .post('/auth/refresh')
      .set('Cookie', `refreshToken=${cookieToken}`)
      .send({ refreshToken: bodyToken });

    // Body token is valid and is used
    expect(res.status).toBe(200);
  });

  // ── Concurrent rotation ──────────────────────────────────────────────────────

  it('allows exactly one concurrent consumer of a refresh token', async () => {
    const rawToken = 'concurrent-token-0000000000000000000000000000000000000000000';
    await seedRefreshToken(rawToken, WALLET, Date.now() + TTL);

    const [res1, res2] = await Promise.all([
      request(app).post('/auth/refresh').send({ refreshToken: rawToken }),
      request(app).post('/auth/refresh').send({ refreshToken: rawToken }),
    ]);

    const statuses = [res1.status, res2.status];
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 401)).toHaveLength(1);
  });

  // ── Rotated token chain ───────────────────────────────────────────────────────

  it('supports a full rotation chain: each new token can be used for the next rotation', async () => {
    const firstToken = 'chain-token-step1-000000000000000000000000000000000000000';
    await seedRefreshToken(firstToken, WALLET, Date.now() + TTL);

    // Step 1 → 2
    const step1 = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: firstToken });
    expect(step1.status).toBe(200);
    const secondToken: string = step1.body.refreshToken;

    // Step 2 → 3
    const step2 = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: secondToken });
    expect(step2.status).toBe(200);
    expect(step2.body.refreshToken).not.toBe(secondToken);

    // Old first token is now invalid
    const replay = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: firstToken });
    expect(replay.status).toBe(401);
  });
});
