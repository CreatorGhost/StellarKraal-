/**
 * Database driver abstraction.
 * Switches between SQLite (dev) and PostgreSQL (staging/prod) based on DATABASE_URL.
 *
 * - SQLite: used when DATABASE_URL is unset or starts with "sqlite:"
 * - PostgreSQL: used when DATABASE_URL starts with "postgres://" or "postgresql://"
 */
import logger from '../utils/logger';
import { config } from '../config';
import { dbSlowQueriesTotal } from '../metrics';
import { withSpan } from '../utils/tracing';
import type { Pool as PgPool } from 'pg';
import type { Database as SqliteDatabase } from 'sqlite3';
import path from 'path';

/**
 * Collapse a SQL statement into a single line and strip literal values so the
 * logged statement stays parameterized (no user data leaks into logs).
 */
export function parameterizeStatement(sql: string): string {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/'(?:[^']|'')*'/g, '?')
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')
    .trim();
}

/** Log and count a query that exceeded the SLOW_QUERY_MS threshold. */
function recordSlowQuery(sql: string, durationMs: number): void {
  const threshold = config.SLOW_QUERY_MS;
  if (durationMs <= threshold) return;
  dbSlowQueriesTotal.inc();
  logger.warn('Slow database query detected', {
    durationMs: Math.round(durationMs),
    thresholdMs: threshold,
    statement: parameterizeStatement(sql),
  });
}

/** Run `fn`, timing it and recording slow queries. */
async function timedQuery<T>(sql: string, fn: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    return await fn();
  } finally {
    recordSlowQuery(sql, Date.now() - start);
  }
}

export type DbDriver = 'sqlite' | 'pg';

function resolveDriver(): DbDriver {
  const url = process.env.DATABASE_URL;
  if (url && (url.startsWith('postgres://') || url.startsWith('postgresql://'))) {
    return 'pg';
  }
  return 'sqlite';
}

export const activeDriver: DbDriver = resolveDriver();

// ── PostgreSQL connection pool ────────────────────────────────────────────────

let pgPool: PgPool | undefined;

if (activeDriver === 'pg') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require('pg') as { Pool: new (opts: Record<string, unknown>) => PgPool };
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  pgPool.on('error', (err: Error) => {
    logger.error('Unexpected error on idle PostgreSQL client', { error: err.message });
  });

  logger.info('PostgreSQL connection pool initialised', { max: 10 });
}

export { pgPool };

/**
 * Run a parameterized query against the active PostgreSQL pool.
 *
 * SQL injection prevention: all user-controlled values MUST be passed via the
 * `params` array and referenced as $1, $2, … placeholders in `sql`. Never
 * interpolate user input directly into the `sql` string — the pg driver
 * handles escaping only through its parameterized query API.
 *
 * Audit (issue #617): confirmed no string interpolation is used in any
 * call-site; `pgPool.query(sql, params)` always receives a separate params
 * array so the driver can quote values safely.
 *
 * Throws if called when the active driver is not 'pg'.
 * @param sql - Parameterized SQL string with $1, $2, … placeholders.
 * @param params - Array of values bound to the SQL placeholders.
 * @returns Array of result rows cast to type T.
 */
export async function pgQuery<T = unknown>(sql: string, params: unknown[]): Promise<T[]> {
  if (!pgPool) {
    throw new Error("pgQuery called but driver is not 'pg'");
  }
  const pool = pgPool;
  return withSpan(
    'db.query',
    { 'db.system': 'postgresql', 'db.operation': sqlOperation(sql) },
    async () => {
      const result = await timedQuery(sql, () => pool.query(sql, params));
      return result.rows as T[];
    }
  );
}

/** First SQL keyword, used as the span's db.operation attribute. */
function sqlOperation(sql: string): string {
  return (sql.trim().split(/\s+/)[0] || 'unknown').toUpperCase();
}

/**
 * Returns health information for the active database driver.
 * @returns Object with driver name, healthy flag, and optional detail message.
 */
export async function dbHealth(): Promise<{ driver: DbDriver; healthy: boolean; detail?: string }> {
  if (activeDriver === 'pg' && pgPool) {
    try {
      await pgPool.query('SELECT 1');
      return { driver: 'pg', healthy: true };
    } catch (err: any) {
      return { driver: 'pg', healthy: false, detail: err.message };
    }
  }
  // SQLite is always considered reachable (in-memory / file)
  return { driver: 'sqlite', healthy: true };
}

/** A single connection; all statements in a transaction use this same connection. */
export interface DbConnection {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

/** Resolve the SQLite file consistently with the migration runner. */
function sqliteFile(): string {
  if (process.env.DB_FILE) return process.env.DB_FILE;
  if (process.env.DATABASE_URL?.startsWith('sqlite:')) {
    return process.env.DATABASE_URL.slice('sqlite:'.length);
  }
  return path.join(__dirname, '../../dev.sqlite3');
}

/** Run parameterized queries on one connection, releasing it even on failure. */
export async function withDbConnection<T>(work: (db: DbConnection) => Promise<T>): Promise<T> {
  if (activeDriver === 'pg') {
    if (!pgPool) throw new Error('PostgreSQL pool is unavailable');
    const client = await pgPool.connect();
    try {
      return await work({
        query: async <Row>(sql: string, params: unknown[] = []): Promise<Row[]> =>
          withSpan(
            'db.query',
            { 'db.system': 'postgresql', 'db.operation': sqlOperation(sql) },
            async () => {
              const result = await timedQuery(sql, () => client.query(sql, params));
              return result.rows as Row[];
            }
          ),
      });
    } finally {
      client.release();
    }
  }

  // Use the same SQLite driver as db-migrate, loaded only for SQLite deployments.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sqlite = require('sqlite3') as typeof import('sqlite3');
  const connection = await new Promise<SqliteDatabase>((resolve, reject) => {
    const db = new sqlite.Database(sqliteFile(), (error) => {
      if (error) reject(error);
      else resolve(db);
    });
  });
  connection.configure('busyTimeout', 30_000);
  try {
    return await work({
      query: <Row>(sql: string, params: unknown[] = []): Promise<Row[]> =>
        withSpan(
          'db.query',
          { 'db.system': 'sqlite', 'db.operation': sqlOperation(sql) },
          () =>
            timedQuery(
              sql,
              () =>
                new Promise<Row[]>((resolve, reject) => {
                  connection.all(sql, params, (error: Error | null, rows: Row[]) => {
                    if (error) reject(error);
                    else resolve(rows);
                  });
                })
            )
        ),
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      connection.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

/** PostgreSQL transaction or SQLite's equivalent write lock (BEGIN IMMEDIATE). */
export async function withDbTransaction<T>(work: (db: DbConnection) => Promise<T>): Promise<T> {
  return withDbConnection(async (db) => {
    await db.query(activeDriver === 'pg' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
}
