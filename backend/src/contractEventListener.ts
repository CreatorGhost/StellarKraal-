/**
 * Contract event listener for StellarKraal Soroban contract.
 * Polls the RPC for contract events and updates the local database.
 *
 * Full event schemas (topics, data fields, types, JSON examples) are documented in:
 *   docs/protocol/events.md
 *
 * Events handled:
 * - livestock/registered  → upsert collateral record
 * - loan/requested        → upsert loan record
 * - loan/repaid           → update loan outstanding balance
 * - loan_liquidated       → update loan status to liquidated, record liquidation event
 *                           Topics: [loan_liquidated, borrower, liquidator]
 *                           Data:   (loan_id, repay_amount, collateral_seized)
 * - livestock/registered  → upsert collateral record          (events.md §1)
 * - loan/requested        → upsert loan record                (events.md §2)
 * - loan_repaid           → update loan outstanding balance   (events.md §3)
 * - loan/liquidated       → update loan status + insert event (events.md §4)
 *
 * Unhandled events (Admin/*, fee/cfgUpd, whitelist/*, upgrade/*, TWAP/price,
 * Pause, Unpause, StaleThr) are logged at debug level but not persisted.
 * See docs/protocol/events.md §5–§23 for their full schemas.
 *
 * Ledger cursor persistence:
 * On startup the listener reads the last processed ledger from the store via
 * getLedgerCursor(contractId), falling back to GENESIS_LEDGER (default 0).
 * After each successful poll the cursor is advanced to maxLedger + 1 and
 * written back via setLedgerCursor so restarts resume without gaps.
 */

import { rpc as SorobanRpc, xdr, Address, StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import logger from "./utils/logger";
import { rpcClient } from "./utils/rpcClient";
import {
  insertCollateral,
  insertLoan,
  updateTransaction,
  updateLoan,
  insertLiquidationEvent,
  getLedgerCursor,
  setLedgerCursor,
} from "./db/store";

const getContractId = () => process.env.CONTRACT_ID || "";
const POLL_INTERVAL_MS = parseInt(process.env.EVENT_POLL_INTERVAL_MS || "5000", 10);

let lastLedger = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let inFlightProcessing: Promise<void> | null = null;
let isStopping = false;

type LogLevel = "debug" | "info" | "warn" | "error";

const eventLogSchema = z.object({
  timestamp: z.string().datetime(),
  eventType: z.string().min(1),
  contractId: z.string().min(1),
  ledger: z.number().int().nonnegative(),
  correlationId: z.string().min(1),
  context: z.record(z.string(), z.unknown()).optional(),
  error: z
    .object({
      message: z.string().min(1),
      stack: z.string().optional(),
    })
    .optional(),
});

export type EventLogEntry = z.infer<typeof eventLogSchema>;

/**
 * Stop the contract event listener: clear the polling timer so no new polls are
 * scheduled, and await any in-progress event processing so the listener is
 * fully flushed before process exit.
 */
export async function stopContractEventListener(): Promise<void> {
  isStopping = true;
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (inFlightProcessing) {
    try {
      await inFlightProcessing;
    } catch (err) {
      logger.warn("contract_event_listener", {
        eventType: "contract.listener.stop_error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

function getConfiguredLogLevel(): LogLevel {
  const raw = (process.env.EVENT_LISTENER_LOG_LEVEL ?? "info").toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

/**
 * Normalize a ledger input into a non-negative integer.
 * @param ledger - Ledger sequence value from an event.
 * @returns A safe integer ledger value.
 */
function safeLedger(ledger: unknown): number {
  return typeof ledger === "number" && Number.isInteger(ledger) && ledger >= 0 ? ledger : 0;
}

/**
 * Derive a correlation ID from a Soroban event.
 * @param event - Raw Soroban event.
 * @returns Existing event ID if available, otherwise a ledger-based fallback.
 */
function deriveCorrelationId(event: SorobanRpc.Api.RawEventResponse): string {
  const maybeId = (event as unknown as { id?: string }).id;
  if (typeof maybeId === "string" && maybeId.length > 0) {
    return maybeId;
  }
  return `ledger-${safeLedger(event.ledger)}`;
}

/**
 * Build a structured listener log entry constrained by runtime schema validation.
 * @param eventType - Listener event category identifier.
 * @param event - Raw Soroban event.
 * @param context - Additional structured metadata.
 * @param error - Optional error object.
 * @returns A schema-validated structured log entry.
 */
export function createEventLogEntry(
  eventType: string,
  event: SorobanRpc.Api.RawEventResponse,
  context?: Record<string, unknown>,
  error?: Error,
): EventLogEntry {
  return eventLogSchema.parse({
    timestamp: new Date().toISOString(),
    eventType,
    contractId: getContractId() || "unknown-contract",
    ledger: safeLedger(event.ledger),
    correlationId: deriveCorrelationId(event),
    context,
    error: error
      ? {
          message: error.message,
          stack: error.stack,
        }
      : undefined,
  });
}

/**
 * Emit a schema-validated structured event log at the configured level.
 * @param eventType - Listener event category identifier.
 * @param event - Raw Soroban event.
 * @param context - Additional structured metadata.
 * @param error - Optional error captured during processing.
 */
function logEvent(
  eventType: string,
  event: SorobanRpc.Api.RawEventResponse,
  context?: Record<string, unknown>,
  error?: Error,
): void {
  const entry = createEventLogEntry(eventType, event, context, error);
  const method = getConfiguredLogLevel();
  logger[method]("contract_event_listener", entry);
}

/**
 * Decode a Soroban account address ScVal into a base32 Stellar G-address.
 * @param val - ScVal expected to wrap an account address.
 * @returns The StrKey-encoded G-address, or an empty string if decoding fails.
 */
export function decodeAccountAddress(val: any): string {
  try {
    const ed25519 = val?.address?.()?.accountId?.()?.ed25519?.();
    if (!ed25519) return "";
    return StrKey.encodeEd25519PublicKey(Buffer.from(ed25519));
  } catch {
    return "";
  }
}

/**
 * Parse a contract event and update the local store accordingly.
 * @param event - Raw Soroban contract event from the RPC
 */
function handleEvent(event: SorobanRpc.Api.RawEventResponse): void {
  try {
    if (event.type !== "contract") return;

    const rawTopics = event.topic ?? [];
    // Cast to any to call the XDR accessor methods (.sym, .vec, etc.) which are
    // not exposed on the base ScVal union type in the current SDK typings.
    const topics = rawTopics.map((t) => xdr.ScVal.fromXDR(t, "base64") as any);
    if (topics.length < 2) return;

    const ns = topics[0].sym?.().toString();
    if (!ns) return;

    const action = topics[1]?.sym?.().toString();
    const key = action ? `${ns}/${action}` : ns;

    logEvent("contract.event.received", event, { key });

    const decoded = decodeContractEvent(event);
    if (!decoded) return;

    if (decoded.key === "collateral_registered") {
      insertCollateral({
        id: decoded.id,
        owner: decoded.owner,
        animal_type: decoded.animal_type,
        count: decoded.count,
        appraised_value: decoded.appraised_value,
      });
      logEvent("contract.event.collateral_synced", event, {
        id: decoded.id,
        owner: decoded.owner,
        animal_type: decoded.animal_type,
      });
    } else if (decoded.key === "loan/requested") {
      insertLoan({
        id: decoded.id,
        borrower: decoded.borrower,
        collateral_id: "",
        amount: decoded.amount,
      });
      logEvent("contract.event.loan_synced", event, {
        id: decoded.id,
        borrower: decoded.borrower,
        amount: decoded.amount,
      });
    } else if (decoded.key === "loan_repaid") {
      updateTransaction(decoded.id, { status: "completed", amount: decoded.repayAmount });
      logEvent("contract.event.loan_repaid_synced", event, {
        id: decoded.id,
        repayAmount: decoded.repayAmount,
        principalPaid: decoded.principalPaid,
        interestPaid: decoded.interestPaid,
      });
    } else if (decoded.key === "loan_liquidated" || decoded.key === "loan/liquidated") {
      updateLoan(decoded.id, { status: "liquidated" });
      updateTransaction(decoded.id, { status: "completed", type: "liquidation" });
      insertLiquidationEvent({
        loan_id: decoded.id,
        liquidator: decoded.liquidator,
        repay_amount: decoded.repayAmount,
      });
      logEvent("contract.event.loan_liquidated_synced", event, {
        id: decoded.id,
        liquidator: decoded.liquidator,
        repayAmount: decoded.repayAmount,
      });
    }
  } catch (err) {
    logEvent(
      "contract.event.parse_error",
      event,
      undefined,
      err instanceof Error ? err : new Error(String(err)),
    );
  }
}

/**
 * Decode a raw Soroban contract event into the fields the listener persists.
 *
 * This is the single decoding path shared by the live listener and the
 * contract-backend event schema contract tests, so any change to the on-chain
 * event payload that would break the listener is caught by those tests.
 *
 * @param event - Raw Soroban contract event from the RPC.
 * @returns The decoded event, or `null` when the event is not a handled event.
 */
export type DecodedContractEvent =
  | {
      key: "collateral_registered";
      id: string;
      owner: string;
      animal_type: string;
      count: number;
      appraised_value: number;
    }
  | {
      key: "loan/requested";
      id: string;
      borrower: string;
      amount: number;
    }
  | {
      key: "loan_repaid";
      id: string;
      principalPaid: number;
      interestPaid: number;
      repayAmount: number;
    }
  | {
      key: "loan_liquidated" | "loan/liquidated";
      id: string;
      liquidator: string;
      repayAmount: number;
    };

export function decodeContractEvent(
  event: SorobanRpc.Api.RawEventResponse,
): DecodedContractEvent | null {
  if (event.type !== "contract") return null;

  const rawTopics = event.topic ?? [];
  const topics = rawTopics.map((t) => xdr.ScVal.fromXDR(t, "base64") as any);
  if (topics.length < 2) return null;

  const ns = topics[0].sym?.().toString();
  if (!ns) return null;

  const action = topics[1]?.sym?.().toString();
  const key = action ? `${ns}/${action}` : ns;

  if (key === "collateral_registered") {
    const owner = (() => {
      try {
        return Address.fromScVal(topics[1]).toString();
      } catch {
        return "";
      }
    })();
    const vals = ((xdr.ScVal.fromXDR(event.value, "base64") as any).vec?.() ?? []) as any[];
    if (vals.length < 4) return null;
    return {
      key,
      id: vals[0].u64?.().toString() ?? "",
      owner,
      animal_type: vals[1].sym?.().toString() ?? "",
      count: Number(vals[2].u32?.() ?? 0),
      appraised_value: Number(vals[3].i128?.().lo ?? 0),
    };
  }

  if (key === "loan/requested") {
    const vals = ((xdr.ScVal.fromXDR(event.value, "base64") as any).vec?.() ?? []) as any[];
    if (vals.length < 3) return null;
    return {
      key,
      id: vals[0].u64?.().toString() ?? "",
      borrower: decodeAccountAddress(vals[1]),
      amount: Number(vals[2].i128?.().lo ?? 0),
    };
  }

  if (key === "loan_repaid") {
    const vals = ((xdr.ScVal.fromXDR(event.value, "base64") as any).vec?.() ?? []) as any[];
    if (vals.length < 4) return null;
    const principalPaid = Number(vals[1].i128?.().lo ?? 0);
    const interestPaid = Number(vals[2].i128?.().lo ?? 0);
    return {
      key,
      id: vals[0].u64?.().toString() ?? "",
      principalPaid,
      interestPaid,
      repayAmount: principalPaid + interestPaid,
    };
  }

  if (key === "loan_liquidated" || key === "loan/liquidated") {
    const vals = ((xdr.ScVal.fromXDR(event.value, "base64") as any).vec?.() ?? []) as any[];
    if (vals.length < 3) return null;
    const liquidator = (() => {
      if (key === "loan_liquidated" && topics.length >= 3) {
        try {
          return Address.fromScVal(topics[2]).toString();
        } catch {
          return "";
        }
      }
      try {
        return Address.fromScVal(vals[1]).toString();
      } catch {
        return "";
      }
    })();
    return {
      key,
      id: vals[0].u64?.().toString() ?? "",
      liquidator,
      repayAmount: Number(vals[1].i128?.().lo ?? 0),
    };
  }

  return null;
}

/**
 * Fetch new events from the RPC, process them, and advance the ledger cursor.
 * Any error during the RPC call is caught and logged so the poll loop continues.
 */
async function poll(): Promise<void> {
  const contractId = getContractId();
  if (!contractId) return;

  try {
    const result = await rpcClient.getEvents({
      startLedger: lastLedger,
      filters: [{ type: "contract", contractIds: [contractId] }],
    });

    const events = (result as any).events ?? [];
    let maxLedger = lastLedger;

    for (const event of events) {
      handleEvent(event);
      const ledgerSeq = safeLedger(event.ledger);
      if (ledgerSeq > maxLedger) maxLedger = ledgerSeq;
    }

    if (maxLedger > lastLedger) {
      lastLedger = maxLedger + 1;
      setLedgerCursor(contractId, lastLedger);
    }
  } catch (err) {
    logger.error("contract_event_listener", {
      eventType: "contract.listener.poll_error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Start the contract event listener.
 *
 * Reads the persisted ledger cursor from the store so polls resume without gaps
 * after a restart. Falls back to GENESIS_LEDGER (default 0) when no cursor
 * has been stored yet.
 *
 * @param intervalMs - Polling interval in milliseconds (default POLL_INTERVAL_MS).
 */
export function startContractEventListener(intervalMs = POLL_INTERVAL_MS): void {
  const contractId = getContractId();
  if (!contractId) {
    logger.warn("event_listener_disabled", {
      eventType: "contract.listener.disabled",
      reason: "CONTRACT_ID not set",
    });
    return;
  }

  isStopping = false;

  // Resume from persisted cursor, or fall back to configured genesis ledger.
  const persisted = getLedgerCursor(contractId);
  const genesis = parseInt(process.env.GENESIS_LEDGER || "0", 10);
  lastLedger = persisted > 0 ? persisted : genesis;

  logger.info("contract_event_listener", {
    eventType: "contract.listener.start",
    startLedger: lastLedger,
    resumedFromCursor: persisted > 0,
  });

  function schedulePoll() {
    if (isStopping) return;
    inFlightProcessing = poll().finally(() => {
      inFlightProcessing = null;
      if (!isStopping) {
        pollTimer = setTimeout(schedulePoll, intervalMs);
      }
    });
  }

  pollTimer = setTimeout(schedulePoll, intervalMs);
}

// Aliases used by tests and external callers.
export const startEventListener = startContractEventListener;
export const stopEventListener = stopContractEventListener;
