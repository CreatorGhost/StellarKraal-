# Security Model

This document describes the security model of the application: how users and services are authenticated, how authorization decisions are made, where trust boundaries lie, and which threats are explicitly out of scope. It is intended to support security reviews and onboarding.

> **Review status:** This document requires review by at least one contributor other than the author before it is considered final. See [Review](#review) at the end of this document.

---

## 1. Scope

This document covers:

- The backend HTTP API and its authentication/authorization mechanisms
- The frontend web application (browser)
- The Soroban smart contract(s) deployed on Stellar
- Interactions with Stellar RPC / Horizon and the application database

It does **not** cover the security of the Stellar network itself, the Soroban runtime, or third-party infrastructure beyond the trust assumptions stated below.

---

## 2. Assets and Security Goals

| Asset | Goal |
| --- | --- |
| User accounts and wallet bindings | Integrity, authenticity |
| Access and refresh tokens | Confidentiality, integrity, revocation |
| API keys | Confidentiality, integrity, scoping |
| Contract state (e.g. loans, roles) | Integrity, availability |
| Admin functionality | Restricted to authorized admins only |
| User personal data | Confidentiality, minimization |

---

## 3. Authentication

The API supports two authentication mechanisms: **wallet-based login** for end users and **API keys** for programmatic/admin access.

### 3.1 Wallet challenge / signature login

Users authenticate by proving control of a Stellar account keypair. The flow is:

1. **Challenge request** — The client requests a challenge for its public key (`GET/POST /auth/challenge`). The backend generates a random, single-use nonce, stores it with an expiry (short TTL, on the order of minutes), and returns it.
2. **Signing** — The client signs the challenge message with the wallet's private key (e.g. via Freighter or another wallet). The private key never leaves the client.
3. **Verification** — The client submits the public key, challenge, and signature to the login endpoint. The backend:
   - verifies the challenge exists, has not expired, and has not been used before (single-use, consumed on verification),
   - verifies the signature against the public key using the Stellar/Soroban signature scheme,
   - rejects replayed or mismatched challenges.
4. **Session issuance** — On success, the backend issues an access token and a refresh token (see §3.2) and binds them to the user record for that public key.

**Properties:**

- Challenges are random, single-use, and time-limited to prevent replay attacks.
- The server never sees or stores private keys.
- Login is bound to the exact public key that signed the challenge.

### 3.2 Token lifecycle (JWT access token + refresh token)

**Access token**

- Format: signed JWT (HS256 or equivalent), containing the subject (user id / public key), role, and standard claims (`iat`, `exp`).
- TTL: short-lived (default on the order of 15 minutes; configurable via environment).
- Transport: `Authorization: Bearer <token>` header.
- Validation: signature, expiry, and blocklist check on every request.

**Refresh token**

- Opaque random token (not a JWT), high entropy.
- **Hashed at rest**: only a cryptographic hash (e.g. SHA-256) of the refresh token is stored in the database; the plaintext is returned to the client once and never persisted server-side.
- **Rotation**: each refresh exchanges the old refresh token for a new access token and a new refresh token. The old refresh token is invalidated on use.
- **Reuse detection**: presenting an already-rotated refresh token is treated as a compromise signal; the token family/session is revoked.
- TTL: longer-lived than the access token (default on the order of days/weeks; configurable).
- Storage on the client: refresh tokens should be stored in an `HttpOnly`, `Secure`, `SameSite` cookie or equivalent secure storage, not in `localStorage`.

**Revocation / blocklist**

- Access tokens are stateless JWTs, so revocation is handled via a **token blocklist** (keyed by token id / `jti` or token hash) checked during authentication.
- Logout, refresh-token reuse detection, and admin-initiated revocation add the relevant token(s) to the blocklist until their natural expiry.
- Blocklist entries may be stored in the database or a shared cache; entries expire automatically once the token's `exp` has passed.

### 3.3 API key authentication

- API keys are used for programmatic access and for admin operations (see §4.3).
- Keys are high-entropy random strings, shown to the user **once** at creation time.
- Only a **hash** of the API key is stored server-side; lookup is performed by hashing the presented key.
- Keys carry metadata: owner (user id), role/scope, creation time, optional expiry, and revocation status.
- Keys can be revoked; revoked keys are rejected immediately.
- API keys are presented via a dedicated header (e.g. `X-API-Key`) and are subject to the same authorization checks as user tokens.

---

## 4. Authorization

### 4.1 Roles

The system defines two primary roles:

| Role | Description | Capabilities |
| --- | --- | --- |
| `borrower` | Default role for wallet-authenticated users | Create and view **own** loans/records; manage **own** API keys; read own profile. Cannot access other users' data or admin endpoints. |
| `admin` | Privileged operator | All borrower capabilities, plus: view/manage all users and loans, revoke tokens/keys, manage contract-level admin actions, access admin-only endpoints. |

Role is embedded in the access token and re-checked server-side on every request; it is never trusted from client-supplied request bodies.

### 4.2 `requireRole` middleware

- Authorization is enforced by a `requireRole(...roles)` middleware applied to protected routes.
- The middleware runs **after** authentication, reads the authenticated principal (from JWT or API key), and rejects requests whose role is not in the allowed set with `403 Forbidden`.
- Unauthenticated requests to protected routes receive `401 Unauthorized`.
- Route definitions must explicitly declare required roles; default-deny is preferred — new routes should not be reachable without an explicit role check.

### 4.3 Admin API key

- Admin operations may be performed with an admin-scoped API key in addition to an admin user JWT.
- The admin API key is provisioned via environment/secret configuration, never committed to source control, and should be rotated periodically.
- Possession of the admin API key grants admin privileges; it must be treated as a high-value secret and stored only in a secret manager.

### 4.4 API key ownership

- Every API key is owned by a user and inherits (at most) that user's role.
- A user may only list, use, and revoke **their own** API keys.
- Ownership is enforced server-side by comparing the key's owner id to the authenticated principal; admin keys are the only exception and are managed separately.
- A key cannot be used to escalate beyond its owner's role.

---

## 5. Trust Boundaries

```
┌────────────────────┐        ┌────────────────────┐        ┌────────────────────┐
│  Frontend/Browser  │  HTTPS │   Backend API      │  RPC   │  Soroban Contract  │
│  (untrusted input) │───────▶│  (trusted core)    │───────▶│  (on-chain state)  │
└────────────────────┘        └─────────┬──────────┘        └─────────┬──────────┘
                                        │                             │
                                        │ SQL                         │ reads/writes
                                        ▼                             ▼
                              ┌────────────────────┐        ┌────────────────────┐
                              │     Database       │        │  Stellar RPC /     │
                              │  (trusted store)   │        │  Horizon (external)│
                              └────────────────────┘        └────────────────────┘
```

### 5.1 Frontend / browser → Backend API

- **Trust level:** The browser is **untrusted**. All input from the client (headers, bodies, query params, tokens) must be validated and authorized server-side.
- **Boundary controls:**
  - TLS for all traffic.
  - CORS restricted to known origins.
  - Authentication via Bearer JWT / API key; authorization enforced server-side.
  - Input validation and schema checks on every endpoint.
  - Rate limiting on authentication and sensitive endpoints.
- The frontend must never be trusted to enforce authorization; it only hides UI for convenience.

### 5.2 Backend API → Database

- **Trust level:** The database is a trusted internal store, but queries must still be parameterized to prevent injection.
- **Boundary controls:**
  - Least-privilege DB credentials.
  - Parameterized queries / ORM.
  - Secrets (DB URL, JWT signing key, admin API key) supplied via environment/secret manager, never hardcoded.
  - Sensitive values (refresh tokens, API keys) stored only as hashes.

### 5.3 Backend API → Soroban contract

- **Trust level:** The contract is the **source of truth** for on-chain state (e.g. loans, roles). The backend treats contract responses as authoritative but validates their shape.
- **Boundary controls:**
  - Contract calls are signed with a backend service key; that key's privileges should be minimal.
  - Contract enforces its own authorization (e.g. `require_auth` on the relevant address) — the backend cannot bypass on-chain checks.
  - Backend must not assume a transaction succeeded until confirmed on-chain.

### 5.4 Backend API → Stellar RPC / Horizon

- **Trust level:** External infrastructure. Responses are treated as untrusted input and validated.
- **Boundary controls:**
  - TLS to RPC/Horizon endpoints.
  - Timeouts and retries; failure to reach RPC must fail closed for operations that depend on chain state.
  - Do not trust unverified RPC responses for authorization decisions without cross-checking signatures/state.

### 5.5 Contract ↔ Stellar network

- The contract relies on the Soroban runtime and Stellar consensus for execution integrity and on `require_auth` for caller authorization. These are trusted by assumption (see §6).

---

## 6. Known Limitations and Out-of-Scope Threats

### Known limitations

- **Stateless JWT revocation window:** Access tokens remain valid until expiry unless blocklisted. Revocation depends on the blocklist being consulted on every request; if the blocklist store is unavailable, the system should fail closed for revoked-token checks.
- **Challenge storage:** Challenges must be stored with single-use semantics; a compromised challenge store could allow replay within the challenge TTL.
- **Refresh token theft:** A stolen refresh token can be used until rotation/reuse detection triggers; clients must store refresh tokens securely.
- **API key leakage:** API keys are bearer credentials; leakage grants the key's privileges until revoked. Rotation is manual.
- **Admin API key is a single shared secret** unless per-admin keys are provisioned; compromise grants full admin access.
- **No multi-factor authentication** beyond wallet signature possession.
- **Rate limiting** is best-effort and not a substitute for upstream DDoS protection.
- **Clock skew** can affect JWT expiry and challenge expiry checks; servers should use NTP.

### Out-of-scope threats

- Compromise of the Stellar network, Soroban runtime, or validator set.
- Compromise of the user's device, browser extensions, or wallet software (including private key theft on the client).
- Compromise of third-party RPC/Horizon providers beyond the validation controls above.
- Physical access attacks and social engineering.
- Side-channel attacks on cryptographic primitives.
- Denial-of-service at the network/infrastructure layer (handled by hosting/provider controls).
- Supply-chain compromise of dependencies (mitigated by dependency review, not covered here).

---

## 7. Review

This document must be reviewed by **at least one contributor other than the author** before being considered final. Reviewers should verify that:

- The authentication and token lifecycle description matches the implementation.
- Role permissions and `requireRole` usage match the route definitions.
- Trust boundaries and limitations are accurate and complete.

| Role | Name | Date | Status |
| --- | --- | --- | --- |
| Author | _TBD_ | _TBD_ | Draft |
| Reviewer | _TBD_ | _TBD_ | Pending |

---

## 8. Related Documents

- [`SECURITY.md`](../../SECURITY.md) — vulnerability reporting and security policy
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>