import type { ReactNode } from 'react';

/**
 * Layout for authenticated route segments.
 *
 * Every route mounted in this group is also listed in `src/middleware.ts`,
 * which redirects unauthenticated visitors to `/` with a safe `returnUrl`.
 * Keeping both the route group and middleware list aligned makes the auth
 * boundary visible in the App Router tree itself.
 */
export default function AuthenticatedLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-6xl px-4 pb-10">{children}</div>;
}
