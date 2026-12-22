import type { ReactNode } from 'react';

/**
 * Layout for unauthenticated/public route segments.
 *
 * Route groups do not affect the URL, so files in `(public)` still resolve at
 * their ordinary paths (for example `(public)/page.tsx` resolves to `/`).
 * The group makes the authentication boundary explicit while the root layout
 * continues to provide the shared navigation and footer.
 */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
