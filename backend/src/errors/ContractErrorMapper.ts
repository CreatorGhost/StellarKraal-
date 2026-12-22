/**
 * Maps Soroban contract invocation failures to structured application errors.
 *
 * Known Soroban error codes are translated to application error codes so the
 * client receives a stable, meaningful response. Unknown contract errors are
 * logged with the full RPC context and surfaced as a 502 Bad Gateway.
 */

export interface RpcContext {
  contractId?: string;
  method?: string;
  network?: string;
  rpcUrl?: string;
  attempt?: number;
  rawError?: unknown;
}

export interface MappedContractError {
  statusCode: number;
  code: string;
  message: string;
  retryable: boolean;
}

/**
 * Known Soroban contract error codes and their application equivalents.
 * Keys are the numeric contract error codes returned by the Soroban host.
 */
export const SOROBAN_ERROR_MAP: Record<number, MappedContractError> = {
  1: {
    statusCode: 502,
    code: 'CONTRACT_NOT_INITIALIZED',
    message: 'Contract is not initialized',
    retryable: true,
  },
  2: {
    statusCode: 502,
    code: 'CONTRACT_ALREADY_INITIALIZED',
    message: 'Contract is already initialized',
    retryable: true,
  },
  3: {
    statusCode: 403,
    code: 'UNAUTHORIZED',
    message: 'Unauthorized: caller does not have the required permissions',
    retryable: false,
  },
  4: {
    statusCode: 400,
    code: 'INSUFFICIENT_COLLATERAL',
    message: 'Insufficient collateral: loan amount exceeds the maximum allowed by the LTV ratio',
    retryable: false,
  },
  5: {
    statusCode: 404,
    code: 'LOAN_NOT_FOUND',
    message: 'Loan not found',
    retryable: false,
  },
  6: {
    statusCode: 404,
    code: 'COLLATERAL_NOT_FOUND',
    message: 'Collateral not found',
    retryable: false,
  },
  7: {
    statusCode: 400,
    code: 'HEALTH_FACTOR_SAFE',
    message: 'Health factor is safe: loan is not eligible for liquidation',
    retryable: false,
  },
  8: {
    statusCode: 400,
    code: 'INVALID_AMOUNT',
    message: 'Invalid amount: value must be positive and must not cause overflow',
    retryable: false,
  },
  9: {
    statusCode: 409,
    code: 'LOAN_ALREADY_CLOSED',
    message: 'Loan is already closed',
    retryable: false,
  },
  10: {
    statusCode: 400,
    code: 'INVALID_FEE_RATE',
    message: 'Invalid fee rate: rate exceeds the protocol maximum of 5%',
    retryable: false,
  },
  11: {
    statusCode: 400,
    code: 'EXCEEDS_CLOSE_FACTOR',
    message: 'Exceeds close factor: repay amount is above the close-factor cap',
    retryable: false,
  },
  12: {
    statusCode: 400,
    code: 'INVALID_CLOSE_FACTOR',
    message: 'Invalid close factor: value must be between 1 and 10 000 bps',
    retryable: false,
  },
  13: {
    statusCode: 503,
    code: 'CONTRACT_PAUSED',
    message: 'Contract is paused — new operations are temporarily disabled',
    retryable: true,
  },
  14: {
    statusCode: 409,
    code: 'ORACLE_ALREADY_REGISTERED',
    message: 'Oracle is already registered',
    retryable: false,
  },
  15: {
    statusCode: 409,
    code: 'ORACLE_LIMIT_REACHED',
    message: 'Oracle limit reached: maximum number of oracles has been registered',
    retryable: false,
  },
  16: {
    statusCode: 404,
    code: 'ORACLE_NOT_FOUND',
    message: 'Oracle not found',
    retryable: false,
  },
  17: {
    statusCode: 502,
    code: 'INSUFFICIENT_ORACLE_QUORUM',
    message: 'Insufficient oracle quorum: not enough valid price submissions',
    retryable: true,
  },
  18: {
    statusCode: 400,
    code: 'INVALID_PRICE',
    message: 'Invalid price: price value is out of bounds or otherwise invalid',
    retryable: false,
  },
  19: {
    statusCode: 400,
    code: 'NOT_PAUSED',
    message: 'Contract is not paused',
    retryable: false,
  },
  20: {
    statusCode: 502,
    code: 'REENTRANCY_GUARD',
    message: 'Reentrancy guard: another call is already in progress',
    retryable: true,
  },
  21: {
    statusCode: 400,
    code: 'ALREADY_PAUSED',
    message: 'Contract is already paused',
    retryable: false,
  },
  22: {
    statusCode: 500,
    code: 'ARITHMETIC_OVERFLOW',
    message: 'Arithmetic overflow detected',
    retryable: true,
  },
  23: {
    statusCode: 403,
    code: 'LIQUIDATOR_NOT_WHITELISTED',
    message: 'Caller is not on the approved liquidator whitelist',
    retryable: false,
  },
  24: {
    statusCode: 400,
    code: 'NO_UPGRADE_PENDING',
    message: 'No upgrade pending: propose an upgrade before executing',
    retryable: false,
  },
  25: {
    statusCode: 400,
    code: 'TIMELOCK_NOT_ELAPSED',
    message: 'Timelock not elapsed: 24-hour upgrade delay has not passed',
    retryable: false,
  },
  26: {
    statusCode: 400,
    code: 'ORACLE_REQUIRED',
    message: 'Oracle required: cannot remove the last oracle while active loans exist',
    retryable: false,
  },
  27: {
    statusCode: 400,
    code: 'COLLATERAL_VALUE_TOO_LOW',
    message: 'Collateral appraised value is below the protocol minimum',
    retryable: false,
  },
  28: {
    statusCode: 409,
    code: 'COOLDOWN_ACTIVE',
    message: 'Another loan request was made too recently (cooldown period active)',
    retryable: false,
  },
  29: {
    statusCode: 400,
    code: 'EXTENSION_DENIED',
    message: 'The loan health factor is below the safe extension threshold',
    retryable: false,
  },
  30: {
    statusCode: 409,
    code: 'EXTENSION_LIMIT_REACHED',
    message: 'The loan has reached the configured extension limit',
    retryable: false,
  },
  31: {
    statusCode: 502,
    code: 'INSUFFICIENT_TWAP_DATA',
    message: 'Insufficient TWAP data points to compute a reliable average',
    retryable: true,
  },
  32: {
    statusCode: 400,
    code: 'EXCEEDS_MAX_LTV',
    message: 'Requested amount exceeds per-collateral max LTV',
    retryable: false,
  },
};

const UNKNOWN_CONTRACT_ERROR: MappedContractError = {
  statusCode: 502,
  code: 'CONTRACT_UNKNOWN_ERROR',
  message: 'Contract invocation failed',
  retryable: false,
};

/**
 * Extracts a numeric Soroban contract error code from a raw RPC error.
 * Soroban surfaces codes in several shapes depending on the RPC client, so we
 * probe the common locations before giving up.
 */
export function extractContractErrorCode(rawError: unknown): number | undefined {
  if (rawError == null) {
    return undefined;
  }

  if (typeof rawError === 'number' && Number.isFinite(rawError)) {
    return rawError;
  }

  if (typeof rawError === 'string') {
    const match =
      rawError.match(/Error\(Contract,\s*#(\d+)\)/) ??
      rawError.match(/contract\s*error[:\s]*(\d+)/i) ??
      rawError.match(/\bcode[:\s]*(\d+)/i);
    return match ? Number(match[1]) : undefined;
  }

  if (typeof rawError === 'object') {
    const candidate = rawError as Record<string, unknown>;
    const direct = candidate.contractErrorCode ?? candidate.code ?? candidate.errorCode;
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return direct;
    }
    if (typeof direct === 'string' && /^\d+$/.test(direct)) {
      return Number(direct);
    }
    if (candidate.error != null) {
      return extractContractErrorCode(candidate.error);
    }
    if (candidate.cause != null) {
      return extractContractErrorCode(candidate.cause);
    }
  }

  return undefined;
}

/**
 * Translates a raw Soroban contract error into a structured application error.
 * Unknown errors are logged with the full RPC context and mapped to a 502.
 */
export function mapContractError(
  rawError: unknown,
  context: RpcContext = {},
  logger: Pick<Console, 'error'> = console,
): MappedContractError {
  const code = extractContractErrorCode(rawError);

  if (code !== undefined && SOROBAN_ERROR_MAP[code]) {
    return SOROBAN_ERROR_MAP[code];
  }

  logger.error('Unhandled Soroban contract error', {
    contractId: context.contractId,
    method: context.method,
    network: context.network,
    rpcUrl: context.rpcUrl,
    attempt: context.attempt,
    contractErrorCode: code,
    rawError,
  });

  return UNKNOWN_CONTRACT_ERROR;
}

/**
 * Determines whether a raw RPC failure is transient and therefore eligible for
 * an exponential backoff retry.
 */
export function isTransientRpcError(rawError: unknown): boolean {
  if (rawError == null) {
    return false;
  }

  const message = typeof rawError === 'string' ? rawError : String((rawError as { message?: unknown }).message ?? '');
  const lowered = message.toLowerCase();

  return (
    lowered.includes('timeout') ||
    lowered.includes('timed out') ||
    lowered.includes('econnreset') ||
    lowered.includes('econnrefused') ||
    lowered.includes('network') ||
    lowered.includes('temporarily unavailable') ||
    lowered.includes('503') ||
    lowered.includes('502') ||
    lowered.includes('429')
  );
}

/**
 * Convert a raw Soroban RPC error into a human-readable Error.
 *
 * If the error message contains a contract error code, it is replaced with
 * the corresponding description from {@link SOROBAN_ERROR_MAP}.
 * Unknown codes produce "Contract error code N" so callers always get a
 * meaningful string rather than a raw numeric code.
 *
 * Non-contract errors are returned unchanged.
 */
export function mapSorobanError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  const match = /Error\(Contract,\s*#(\d+)\)/.exec(message);
  if (match) {
    const code = parseInt(match[1], 10);
    const description = SOROBAN_ERROR_MAP[code]?.message ?? `Contract error code ${code}`;
    return new Error(description);
  }
  return err instanceof Error ? err : new Error(message);
}

export const MAX_RPC_RETRY_ATTEMPTS = 3;

/**
 * Executes an RPC call with exponential backoff retries for transient failures.
 * Retries at most MAX_RPC_RETRY_ATTEMPTS times before rethrowing the last error.
 */
export async function withRpcRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? MAX_RPC_RETRY_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? 100;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isTransientRpcError(error)) {
        throw error;
      }
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }

  throw lastError;
}
