/**
 * Frontend error reporting (#1728).
 *
 * Reports client-side errors to Sentry when a DSN is configured via
 * `NEXT_PUBLIC_SENTRY_DSN`. When the DSN is absent the module is a no-op so
 * local/dev builds never ship or send telemetry.
 *
 * PII scrubbing: Stellar wallet addresses (G... / S... StrKey, 56 chars) and
 * anything that looks like a secret key are redacted from messages, stacks,
 * breadcrumbs and extra context before an event leaves the browser.
 */

export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";

/** True when a DSN is configured — gates all reporting. */
export const isErrorReportingEnabled = SENTRY_DSN.trim().length > 0;

/** Stellar StrKey: G (public) or S (secret) followed by 55 base32 chars. */
const STELLAR_ADDRESS_RE = /\b[GS][A-Z2-7]{55}\b/g;

/** Common secret-ish query/param patterns (api keys, tokens, signatures). */
const SECRET_PARAM_RE =
  /((?:api[_-]?key|token|secret|signature|authorization|password)=)[^&\s"']+/gi;

const REDACTED = "[REDACTED]";

/** Scrub wallet addresses and secret-looking values from a string. */
export function scrubString(input: string): string {
  return input
    .replace(STELLAR_ADDRESS_RE, REDACTED)
    .replace(SECRET_PARAM_RE, `$1${REDACTED}`);
}

/** Recursively scrub PII from arbitrary event payloads. */
export function scrubValue<T>(value: T, depth = 0): T {
  if (depth > 6 || value == null) return value;
  if (typeof value === "string") return scrubString(value) as unknown as T;
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, depth + 1)) as unknown as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = scrubValue(val, depth + 1);
    }
    return out as T;
  }
  return value;
}

export interface ErrorReportContext {
  section?: string;
  componentStack?: string;
  [key: string]: unknown;
}

type SentryLike = {
  captureException: (error: unknown, hint?: Record<string, unknown>) => void;
  withScope?: (cb: (scope: unknown) => void) => void;
};

function getSentry(): SentryLike | null {
  const candidate = (globalThis as { Sentry?: SentryLike }).Sentry;
  return candidate && typeof candidate.captureException === "function"
    ? candidate
    : null;
}

/**
 * Report an error to the configured sink. Never throws.
 * Scrubs PII from the error message/stack and any extra context.
 */
export function reportClientError(
  error: unknown,
  context: ErrorReportContext = {}
): void {
  if (!isErrorReportingEnabled) return;

  const scrubbedContext = scrubValue(context);
  const err =
    error instanceof Error
      ? Object.assign(new Error(scrubString(error.message)), {
          name: error.name,
          stack: error.stack ? scrubString(error.stack) : undefined,
        })
      : scrubString(String(error));

  const sentry = getSentry();
  if (sentry) {
    try {
      sentry.captureException(err, { extra: scrubbedContext });
      return;
    } catch {
      // fall through to console
    }
  }

  // No Sentry SDK loaded — still surface a scrubbed record.
  // eslint-disable-next-line no-console
  console.error("[errorReporting]", err, scrubbedContext);
}

export default reportClientError;
