# Changelog

All notable changes to StellarKraal are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- Added a nightly data retention job that purges expired audit and log rows, with per-table retention periods configurable via `DATA_RETENTION_DAYS` and Prometheus metrics for rows purged.

### Added
- Documented the contract storage layout (instance, persistent, temporary keys) and TTL strategy in `docs/contracts/storage.md` ([#1764](https://github.com/Mystery-CLI/StellarKraal-/issues/1764)).
- Nightly Terraform drift detection workflow that opens an issue when infrastructure drift is detected ([#1757](https://github.com/Mystery-CLI/StellarKraal-/issues/1757)).
- Swahili (`sw`) and Zulu (`zu`) language options in the language switcher ([#1732](https://github.com/Mystery-CLI/StellarKraal-/issues/1732)).
- Frontend CI now enforces a gzipped client JS bundle size budget and fails the build when it is exceeded ([#1725](https://github.com/teslims2/StellarKraal-/issues/1725)).
- Production logs are emitted as JSON to stdout for central collection (Loki/CloudWatch), with `LOG_SHIPPING` to disable local rotating files ([#1761](https://github.com/Mystery-CLI/StellarKraal-/issues/1761)).
- Contract storage-size budget test that records `env.budget()` for `request_loan`, `repay_loan` and `liquidate` and fails CI when any measurement exceeds its stored baseline by more than 10% ([#1651](https://github.com/teslims2/StellarKraal-/issues/1651)).
- Slow database queries exceeding `SLOW_QUERY_MS` are now logged with a parameterized statement and counted in the `db_slow_queries_total` metric ([#1695](https://github.com/Mystery-CLI/StellarKraal-/issues/1695)).
- Horizon account lookups are now cached per account for 5 seconds, with an opt-out for post-transaction reads ([#1694](https://github.com/Mystery-CLI/StellarKraal-/issues/1694)).
- OpenTelemetry distributed tracing for HTTP requests, database queries and Soroban RPC calls, enabled when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, with a collector config in `observability/` ([#1699](https://github.com/teslims2/StellarKraal-/issues/1699)).
- A responsive dashboard metrics strip for active loans, total collateral value, and at-risk loans, with links to the corresponding detail views ([#1433](https://github.com/Mystery-CLI/StellarKraal-/issues/1433)).
- A `repay_sequence` fuzz target covering loan repayment and extension sequencing, with a seed corpus and CI matrix entry ([#1648](https://github.com/teslims2/StellarKraal-/issues/1648)).
- Webhook subscribers can now choose which event types they receive; unsubscribed events are skipped and unknown event names are rejected at registration ([#1678](https://github.com/teslims2/StellarKraal-/issues/1678)).
- Contract CI now reports the optimized WASM size of each contract build and fails when a binary exceeds the configured size limit ([#1752](https://github.com/Mystery-CLI/StellarKraal-/issues/1752)).

### Changed
- Replaced the phone-width hamburger navigation with four keyboard-accessible bottom tabs and iOS safe-area spacing ([#1088](https://github.com/Mystery-CLI/StellarKraal-/issues/1088)).
- Standardized release notes on Keep a Changelog categories and configured release-please to group Conventional Commit types ([#1435](https://github.com/Mystery-CLI/StellarKraal-/issues/1435)).
- Merged the uptime monitoring and static status page workflows into a single `uptime.yml` workflow that runs a matrix of targets ([#1748](https://github.com/teslims2/StellarKraal-/issues/1748)).
- Database migrations now live in a single `backend/migrations` directory with one runner; existing environments migrate cleanly ([#1697](https://github.com/Mystery-CLI/StellarKraal-/issues/1697)).

### Fixed
- Sortable DataTable column headers are now keyboard-accessible buttons with `aria-sort`, toggling sort with Enter or Space ([#1734](https://github.com/Mystery-CLI/StellarKraal-/issues/1734)).
- Dashboard portfolio data now uses the borrower-scoped aggregate endpoint, and owner collateral loading uses the supported owner filter.
- Updating the loan-to-value ratio or liquidation threshold now rejects configurations where LTV is not strictly below the liquidation threshold, returning `InvalidRiskParams` ([#1631](https://github.com/Mystery-CLI/StellarKraal-/issues/1631)).
- Loan extension requests are now rejected for past-due loans, returning `LoanPastDue` ([#1643](https://github.com/Mystery-CLI/StellarKraal-/issues/1643)).
- The health factor job now skips overlapping runs, deduplicates alerts per threshold crossing, and exports its run duration as a metric ([#1674](https://github.com/Mystery-CLI/StellarKraal-/issues/1674)).

### Security
- Webhook secrets can now be rotated with a grace period: deliveries carry both old and new signatures while rotation is in progress ([#1677](https://github.com/teslims2/StellarKraal-/issues/1677)).
- Webhook deliveries now sign `timestamp.body` and send an `X-StellarKraal-Timestamp` header so receivers can reject replayed payloads ([#1676](https://github.com/teslims2/StellarKraal-/issues/1676)).
- Contract CI now runs `cargo deny check` against a committed `deny.toml` license allowlist, validating Rust dependency licenses and vulnerabilities ([#1754](https://github.com/teslims2/StellarKraal-/issues/1754)).
- Configured Helmet with a restrictive Content-Security-Policy, clickjacking and MIME-sniffing protections, production-only one-year HSTS, and removal of server fingerprinting headers ([#1434](https://github.com/Mystery-CLI/StellarKraal-/issues/1434)).

## [1.0.0] - 2024-01-15

### Added
- Initial stable release of the StellarKraal platform.
- User authentication with JWT and user registration and login endpoints ([#1](https://github.com/teslims2/StellarKraal-/issues/1), [#2](https://github.com/teslims2/StellarKraal-/issues/2)).
- Role-based access control for administrators, users, and moderators ([#3](https://github.com/teslims2/StellarKraal-/issues/3)).
- Collateral management endpoints for creating, listing, viewing, updating, and deleting collateral ([#4](https://github.com/teslims2/StellarKraal-/issues/4), [#5](https://github.com/teslims2/StellarKraal-/issues/5), [#6](https://github.com/teslims2/StellarKraal-/issues/6), [#7](https://github.com/teslims2/StellarKraal-/issues/7), [#8](https://github.com/teslims2/StellarKraal-/issues/8), [#9](https://github.com/teslims2/StellarKraal-/issues/9)).
- Loan management endpoints for creating, listing, viewing, and updating loan status ([#10](https://github.com/teslims2/StellarKraal-/issues/10), [#11](https://github.com/teslims2/StellarKraal-/issues/11), [#12](https://github.com/teslims2/StellarKraal-/issues/12), [#13](https://github.com/teslims2/StellarKraal-/issues/13), [#14](https://github.com/teslims2/StellarKraal-/issues/14)).
- Administrative user, collateral, and loan management routes ([#15](https://github.com/teslims2/StellarKraal-/issues/15), [#19](https://github.com/teslims2/StellarKraal-/issues/19), [#22](https://github.com/teslims2/StellarKraal-/issues/22)).
- Database schema and migrations, including users, collateral, loans, and soft-delete support ([#26](https://github.com/teslims2/StellarKraal-/issues/26), [#30](https://github.com/teslims2/StellarKraal-/issues/30)).
- Connection pooling, input validation, error handling, automated tests, OpenAPI documentation, environment configuration, CORS, and rate limiting ([#31](https://github.com/teslims2/StellarKraal-/issues/31), [#32](https://github.com/teslims2/StellarKraal-/issues/32), [#33](https://github.com/teslims2/StellarKraal-/issues/33), [#34](https://github.com/teslims2/StellarKraal-/issues/34), [#35](https://github.com/teslims2/StellarKraal-/issues/35), [#36](https://github.com/teslims2/StellarKraal-/issues/36), [#37](https://github.com/teslims2/StellarKraal-/issues/37), [#38](https://github.com/teslims2/StellarKraal-/issues/38)).
- Logging infrastructure and a health-check endpoint ([#39](https://github.com/teslims2/StellarKraal-/issues/39), [#40](https://github.com/teslims2/StellarKraal-/issues/40)).

### Changed
- Updated authentication to use JWT refresh tokens, improved validation error messages, and optimized database queries with indexes ([#41](https://github.com/teslims2/StellarKraal-/issues/41), [#42](https://github.com/teslims2/StellarKraal-/issues/42), [#43](https://github.com/teslims2/StellarKraal-/issues/43)).

### Deprecated
- Legacy authentication middleware was deprecated ahead of its removal ([#49](https://github.com/teslims2/StellarKraal-/issues/49)).

### Removed
- Removed legacy authentication middleware and unused v0.9 endpoints ([#49](https://github.com/teslims2/StellarKraal-/issues/49), [#50](https://github.com/teslims2/StellarKraal-/issues/50)).

### Fixed
- Fixed user-role updates, collateral deletion cascades, loan status transition validation, and frontend CORS configuration ([#45](https://github.com/teslims2/StellarKraal-/issues/45), [#46](https://github.com/teslims2/StellarKraal-/issues/46), [#47](https://github.com/teslims2/StellarKraal-/issues/47), [#48](https://github.com/teslims2/StellarKraal-/issues/48)).

### Security
- Added CORS and security headers, rate limiting, and Helmet middleware ([#37](https://github.com/teslims2/StellarKraal-/issues/37), [#38](https://github.com/teslims2/StellarKraal-/issues/38), [#44](https://github.com/teslims2/StellarKraal-/issues/44)).

## [0.9.0] - 2023-12-01

### Added
- Initial prototype of the StellarKraal platform.
- Basic user authentication, loan creation, and Stellar network integration.

### Changed
- Refactored authentication to use JWT.

### Fixed
- Various bug fixes and improvements.

[Unreleased]: https://github.com/Mystery-CLI/StellarKraal-/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Mystery-CLI/StellarKraal-/releases/tag/v1.0.0
[0.9.0]: https://github.com/Mystery-CLI/StellarKraal-/releases/tag/v0.9.0
