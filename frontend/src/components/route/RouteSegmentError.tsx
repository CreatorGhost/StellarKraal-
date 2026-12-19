'use client';

import { useEffect } from 'react';
import Link from 'next/link';

interface RouteSegmentErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
  /** Name of the failed route segment, for example "dashboard". */
  segment: string;
}

/**
 * Shared route-segment error boundary.
 *
 * Segment boundaries keep the root navigation and footer rendered while a
 * single route recovers. The support reference uses Next.js's error digest
 * when present, and falls back to a short stable hash of the error metadata.
 */
export default function RouteSegmentError({ error, reset, segment }: RouteSegmentErrorProps) {
  const referenceId = error.digest
    ? `SK-${error.digest.slice(-8).toUpperCase()}`
    : `SK-${segment.toUpperCase()}`;

  useEffect(() => {
    console.error(`[${segment} route error]`, error, { referenceId });
  }, [error, referenceId, segment]);

  return (
    <section
      aria-labelledby={`route-error-${segment}`}
      className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-4 text-center"
      data-route-error={segment}
    >
      <p className="text-xs font-semibold uppercase tracking-widest text-error-dark dark:text-error">
        Route error
      </p>
      <h1
        id={`route-error-${segment}`}
        className="text-2xl font-bold text-brown dark:text-cream-100"
      >
        This {segment} view could not load
      </h1>
      <p className="max-w-md text-sm text-brown/70 dark:text-cream-100/70">
        Try loading the section again. If the problem continues, contact support with reference{' '}
        <strong className="font-mono">{referenceId}</strong>.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="min-h-[44px] rounded-xl bg-brown-600 px-5 py-2 font-semibold text-cream-50 transition hover:bg-brown-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
        >
          Try again
        </button>
        <Link
          href="/help/faq"
          className="flex min-h-[44px] items-center rounded-xl border border-brown-300 px-5 py-2 font-semibold text-brown-700 transition hover:bg-brown-50 dark:border-brown-600 dark:text-cream-100 dark:hover:bg-brown-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
        >
          Contact support
        </Link>
      </div>
    </section>
  );
}
