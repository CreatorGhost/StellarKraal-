# StellarKraal (Handsoff)

StellarKraal is a **Soroban-based lending protocol on Stellar** for collateralised livestock loans. Borrowers register livestock as collateral and request loans; lenders approve and fund them; the full loan lifecycle is enforced on-chain by a Soroban smart contract, with a React/Next.js frontend for signing and submitting transactions and a Node.js backend for indexing, notifications, and APIs.

**Why it matters:** livestock is a major store of value for under-served communities, but it is illiquid. StellarKraal turns it into usable credit with transparent, on-chain loan terms, deterministic loan state transitions, and a health-factor-based liquidation mechanism — all settled on Stellar in seconds for fractions of a cent.

**Get productive in under 30 minutes:** follow the [Quick Start](#quick-start) — clone, configure `.env`, run one validation script, and start the full stack with Docker Compose.

## Table of Contents

- [Project Summary](#project-summary)
- [Quick Start](#quick-start)
  - [Prerequisites](#prerequisites)
  - [Step 1 — Clone the repository](#step-1--clone-the-repository)
  - [Step 2 — Configure environment variables](#step-2--configure-environment-variables)
  - [Step 3 — Validate your environment](#step-3--validate-your-environment)
  - [Step 4 — Start the full stack](#step-4--start-the-full-stack)
  - [Step 5 — Verify everything is running](#step-5--verify-everything-is-running)
  - [Environment variables reference](#environment-variables-reference)
  - [How `env_file` works in Docker Compose](#how-env_file-works-in-docker-compose)
  - [Hot reload (recommended for development)](#hot-reload-recommended-for-development)
  - [Pulling pre-built images (Apple Silicon / arm64)](#pulling-pre-built-images-apple-silicon--arm64)
  - [Run without Docker](#run-without-docker)
- [Troubleshooting](#troubleshooting)
- [Architecture](#architecture)
  - [Loan State Machine](#loan-state-machine)
  - [Liquidation Mechanism](#liquidation-mechanism)
  - [In-app Notification Center](#in-app-notification-center)
  - [Architecture Decision Records](#architecture-decision-records)
- [Development Workflow](#development-workflow)
  - [Development Scripts](#development-scripts)
  - [OpenAPI Specification Generation](#openapi-specification-generation)
  - [Lighthouse CI](#lighthouse-ci)
  - [Security & Vulnerability Management](#security--vulnerability-management)
  - [Staging Environment](#staging-environment)
- [Contribution Guidelines](#contribution-guidelines)
- [Documentation](#documentation)
- [User Guides](#user-guides)

## Project Summary

| Area | What it does |
|---|---|
| **Smart contract** (`contracts/stellarkraal`) | Soroban contract that owns the loan state machine, emits a contract event for every transition, and enforces liquidation rules. |
| **Backend** (`backend`) | Node.js/TypeScript API (`/api/v1`, GraphQL v2), contract event listener, webhook delivery, audit logging, and Prometheus metrics. |
| **Frontend** (`frontend`) | Next.js 14 + Tailwind CSS app with Freighter wallet integration for signing and submitting transactions. |
| **Infrastructure** | Docker Compose for local development, GitHub Actions for CI and staging deployment against Stellar testnet. |

## Quick Start

This is the fastest path to a running local stack. It works on **macOS**, **Linux**, and **Windows WSL** (use WSL 2 with Ubuntu; native Windows shells are not supported for the shell scripts).

### Prerequisites

Install the following before you begin. Minimum versions are enforced by the setup scripts and CI.

| Tool | Minimum version | Why it is needed | Install |
|------|-----------------|------------------|---------|
| Node.js | **20.x** | Backend, frontend, and root scripts | [nodejs.org](https://nodejs.org/) or `nvm install 20` |
| npm | **10.x** (bundled with Node 20) | Dependency management | — |
| Docker Engine | **24+** | Containerised local stack | [docs.docker.com](https://docs.docker.com/get-docker/) |
| Docker Compose | **v2** (`docker compose`) | Orchestrates backend, frontend, and observability | Bundled with Docker Desktop / Docker Engine 24+ |
| Git | **2.40+** | Cloning and contributing | [git-scm.com](https://git-scm.com/downloads) |
| Rust toolchain | **1.78+** | Building and testing the Soroban contract | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| `wasm32-unknown-unknown` target | matching your Rust toolchain | Soroban contract compilation | `rustup target add wasm32-unknown-unknown` |
| Stellar CLI | **22.x** | Deploying and invoking contracts | `cargo install --locked stellar-cli --features opt` |
| Freighter | latest | Browser wallet for signing transactions | [freighter.app](https://www.freighter.app/) (browser extension) |

> **Windows users:** install [WSL 2](https://learn.microsoft.com/windows/wsl/install) with Ubuntu, install Docker Desktop with the WSL 2 backend enabled, and run every command below inside the WSL shell. Keep the repository inside the WSL filesystem (e.g. `~/projects/StellarKraal-`), not under `/mnt/c`, for acceptable file-watch performance.

Verify your toolchain (expected output shown in comments):

```bash
node --version    # v20.x or higher
npm --version     # 10.x or higher
docker --version  # Docker version 24.x or higher
docker compose version  # Docker Compose version v2.x
rustc --version   # rustc 1.78.x or higher
rustup target list --installed | grep wasm32-unknown-unknown  # wasm32-unknown-unknown
stellar --version # stellar 22.x or higher
```

### Step 1 — Clone the repository

```bash
git clone https://github.com/<your-username>/StellarKraal-.git
cd StellarKraal-
```

**Verify:** `ls` should list `backend/`, `frontend/`, `contracts/`, `docker-compose.yml`, and `.env.example`.

### Step 2 — Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in the required values (see [Environment variables reference](#environment-variables-reference)). Every variable in `.env.example` has an inline comment explaining what it does and which values are safe for local development.

**Verify:** `test -f .env && echo ".env present"` prints `.env present`.

### Step 3 — Validate your environment

```bash
./scripts/check-env.sh
```

The script confirms all required variables are set, warns about insecure defaults, and checks that the core ports (3000, 3001) are free. Fix any reported issues before continuing.

**Expected output:**

```
✔ .env found
✔ Required variables set
✔ Ports 3000 and 3001 are free
Environment looks good.
```

### Step 4 — Start the full stack

```bash
docker compose up --build
```

The first build takes a few minutes while images are built and dependencies installed. Leave this terminal running.

**Expected output (tail):**

```
backend-1   | Server listening on http://localhost:3001
frontend-1  | ready - started server on 0.0.0.0:3000, url: http://localhost:3000
```

### Step 5 — Verify everything is running

In a second terminal:

```bash
curl http://localhost:3001/health
```

**Expected output:**

```json
{"status":"ok"}
```

Then open [http://localhost:3000](http://localhost:3000) in your browser — you should see the StellarKraal landing page with the notification bell in the header.

Optional contract check (requires Stellar CLI):

```bash
cd contracts/stellarkraal
cargo test
```

**Expected output:** all tests pass (`test result: ok.`).

You are now ready to develop. See [Hot reload](#hot-reload-recommended-for-development) for the development workflow.

### Environment variables reference

All services read their configuration from the single root `.env` file. The table below lists the required variables; `.env.example` documents every variable, including optional ones.

| Variable | Required | Description | Example |
|---|---|---|---|
| `NEXT_PUBLIC_NETWORK` | yes | Stellar network to use | `testnet` |
| `RPC_URL` | yes | Soroban JSON-RPC endpoint | `https://soroban-testnet.stellar.org` |
| `CONTRACT_ID` | yes | Deployed Soroban contract ID | `G...` |
| `PORT` | yes | Backend service port | `3001` |
| `NEXT_PUBLIC_API_URL` | yes | Frontend API base URL | `http://localhost:3001` |
| `SHUTDOWN_TIMEOUT_MS` | no | Graceful shutdown drain timeout in ms (min 1000, default 10000). On SIGTERM/SIGINT the server stops accepting new connections and waits up to this duration for in-flight requests to complete before forcing exit. See [docs/backend/graceful-shutdown.md](docs/backend/graceful-shutdown.md). | `10000` |

### How `env_file` works in Docker Compose

`docker-compose.yml` declares an `env_file: .env` directive on **every service**, so each container automatically loads the shared root `.env` file at startup. You configure variables in exactly one place — no per-service duplication and no configuration drift between the backend, frontend, and observability services.

- **Local development:** edit `.env`, then restart with `docker compose up` (or `docker compose restart`).
- **Staging:** `docker-compose.staging.yml` layers on top of the base file and overrides **only staging-specific variables** (for example the testnet RPC endpoint and staging API URLs). Everything else is inherited from `.env`.
- **Never commit `.env`.** Only `.env.example` is tracked; it lists every required variable with inline comments.

### Hot reload (recommended for development)

The repository includes a `docker-compose.override.yml` that is automatically picked up by Docker Compose. It mounts source directories as volumes and runs watch-mode commands so changes are reflected instantly without rebuilding:

- **Backend:** `ts-node-dev` watches `./backend/src/` and restarts on changes.
- **Frontend:** `next dev` enables Next.js Fast Refresh from `./frontend/src/`.

Simply run the same command — the override applies automatically:

```bash
docker compose up --build
```

To run without hot-reload (production-parity images only):

```bash
docker compose -f docker-compose.yml up --build
```

See [docs/guides/docker.md](docs/guides/docker.md) for full details.

### Pulling pre-built images (Apple Silicon / arm64)

GHCR images are published as multi-arch manifests covering `linux/amd64` and `linux/arm64`. Docker Desktop on Apple Silicon automatically selects the native arm64 layer — no `--platform` flag needed.

```bash
# Pull latest images (arm64 selected automatically on Apple Silicon)
docker pull ghcr.io/teslims2/stellarkraal-backend:main
docker pull ghcr.io/teslims2/stellarkraal-frontend:main

# Or run directly — Docker resolves the correct arch from the manifest
docker run --rm -p 3001:3001 ghcr.io/teslims2/stellarkraal-backend:main
docker run --rm -p 3000:3000 ghcr.io/teslims2/stellarkraal-frontend:main
```

To verify you received the native arm64 image:

```bash
docker inspect ghcr.io/teslims2/stellarkraal-backend:main | grep Architecture
# Should print: "Architecture": "arm64"
```

### Run without Docker

#### Backend

```bash
cd backend
npm install
npm run build
npm start
```

**Verify:** `curl http://localhost:3001/health` returns `{"status":"ok"}`.

#### Frontend

```bash
cd frontend
npm install
npm run dev
```

**Verify:** open [http://localhost:3000](http://localhost:3000).

#### Smart contract tests

```bash
cd contracts/stellarkraal
cargo test
```

**Verify:** all tests pass (`test result: ok.`).

## Troubleshooting

The five most common first-time setup errors:

| Symptom | Cause | Resolution |
|---------|-------|------------|
| `nvm: command not found` | nvm not installed or not loaded in your shell | Install via the [nvm install guide](https://github.com/nvm/nvm#installing-and-updating), restart your shell, then `nvm install 20 && nvm use 20`. |
| `npm ERR! code ERESOLVE` | Node version mismatch (Node < 20) | Check `node --version` is v20+. Run `nvm use 20`, delete `node_modules` and `package-lock.json` in the affected package, then re-run `npm install`. |
| `sqlite3` native build error (`node-gyp` / missing `make`/`g++`) | Missing native build tools | Install build tools (`sudo apt install build-essential python3` on Ubuntu/WSL, `xcode-select --install` on macOS), then `npm rebuild sqlite3`. See [local-setup.md](docs/development/local-setup.md). |
| `stellar: command not found` | `~/.cargo/bin` not on `PATH` | Add `export PATH="$HOME/.cargo/bin:$PATH"` to `~/.bashrc` / `~/.zshrc`, restart the shell, and confirm with `stellar --version`. |
| `PORT already in use` (3000 or 3001) | Another process is bound to the port | Stop the conflicting process (`lsof -i :3001` then `kill <pid>`) or change `PORT` / the frontend port in `.env` and restart. |

For anything else, see the full **[docs/troubleshooting.md](docs/troubleshooting.md)**, which also covers runtime issues (RPC connectivity, CORS, JWT errors, Docker health checks), contract invocation errors, and database migration conflicts.

## Architecture

### Loan State Machine

- A notification bell icon in the header shows an unread count badge.
- Clicking the bell opens a dropdown listing recent loan lifecycle events.
- Each notification includes a timestamp, event description, and a link to the related loan.
- Notifications can be marked as read individually or all at once.

## Loan State Machine

The loan lifecycle is modeled as a state machine. Each transition is emitted as a Soroban contract event so that off-chain listeners can reconstruct loan state deterministically.

### States

| State | Description | Entry conditions | Exit conditions |
| --- | --- | --- | --- |
| `Requested` | Borrower has created a loan request | `request_loan` succeeds | `approve_loan` (→ `Approved`), `cancel_loan` (→ `Cancelled`), `expire_loan` after deadline (→ `Expired`) |
| `Approved` | Lender has approved the request | `approve_loan` succeeds on a `Requested` loan | `fund_loan` (→ `Funded`), `cancel_loan` (→ `Cancelled`), `expire_loan` after deadline (→ `Expired`) |
| `Funded` | Principal has been disbursed to the borrower | `fund_loan` succeeds on an `Approved` loan | `repay_loan` (→ `Repaid`), `mark_default` after due date (→ `Defaulted`) |
| `Repaid` | Borrower has repaid principal plus interest | `repay_loan` succeeds on a `Funded` loan | Terminal |
| `Defaulted` | Loan passed its due date without repayment | `mark_default` succeeds on a `Funded` loan | Terminal |
| `Cancelled` | Loan was cancelled before funding | `cancel_loan` succeeds on a `Requested` or `Approved` loan | Terminal |
| `Expired` | Loan request expired before approval/funding | `expire_loan` succeeds after the deadline | Terminal |

### Transition → Event Mapping

Every successful transition emits exactly one Soroban contract event. The event topic is `("loan", <event_name>)` and the payload is the loan record plus transition-specific fields.

| Transition | Contract event | Payload |
| --- | --- | --- |
| `Requested` (create) | `loan_requested` | `{ loan_id, borrower, principal, interest_rate, deadline }` |
| `Requested` → `Approved` | `loan_approved` | `{ loan_id, lender, approved_at }` |
| `Approved` → `Funded` | `loan_funded` | `{ loan_id, lender, funded_at, amount }` |
| `Funded` → `Repaid` | `loan_repaid` | `{ loan_id, borrower, repaid_at, amount }` |
| `Funded` → `Defaulted` | `loan_defaulted` | `{ loan_id, defaulted_at }` |
| `Requested`/`Approved` → `Cancelled` | `loan_cancelled` | `{ loan_id, cancelled_by, cancelled_at }` |
| `Requested`/`Approved` → `Expired` | `loan_expired` | `{ loan_id, expired_at }` |

### Invalid Transitions

Attempting a transition that is not allowed from the current state fails with a typed contract error and emits no event.

| Attempted transition | Error |
| --- | --- |
| `approve_loan` on non-`Requested` loan | `LoanError::InvalidState` |
| `fund_loan` on non-`Approved` loan | `LoanError::InvalidState` |
| `repay_loan` on non-`Funded` loan | `LoanError::InvalidState` |
| `mark_default` before due date or on non-`Funded` loan | `LoanError::InvalidState` / `LoanError::NotYetDue` |
| `cancel_loan` on `Funded`/terminal loan | `LoanError::InvalidState` |
| `expire_loan` before deadline | `LoanError::NotYetExpired` |
| Any transition on a terminal loan | `LoanError::InvalidState` |

### Lifecycle Timing Diagram

```
Requested ──approve──▶ Approved ──fund──▶ Funded ──repay──▶ Repaid
    │                      │                  │
    ├──cancel──▶ Cancelled │                  └──mark_default──▶ Defaulted
    └──expire──▶ Expired ◀─┘
```

Full documentation: [Loan State Machine](docs/protocol/loan-state-machine.md)

## Liquidation Mechanism

A loan becomes liquidatable when its **health factor (HF)** falls below `1.0`:

```
HF = (collateral_value × liquidation_threshold) / outstanding_debt
```

Liquidations are **partial**: a liquidator repays a portion of the outstanding debt and receives a proportional slice of collateral plus a **liquidation bonus**. The bonus is paid out of the seized collateral, so the borrower's remaining position is reduced but not wiped out unless the liquidator repays the full debt.

### Liquidation bonus

```
collateral_seized = debt_repaid × (1 + liquidation_bonus)
bonus_paid        = debt_repaid × liquidation_bonus
```

- `liquidation_bonus` is a protocol parameter (e.g. `0.05` = 5%).
- The bonus is **distributed to the liquidator** as extra collateral value on top of the debt they repaid; the protocol does not take a cut of the bonus.
- Seized collateral is deducted from the borrower's collateral balance at the appraised value used for the HF calculation.

### Worked examples (partial liquidation)

Assume `liquidation_threshold = 0.80` and `liquidation_bonus = 0.05` throughout.

**Example 1 — small partial liquidation**

| Field | Value |
|---|---|
| Collateral value | 10,000 |
| Outstanding debt | 8,500 |
| HF before | (10,000 × 0.80) / 8,500 = **0.94** (liquidatable) |
| Debt repaid by liquidator | 1,000 |
| Collateral seized | 1,000 × 1.05 = **1,050** |
| Bonus to liquidator | 1,000 × 0.05 = **50** |
| Collateral after | 10,000 − 1,050 = 8,950 |
| Debt after | 8,500 − 1,000 = 7,500 |
| HF after | (8,950 × 0.80) / 7,500 = **0.955** (still liquidatable) |

**Example 2 — partial liquidation that restores health**

| Field | Value |
|---|---|
| Collateral value | 10,000 |
| Outstanding debt | 8,500 |
| HF before | **0.94** (liquidatable) |
| Debt repaid by liquidator | 2,500 |
| Collateral seized | 2,500 × 1.05 = **2,625** |
| Bonus to liquidator | 2,500 × 0.05 = **125** |
| Collateral after | 10,000 − 2,625 = 7,375 |
| Debt after | 8,500 − 2,500 = 6,000 |
| HF after | (7,375 × 0.80) / 6,000 = **0.983** (still liquidatable) |

**Example 3 — partial liquidation that clears the re-liquidation threshold**

| Field | Value |
|---|---|
| Collateral value | 10,000 |
| Outstanding debt | 8,500 |
| HF before | **0.94** (liquidatable) |
| Debt repaid by liquidator | 3,500 |
| Collateral seized | 3,500 × 1.05 = **3,675** |
| Bonus to liquidator | 3,500 × 0.05 = **175** |
| Collateral after | 10,000 − 3,675 = 6,325 |
| Debt after | 8,500 − 3,500 = 5,000 |
| HF after | (6,325 × 0.80) / 5,000 = **1.012** (safe) |

### Avoiding re-liquidation

After a partial liquidation the borrower remains exposed unless the resulting health factor is **strictly greater than `1.0`** (the protocol's `re_liquidation_threshold`). A position with `HF ≤ 1.0` can be liquidated again in the next block. Borrowers should either:

- repay enough debt themselves, or
- add collateral,

so that `HF > 1.0` after any liquidation event. In Example 3 above the borrower ends at `HF = 1.012` and is no longer liquidatable; Examples 1 and 2 leave the position below `1.0` and open to further partial liquidations.

### Liquidator's guide

1. **Monitor** — watch for loans whose `HF < 1.0` (the backend exposes this via the loan status endpoint and the `at_risk` state).
2. **Choose a repayment amount** — any amount up to the outstanding debt. Repaying more seizes more collateral and pushes the borrower's HF higher.
3. **Trigger** — call `liquidate(loan_id, amount)` on the Soroban contract (or use the frontend liquidation action). The contract transfers `amount` of the debt asset from the liquidator, marks the loan `Liquidated` if fully repaid, and otherwise keeps it `Active`/`at_risk`.
4. **Receive collateral** — the contract transfers `amount × (1 + liquidation_bonus)` of collateral value to the liquidator. Profit is `bonus_paid` minus any transaction fees and slippage on converting seized collateral back to the debt asset.
5. **Verify** — confirm the borrower's post-liquidation HF. If it is still `≤ 1.0`, the position can be liquidated again.

## Development Workflow

### Development Scripts

Run the following from the repository root:

```bash
npm run test:contract
npm run test:backend
npm run test:frontend
```

### OpenAPI Specification Generation

`backend/openapi.json` is generated from the `@openapi` annotations on the route handlers. Whenever you add, change, or remove an endpoint (or edit its annotations), regenerate the spec **before committing**:

```bash
cd backend
npm run openapi:generate   # regenerate openapi.json from route annotations
npm run openapi:sync       # sync the spec version with package.json (if needed)
```

Commit the updated `backend/openapi.json` alongside your code changes. CI runs `npm run openapi:generate` and diffs the result against the committed spec — **the build fails if `backend/openapi.json` is out of sync** with the route annotations or the `package.json` version.

### Lighthouse CI

Performance thresholds are enforced in `frontend/lighthouserc.js`. The CI Lighthouse job runs against the built app and **fails the build** if any score falls below:

| Category | Minimum Score |
|---|---|
| Performance | 80 |
| Accessibility | 90 |
| Best Practices | 90 |
| SEO | 80 |

Scores are reported as a GitHub Actions step summary.

### Security & Vulnerability Management

Dependencies are scanned automatically:

- **Dependabot** monitors `backend/`, `frontend/`, and `contracts/stellarkraal/` packages weekly. PRs are labelled `dependencies` and `security`. See [docs/guides/dependabot.md](docs/guides/dependabot.md) for the triage/merge process.
- **npm audit** runs every Monday via the [`npm-audit`](.github/workflows/npm-audit.yml) workflow. The workflow fails if any `high` or `critical` severity vulnerability is found.

To run an audit locally:

```bash
cd backend && npm audit --audit-level=high
cd frontend && npm audit --audit-level=high
```

To report a security vulnerability, please read [SECURITY.md](SECURITY.md) for our full vulnerability disclosure policy, reporting instructions, response timeline, and safe harbour statement.

### Staging Environment

The staging environment is a full deployment of the protocol against **Stellar testnet**, used to validate changes before they reach production. It is configured as a GitHub Actions environment named `staging` and is protected by required reviewers.

For the complete guide — including how to create the `staging` environment, how to rotate each required secret and the impact of each on the running system, a deployment verification checklist (health checks, smoke tests, Stellar testnet checks), and the differences between staging and production configuration (including RPC endpoints) — see **[docs/deployment/staging-deployment.md](docs/deployment/staging-deployment.md)**.

## Contribution Guidelines

This repository uses a documented contribution workflow. See [CONTRIBUTING.md](CONTRIBUTING.md) for branch naming, commit style, PR template, and code review expectations.

New contributors should start with the **[Contributing Quickstart](docs/development/contributing-quickstart.md)** — a step-by-step guide verified on Ubuntu 22.04 and macOS that covers prerequisites, cloning, running tests, and opening your first PR.

### Pull Request Checklist

- [ ] Branch created from latest `main`
- [ ] Commit messages follow Conventional Commits
- [ ] Tests run successfully locally
- [ ] Documentation updated when necessary

## Documentation

| Document | Description |
|---|---|
| [User Guides — start here](docs/guides/README.md) | Landing page for the borrower journey, flow diagram, recommended reading order, and Getting Started checklist |
| [Loan State Machine](docs/protocol/loan-state-machine.md) | All loan states, valid transitions, triggering events, and on-chain event mapping |
| [API Quickstart](docs/guides/api-quickstart.md) | Base URL, auth flow, and common `/api/v1` operations |
| [API v1 Reference](docs/API_V1_REFERENCE.md) | Generated reference for every `/api/v1` operation, schema, example, status code, and authentication requirement |
| [GraphQL API v2 Reference](docs/graphql-api-v2.md) | GraphQL schema, query examples, authentication, pagination, and REST v1 migration guide |
| [Freighter Wallet Integration](docs/guides/freighter-integration.md) | `freighterClient.ts` API, connect/sign/disconnect flow, mock API for testing, and network mismatch detection |
| [Rate limits](docs/guides/rate-limits.md) | Global, auth, read, and write tiers; headers and retry behavior |
| [Liquidation Mechanism](docs/protocol/liquidation.md) | Health factor formula, liquidation threshold, partial liquidation examples |
| [Smart Contract Interface](docs/contracts/stellarkraal-interface.md) | Soroban contract public API, error codes, state changes, and CLI invocation guide |
| [Contract Event Listener](docs/guides/contract-event-listener.md) | Polling interval, ledger cursor tracking, event handling pipeline, and structured logging |
| [Audit Middleware](docs/guides/audit-middleware.md) | What is logged (method, path, status, duration, user), the `redact` function, PII masking, and how to add new audit fields |
| [Event Listener Lifecycle](docs/guides/event-listener-lifecycle.md) | When `startEventListener`/`stopEventListener` are called, how missed events replay on restart, and polling interval config |
| [Contract API Docs](https://teslims2.github.io/StellarKraal-/contracts/) | Auto-generated `cargo doc` reference published to GitHub Pages |
| [Observability Stack](docs/observability.md) | Prometheus metrics, Loki/Promtail logs, Grafana dashboards, alert rules, and how to extend each |
| [API Error Code Reference](docs/api-error-codes.md) | All HTTP status codes, application error codes, and contract error codes with descriptions |
| [CORS Configuration](docs/cors-configuration.md) | Allowed origins strategy, per-environment setup, and troubleshooting |
| [Docker Compose Services](docs/docker-compose-services.md) | Service dependencies, startup order, health checks, and volumes |
| [Performance Tuning Guide](docs/performance-tuning.md) | Environment variables, DB tuning, caching, and profiling guidance |
| [Threat Model](docs/security/threat-model.md) | Key attack surfaces (JWT forgery, oracle manipulation, re-entrancy, webhook replay), mitigations, and residual risk register |

## User Guides

Step-by-step guides for borrowers are in [`docs/guides/`](docs/guides/).

| Guide | Description |
|---|---|
| [Register Livestock as Collateral](docs/guides/register-collateral.md) | Step-by-step guide (English + Kiswahili) for registering animals and requesting a loan |
| [API Integration Tutorial](docs/guides/api-integration-tutorial.md) | How an external app can register collateral, request a loan, and monitor loan status via webhooks |
| [Webhook Payload Reference](docs/guides/webhooks.md) | JSON schemas, example payloads, signature verification, and encrypted-delivery guide for all event types |
| [How to Request a Loan](docs/guides/request-loan.md) | Walks through all four wizard steps: Collateral, Amount, Review, Confirm. Explains LTV, health factor, and origination fee in plain language. |
| [How to Repay a Loan](docs/guides/repay-loan.md) | Covers partial vs full repayment, how repayment improves the health factor, repayment deadlines, and a repayment calculator example. |
| [Understanding Liquidation](docs/guides/understanding-liquidation.md) | Borrower-facing explainer of the health factor, when liquidation occurs, worked numeric example, and how to avoid it. |
| [Accessibility Guide](docs/guides/accessibility.md) | ARIA usage patterns, testing commands, common mistakes, and pre-PR checklist for accessible components. |

See also: [Help & Guides page](/help) in the app.

## Architecture Decision Records

Key design decisions are documented as ADRs in [`docs/adr/`](docs/adr/).

| ADR | Title | Status |
|-----|-------|--------|
| [ADR-001](docs/adr/ADR-001-soroban.md) | Use Soroban for On-Chain Loan Lifecycle Management | Accepted |
| [ADR-002](docs/adr/ADR-002-jwt-auth.md) | JWT-Based Authentication Strategy | Accepted |
| [ADR-003](docs/adr/ADR-003-sqlite.md) | SQLite as the Off-Chain Database | Accepted |
| [ADR-004](docs/adr/ADR-004-nextjs-tailwind.md) | Next.js 14 + Tailwind CSS for the Frontend | Accepted |
| [ADR-005](docs/adr/ADR-005-collateral-appraisal-model.md) | Off-chain collateral appraisal model | Accepted |
| [ADR-006](docs/adr/ADR-006-oracle-design.md) | Multi-oracle median aggregation for price feeds | Accepted |
| [ADR-007](docs/adr/ADR-007-oracle-twap.md) | Time-Weighted Average Price (TWAP) for liquidation price feeds | Accepted |
| [ADR-008](docs/adr/ADR-008-webhooks.md) | Webhook-based event delivery for loan lifecycle notifications | Accepted |
| [ADR-009](docs/adr/ADR-009-api-v2-design.md) | API v2 Design Direction (REST vs GraphQL vs tRPC) | Superseded by ADR-011 |
| [ADR-010](docs/adr/ADR-010-event-driven-architecture.md) | Event-Driven Architecture | Accepted |
| [ADR-011](docs/adr/ADR-011-graphql-api-v2.md) | GraphQL as the API v2 Query Layer | Accepted |

To add a new ADR, copy [`docs/adr/template.md`](docs/adr/template.md), increment the number, fill in all sections, and add a row to the table above.

---

Website: [kraal-bloom-connect.lovable.app](https://kraal-bloom-connect.lovable.app/)

MIT © StellarKraal
