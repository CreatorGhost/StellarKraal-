/**
 * Data retention background job.
 *
 * Nightly job that deletes (or archives) expired rows from audit and log
 * tables. The retention period is configurable per table via
 * `DATA_RETENTION_DAYS` (comma-separated `table:days` pairs), e.g.
 * `DATA_RETENTION_DAYS=audit_log:365,loan_pause_log:180`.
 *
 * Tables without an explicit entry fall back to `DATA_RETENTION_DEFAULT_DAYS`
 * (default 365). A value of `0` disables purging for that table.
 */
import cron, { ScheduledTask } from 'node-cron';
import { withDbConnection } from '../db/database';
import logger from '../utils/logger';
import { dataRetentionRowsPurgedTotal } from '../metrics';

/** Tables eligible for retention purging, with their timestamp column. */
export const RETENTION_TABLES: Record<string, string> = {
  audit_log: 'timestamp',
  audit_entries: 'timestamp',
  loan_pause_log: 'timestamp',
  webhook_deliveries: 'created_at',
  idempotency_keys: 'created_at',
  refresh_tokens: 'created_at',
};

const DEFAULT_RETENTION_DAYS = 365;

/**
 * Parse the per-table retention configuration from `DATA_RETENTION_DAYS`.
 * Format: `table:days,table:days`. Invalid entries are ignored.
 */
export function parseRetentionConfig(
  raw: string | undefined = process.env.DATA_RETENTION_DAYS,
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!raw) return result;
  for (const part of raw.split(',')) {
    const [table, daysRaw] = part.split(':').map((s) => s.trim());
    if (!table || !daysRaw) continue;
    const days = parseInt(daysRaw, 10);
    if (!Number.isFinite(days) || days < 0) continue;
    result[table] = days;
  }
  return result;
}

/**
 * Resolve the retention period (in days) for a table.
 * Returns 0 when purging is disabled for that table.
 */
export function retentionDaysFor(
  table: string,
  config: Record<string, number> = parseRetentionConfig(),
): number {
  if (table in config) return config[table];
  const fallback = parseInt(process.env.DATA_RETENTION_DEFAULT_DAYS ?? '', 10);
  return Number.isFinite(fallback) && fallback >= 0 ? fallback : DEFAULT_RETENTION_DAYS;
}

export interface RetentionResult {
  table: string;
  retentionDays: number;
  rowsPurged: number;
}

/**
 * Purge expired rows from a single table.
 * Uses a parameterized DELETE so the cutoff is bound safely.
 */
export async function purgeTable(
  table: string,
  retentionDays: number,
  now: Date = new Date(),
): Promise<number> {
  const column = RETENTION_TABLES[table];
  if (!column) {
    logger.warn('dataRetentionJob: unknown table, skipping', { table });
    return 0;
  }
  if (retentionDays <= 0) return 0;

  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

  const rows = await withDbConnection(async (db) => {
    // Table/column names come from the fixed RETENTION_TABLES allowlist above,
    // never from user input; the cutoff is bound as a parameter.
    const sql = `DELETE FROM ${table} WHERE ${column} < ? RETURNING 1`;
    try {
      return await db.query<{ '1': number }>(sql, [cutoff]);
    } catch {
      // SQLite builds without RETURNING support: fall back to a plain DELETE.
      await db.query(`DELETE FROM ${table} WHERE ${column} < ?`, [cutoff]);
      return [];
    }
  });

  return rows.length;
}

/**
 * Core job logic. Iterates over all configured retention tables and purges
 * expired rows, recording a metric per table.
 */
export async function runDataRetentionJob(
  now: Date = new Date(),
): Promise<RetentionResult[]> {
  const config = parseRetentionConfig();
  const results: RetentionResult[] = [];

  for (const table of Object.keys(RETENTION_TABLES)) {
    const retentionDays = retentionDaysFor(table, config);
    if (retentionDays <= 0) continue;
    try {
      const rowsPurged = await purgeTable(table, retentionDays, now);
      dataRetentionRowsPurgedTotal.inc({ table }, rowsPurged);
      results.push({ table, retentionDays, rowsPurged });
      logger.info('dataRetentionJob: purged table', { table, retentionDays, rowsPurged });
    } catch (err) {
      logger.error('dataRetentionJob: purge failed', {
        table,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  logger.info('dataRetentionJob: completed', { tables: results.length });
  return results;
}

/**
 * Schedule the data retention job to run nightly at 02:00.
 */
export function scheduleDataRetentionJob(): ScheduledTask {
  return cron.schedule('0 2 * * *', async () => {
    try {
      await runDataRetentionJob();
    } catch (err) {
      logger.error('dataRetentionJob: unhandled error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
