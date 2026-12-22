/**
 * Stellar Horizon API client for fallback account queries.
 *
 * Used as a fallback when Soroban RPC is unavailable for read-only operations
 * like fetching account balance information.
 */
import { config } from '../config';
import logger from './logger';
import { getCorrelationId } from './correlationContext';

/** Default TTL for cached Horizon account lookups (5 seconds). */
export const HORIZON_ACCOUNT_CACHE_TTL_MS = 5000;

interface AccountCacheEntry {
  account: any;
  expiresAt: number;
}

const accountCache = new Map<string, AccountCacheEntry>();

export interface GetAccountFromHorizonOptions {
  /** Bypass the short-TTL cache (e.g. for post-transaction reads). */
  bypassCache?: boolean;
}

/**
 * Clear the Horizon account cache. Useful for tests and post-transaction reads.
 */
export function clearHorizonAccountCache(): void {
  accountCache.clear();
}

/**
 * Fetch account information from Horizon API.
 * Returns balance and other basic account details.
 * Results are cached per account for a short TTL (5s) unless bypassed.
 *
 * @param address - Stellar account address (starts with 'G')
 * @param options - Optional cache controls
 * @returns Account object with balance information
 * @throws Error if Horizon URL is not configured or if the request fails
 */
export async function getAccountFromHorizon(
  address: string,
  options: GetAccountFromHorizonOptions = {}
): Promise<any> {
  const horizonUrl = config.HORIZON_URL;
  if (!horizonUrl) {
    throw new Error('HORIZON_URL is not configured');
  }

  const now = Date.now();
  if (!options.bypassCache) {
    const cached = accountCache.get(address);
    if (cached) {
      if (cached.expiresAt > now) {
        return cached.account;
      }
      accountCache.delete(address);
    }
  }

  const correlationId = getCorrelationId();
  const url = `${horizonUrl}/accounts/${encodeURIComponent(address)}`;

  try {
    logger.debug('Fetching account from Horizon', {
      address,
      correlationId,
      horizonUrl,
    });

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Correlation-ID': correlationId ?? '',
      },
    });

    if (!response.ok) {
      throw new Error(`Horizon responded with status ${response.status}`);
    }

    const account = await response.json();

    accountCache.set(address, {
      account,
      expiresAt: Date.now() + HORIZON_ACCOUNT_CACHE_TTL_MS,
    });

    logger.debug('Successfully fetched account from Horizon', {
      address,
      correlationId,
      balance: account.balances?.[0]?.balance,
    });

    return account;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    logger.warn('Failed to fetch account from Horizon', {
      address,
      correlationId,
      error: errorMsg,
    });
    throw error;
  }
}

/**
 * Check if Horizon is configured and available.
 * @returns True if HORIZON_URL is configured, false otherwise.
 */
export function isHorizonConfigured(): boolean {
  return !!config.HORIZON_URL;
}
