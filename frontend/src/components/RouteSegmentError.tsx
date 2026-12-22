"use client";

import { useEffect } from "react";
import Link from "next/link";
import { reportError } from "@/lib/logger";

interface Props {
  error: Error & { digest?: string };
  reset: () => void;
  /** Route segment name, e.g. "loans" — used for logging and copy. */
  segment: string;
}

/**
 * Shared route-segment error boundary UI (#1727).
 *
 * Rendered by each segment's error.tsx so a crash in one widget does not take
 * down the whole dashboard. Reports the caught error through lib/logger.ts.
 */
export default function RouteSegmentError({ error, reset, segment }: Props) {
  const referenceId = error.digest
    ? `SK-${error.digest.slice(-8).toUpperCase()}`
    : undefined;

  useEffect(() => {
    reportError(error, { segment, referenceId, digest: error.digest });
  }, [error, segment, referenceId]);

  return (
    <div
      role="alert"
      className="min-h-[50vh] flex flex-col items-center justify-center px-4 text-center"
    >
      <p className="text-sm font-semibold uppercase tracking-widest text-red-500 mb-3">
        Error 500
      </p>

      <h1 className="text-2xl font-bold text-brown mb-3">
        Something went wrong in {segment}
      </h1>

      <p className="text-brown/60 max-w-md mb-6">
        An unexpected error occurred in this section. You can try again or
        return home. If the problem persists, please{" "}
        <Link
          href="/help/faq"
          className="underline underline-offset-2 font-medium text-brown/80 hover:text-brown transition focus:outline-none focus:ring-2 focus:ring-gold rounded"
        >
          contact support
        </Link>
        .
      </p>

      {referenceId && (
        <div
          aria-label="Support reference"
          className="mb-6 rounded-lg border border-brown/20 bg-brown/5 px-5 py-4 text-left w-full max-w-sm"
        >
          <p className="text-xs font-medium uppercase tracking-widest text-brown/50 mb-1">
            Support reference
          </p>
          <p className="font-mono text-sm text-brown">{referenceId}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg bg-brown px-5 py-2.5 text-sm font-semibold text-white hover:bg-brown/90 transition focus:outline-none focus:ring-2 focus:ring-gold"
        >
          Try again
        </button>
        <Link
          href="/"
          className="rounded-lg border border-brown/20 px-5 py-2.5 text-sm font-semibold text-brown hover:bg-brown/5 transition focus:outline-none focus:ring-2 focus:ring-gold"
        >
          Go home
        </Link>
      </div>
    </div>
  );
}
