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
| `method` | HTTP verb | ✓ | `GET`, `POST`, `PATCH`, etc. |
| `path` | URL path | ✓ | Path without query string |
| `status` | integer | ✓ | HTTP response status code |
| `durationMs` | float | ✓ | Round-trip time in milliseconds (2 d.p.) |
| `body` | object | GET requests omitted | Redacted request body |
| `ip` | string | ✓ | Client IP as seen by Express |

`GET` requests do not include a `body` field (`undefined`).

---

## The `redact` Function

The `redact(obj, depth?)` function is exported from `audit.ts` and is responsible for sanitising request bodies before they are logged. It is a recursive object walker that applies two types of masking:

### 1. Field-name redaction

Any key whose name (case-insensitive) appears in the `REDACTED_FIELDS` set has its value replaced with `"[REDACTED]"`. The set is built from `BASE_REDACTED_FIELDS` (always present) plus any extra fields supplied via environment variable or the `configureRedactFields()` API.

The default `BASE_REDACTED_FIELDS` are split into two groups:

**Auth / credentials**

| Field name(s) | Notes |
|---------------|-------|
| `password` | |
| `secret` | |
| `private_key`, `privatekey` | |
| `seed` | BIP-39 seed phrases |
| `mnemonic` | |
| `token` | |
| `authorization` | Covers the `Authorization` HTTP header when echoed in a body |
| `api_key`, `apikey` | |
| `secret_key`, `secretkey` | |
| `signing_key`, `signingkey` | |
| `refreshtoken` | OAuth / JWT refresh tokens |

**PII fields — always redacted regardless of `NODE_ENV`**

| Field name(s) | Notes |
|---------------|-------|
| `national_id`, `nationalid`, `national_id_number`, `nationalidnumber` | Government-issued ID numbers |
| `phone`, `phone_number`, `phonenumber`, `mobile`, `mobile_number` | Phone / mobile numbers |
| `account_number`, `accountnumber`, `account_no`, `accountno` | Bank or financial account numbers |

PII fields are **always** redacted (development, test, and production alike), because leaking them into local logs or CI output carries compliance risk. Auth/credential fields are equally always redacted.

This applies to any nesting depth (up to depth 5 to prevent runaway recursion on malformed payloads).

**Example:**
```js
redact({ amount: 5000, authorization: "Bearer eyJ...", phone: "+1-555-0100" })
// → { amount: 5000, authorization: "[REDACTED]", phone: "[REDACTED]" }
```

### 2. Value-level masking (production only)

In `NODE_ENV === "production"` two additional transformations run on **string values**:

| Pattern | Replacement | Purpose |
|---------|-------------|---------|
| Stellar public key (`G` + 55 base-32 chars) | `GABC...WXYZ` (first 4 + last 4) | Prevent wallet address enumeration via logs |
| JWT token (three base64url segments) | `[REDACTED]` | Prevent session hijacking via log access |

In development and test environments these replacements are **not applied**, so logs remain fully readable for debugging.

---

## Adding Fields to the Redaction List

You can extend the redaction list in two ways, depending on whether the change is at deploy time or at runtime.

### a. At deploy time — `AUDIT_REDACT_FIELDS` environment variable

Set `AUDIT_REDACT_FIELDS` to a comma-separated list of **lowercase** field names before starting the server. The middleware merges these with `BASE_REDACTED_FIELDS` once when the module loads.

```bash
# .env or deployment config
AUDIT_REDACT_FIELDS=email,dob,tax_id
```

With this setting, any request body key named `email`, `dob`, or `tax_id` (case-insensitive) will have its value replaced with `"[REDACTED]"` in every audit entry, in addition to all the defaults.

### b. At runtime — `configureRedactFields()`

`audit.ts` exports `configureRedactFields(fields: string[])`, which extends the live redaction set without restarting the process. This is especially useful in tests to ensure a custom field is redacted before making assertions:

```typescript
import { configureRedactFields, _resetRedactFields, redact } from '../middleware/audit';

beforeAll(() => {
  configureRedactFields(['email', 'dob']);
});

afterAll(() => {
  _resetRedactFields(); // restore to env-configured defaults
});

it('redacts email from loan applications', () => {
  const result = redact({ amount: 5000, email: 'user@example.com' });
  expect(result).toEqual({ amount: 5000, email: '[REDACTED]' });
});
```

`configureRedactFields` **adds** to the existing set — it never removes the defaults. Call `_resetRedactFields()` (also exported, intended for tests only) to reset back to the env-configured baseline.

---

## Sample Redacted Audit Entry

The following shows what a POST to `/api/v1/loans` looks like after redaction. `phone` and `account_number` are PII fields redacted in every environment; the Stellar public key is masked in production (shown here as it would appear in a production log).

```json
{
  "timestamp": "2026-08-26T11:00:00.000Z",
  "level": "info",
  "message": "api_request",
  "requestId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "userId": "GABC...WXYZ",
  "method": "POST",
  "path": "/api/v1/loans",
  "status": 201,
  "durationMs": 38.47,
  "body": {
    "collateral_id": "12",
    "amount": 5000000,
    "phone": "[REDACTED]",
    "account_number": "[REDACTED]",
    "authorization": "[REDACTED]"
  },
  "ip": "203.0.113.42"
}
```

Safe fields (`collateral_id`, `amount`, `status`, `durationMs`, `ip`) are retained as-is. The `userId` field holds the authenticated user's Stellar public key masked to its first four and last four characters (`GABC...WXYZ`) because it passes through `redact()` before being logged in production.

---

## Verifying Redaction in Local Development

Follow these steps to confirm the middleware is redacting fields correctly on your machine.

### 1. Start the server

```bash
cd backend
npm run dev
```

### 2. Make a POST request with a sensitive field

```bash
curl -s -X POST http://localhost:3000/api/v1/loans \
  -H "Content-Type: application/json" \
  -d '{"amount": 5000, "phone": "+1-555-0100", "account_number": "9876543210"}'
```

### 3. Check the console output

In non-production environments the audit logger writes to the console as well as the file. You should see a line like:

```
11:00:00 [AUDIT] api_request {"requestId":"...","userId":"anonymous","method":"POST","path":"/api/v1/loans","status":201,"durationMs":38.47,"body":{"amount":5000,"phone":"[REDACTED]","account_number":"[REDACTED]"},"ip":"::1"}
```

Confirm that `phone` and `account_number` show `"[REDACTED]"` and that `amount` is **not** redacted.

### 4. Inspect the log file

```bash
grep '"phone"' logs/audit-$(date +%Y-%m-%d).log
```

The value of `phone` in every matching line should be `"[REDACTED]"`. If you see the raw phone number, the middleware is not running or the field name did not match.

### 5. Write a unit test using `configureRedactFields`

For fields added via `AUDIT_REDACT_FIELDS` or `configureRedactFields`, write a focused unit test rather than relying on manual inspection:

```typescript
import { configureRedactFields, _resetRedactFields, redact } from '../middleware/audit';

describe('custom PII redaction', () => {
  beforeAll(() => configureRedactFields(['email', 'dob']));
  afterAll(() => _resetRedactFields());

  it('redacts email', () => {
    expect(redact({ name: 'Alice', email: 'alice@example.com' }))
      .toEqual({ name: 'Alice', email: '[REDACTED]' });
  });

  it('redacts dob', () => {
    expect(redact({ dob: '1990-01-15', amount: 100 }))
      .toEqual({ dob: '[REDACTED]', amount: 100 });
  });

  it('leaves safe fields untouched', () => {
    expect(redact({ collateral_id: '42', amount: 5000 }))
      .toEqual({ collateral_id: '42', amount: 5000 });
  });
});
```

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

## How to Add New Fields to Audit Logs

To capture additional request or response metadata, edit the `res.on("finish", ...)` callback inside `auditMiddleware` in `backend/src/middleware/audit.ts`:

```typescript
res.on("finish", () => {
  const durationMs = Number(process.hrtime.bigint() - start) / 1e6;

  auditLogger.info("api_request", {
    requestId: (req as any).requestId,
    method: req.method,
    path: req.path,
    status: res.statusCode,
    durationMs: Math.round(durationMs * 100) / 100,
    body: req.method !== "GET" ? redact(req.body) : undefined,
    ip: req.ip,
    // ── add new fields here ──────────────────────────────────────────
    userId: (req as any).userId,        // example: user ID from JWT
    userAgent: req.headers["user-agent"], // example: client user-agent
  });
});
```

**Guidelines when adding fields:**

1. **PII fields** (e.g. user email, wallet address): pass them through `redact()` or `maskString()` explicitly, or add their key to `REDACTED_FIELDS` via `AUDIT_REDACT_FIELDS` / `configureRedactFields()`.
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
