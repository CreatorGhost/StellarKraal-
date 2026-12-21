/**
 * ChartSkeleton — placeholder shown while a lazily-loaded chart chunk
 * (PriceChart / AppraisalHistoryChart) is being fetched (#1724).
 */
interface ChartSkeletonProps {
  /** Height of the placeholder in pixels. Defaults to 240. */
  height?: number;
  /** Optional accessible label announced while the chart loads. */
  label?: string;
}

export default function ChartSkeleton({ height = 240, label = 'Loading chart' }: ChartSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="chart-skeleton"
      className="w-full animate-pulse rounded-xl bg-brown/5"
      style={{ height }}
    >
      <span className="sr-only">{label}</span>
    </div>
  );
}
