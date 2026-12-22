"use client";

import RouteSegmentError from "@/components/RouteSegmentError";

interface Props {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function CollateralError({ error, reset }: Props) {
  return <RouteSegmentError error={error} reset={reset} segment="collateral" />;
}
