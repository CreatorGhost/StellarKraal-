'use client';

import { useState } from 'react';
import type { TransactionStatus } from '@/hooks/useTransactionStatus';
import { explorerTxUrl } from '@/lib/errors';
import { copyToClipboard } from '@/lib/freighter';

export type TransactionProgressPhase = 'submitting' | TransactionStatus;

interface Props {
  phase: TransactionProgressPhase;
  hash?: string | null;
  error?: string | null;
  onDismiss?: () => void;
}

const labels: Record<TransactionProgressPhase, string> = {
  submitting: 'Submitting transaction…',
  pending: 'Awaiting confirmation…',
  confirmed: 'Transaction confirmed',
  failed: 'Transaction failed',
  timeout: 'Confirmation timed out — check the explorer for the latest status',
};

/** Shared lifecycle indicator for wallet transactions. */
export default function TransactionProgress({ phase, hash, error, onDismiss }: Props) {
  const terminal = phase === 'confirmed' || phase === 'failed' || phase === 'timeout';
  const [copied, setCopied] = useState(false);
  const explorerUrl = hash ? explorerTxUrl(hash) : null;

  async function handleCopy() {
    if (!hash) return;
    const ok = await copyToClipboard(hash);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="rounded-xl border p-3 text-sm" role="status" aria-live="polite">
      <div className="flex items-center gap-2 font-medium">
        {!terminal && <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
        <span>{labels[phase]}</span>
      </div>
      {hash && (
        <div className="mt-2 space-y-1">
          <p className="text-xs">Transaction hash</p>
          <div className="flex items-start gap-2">
            {explorerUrl ? (
              <a
                className="break-all font-mono text-xs underline"
                href={explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="tx-explorer-link"
              >
                {hash}
              </a>
            ) : (
              <p className="break-all font-mono text-xs">{hash}</p>
            )}
            <button
              type="button"
              onClick={handleCopy}
              aria-label={copied ? 'Copied transaction hash' : 'Copy transaction hash'}
              title={copied ? 'Copied!' : 'Copy transaction hash'}
              data-testid="tx-hash-copy-btn"
              className="shrink-0 rounded p-1 text-xs hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-red-600">{error}</p>}
      {terminal && onDismiss && (
        <button type="button" className="mt-2 text-xs underline" onClick={onDismiss}>Dismiss</button>
      )}
    </div>
  );
}
