# Idempotency Keys

Some write endpoints in the StellarKraal API require an `Idempotency-Key` header to prevent duplicate submissions when clients retry requests. This guide explains what idempotency keys are, which endpoints require them, how to generate them correctly, and what to expect when a key is replayed.

---

## Why idempotency keys matter

Network retries are normal. If a client sends `POST /api/loan/repay` and the connection drops before the response arrives, the client cannot know whether the server processed the request. Without idempotency, retrying risks submitting the same repayment twice.

With an idempotency key the server stores the original response for 24 hours. Any retry with the same key receives the cached response immediately, without re-executing the business logic or re-building the Soroban transaction.

---

## Endpoints that require `Idempotency-Key`

| Endpoint | Required | Notes |
|----------|----------|-------|
| `POST /api/loan/repay` | **Yes** | Returns `400` if the header is absent; enforced by `middleware/idempotency.ts` on `routes/loanRepayment.ts` |
| All other `POST` endpoints | No | Optional but harmless to include |

---

## Key generation

Use a **UUID v4** for each unique logical operation. A UUID v4 is a 128-bit random identifier, giving effectively zero collision probability across retries.

### JavaScript / TypeScript

```typescript
import { v4 as uuidv4 } from 'uuid';

const idempotencyKey = uuidv4();
// e.g. "550e8400-e29b-41d4-a716-446655440000"
```

### Shell / curl

```bash
KEY=$(uuidv4)
# or:
KEY=$(node -e "console.log(require('crypto').randomUUID())")

curl -X POST https://api.stellarkraal.example.com/api/loan/repay \
  -H "Authorization: Bearer <token>" \
  -H "Idempotency-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{"borrower":"GABC...","loan_id":42,"amount":500}'
```

### Key rules

- Must be a **non-empty string** of any format (UUID v4 recommended).
- Should be generated **once per logical attempt**, then reused verbatim on retries.
- Do **not** generate a new key for each HTTP retry — that defeats the purpose.
- Keys are scoped globally on the server; do not reuse the same key for a different operation.

---

## How replay works

When the server receives a request whose `Idempotency-Key` matches a stored entry:

1. It returns the **original HTTP status code and body** immediately.
2. It sets the response header `X-Idempotent-Replayed: true`.
3. No Soroban transaction is rebuilt or submitted.

The 24-hour TTL starts from the first successful storage of the key. After expiry the entry is evicted and the key can be reused (though reuse after expiry is not recommended).

### Concurrent duplicate requests

If two requests with the same `Idempotency-Key` arrive at the same time (for example, a client retry fired before the first response returned), only **one** of them executes the repayment logic. The key is reserved atomically when the first request is accepted, so the second request waits for the in-flight request to finish and then receives the same stored response with `X-Idempotent-Replayed: true`. The loan is never repaid twice, and only one Soroban transaction is built and submitted.

If the first request fails before producing a response (for example, a validation error or an upstream timeout), the reservation is released and the key may be retried.

```
First request                    Retry (same key, within 24 h)
─────────────                    ─────────────────────────────
POST /api/loan/repay             POST /api/loan/repay
Idempotency-Key: <key>   →  →   Idempotency-Key: <key>
                                                   ↓
                         ← ← ←  HTTP 200  X-Idempotent-Replayed: true
                                 { "xdr": "..." }   (cached body)
```

---

## Error responses

### Missing header

`POST /api/loan/repay` rejects requests without an `Idempotency-Key` header before any repayment logic runs:

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json

{
  "error": "Idempotency-Key header is required for repay requests"
}
```

The same `400` is returned when the header is present but blank (whitespace only).

### Invalid header value (empty string)

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json

{
  "error": "Validation failed",
  "details": [...]
}
```

---

## Frontend integration example

The StellarKraal frontend generates the key before the user confirms the repayment and stores it for the duration of the repayment flow. If the network call fails and is retried, the same key is passed:

```typescript
// Generate once per repayment intent
const idempotencyKey = crypto.randomUUID();

async function submitRepayment(borrower: string, loanId: number, amount: number) {
  const response = await fetch('/api/loan/repay', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,   // same key on every retry
    },
    body: JSON.stringify({ borrower, loan_id: loanId, amount }),
  });

  if (response.headers.get('X-Idempotent-Replayed') === 'true') {
    console.log('Replayed from cache — no duplicate submission');
  }

  return response.json();
}
```

---

## Implementation details

The idempotency middleware lives in `backend/src/middleware/idempotency.ts` and is applied to the repay router in `backend/src/routes/loanRepayment.ts`. Stored responses are persisted in the **database** (the `idempotency_keys` table), keyed by the raw header value, and record:

| Field | Description |
|-------|-------------|
| `key` | Raw `Idempotency-Key` header value (unique) |
| `status` | Original HTTP status code |
| `body` | Original JSON response body |
| `created_at` | Timestamp of first storage |
| `expires_at` | Timestamp after which the entry is evicted (24 h TTL) |

Because the store is database-backed, keys are **shared across all backend instances**, so a retry can be served by any process behind a load balancer. Expired entries are ignored on read and cleaned up periodically.

Concurrent requests with the same key are serialised by a unique constraint on `key`: the first request inserts a reservation row, and any duplicate that arrives while it is in flight waits for the stored response instead of executing the repayment again.

---

## Related

- [API Error Code Reference](../api-error-codes.md)
- [How to Repay a Loan](repay-loan.md)
- OpenAPI spec: `backend/openapi.json` — `/loan/repay` entry documents the header and replay response headers
