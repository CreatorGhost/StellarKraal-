import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from "prom-client";

export const registry = new Registry();

// Collect default Node.js metrics (memory, CPU, event loop lag, etc.)
collectDefaultMetrics({ register: registry });

export const httpRequestsTotal = new Counter({
  name: "http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status_code"] as const,
  registers: [registry],
});

export const httpRequestDurationSeconds = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status_code"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const httpActiveConnections = new Gauge({
  name: "http_active_connections",
  help: "Number of active HTTP connections",
  registers: [registry],
});

export const rpcCallDurationSeconds = new Histogram({
  name: "rpc_call_duration_seconds",
  help: "Soroban RPC call duration in seconds",
  labelNames: ["operation", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

/**
 * Contract invocation latency in seconds.
 * Labels: operation (request_loan, repay_loan, liquidate), status (success/error)
 */
export const contractInvocationDurationSeconds = new Histogram({
  name: "contract_invocation_duration_seconds",
  help: "Soroban contract invocation duration in seconds",
  labelNames: ["operation", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

// ── DB Connection Pool metrics ────────────────────────────────────────────────

/** Total number of connections acquired from the pool since process start. */
export const dbPoolAcquiredTotal = new Counter({
  name: "db_pool_acquired_total",
  help: "Total number of DB pool connections acquired",
  registers: [registry],
});

/** Current number of available (idle) connections in the pool. */
export const dbPoolAvailable = new Gauge({
  name: "db_pool_available",
  help: "Number of idle connections available in the DB pool",
  registers: [registry],
});

/**
 * Histogram of wait times (in milliseconds) from pool.acquire() call to
 * connection obtained. High values indicate pool exhaustion pressure.
 */
export const dbPoolWaitMs = new Histogram({
  name: "db_pool_wait_ms",
  help: "Time spent waiting to acquire a DB pool connection (ms)",
  buckets: [0, 1, 5, 10, 25, 50, 100, 250, 500],
  registers: [registry],
});

// ── Data Retention Metrics ────────────────────────────────────────────────────

/**
 * Total number of expired rows purged by the data retention job.
 * Labels: table (audit_log, loan_pause_log, …)
 */
export const dataRetentionRowsPurgedTotal = new Counter({
  name: "data_retention_rows_purged_total",
  help: "Total number of expired rows purged by the data retention job",
  labelNames: ["table"] as const,
  registers: [registry],
});

/** Total number of database queries that exceeded the SLOW_QUERY_MS threshold. */
export const dbSlowQueriesTotal = new Counter({
  name: "db_slow_queries_total",
  help: "Total number of database queries exceeding the slow query threshold",
  registers: [registry],
});

// ── Loan Lifecycle Metrics ────────────────────────────────────────────────────

/**
 * Total number of loans created.
 * Labels: collateral_type (animal type), status (initial status)
 */
export const loanCreatedTotal = new Counter({
  name: "loan_created_total",
  help: "Total number of loans created",
  labelNames: ["collateral_type", "status"] as const,
  registers: [registry],
});

/**
 * Total amount of loans repaid (in stroops).
 * Labels: collateral_type (animal type), status (after repayment)
 */
export const loanRepaidTotal = new Counter({
  name: "loan_repaid_total",
  help: "Total amount of loans repaid in stroops",
  labelNames: ["collateral_type", "status"] as const,
  registers: [registry],
});

/**
 * Total number of loans liquidated.
 * Labels: collateral_type (animal type), status (liquidated)
 */
export const loanLiquidatedTotal = new Counter({
  name: "loan_liquidated_total",
  help: "Total number of loans liquidated",
  labelNames: ["collateral_type", "status"] as const,
  registers: [registry],
});

// ── Active loan gauge ─────────────────────────────────────────────────────────

/** Label values for the `state` label on {@link activeLoansTotal}. */
export type ActiveLoanState = "Active" | "AtRisk";

/**
 * Number of open loans, segmented by state.
 * Labels: state (Active, AtRisk)
 *
 * Refreshed on every `/metrics` scrape via {@link updateActiveLoansGauge}.
 */
export const activeLoansTotal = new Gauge({
  name: "active_loans_total",
  help: "Number of open loans segmented by state (Active, AtRisk)",
  labelNames: ["state"] as const,
  registers: [registry],
});

/**
 * Recompute {@link activeLoansTotal} from a list of loans. Loans in any status
 * other than `active` / `at_risk` are ignored. Both label values are always
 * set (to 0 when empty) so the series never disappears from Prometheus.
 */
export function updateActiveLoansGauge(loans: ReadonlyArray<{ status: string }>): void {
  let active = 0;
  let atRisk = 0;
  for (const loan of loans) {
    if (loan.status === "active") active++;
    else if (loan.status === "at_risk") atRisk++;
  }
  activeLoansTotal.set({ state: "Active" }, active);
  activeLoansTotal.set({ state: "AtRisk" }, atRisk);
}

// ── Business-level metrics (stellarkraal_ prefix) ──────────────────────────────
//
// The metrics below use the `stellarkraal_` prefix to distinguish them from
// the infrastructure-level metrics above. They provide business-level
// observability for loan state transitions, contract RPC call durations,
// and active loan counts, and are referenced by the SLO alert rules in
// observability/prometheus-rules.yml.

/**
 * Total number of loan state transitions.
 * Labels: from_state, to_state
 *
 * Incremented inside {@link logLoanStateTransition} (loanStateMachine.ts) on
 * every valid status change, covering both the state-machine `transition()`
 * path and the direct `updateLoan()` store path.
 */
export const stellarkraalLoanStateTransitionsTotal = new Counter({
  name: "stellarkraal_loan_state_transitions_total",
  help: "Total number of loan state transitions",
  labelNames: ["from_state", "to_state"] as const,
  registers: [registry],
});

/**
 * Duration of Soroban contract RPC calls in seconds, labelled by business
 * operation.
 * Labels: operation (request_loan, repay_loan, liquidate, get_loan,
 *         health_factor, get_twap_data, get_fee_config), status (success, error)
 *
 * Use {@link timeStellarkraalContractRpc} to record a call.
 */
export const stellarkraalContractRpcDurationSeconds = new Histogram({
  name: "stellarkraal_contract_rpc_duration_seconds",
  help: "Soroban contract RPC call duration in seconds by operation",
  labelNames: ["operation", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

/**
 * Run `fn` and record its duration in
 * {@link stellarkraalContractRpcDurationSeconds} under the given `operation`,
 * labelled `success` or `error`.
 */
export async function timeStellarkraalContractRpc<T>(
  operation: string,
  fn: () => Promise<T>
): Promise<T> {
  const end = stellarkraalContractRpcDurationSeconds.startTimer({ operation });
  try {
    const result = await fn();
    end({ status: "success" });
    return result;
  } catch (err) {
    end({ status: "error" });
    throw err;
  }
}

/**
 * Current total number of active loans (status `active` or `at_risk`).
 *
 * Unlike {@link activeLoansTotal} (which segments by state), this is a single
 * scalar gauge reflecting the overall active loan count. It is referenced by
 * the SLO alert rules and refreshed on every `/metrics` scrape via
 * {@link updateStellarkraalActiveLoansGauge}.
 */
export const stellarkraalActiveLoansTotal = new Gauge({
  name: "stellarkraal_active_loans_total",
  help: "Current number of active loans (active + at_risk)",
  registers: [registry],
});

/**
 * Recompute {@link stellarkraalActiveLoansTotal} from a list of loans.
 * Counts loans whose status is `active` or `at_risk`.
 */
export function updateStellarkraalActiveLoansGauge(
  loans: ReadonlyArray<{ status: string }>
): void {
  let count = 0;
  for (const loan of loans) {
    if (loan.status === "active" || loan.status === "at_risk") count++;
  }
  stellarkraalActiveLoansTotal.set(count);
}

// ── Loan portfolio health metrics ─────────────────────────────────────────────

/**
 * Total value locked in collateral (in stroops).
 * Refreshed on every `/metrics` scrape via {@link updatePortfolioHealthMetrics}.
 */
export const stellarkraalTvlStroops = new Gauge({
  name: "stellarkraal_tvl_stroops",
  help: "Total value locked in collateral, in stroops",
  registers: [registry],
});

/**
 * Total outstanding borrowed amount across active loans (in stroops).
 * Refreshed on every `/metrics` scrape via {@link updatePortfolioHealthMetrics}.
 */
export const stellarkraalBorrowedStroops = new Gauge({
  name: "stellarkraal_borrowed_stroops",
  help: "Total outstanding borrowed amount across active loans, in stroops",
  registers: [registry],
});

/**
 * Number of active loans per health-factor bucket.
 * Labels: bucket (critical, at_risk, healthy, unknown)
 *
 * Health factor is stored scaled by 10 000 (e.g. 1.15 → 11500).
 * Refreshed on every `/metrics` scrape via {@link updatePortfolioHealthMetrics}.
 */
export const stellarkraalHealthFactorBuckets = new Gauge({
  name: "stellarkraal_health_factor_buckets",
  help: "Number of active loans per health factor bucket",
  labelNames: ["bucket"] as const,
  registers: [registry],
});

/** Health-factor bucket label values. */
export type HealthFactorBucket = "critical" | "at_risk" | "healthy" | "unknown";

const HEALTH_FACTOR_SCALE = 10_000;
const HEALTH_FACTOR_CRITICAL = 10_000; // 1.0
const HEALTH_FACTOR_WARN = 13_000; // 1.3

/**
 * Recompute portfolio health gauges (TVL, borrowed amount, health-factor
 * distribution) from the current collateral and active-loan records.
 */
export function updatePortfolioHealthMetrics(
  collaterals: ReadonlyArray<{ appraised_value?: number | null }>,
  activeLoans: ReadonlyArray<{ amount: number; health_factor?: number | null }>
): void {
  let tvl = 0;
  for (const c of collaterals) tvl += c.appraised_value ?? 0;
  stellarkraalTvlStroops.set(tvl);

  let borrowed = 0;
  const buckets: Record<HealthFactorBucket, number> = {
    critical: 0,
    at_risk: 0,
    healthy: 0,
    unknown: 0,
  };
  for (const loan of activeLoans) {
    borrowed += loan.amount;
    const hf = loan.health_factor;
    if (typeof hf !== "number" || !Number.isFinite(hf) || hf <= 0) {
      buckets.unknown++;
    } else if (hf < HEALTH_FACTOR_CRITICAL) {
      buckets.critical++;
    } else if (hf < HEALTH_FACTOR_WARN) {
      buckets.at_risk++;
    } else {
      buckets.healthy++;
    }
  }
  stellarkraalBorrowedStroops.set(borrowed);
  for (const bucket of Object.keys(buckets) as HealthFactorBucket[]) {
    stellarkraalHealthFactorBuckets.set({ bucket }, buckets[bucket]);
  }
}

// ── Soroban RPC latency ───────────────────────────────────────────────────────

/**
 * Latency of individual Soroban RPC calls in seconds.
 * Labels: method (getAccount, prepareTransaction, simulateTransaction, ...),
 *         status (success, error)
 */
export const contractRpcDurationSeconds = new Histogram({
  name: "contract_rpc_duration_seconds",
  help: "Soroban RPC call latency in seconds",
  labelNames: ["method", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

/**
 * Run `fn` and record its duration in {@link contractRpcDurationSeconds}
 * under the given RPC `method`, labelled `success` or `error`.
 */
export async function timeContractRpc<T>(method: string, fn: () => Promise<T>): Promise<T> {
  const end = contractRpcDurationSeconds.startTimer({ method });
  try {
    const result = await fn();
    end({ status: "success" });
    return result;
  } catch (err) {
    end({ status: "error" });
    throw err;
  }
}

// ── Webhook DLQ & Oracle staleness metrics ────────────────────────────────────

/**
 * Total number of webhook deliveries moved to the dead-letter queue after
 * exhausting all retry attempts.
 * Labels: webhook_id
 */
export const stellarkraalWebhookDlqTotal = new Counter({
  name: "stellarkraal_webhook_dlq_total",
  help: "Total number of webhook deliveries moved to the dead-letter queue",
  labelNames: ["webhook_id"] as const,
  registers: [registry],
});

/**
 * Current number of entries in the webhook dead-letter queue.
 */
export const stellarkraalWebhookDlqSize = new Gauge({
  name: "stellarkraal_webhook_dlq_size",
  help: "Current number of entries in the webhook dead-letter queue",
  registers: [registry],
});

/**
 * Age in seconds of the most recently observed oracle price, labelled by asset.
 * Labels: asset
 */
export const stellarkraalOraclePriceAgeSeconds = new Gauge({
  name: "stellarkraal_oracle_price_age_seconds",
  help: "Age in seconds of the most recently observed oracle price",
  labelNames: ["asset"] as const,
  registers: [registry],
});

/** Record a webhook delivery that exhausted retries and entered the DLQ. */
export function recordWebhookDlqFailure(webhookId: string): void {
  stellarkraalWebhookDlqTotal.inc({ webhook_id: webhookId });
}

/** Set the current webhook DLQ depth. */
export function setWebhookDlqSize(size: number): void {
  stellarkraalWebhookDlqSize.set(size);
}

/** Record the age (seconds) of the latest oracle price for an asset. */
export function recordOraclePriceAge(asset: string, ageSeconds: number): void {
  stellarkraalOraclePriceAgeSeconds.set({ asset }, ageSeconds);
}

// ── Background job metrics ────────────────────────────────────────────────────

/**
 * Duration of background job runs in seconds.
 * Labels: job (e.g. health_factor), status (success, error, skipped)
 */
export const jobDurationSeconds = new Histogram({
  name: "job_duration_seconds",
  help: "Background job run duration in seconds",
  labelNames: ["job", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
  registers: [registry],
});
