interface RouteLoadingProps {
  /** Name of the route segment being loaded, for example "dashboard". */
  label: string;
}

/**
 * Shared route-segment loading boundary.
 *
 * Next.js streams `loading.tsx` while a segment's server work is pending.
 * The UI is intentionally simple and includes `role="status"` and a
 * route-specific label so screen-reader users receive useful feedback.
 */
export default function RouteLoading({ label }: RouteLoadingProps) {
  const capitalizedLabel = label.charAt(0).toUpperCase() + label.slice(1);

  return (
    <section
      aria-busy="true"
      aria-label={`Loading ${label}`}
      className="flex min-h-[50vh] flex-col items-center justify-center gap-4"
      data-route-loading={label}
    >
      <span
        aria-hidden="true"
        className="skeleton-shimmer h-16 w-16 rounded-full border-4 border-brown/10 border-t-gold"
      />
      <span className="text-sm font-medium text-brown/70 dark:text-cream-100/70">
        Loading {capitalizedLabel}…
      </span>
    </section>
  );
}
