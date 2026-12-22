import Skeleton from './Skeleton';
import Card from './Card';

interface SkeletonCollateralCardProps {
  /**
   * Hide the card from assistive technology. Set this when the card is
   * rendered inside a container that already announces the loading state
   * (e.g. CollateralGrid), so screen readers hear one "Loading" message
   * instead of one per card.
   */
  decorative?: boolean;
}

/**
 * Placeholder that mirrors the collateral card rendered by CollateralGrid:
 * same Card wrapper, rounded corners, and row heights (40px animal icon,
 * count badge, title, appraised value block, registered date, ID footer),
 * so the grid keeps its size when real cards replace the skeletons.
 *
 * Each placeholder bar sits inside a box with the line height of the text it
 * stands in for (`h-4` for text-xs, `h-6` for text-base, `h-7` for text-lg).
 * Colours come from the `--color-skeleton-*` tokens, which have light and dark
 * values, and the card pulses with Tailwind's `animate-pulse`.
 */
export default function SkeletonCollateralCard({
  decorative = false,
}: SkeletonCollateralCardProps) {
  const a11y = decorative
    ? { 'aria-hidden': true as const }
    : { 'aria-busy': true as const, 'aria-label': 'Loading collateral' };

  return (
    <div className="animate-pulse rounded-2xl" data-testid="skeleton-collateral-card">
      <Card
        {...a11y}
        variant="default"
        header={
          <div className="flex items-center justify-between">
            {/* AnimalIcon (size 40) */}
            <Skeleton className="h-10 w-10 rounded-lg" />
            {/* Count badge: text-xs + py-1 */}
            <Skeleton className="h-6 w-10 rounded-full" />
          </div>
        }
        footer={
          // "ID: xxxxxxxx…" (text-xs)
          <div className="flex h-4 items-center">
            <Skeleton className="h-3 w-24" />
          </div>
        }
      >
        {/* Animal type heading (text-lg, mb-3) */}
        <div className="mb-3 flex h-7 items-center">
          <Skeleton className="h-5 w-28" />
        </div>
        <div className="space-y-2">
          <div>
            {/* "Appraised Value" label (text-xs, mb-0.5) */}
            <div className="mb-0.5 flex h-4 items-center">
              <Skeleton className="h-3 w-24" />
            </div>
            {/* XLM amount (text-base) */}
            <div className="flex h-6 items-center">
              <Skeleton className="h-4 w-20" />
            </div>
            {/* Fiat amount (text-xs) */}
            <div className="flex h-4 items-center">
              <Skeleton className="h-3 w-14" />
            </div>
          </div>
          <div>
            {/* "Registered" label (text-xs, mb-0.5) */}
            <div className="mb-0.5 flex h-4 items-center">
              <Skeleton className="h-3 w-16" />
            </div>
            {/* Registration date (text-xs) */}
            <div className="flex h-4 items-center">
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
