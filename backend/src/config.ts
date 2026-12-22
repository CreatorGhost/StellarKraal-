import { z } from 'zod';

const envSchema = z.object({
  PORT: z.string().regex(/^\d+$/, 'PORT must be a valid number').default('3001'),
  RPC_URL: z.string().url('RPC_URL must be a valid URL'),
  HORIZON_URL: z.string().url('HORIZON_URL must be a valid URL').optional(),
  CONTRACT_ID: z.string().min(1, 'CONTRACT_ID is required'),
  NEXT_PUBLIC_NETWORK: z.enum(['testnet', 'mainnet']).default('testnet'),
  // Rate limiting (optional with defaults)
  RATE_LIMIT_AUTH: z.string().regex(/^\d+$/, 'RATE_LIMIT_AUTH must be a number').default('10'),
  RATE_LIMIT_READ: z.string().regex(/^\d+$/, 'RATE_LIMIT_READ must be a number').default('100'),
  RATE_LIMIT_GLOBAL: z.string().regex(/^\d+$/, 'RATE_LIMIT_GLOBAL must be a number').default('60'),
  RATE_LIMIT_WRITE: z.string().regex(/^\d+$/, 'RATE_LIMIT_WRITE must be a number').default('10'),
  // Request timeouts in milliseconds
  TIMEOUT_GLOBAL_MS: z
    .string()
    .regex(/^\d+$/, 'TIMEOUT_GLOBAL_MS must be a number')
    .default('10000'),
  TIMEOUT_WRITE_MS: z.string().regex(/^\d+$/, 'TIMEOUT_WRITE_MS must be a number').default('15000'),
  /** Timeout for contract submission routes (e.g. loan request, repay, liquidate). @default 30000 */
  TIMEOUT_CONTRACT_MS: z
    .string()
    .regex(/^\d+$/, 'TIMEOUT_CONTRACT_MS must be a number')
    .default('30000'),
  /** Origination fee in basis points. @default 50 (0.5%) */
  ORIG_FEE_BPS: z.string().regex(/^\d+$/, 'ORIG_FEE_BPS must be a number').default('50'),
  // Webhook secret. Optional outside production (webhook delivery is disabled
  // when unset); required in production (enforced below) and must be >= 32 chars.
  WEBHOOK_SECRET: z
    .string()
    .min(32, 'WEBHOOK_SECRET must be at least 32 characters')
    .optional(),
  /** Previous webhook secret accepted during a rotation grace period. */
  WEBHOOK_SECRET_PREVIOUS: z
    .string()
    .min(16, 'WEBHOOK_SECRET_PREVIOUS must be at least 16 characters')
    .optional(),
  // Admin key for webhook admin endpoints
  ADMIN_API_KEY: z.string().min(8, 'ADMIN_API_KEY must be at least 8 characters').optional(),
  // Connection pool size
  POOL_MIN: z.string().regex(/^\d+$/, 'POOL_MIN must be a number').default('2'),
  POOL_MAX: z.string().regex(/^\d+$/, 'POOL_MAX must be a number').default('10'),
  // Appraisal cache TTL in milliseconds
  APPRAISAL_CACHE_TTL_MS: z
    .string()
    .regex(/^\d+$/, 'APPRAISAL_CACHE_TTL_MS must be a number')
    .default('300000'),
  // In-memory LRU cache bounds (max entries per cache)
  RESPONSE_CACHE_MAX_ENTRIES: z
    .string()
    .regex(/^\d+$/, 'RESPONSE_CACHE_MAX_ENTRIES must be a number')
    .default('500'),
  APPRAISAL_CACHE_MAX_ENTRIES: z
    .string()
    .regex(/^\d+$/, 'APPRAISAL_CACHE_MAX_ENTRIES must be a number')
    .default('1000'),
  TWAP_CACHE_MAX_ENTRIES: z
    .string()
    .regex(/^\d+$/, 'TWAP_CACHE_MAX_ENTRIES must be a number')
    .default('500'),
  /**
   * Optional AWS region used by the Secrets Manager loader when secrets are
   * injected at runtime via Secrets Manager ARN references (e.g. on ECS).
   * When unset, the AWS SDK default region chain is used.
   */
  AWS_REGION: z.string().optional(),
  /**
   * Optional comma-separated list of secret names/ARNs to load from AWS
   * Secrets Manager at startup (e.g. "jwt-secret,database-url"). Loaded values
   * are merged into process.env before validation, so JWT_SECRET and
   * DATABASE_URL can be supplied without static GitHub Actions secrets.
   */
  SECRETS_MANAGER_SECRET_IDS: z.string().optional(),
  // JWT secret (min 32 chars recommended)
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters').optional(),
  /**
   * JSON array of versioned JWT signing keys for key rotation without
   * invalidating active sessions. Each entry is an object with:
   *   { "kid": "<version-id>", "secret": "<min-32-char-secret>", "validUntil"?: <unix-epoch-ms> }
   *
   * The first key in the array is used to sign new tokens. All keys in the
   * array (subject to their optional validUntil expiry) are accepted when
   * verifying incoming tokens.
   *
   * When JWT_KEYS is set it takes precedence over JWT_SECRET. The JWT_SECRET
   * value is used as a fallback single key (kid="v1") when JWT_KEYS is absent.
   *
   * Example (JSON-encoded environment variable):
   *   JWT_KEYS='[{"kid":"v2","secret":"new-secret-min-32-chars-long!!!"},{"kid":"v1","secret":"old-secret-min-32-chars-long!!!","validUntil":1700000000000}]'
   */
  JWT_KEYS: z.string().optional(),
  /**
   * Grace period in milliseconds for old key versions after rotation.
   * Keys without an explicit validUntil are valid for this duration after a
   * new key is added. Defaults to 7 days (604800000 ms).
   * @default 604800000
   */
  JWT_KEY_GRACE_MS: z.string().regex(/^\d+$/, 'JWT_KEY_GRACE_MS must be a number').default('604800000'),
  /** Access token TTL in milliseconds. @default 900000 (15 min) */
  ACCESS_TTL_MS: z.string().regex(/^\d+$/, 'ACCESS_TTL_MS must be a number').default('900000'),
  /** Refresh token TTL in milliseconds. @default 604800000 (7 days) */
  REFRESH_TTL_MS: z.string().regex(/^\d+$/, 'REFRESH_TTL_MS must be a number').default('604800000'),
  /** Health factor warning threshold (×10_000). Below this fires a warning alert. @default 13000 (1.3) */
  HEALTH_FACTOR_WARN: z
    .string()
    .regex(/^\d+$/, 'HEALTH_FACTOR_WARN must be a number')
    .default('13000'),
  /** Health factor critical threshold (×10_000). Below this fires a critical alert. @default 10000 (1.0) */
  HEALTH_FACTOR_CRIT: z
    .string()
    .regex(/^\d+$/, 'HEALTH_FACTOR_CRIT must be a number')
    .default('10000'),
  /**
   * Interval in milliseconds between health factor job runs.
   * @default 300000 (5 minutes)
   */
  HEALTH_FACTOR_JOB_INTERVAL_MS: z
    .string()
    .regex(/^\d+$/, 'HEALTH_FACTOR_JOB_INTERVAL_MS must be a number')
    .default('300000'),
  // Node environment
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  // Frontend URL for CORS. Required in production unless ALLOWED_ORIGINS is set.
  FRONTEND_URL: z.string().url('FRONTEND_URL must be a valid URL').optional(),
  // Comma-separated list of allowed CORS origins.
  // Wildcard "*" is rejected in production.
  ALLOWED_ORIGINS: z
    .string()
    .optional()
    .refine(
      (val) => {
        if (!val) return true;
        const isProduction = process.env.NODE_ENV === 'production';
        const origins = val
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean);
        if (isProduction && origins.includes('*')) return false;
        return origins.every((o) => o === '*' || /^https?:\/\/.+/.test(o));
      },
      {
        message:
          'ALLOWED_ORIGINS must be comma-separated HTTP(S) URLs; wildcard "*" is not allowed in production',
      }
    ),
  /**
   * Graceful shutdown drain timeout in milliseconds.
   * The server waits up to this duration for in-flight requests to complete
   * before forcing exit. Must be at least 1000 ms.
   * @default 10000
   */
  SHUTDOWN_TIMEOUT_MS: z
    .string()
    .regex(/^\d+$/, 'SHUTDOWN_TIMEOUT_MS must be a number')
    .default('10000')
    .refine((v) => parseInt(v, 10) >= 1000, {
      message: 'SHUTDOWN_TIMEOUT_MS must be at least 1000 ms',
    })
    .transform((v) => parseInt(v, 10)),
  // Audit log directory path
  AUDIT_LOG_DIR: z.string().optional(),
  // Comma-separated list of additional field names to redact from audit log bodies.
  // Merged with the built-in redact list (password, national_id, phone, etc.).
  // Example: "ssn,dob,card_number"
  // Optional.
  AUDIT_REDACT_FIELDS: z.string().optional(),
  // Log level for the application logger
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // Data retention: per-table retention periods in days, comma-separated
  // `table:days` pairs (e.g. "audit_log:365,loan_pause_log:180").
  DATA_RETENTION_DAYS: z.string().optional(),
  // Default retention period in days for tables without an explicit entry.
  DATA_RETENTION_DEFAULT_DAYS: z
    .string()
    .regex(/^\d+$/, 'DATA_RETENTION_DEFAULT_DAYS must be a number')
    .default('365'),
  // Log rotation: maximum number of log files to keep (7-day retention = 7 files for daily rotation)
  LOG_MAX_FILES: z.string().regex(/^\d+$/, 'LOG_MAX_FILES must be a number').default('7'),
  // Log rotation: maximum size of a single log file before rotation (e.g., "10m")
  LOG_MAX_SIZE: z.string().default('10m'),
  // When "true", logs are emitted as JSON to stdout only (no local rotating files).
  // Intended for production deployments shipping logs to a central collector (Loki/CloudWatch).
  LOG_SHIPPING: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * OTLP/HTTP collector endpoint. When set, the OpenTelemetry SDK is
   * initialised and HTTP, DB and Soroban RPC spans are exported to it.
   * Example: "http://localhost:4318/v1/traces"
   */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url('OTEL_EXPORTER_OTLP_ENDPOINT must be a valid URL').optional(),
  /** Service name reported on exported spans. @default "stellar-kraal-backend" */
  OTEL_SERVICE_NAME: z.string().min(1).default('stellar-kraal-backend'),
  /** Optional bearer token protecting the Prometheus `/metrics` endpoint.
   *  When unset, `/metrics` remains unauthenticated (dev/local only). */
  METRICS_TOKEN: z.string().optional(),
  /**
   * Queries taking longer than this many milliseconds are logged as slow
   * queries and counted in the `db_slow_queries_total` metric.
   * @default 500
   */
  SLOW_QUERY_MS: z
    .string()
    .regex(/^\d+$/, 'SLOW_QUERY_MS must be a number')
    .default('500')
    .transform((v) => parseInt(v, 10)),
  // Optional PostgreSQL connection URL; falls back to SQLite when unset.
  DATABASE_URL: z
    .string()
    .optional()
    .refine(
      (val) => {
        if (!val) return true;
        return (
          val.startsWith('postgres://') ||
          val.startsWith('postgresql://') ||
          val.startsWith('sqlite:')
        );
      },
      { message: 'DATABASE_URL must start with postgres://, postgresql://, or sqlite:' }
    ),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const missing = parsed.error.issues.filter(
    (i) => i.code === 'invalid_type' && (i as { received?: string }).received === 'undefined'
  );
  const invalid = parsed.error.issues.filter(
    (i) => !(i.code === 'invalid_type' && (i as { received?: string }).received === 'undefined')
  );

  const lines: string[] = ['\n❌ Environment validation failed\n'];
  if (missing.length > 0) {
    lines.push('Missing required variables:');
    missing.forEach((i) => lines.push(`  - ${i.path.join('.')}: ${i.message}`));
  }
  if (invalid.length > 0) {
    lines.push('\nInvalid variable values:');
    invalid.forEach((i) => lines.push(`  - ${i.path.join('.')}: ${i.message}`));
  }
  lines.push('\nPlease check your .env file or environment configuration.');
  lines.push('See env.example for reference.\n');
  process.stderr.write(lines.join('\n') + '\n');
  process.exit(1);
}

// Production-specific required variables: fail fast rather than surface auth errors at request time.
if (parsed.data.NODE_ENV === 'production') {
  const productionRequired: Array<{ key: keyof typeof parsed.data; label: string }> = [
    { key: 'JWT_SECRET', label: 'JWT_SECRET' },
    { key: 'WEBHOOK_SECRET', label: 'WEBHOOK_SECRET' },
  ];
  // Note: WEBHOOK_SECRET has no default fallback; when unset in non-production
  // environments webhook delivery is disabled with a logged warning.

  const missingProd = productionRequired.filter(({ key }) => !parsed.data[key]);

  // CORS must never fall back to a permissive policy in production (#476).
  if (!parsed.data.FRONTEND_URL && !parsed.data.ALLOWED_ORIGINS) {
    missingProd.push({ key: 'FRONTEND_URL', label: 'FRONTEND_URL (or ALLOWED_ORIGINS)' });
  }

  if (missingProd.length > 0) {
    const lines: string[] = ['\n❌ Missing required variables for production\n'];
    missingProd.forEach(({ label }) =>
      lines.push(`  - ${label} is required when NODE_ENV=production`)
    );
    lines.push('\nPlease set these in your production environment.\n');
    process.stderr.write(lines.join('\n') + '\n');
    process.exit(1);
  }
}

export const config = parsed.data;

/** Graceful shutdown drain timeout in milliseconds (parsed from SHUTDOWN_TIMEOUT_MS). */
export const SHUTDOWN_TIMEOUT_MS: number = config.SHUTDOWN_TIMEOUT_MS;

/** Max entries for the in-memory response cache (parsed from RESPONSE_CACHE_MAX_ENTRIES). */
export const RESPONSE_CACHE_MAX_ENTRIES: number = parseInt(config.RESPONSE_CACHE_MAX_ENTRIES, 10);

/** Max entries for the in-memory appraisal cache (parsed from APPRAISAL_CACHE_MAX_ENTRIES). */
export const APPRAISAL_CACHE_MAX_ENTRIES: number = parseInt(config.APPRAISAL_CACHE_MAX_ENTRIES, 10);

/** Max entries for the in-memory TWAP cache (parsed from TWAP_CACHE_MAX_ENTRIES). */
export const TWAP_CACHE_MAX_ENTRIES: number = parseInt(config.TWAP_CACHE_MAX_ENTRIES, 10);
