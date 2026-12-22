import type { ScheduledTask } from "node-cron";
import { listActiveLoans, updateLoan } from "../db/store";
import type { LoanRecord } from "../db/store";
import logger from "../utils/logger";
import { fireAlert } from "../utils/alerting";
import { config } from "../config";
import {
  computeHealthFactor,
  healthFactorService,
  LIQUIDATION_THRESHOLD_BPS,
  SCALE,
} from "../services/healthFactorService";
import { getOracleService } from "../services/OracleService";
import { HealthFactorService } from "../services/HealthFactorService";

import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  Networks,
  nativeToScVal,
  scValToNative,
} from "@stellar/stellar-sdk";
import { rpcClient } from "../utils/rpcClient";
import { jobDurationSeconds } from "../metrics";

const NETWORK_PASSPHRASE =
  config.NEXT_PUBLIC_NETWORK === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
const CONTRACT_ID = config.CONTRACT_ID;
const SIMULATION_ACCOUNT = "GASPH4OCYOERATXIKLPNURXUP7ISAQU2KWFB5XLUJ3LQHKHOCN3CEGD6";

/** One hour in milliseconds — cooldown between repeated alerts for the same loan. */
const ALERT_COOLDOWN_MS = 60 * 60 * 1000;

/**
 * Threshold (×SCALE) below which a warning alert fires.
 * Reads HEALTH_FACTOR_WARN from config (default 13000 → 1.3).
 */
const WARN_THRESHOLD = parseInt(config.HEALTH_FACTOR_WARN, 10);

/**
 * Threshold (×SCALE) below which a critical alert fires.
 * Reads HEALTH_FACTOR_CRIT from config (default 10000 → 1.0).
 */
const CRIT_THRESHOLD = parseInt(config.HEALTH_FACTOR_CRIT, 10);

// Per-loan cooldown map keyed by `${loanId}:${level}`.
const alertCooldowns = new Map<string, number>();

// Last alert level fired per loan, used to deduplicate alerts per threshold crossing.
const lastAlertLevel = new Map<string, "warning" | "critical">();

// Guards against overlapping runs of the scheduled job.
let runInProgress = false;

/**
 * Returns true if a cooldown entry for this key is still active.
 * @param key - `${loanId}:warning` or `${loanId}:critical`
 */
function isOnCooldown(key: string): boolean {
  const last = alertCooldowns.get(key);
  return last !== undefined && Date.now() - last < ALERT_COOLDOWN_MS;
}

/**
 * Fire a per-loan health factor alert if not within the cooldown window.
 * @param loanId - ID of the loan that triggered the alert.
 * @param level - Alert severity: "warning" or "critical".
 * @param hf - Current health factor value (×SCALE).
 */
async function maybeAlert(loanId: string, level: "warning" | "critical", hf: number): Promise<void> {
  const key = `${loanId}:${level}`;
  // Deduplicate per threshold crossing: only alert when the level changes.
  if (lastAlertLevel.get(loanId) === level) return;
  if (isOnCooldown(key)) return;
  alertCooldowns.set(key, Date.now());
  lastAlertLevel.set(loanId, level);

  const rule = {
    id: `health_factor_${level}_${loanId}`,
    name: `Health Factor ${level.charAt(0).toUpperCase() + level.slice(1)}`,
    severity: level as "warning" | "critical",
    cooldownMs: ALERT_COOLDOWN_MS,
    runbook: "liquidation-failure.md",
    pagerduty: level === "critical",
  };

  await fireAlert(rule, `Loan ${loanId} health factor ${hf} dropped below ${level} threshold`, {
    loanId,
    healthFactor: hf,
    warnThreshold: WARN_THRESHOLD,
    critThreshold: CRIT_THRESHOLD,
  });
}

/**
 * Simulate the on-chain `health_factor` contract view call for a loan.
 * @param loanId - Loan identifier (number or string representation).
 * @returns The simulated health factor (scaled by 10,000), or null if the RPC call fails or returns empty.
 */
export async function simulateHealthFactor(loanId: string): Promise<number | null> {
  try {
    let numericId: bigint;
    try {
      numericId = BigInt(loanId);
    } catch {
      const digits = loanId.replace(/\D/g, "");
      numericId = digits.length > 0 ? BigInt(digits) : BigInt(1);
    }

    const contract = new Contract(CONTRACT_ID);
    const account = (await rpcClient.getAccount(SIMULATION_ACCOUNT)) as any;
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call("health_factor", nativeToScVal(numericId, { type: "u64" }))
      )
      .setTimeout(30)
      .build();

    const sim = await rpcClient.simulateTransaction(tx);
    const retval = (sim as any)?.result?.retval;
    if (retval === undefined || retval === null) {
      return null;
    }
    const nativeVal = scValToNative(retval);
    const hfNum = Number(nativeVal);
    return Number.isFinite(hfNum) ? hfNum : null;
  } catch (error) {
    logger.warn("healthFactorJob: simulateHealthFactor failed", {
      loanId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Recalculate health factors for all active/at_risk loans by querying the on-chain contract,
 * falling back to the HealthFactorService when the simulation is unavailable,
 * flag those below CRIT threshold, and fire configurable warning/critical alerts with per-loan cooldown.
 * @returns The number of loan records updated.
 */
export interface HealthFactorEvaluation {
  updated: number;
  candidates: Array<LoanRecord & { health_factor: number }>;
}

/**
 * Evaluate all active loans using the same on-chain health-factor lookup as the
 * scheduled job. Updates are optional so administrative dry-runs are read-only.
 */
export async function evaluateHealthFactors(options: {
  applyUpdates?: boolean;
} = {}): Promise<HealthFactorEvaluation> {
  const start = Date.now();
  logger.info("healthFactorJob: starting");

  const loans = listActiveLoans();
  let updated = 0;
  const candidates: Array<LoanRecord & { health_factor: number }> = [];

  // Fetch TWAP price once for the whole batch (cached, so the per-loan loop is cheap).
  const oracleAsset = process.env["TWAP_ASSET"] || "default";
  const oracleService = getOracleService();
  const twapResult = await oracleService.getTwapPrice(oracleAsset).catch(() => null);

  if (twapResult && !twapResult.isFresh) {
    logger.warn("healthFactorJob: TWAP price is stale; health factors may be inaccurate", {
      ageSeconds: twapResult.ageSeconds,
    });
  }

  for (const loan of loans) {
    let hf: number | null = null;
    try {
      hf = await simulateHealthFactor(loan.id);
    } catch (err) {
      logger.warn("healthFactorJob: failed to fetch health factor for loan", {
        loanId: loan.id,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    if (hf === null) {
      // Try TWAP-adjusted calculation when on-chain simulation is unavailable (ADR-007).
      if (twapResult && loan.collateral_value != null && loan.amount > 0) {
        const collateralCount = (loan as any).collateral_count ?? 1;
        const twapCollateralValue = collateralCount * twapResult.twapPrice;
        hf = HealthFactorService.computeHealthFactor({
          collateralValue: twapCollateralValue > 0 ? twapCollateralValue : loan.collateral_value,
          debtValue: loan.amount,
          liquidationThreshold: LIQUIDATION_THRESHOLD_BPS / SCALE,
        }) * SCALE;
      } else {
        // Last resort: fall back to the centralized service.
        hf = await (healthFactorService.calculateHealthFactor(loan.id) as Promise<number | null>).catch(() => null);
      }
    }

    if (hf === null) {
      // Gracefully skip loan if neither simulation nor local calculation yields a value
      continue;
    }

    const newStatus = hf < SCALE ? "at_risk" : "active";

    if (hf < SCALE) {
      candidates.push({ ...loan, health_factor: hf, status: newStatus });
    }

    if (options.applyUpdates !== false && (loan.health_factor !== hf || loan.status !== newStatus)) {
      const previousStatus = loan.status;
      updateLoan(loan.id, { health_factor: hf, status: newStatus });
      updated++;

      // Audit-log every state transition performed by the job.
      if (previousStatus !== newStatus) {
        logger.info("healthFactorJob: loan state transition", {
          loanId: loan.id,
          previousStatus,
          newStatus,
          healthFactor: hf,
          healthFactorDecimal: (hf / 10_000).toFixed(4),
          triggeredBy: "health_factor_job",
        });
      }
    }

    // Fire alerts based on configurable thresholds
    if (hf < CRIT_THRESHOLD) {
      await maybeAlert(loan.id, "critical", hf);
    } else if (hf < WARN_THRESHOLD) {
      await maybeAlert(loan.id, "warning", hf);
    } else {
      // Health factor recovered above all thresholds — reset crossing state.
      lastAlertLevel.delete(loan.id);
    }
  }

  const duration = Date.now() - start;
  logger.info("healthFactorJob: completed", { duration_ms: duration, updated });
  return { updated, candidates };
}

export async function runHealthFactorJob(): Promise<number> {
  if (runInProgress) {
    logger.warn("healthFactorJob: previous run still in progress; skipping");
    jobDurationSeconds.observe({ job: "health_factor", status: "skipped" }, 0);
    return 0;
  }

  runInProgress = true;
  const start = Date.now();
  try {
    const result = await evaluateHealthFactors();
    jobDurationSeconds.observe(
      { job: "health_factor", status: "success" },
      (Date.now() - start) / 1000
    );
    return result.updated;
  } catch (err) {
    jobDurationSeconds.observe(
      { job: "health_factor", status: "error" },
      (Date.now() - start) / 1000
    );
    throw err;
  } finally {
    runInProgress = false;
  }
}

/**
 * Schedule the health factor job on a configurable interval (default 5 minutes).
 * Uses setInterval rather than a fixed cron expression so the interval is
 * read from HEALTH_FACTOR_JOB_INTERVAL_MS at startup and can be changed via env.
 * Returns a ScheduledTask-compatible handle with a `stop()` method.
 */
export function scheduleHealthFactorJob(): ScheduledTask {
  const intervalMs = parseInt(config.HEALTH_FACTOR_JOB_INTERVAL_MS, 10);

  logger.info("healthFactorJob: scheduling", { intervalMs });

  // Run once immediately on startup, then on the configured interval.
  void runHealthFactorJob().catch((err: unknown) => {
    logger.error("healthFactorJob: unhandled error on startup run", {
      error: err instanceof Error ? err.message : String(err),
    });
  });

  const timer = setInterval(async () => {
    try {
      await runHealthFactorJob();
    } catch (err) {
      logger.error("healthFactorJob: unhandled error", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, intervalMs);

  // Return a ScheduledTask-compatible object so existing shutdown code works unchanged.
  return {
    stop: () => clearInterval(timer),
  } as unknown as ScheduledTask;
}

/** Exported for testing only — clears the per-loan alert cooldown map. */
export function _resetAlertCooldowns(): void {
  alertCooldowns.clear();
  lastAlertLevel.clear();
}

// Re-export the centralized formula so existing importers keep working.
export { computeHealthFactor, LIQUIDATION_THRESHOLD_BPS };
