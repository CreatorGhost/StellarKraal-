'use client';

import RouteSegmentError from '@/components/route/RouteSegmentError';

export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteSegmentError error={error} reset={reset} segment="settings" />;
}
