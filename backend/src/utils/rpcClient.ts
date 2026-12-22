import CircuitBreaker from "opossum";
import { fireAlert } from "./alerting";
import { rules } from "./alertRules";
import { pool } from "./connectionPool";
import logger from "./logger";
import { getCorrelationId } from "./correlationContext";
import { getAccountFromHorizon, isHorizonConfigured } from "./horizonClient";
import { timeContractRpc } from "../metrics";
import { withSpan } from "./tracing";

/**
 * Circuit breaker options:
 * - timeout: 10 seconds for RPC calls
 * - errorThresholdPercentage: 50% error rate triggers opening
 * - resetTimeout: 60 seconds before attempting to close circuit
 * - rollingCountTimeout: 10 seconds window for error calculation
 * - rollingCountBuckets: 10 buckets for rolling window
 * - volumeThreshold: 5 requests minimum before circuit can open
 */
const circuitBreakerOptions = {
  timeout: 10000, // 10 seconds
  errorThresholdPercentage: 50,
  resetTimeout: 60000, // 60 seconds
  rollingCountTimeout: 10000,
  rollingCountBuckets: 10,
  volumeThreshold: 5, // Minimum 5 requests before circuit can open
  name: "stellar-rpc",
};

/**
 * Wrapped RPC methods with connection pooling + retry logic.
 * correlationId from AsyncLocalStorage is included in structured logs
 * and forwarded as X-Correlation-ID metadata on each RPC call.
 */
const rpcMethods = {
  getAccount: async (address: string, options?: { bypassCache?: boolean }) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC getAccount", { address, correlationId });

    try {
      return await pool.run((server) => server.getAccount(address));
    } catch (error) {
      // Try Horizon as fallback if Soroban RPC fails and Horizon is configured
      if (isHorizonConfigured()) {
        logger.info("Soroban RPC getAccount failed, trying Horizon fallback", {
          address,
          correlationId,
          error: error instanceof Error ? error.message : String(error),
        });

        try {
          return await getAccountFromHorizon(address, options);
        } catch (horizonError) {
          logger.error("Both Soroban RPC and Horizon failed for getAccount", {
            address,
            correlationId,
            sorobanError: error instanceof Error ? error.message : String(error),
            horizonError: horizonError instanceof Error ? horizonError.message : String(horizonError),
          });
          throw error; // Re-throw original Soroban error
        }
      }

      // No fallback available, re-throw original error
      throw error;
    }
  },

  prepareTransaction: async (tx: any) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC prepareTransaction", { correlationId });
    return pool.run((server) => server.prepareTransaction(tx));
  },

  simulateTransaction: async (tx: any) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC simulateTransaction", { correlationId });
    return pool.run((server) => server.simulateTransaction(tx));
  },

  getHealth: async () => {
    const correlationId = getCorrelationId();
    logger.debug("RPC getHealth", { correlationId });
    return pool.run((server) => server.getHealth());
  },

  getTransaction: async (hash: string) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC getTransaction", { hash, correlationId });
    return pool.run((server) => server.getTransaction(hash));
  },

  sendTransaction: async (tx: any) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC sendTransaction", { correlationId });
    return pool.run((server) => server.sendTransaction(tx));
  },

  getEvents: async (request: any) => {
    const correlationId = getCorrelationId();
    logger.debug("RPC getEvents", { correlationId });
    return pool.run((server) => server.getEvents(request));
  },
};

/**
 * Create circuit breakers for each RPC method
 */
const getAccountBreaker = new CircuitBreaker(
  rpcMethods.getAccount,
  circuitBreakerOptions
);
const prepareTransactionBreaker = new CircuitBreaker(
  rpcMethods.prepareTransaction,
  circuitBreakerOptions
);
const simulateTransactionBreaker = new CircuitBreaker(
  rpcMethods.simulateTransaction,
  circuitBreakerOptions
);
const getHealthBreaker = new CircuitBreaker(
  rpcMethods.getHealth,
  circuitBreakerOptions
);
const getTransactionBreaker = new CircuitBreaker(
  rpcMethods.getTransaction,
  circuitBreakerOptions
);
const sendTransactionBreaker = new CircuitBreaker(
  rpcMethods.sendTransaction,
  circuitBreakerOptions
);
const getEventsBreaker = new CircuitBreaker(
  rpcMethods.getEvents,
  circuitBreakerOptions
);

// Circuit breaker event logging + alerting
[
  getAccountBreaker,
  prepareTransactionBreaker,
  simulateTransactionBreaker,
  getHealthBreaker,
  getTransactionBreaker,
  sendTransactionBreaker,
  getEventsBreaker,
].forEach((breaker) => {
  breaker.on("open", () => {
    logger.error("Circuit breaker opened", { breaker: breaker.name, correlationId: getCorrelationId() });
    fireAlert(rules.rpcCircuitOpen, `Circuit breaker opened for ${breaker.name}`, {
      breaker: breaker.name,
    });
  });

  breaker.on("halfOpen", () => {
    logger.info("Circuit breaker half-open", { breaker: breaker.name, correlationId: getCorrelationId() });
  });

  breaker.on("close", () => {
    logger.info("Circuit breaker closed", { breaker: breaker.name, correlationId: getCorrelationId() });
  });

  breaker.on("fallback", (result: unknown, error: Error) => {
    const msg = error?.message ?? String(result);
    fireAlert(rules.rpcFailure, `RPC call failed: ${msg}`, {
      breaker: breaker.name,
      error: msg,
    });
    logger.warn(`RPC call failed: ${msg}`, { breaker: breaker.name, error: msg });
  });
});

/**
 * RPC client with circuit breaker and retry logic
 */
/**
 * Wrap an RPC call in a client span and record its duration in the
 * contract_rpc_duration_seconds histogram.
 */
function tracedRpc<T>(method: string, fn: () => Promise<T>): Promise<T> {
  return withSpan(
    `rpc ${method}`,
    { "rpc.system": "soroban", "rpc.method": method },
    () => timeContractRpc(method, fn)
  );
}

export const rpcClient = {
  // Every call is timed into the contract_rpc_duration_seconds histogram.
  getAccount: (address: string, options?: { bypassCache?: boolean }) =>
    tracedRpc("getAccount", () => getAccountBreaker.fire(address, options)),
  prepareTransaction: (tx: any) =>
    tracedRpc("prepareTransaction", () => prepareTransactionBreaker.fire(tx)),
  simulateTransaction: (tx: any) =>
    tracedRpc("simulateTransaction", () => simulateTransactionBreaker.fire(tx)),
  getHealth: () => tracedRpc("getHealth", () => getHealthBreaker.fire()),
  getTransaction: (hash: string) =>
    tracedRpc("getTransaction", () => getTransactionBreaker.fire(hash)),
  sendTransaction: (tx: any) =>
    tracedRpc("sendTransaction", () => sendTransactionBreaker.fire(tx)),
  getEvents: (request: any) => tracedRpc("getEvents", () => getEventsBreaker.fire(request)),

  /**
   * Get circuit breaker states for health check.
   * @returns An object mapping each RPC method to its circuit breaker state.
   */
  getCircuitStates: () => ({
    getAccount: getAccountBreaker.opened ? "open" : "closed",
    prepareTransaction: prepareTransactionBreaker.opened ? "open" : "closed",
    simulateTransaction: simulateTransactionBreaker.opened ? "open" : "closed",
    getHealth: getHealthBreaker.opened ? "open" : "closed",
    getTransaction: getTransactionBreaker.opened ? "open" : "closed",
    sendTransaction: sendTransactionBreaker.opened ? "open" : "closed",
    getEvents: getEventsBreaker.opened ? "open" : "closed",
  }),

  /**
   * Check if any circuit is open.
   * @returns True if all circuit breakers are closed, false if any is open.
   */
  isHealthy: () => {
    return (
      !getAccountBreaker.opened &&
      !prepareTransactionBreaker.opened &&
      !simulateTransactionBreaker.opened &&
      !getHealthBreaker.opened &&
      !getTransactionBreaker.opened &&
      !sendTransactionBreaker.opened &&
      !getEventsBreaker.opened
    );
  },
};

export default rpcClient;
