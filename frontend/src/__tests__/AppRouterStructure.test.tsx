import fs from 'node:fs';
import path from 'node:path';

const appRoot = path.resolve(__dirname, '../app');

function appPath(...segments: string[]) {
  return path.join(appRoot, ...segments);
}

describe('Next.js App Router structure (#1344)', () => {
  const coreRoutes = ['dashboard', 'loans', 'collateral', 'settings'] as const;

  it('defines the root and all core routes', () => {
    expect(fs.existsSync(appPath('(public)', 'page.tsx'))).toBe(true);

    for (const route of coreRoutes) {
      expect(fs.existsSync(appPath('(authenticated)', route, 'page.tsx'))).toBe(true);
    }
  });

  it('separates public and authenticated routes with route groups', () => {
    expect(fs.existsSync(appPath('(public)', 'layout.tsx'))).toBe(true);
    expect(fs.existsSync(appPath('(authenticated)', 'layout.tsx'))).toBe(true);
    expect(fs.existsSync(appPath('page.tsx'))).toBe(false);

    // All middleware-protected application routes live in the authenticated group.
    for (const route of [...coreRoutes, 'borrow', 'transactions', 'profile']) {
      expect(fs.existsSync(appPath('(authenticated)', route))).toBe(true);
    }
  });

  it('keeps the shared root layout with common navigation and footer', () => {
    const rootLayout = fs.readFileSync(appPath('layout.tsx'), 'utf8');
    expect(rootLayout).toContain('<Navbar />');
    expect(rootLayout).toContain('<MobileBottomNav />');
    expect(rootLayout).toContain('<footer');
  });

  it('adds loading and error boundaries to each core route segment', () => {
    for (const route of coreRoutes) {
      expect(fs.existsSync(appPath('(authenticated)', route, 'loading.tsx'))).toBe(true);
      expect(fs.existsSync(appPath('(authenticated)', route, 'error.tsx'))).toBe(true);
    }
  });

  it('uses shared implementations for route loading and error boundaries', () => {
    for (const route of coreRoutes) {
      const loading = fs.readFileSync(appPath('(authenticated)', route, 'loading.tsx'), 'utf8');
      const error = fs.readFileSync(appPath('(authenticated)', route, 'error.tsx'), 'utf8');
      expect(loading).toContain('RouteLoading');
      expect(error).toContain('RouteSegmentError');
    }
  });
});
