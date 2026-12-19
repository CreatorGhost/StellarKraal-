'use client';

import RouteSegmentError from '@/components/route/RouteSegmentError';

export default function CollateralError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteSegmentError error={error} reset={reset} segment="collateral" />;
}
