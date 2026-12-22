'use client';
import { Suspense, useCallback, useState, useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import SearchFilterBar from '@/components/SearchFilterBar';
import EmptyState from '@/components/EmptyState';
import HighlightText from '@/components/HighlightText';
import PageTransition from '@/components/PageTransition';
import ScrollToTopButton from '@/components/ScrollToTopButton';
import { useScrollPosition } from '@/hooks/useScrollPosition';
import MoneyAmount from '@/components/MoneyAmount';
import Spinner from '@/components/Spinner';
// i18n — Issue #1207
import { useI18n } from '@/context/I18nContext';
// URL-backed pagination — Issue #525
import { parsePage } from '@/hooks/usePagination';

interface Collateral {
  id: string;
  owner: string;
  animal_type: string;
  count: number;
  appraised_value: number;
}

const STATUS_OPTIONS: string[] = [];
const TYPE_OPTIONS = ['cattle', 'goat', 'sheep', 'pig', 'poultry'];
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// ---------------------------------------------------------------------------
// Collateral-specific page sizes (issue #525 specifies 12 / 24 / 48).
// These intentionally differ from the shared usePagination defaults (10/25/50).
// ---------------------------------------------------------------------------
const COLLATERAL_PAGE_SIZES = [12, 24, 48] as const;
type CollateralPageSize = (typeof COLLATERAL_PAGE_SIZES)[number];
const DEFAULT_COLLATERAL_PAGE_SIZE: CollateralPageSize = 12;

function parseCollateralPageSize(raw: string | null): CollateralPageSize {
  const n = parseInt(raw ?? '', 10);
  return (COLLATERAL_PAGE_SIZES as readonly number[]).includes(n)
    ? (n as CollateralPageSize)
    : DEFAULT_COLLATERAL_PAGE_SIZE;
}

// ---------------------------------------------------------------------------
// CollateralPagination — keyboard-navigable pagination controls
// ---------------------------------------------------------------------------
interface CollateralPaginationProps {
  currentPage: number;
  totalPages: number;
  pageSize: CollateralPageSize;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: CollateralPageSize) => void;
}

/**
 * Builds the page-token sequence shown in the pagination bar:
 *   1 … 4 5 6 … 12
 * Ellipsis entries are represented as `null`.
 */
function buildPageTokens(totalPages: number, currentPage: number): (number | null)[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: (number | null)[] = [1];
  if (currentPage > 3) tokens.push(null);
  for (let p = Math.max(2, currentPage - 1); p <= Math.min(totalPages - 1, currentPage + 1); p++) {
    tokens.push(p);
  }
  if (currentPage < totalPages - 2) tokens.push(null);
  tokens.push(totalPages);
  return tokens;
}

function CollateralPagination({
  currentPage,
  totalPages,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
}: CollateralPaginationProps) {
  const { t } = useI18n();
  const tokens = buildPageTokens(totalPages, currentPage);

  return (
    <nav
      aria-label={t(
        'collateral.paginationNav',
        `Pagination — ${totalItems} items`,
      )}
      className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pt-4"
    >
      {/* Page size selector */}
      <div className="flex items-center gap-2 text-sm text-brown/70">
        <label htmlFor="collateral-page-size" className="shrink-0">
          {t('pagination.perPage', 'Items per page')}
        </label>
        <select
          id="collateral-page-size"
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value) as CollateralPageSize)}
          className="rounded-md border border-brown/20 bg-white dark:bg-brown-900 px-2 py-1 text-sm text-brown dark:text-cream-50 focus:outline-none focus:ring-2 focus:ring-brown/40"
        >
          {COLLATERAL_PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </div>

      {/* Page buttons */}
      <div className="flex items-center gap-1" role="group" aria-label={t('pagination.pages', 'Page navigation')}>
        <button
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          aria-label={t('pagination.previous', 'Previous page')}
          className="rounded-md px-2 py-1 text-sm font-medium text-brown dark:text-cream-50 hover:bg-brown/10 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-brown/40"
        >
          ‹
        </button>

        {tokens.map((token, idx) =>
          token === null ? (
            <span
              key={`ellipsis-${idx}`}
              className="px-2 py-1 text-sm text-brown/40 select-none"
              aria-hidden="true"
            >
              …
            </span>
          ) : (
            <button
              key={token}
              onClick={() => onPageChange(token)}
              aria-label={t('pagination.goToPage', `Page ${token}`)}
              aria-current={token === currentPage ? 'page' : undefined}
              className={`rounded-md px-3 py-1 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brown/40 ${
                token === currentPage
                  ? 'bg-brown text-white dark:bg-cream-50 dark:text-brown-900'
                  : 'text-brown dark:text-cream-50 hover:bg-brown/10'
              }`}
            >
              {token}
            </button>
          )
        )}

        <button
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          aria-label={t('pagination.next', 'Next page')}
          className="rounded-md px-2 py-1 text-sm font-medium text-brown dark:text-cream-50 hover:bg-brown/10 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-brown/40"
        >
          ›
        </button>
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// CollateralListContent — data fetching + client-side pagination
// ---------------------------------------------------------------------------
function CollateralListContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useI18n();

  const q = (searchParams.get('q') ?? '').toLowerCase();
  const types = searchParams.getAll('type');
  const hasActiveFilters = Boolean(q || types.length > 0);

  // All fetched items are held in state; we page over them client-side.
  const [allItems, setAllItems] = useState<Collateral[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Read page / pageSize from URL. parsePage is re-exported from usePagination.
  const pageSize = parseCollateralPageSize(
    searchParams.get('pageSize') ?? searchParams.get('limit'),
  );
  const rawPage = parsePage(searchParams.get('page'));

  // URL navigation helper (mirrors the pattern inside usePaginationParams).
  const navigate = useCallback(
    (update: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(searchParams.toString());
      update(params);
      router.push(`${pathname}?${params.toString()}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [router, pathname, searchParams],
  );

  const setPage = useCallback(
    (p: number) => navigate((params) => params.set('page', String(p))),
    [navigate],
  );

  const handlePageSizeChange = useCallback(
    (size: CollateralPageSize) =>
      navigate((params) => {
        params.set('pageSize', String(size));
        params.delete('limit');
        params.set('page', '1');
      }),
    [navigate],
  );

  // Fetch the full list once (and again when filters change).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const url = new URL(`${API}/api/collateral`);
    types.forEach((type) => url.searchParams.append('type', type));
    if (q) url.searchParams.set('q', q);

    fetch(url.toString())
      .then((res) => {
        if (!res.ok) throw new Error(`Server error: ${res.status}`);
        return res.json();
      })
      .then((data: unknown) => {
        if (cancelled) return;
        const items: Collateral[] = Array.isArray(data)
          ? data
          : ((data as { items?: Collateral[] }).items ?? []);
        setAllItems(items);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unknown error');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Re-fetch when filters change. pageSize / page do not trigger a re-fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, types.join(',')]);

  // Client-side filter (refinement on top of server-side when server ignores params).
  const filtered = allItems.filter((col) => {
    const matchesQuery =
      !q ||
      col.id.toLowerCase().includes(q) ||
      col.owner.toLowerCase().includes(q) ||
      col.animal_type.toLowerCase().includes(q);
    const matchesType = types.length === 0 || types.includes(col.animal_type);
    return matchesQuery && matchesType;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(rawPage, totalPages);
  const start = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize);

  // Pagination is hidden when all results fit on a single page (issue #525).
  const showPagination = filtered.length > pageSize;

  if (loading) {
    return (
      <div className="space-y-4">
        <SearchFilterBar
          statusOptions={STATUS_OPTIONS}
          typeOptions={TYPE_OPTIONS}
          searchPlaceholder={t(
            'collateral.searchPlaceholder',
            'Search by ID, owner, or animal type…',
          )}
        />
        <ul
          className="space-y-3"
          aria-busy="true"
          aria-label={t('collateral.loading', 'Loading collateral')}
        >
          {[...Array(5)].map((_, i) => (
            <li
              key={i}
              className="bg-white dark:bg-brown-900 rounded-xl p-4 shadow-sm border border-brown/10 flex justify-between items-center gap-3"
              aria-hidden="true"
            >
              <div className="space-y-2 min-w-0">
                <div className="skeleton-shimmer rounded h-4 w-28 sm:w-36" />
                <div className="skeleton-shimmer rounded h-3 w-32 sm:w-44" />
              </div>
              <div className="text-right space-y-2">
                <div className="skeleton-shimmer rounded h-4 w-20" />
                <div className="skeleton-shimmer rounded h-3 w-24 sm:w-28" />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex justify-center py-4" role="status" aria-label="Loading collateral">
          <Spinner className="h-6 w-6 text-brown" label="Loading collateral" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SearchFilterBar
        statusOptions={STATUS_OPTIONS}
        typeOptions={TYPE_OPTIONS}
        searchPlaceholder={t(
          'collateral.searchPlaceholder',
          'Search by ID, owner, or animal type…',
        )}
      />

      {error && allItems.length === 0 ? (
        <p role="alert" className="text-error-dark text-sm">
          {t('collateral.loadError', 'Could not load collateral. Please try again.')}
        </p>
      ) : filtered.length === 0 ? (
        <EmptyState
          illustration="collateral"
          title={
            hasActiveFilters
              ? t('collateral.noResults', 'No collateral matches your filters.')
              : t('collateral.emptyTitle', 'No Collateral Registered')
          }
          description={
            hasActiveFilters
              ? t(
                  'collateral.noResultsHint',
                  'Try adjusting your search or filters to see more collateral.',
                )
              : t(
                  'collateral.emptyDescription',
                  'Register your livestock as collateral to unlock loans. Start by adding your first animal.',
                )
          }
          ctaLabel={
            hasActiveFilters ? undefined : t('collateral.registerCta', 'Register Collateral')
          }
          onCta={hasActiveFilters ? undefined : () => router.push('/collateral/new')}
          isFiltered={hasActiveFilters}
          onClearFilters={hasActiveFilters ? () => router.push(pathname) : undefined}
        />
      ) : (
        <>
          <ul className="space-y-2" aria-label="Collateral list" aria-live="polite">
            {pageItems.map((col) => (
              <li
                key={col.id}
                className="bg-white dark:bg-brown-900 rounded-xl p-4 shadow-sm border border-brown/10 flex flex-col gap-2 sm:flex-row sm:justify-between sm:items-center"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-brown text-sm capitalize">
                    <HighlightText text={col.animal_type} query={q} /> — {col.count}{' '}
                    {t('common.head', 'head')}
                  </p>
                  <p className="text-xs text-brown/60 truncate">
                    <HighlightText text={col.owner} query={q} />
                  </p>
                </div>
                <div className="sm:text-right shrink-0">
                  <p className="text-sm font-medium text-brown dark:text-cream-50">
                    <MoneyAmount value={col.appraised_value} fromStroops interactive={false} />
                  </p>
                  <p className="text-xs text-brown/50">
                    {t('collateral.id', 'ID')}: <HighlightText text={col.id} query={q} />
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {showPagination && (
            <CollateralPagination
              currentPage={currentPage}
              totalPages={totalPages}
              pageSize={pageSize}
              totalItems={filtered.length}
              onPageChange={setPage}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// CollateralListClient — page shell
// ---------------------------------------------------------------------------
export default function CollateralListClient() {
  useScrollPosition();
  const { t } = useI18n();

  return (
    <PageTransition>
      <main className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-3xl font-bold text-brown mb-6">
          {t('collateral.title', 'Collateral')}
        </h1>
        <Suspense
          fallback={
            <ul className="space-y-3 mt-4" aria-busy="true" aria-label="Loading collateral">
              {[...Array(5)].map((_, i) => (
                <li
                  key={i}
                  className="bg-white dark:bg-brown-900 rounded-xl p-4 shadow-sm border border-brown/10 flex justify-between items-center"
                  aria-hidden="true"
                >
                  <div className="space-y-2">
                    <div className="skeleton-shimmer rounded h-4 w-36" />
                    <div className="skeleton-shimmer rounded h-3 w-44" />
                  </div>
                  <div className="text-right space-y-2">
                    <div className="skeleton-shimmer rounded h-4 w-20" />
                    <div className="skeleton-shimmer rounded h-3 w-28" />
                  </div>
                </li>
              ))}
            </ul>
          }
        >
          <CollateralListContent />
        </Suspense>
      </main>
      <ScrollToTopButton />
    </PageTransition>
  );
}
