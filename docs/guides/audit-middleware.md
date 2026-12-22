# Audit Middleware Guide

The audit middleware (`backend/src/middleware/audit.ts`) logs every HTTP request to a rotating audit log file. This document explains what is logged, how sensitive fields are redacted, and how to extend the audit schema.

---

## Security Impact

The audit log contains request metadata (method, path, status, duration, client IP, and request body) but **never** stores raw credentials or full wallet addresses in production. PII masking and field redaction are applied automatically before any data is written to disk or shipped to a log aggregator. Audit log files are stored under `logs/` and rotated daily with a 30-day retention window and gzip compression — treat this directory as sensitive data.

---

## What Is Logged

Every request produces one structured JSON log entry **after the response is sent** (on the `finish` event). The entry shape is:

```json
{
  "timestamp": "2026-08-26T11:00:00.000Z",
  "level": "info",
  "message": "api_request",
  "requestId": "a1b2c3d4-...",
  "userId": "GABC...WXYZ",
  "method": "POST",
  "path": "/api/v1/loans",
  "status": 201,
  "durationMs": 42.3,
  "body": { "collateral_id": "12", "amount": 5000000 },
  "ip": "::1"
}
```

| Field | Type | Always present | Description |
|-------|------|---------------|-------------|
| `timestamp` | ISO 8601 string | ✓ | When the log entry was written |
| `message` | `"api_request"` | ✓ | Constant identifier for audit entries |
| `requestId` | UUID string | ✓ | Correlation ID from the `requestId` middleware |
| `userId` | string | ✓ | Authenticated user's Stellar public key, or `"anonymous"` |
| `method` | HTTP verb | ✓ | `GET`, `POST`, `PATCH`, etc. |
| `path` | URL path | ✓ | Path without query string |
| `status` | integer | ✓ | HTTP response status code |
| `durationMs` | float | ✓ | Round-trip time in milliseconds (2 d.p.) |
| `body` | object | GET requests omitted | Redacted request body |
| `ip` | string | ✓ | Client IP as seen by Express |

`GET` requests do not include a `body` field (`undefined`).

---

## The `redact` Function

The `redact(obj, depth?)` function is exported from `audit.ts` and is responsible for sanitising request bodies before they are logged. It is a recursive object walker that applies two types of masking.

### 1. Field-name redaction

Any key whose name (case-insensitive) appears in the active `REDACTED_FIELDS` set has its value replaced with `"[REDACTED]"`. Matching is case-insensitive and applies to any nesting depth up to 5 (to prevent runaway recursion on malformed payloads).

#### Default redacted fields (`BASE_REDACTED_FIELDS`)

The source of truth is the `BASE_REDACTED_FIELDS` constant in `backend/src/middleware/audit.ts`. It contains 24 field names across two categories:

**Auth / credentials** — redacted in all environments:

| Field name | Alias / variant |
|------------|-----------------|
| `password` | |
| `secret` | |
| `private_key` | `privatekey` |
| `seed` | |
| `mnemonic` | |
| `token` | |
| `authorization` | |
| `api_key` | `apikey` |
| `secret_key` | `secretkey` |
| `signing_key` | `signingkey` |
| `refreshtoken` | |

**PII — always redacted regardless of environment:**

| Field name | Aliases / variants |
|------------|--------------------|
| `national_id` | `nationalid`, `national_id_number`, `nationalidnumber` |
| `phone` | `phone_number`, `phonenumber`, `mobile`, `mobile_number` |
| `account_number` | `accountnumber`, `account_no`, `accountno` |

The PII fields in the second group are redacted in **every** environment (development, test, production) because they are personal identifiers whose exposure in log files is a compliance risk regardless of whether the environment is production.

**Example:**
```js
redact({ amount: 5000, authorization: "Bearer eyJ...", national_id: "9001015800080" })
// → { amount: 5000, authorization: "[REDACTED]", national_id: "[REDACTED]" }
```

### 2. Value-level masking (production only)

In `NODE_ENV === "production"` two additional transformations run on **string values**:

| Pattern | Replacement | Purpose |
|---------|-------------|---------|
| Stellar public key (`G` + 55 base-32 chars) | `GABC...WXYZ` (first 4 + last 4) | Prevent wallet address enumeration via logs |
| JWT token (three base64url segments) | `[REDACTED]` | Prevent session hijacking via log access |

In development and test environments these replacements are **not applied**, so logs remain fully readable for debugging.

---

## Log Output Example

The following shows what a redacted audit entry looks like in a production environment. The request body contained several sensitive fields; the console transport formats each entry as a single line.

```
11:04:23 [AUDIT] api_request {"requestId":"b7f3a1d2-...","userId":"GCRY...K5TM","method":"POST","path":"/api/v1/kyc","status":200,"durationMs":38.72,"body":{"applicant_id":"app_8821","national_id":"[REDACTED]","phone_number":"[REDACTED]","account_number":"[REDACTED]","selfie_url":"https://cdn.example.com/selfies/abc123.jpg"},"ip":"10.0.0.4"}
```

Key points visible in this example:

- `userId` is the authenticated user's Stellar public key masked to `GCRY...K5TM` (first 4 + last 4).
- `national_id`, `phone_number`, and `account_number` are all replaced with `[REDACTED]`.
- `applicant_id` and `selfie_url` are **not** in `BASE_REDACTED_FIELDS`, so they appear as-is.
- The file transport writes the same data as valid JSON (no colour codes, no prefix).

In the log file (`logs/audit-YYYY-MM-DD.log`) the same entry looks like:

```json
{
  "timestamp": "2026-08-26T09:04:23.141Z",
  "level": "info",
  "message": "api_request",
  "requestId": "b7f3a1d2-...",
  "userId": "GCRY...K5TM",
  "method": "POST",
  "path": "/api/v1/kyc",
  "status": 200,
  "durationMs": 38.72,
  "body": {
    "applicant_id": "app_8821",
    "national_id": "[REDACTED]",
    "phone_number": "[REDACTED]",
    "account_number": "[REDACTED]",
    "selfie_url": "https://cdn.example.com/selfies/abc123.jpg"
  },
  "ip": "10.0.0.4"
}
```

---

## Extending the Redaction List

There are two ways to add field names to the redact list beyond `BASE_REDACTED_FIELDS`.

### Option 1 — `AUDIT_REDACT_FIELDS` environment variable (recommended for deployment)

Set `AUDIT_REDACT_FIELDS` to a comma-separated list of lowercase field names in your `.env` file or deployment secrets. The middleware reads this once at process startup and merges the extra names into the active set.

**Step-by-step:**

1. Open your `.env` file (or the relevant environment's secret store).
2. Add or extend the variable:

   ```bash
   AUDIT_REDACT_FIELDS=ssn,date_of_birth,passport_number
   ```

3. Field names must be **lowercase** and **comma-separated**. Whitespace around commas is stripped automatically.
4. Restart the backend process. The new fields take effect immediately on the next request.
5. Confirm the fields are active by sending a test request with one of the new field names in the body and checking the audit log (see [Verifying Redaction](#verifying-redaction-in-local-development) below).

> **Note:** `AUDIT_REDACT_FIELDS` extends `BASE_REDACTED_FIELDS` — it does not replace it. All 24 default fields continue to be redacted.

### Option 2 — `configureRedactFields()` runtime API (useful for tests and plugins)

`configureRedactFields(fields: string[])` is exported from `audit.ts` and merges additional names into the in-process redact set without restarting. Use it when you need to register fields programmatically at runtime (for example, from a plugin initialization hook or inside a test suite).

**Step-by-step:**

1. Import the function at the top of your file:

   ```typescript
   import { configureRedactFields } from '../middleware/audit';
   ```

2. Call it with an array of lowercase field names:

   ```typescript
   configureRedactFields(['ssn', 'date_of_birth', 'passport_number']);
   ```

3. The names are merged into the **current** active set immediately. All subsequent calls to `redact()` will treat these fields as sensitive.
4. The change persists for the lifetime of the process. It is **not** reversible at runtime except in tests (see `_resetRedactFields()` below).

**Example — adding fields in a test:**

```typescript
import { configureRedactFields, _resetRedactFields, redact } from '../middleware/audit';

beforeAll(() => {
  configureRedactFields(['ssn', 'date_of_birth']);
});

afterAll(() => {
  _resetRedactFields(); // restore defaults so other test files are not affected
});

it('redacts ssn and date_of_birth', () => {
  expect(redact({ ssn: '123-45-6789', date_of_birth: '1990-01-01', name: 'Alice' }))
    .toEqual({ ssn: '[REDACTED]', date_of_birth: '[REDACTED]', name: 'Alice' });
});
```

> **Warning:** Do not call `configureRedactFields()` in production application code as a substitute for `AUDIT_REDACT_FIELDS`. Runtime calls accumulate across requests in the same process, which makes the active redact set harder to reason about. Use the env var for persistent configuration and reserve `configureRedactFields()` for tests and isolated plugin initialisation.

#### `_resetRedactFields()` — test helper

`_resetRedactFields()` rebuilds the active set from `BASE_REDACTED_FIELDS` plus the current value of `AUDIT_REDACT_FIELDS`. Call it in `afterAll` or `afterEach` hooks to prevent state leakage between test files:

```typescript
import { _resetRedactFields } from '../middleware/audit';

afterEach(() => {
  _resetRedactFields();
});
```

---

## Verifying Redaction in Local Development

Use these techniques to confirm that sensitive fields are being redacted correctly before merging or deploying.

### 1. Console output

The audit logger writes to the console in non-production environments. Start the backend and send a request that includes a sensitive field:

```bash
# Start backend in development mode
cd backend && npm run dev

# In another terminal, send a POST with a sensitive field in the body
curl -s -X POST http://localhost:3000/api/v1/kyc \
  -H 'Content-Type: application/json' \
  -d '{"applicant_id":"test","national_id":"9001015800080","phone":"0821234567"}'
```

Look for the `[AUDIT]` line in the backend terminal output. The `national_id` and `phone` values must appear as `[REDACTED]`.

### 2. Write a unit test

The fastest way to verify a specific field is covered is a focused unit test against `redact()` directly. Place it in `backend/src/middleware/audit.test.ts`:

```typescript
import { redact } from './audit';

describe('redact — PII fields', () => {
  it('redacts all national_id variants', () => {
    const input = {
      national_id: 'secret1',
      nationalid: 'secret2',
      national_id_number: 'secret3',
      nationalidnumber: 'secret4',
    };
    expect(redact(input)).toEqual({
      national_id: '[REDACTED]',
      nationalid: '[REDACTED]',
      national_id_number: '[REDACTED]',
      nationalidnumber: '[REDACTED]',
    });
  });

  it('redacts phone variants', () => {
    const input = {
      phone: '0821234567',
      phone_number: '0821234567',
      phonenumber: '0821234567',
      mobile: '0821234567',
      mobile_number: '0821234567',
    };
    const result = redact(input) as Record<string, unknown>;
    for (const val of Object.values(result)) {
      expect(val).toBe('[REDACTED]');
    }
  });

  it('leaves non-sensitive fields untouched', () => {
    expect(redact({ amount: 5000, applicant_id: 'app_42' }))
      .toEqual({ amount: 5000, applicant_id: 'app_42' });
  });
});
```

Run the test suite:

```bash
cd backend && npm test -- --testPathPattern audit
```

All three tests should pass with no changes to the production code if the fields are correctly listed in `BASE_REDACTED_FIELDS`.

### 3. Inspect the log file

If you want to verify what actually reaches disk (bypassing the console formatter):

```bash
# Tail the current audit log file while sending requests
tail -f logs/audit-$(date +%Y-%m-%d).log | jq '.body'
```

Each entry's `body` object should show `"[REDACTED]"` wherever a sensitive field appeared in the original request. If a field value is still visible it is not in the active redact set — add it via `AUDIT_REDACT_FIELDS` or `configureRedactFields()` and repeat.

---

## Log Transport and Rotation

The audit logger uses `winston-daily-rotate-file`:

| Setting | Value |
|---------|-------|
| Log directory | `logs/` (or `AUDIT_LOG_DIR` env var) |
| Filename pattern | `audit-YYYY-MM-DD.log` |
| Rotation | Daily |
| Retention | 30 days |
| Compression | gzip after rotation |

In non-production environments a console transport is added alongside the file transport so audit events appear in the terminal.

---

## How to Add New Fields to Audit Log Entries

To capture additional request or response metadata in the structured log entry, edit the `res.on("finish", ...)` callback inside `auditMiddleware` in `backend/src/middleware/audit.ts`:

```typescript
res.on("finish", () => {
  const durationMs = Number(process.hrtime.bigint() - start) / 1e6;

  auditLogger.info("api_request", {
    requestId: (req as any).requestId,
    userId: resolveUserId(req),
    method: req.method,
    path: req.path,
    status: res.statusCode,
    durationMs: Math.round(durationMs * 100) / 100,
    body: req.method !== "GET" ? redact(req.body) : undefined,
    ip: req.ip,
    // ── add new fields here ──────────────────────────────────────────
    userAgent: req.headers["user-agent"], // example: client user-agent
  });
});
```

**Guidelines when adding fields:**

1. **PII fields** (e.g. user email, wallet address): pass them through `redact()` or `maskString()` explicitly, or add their key name to `AUDIT_REDACT_FIELDS`.
2. **Numeric/boolean fields** (e.g. response size, authenticated flag): safe to log directly.
3. **Headers**: only log specific headers; never log the full `req.headers` object as it may contain `Authorization` or `Cookie`.
4. **Large payloads**: truncate or summarise before logging to avoid audit log bloat.

After adding a field, update the corresponding test in `backend/src/middleware/audit.test.ts` to assert the new field is present (or redacted when expected).

---

## Registering the Middleware

`auditMiddleware` is registered globally in `backend/src/index.ts` alongside the other request-level middleware:

```typescript
import { auditMiddleware } from './middleware/audit';

app.use(auditMiddleware);
```

It must be registered **after** `requestId` middleware (so `req.requestId` is available) and **before** route handlers.

---

## Related

- [`backend/src/middleware/audit.ts`](../../backend/src/middleware/audit.ts) — source code
- [`backend/src/middleware/audit.test.ts`](../../backend/src/middleware/audit.test.ts) — unit tests
- [Observability Stack](../observability.md) — how audit logs integrate with Promtail/Loki
- [API Error Code Reference](../api-error-codes.md) — status codes that appear in `status` field
