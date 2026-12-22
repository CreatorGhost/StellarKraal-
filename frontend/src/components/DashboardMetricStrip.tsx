'use client';

import Link from 'next/link';
import { ArrowUpRight, Beef, ClipboardList, ShieldAlert, type LucideIcon } from 'lucide-react';
import { formatXlmFromStroops } from '@/lib/formatMoney';
import { useI18n } from '@/contexts/I18nContext';
import type { BorrowerLoan } from '@/hooks/useBorrowerPortfolio';
import type { Collateral } from '@/hooks/useCollateral';

interface Props {
  loans: BorrowerLoan[];
  collaterals: Collateral[];
  atRiskCount: number;
  loading?: boolean;
}

interface MetricCardProps {
  label: string;
  value: string;
  description: string;
  href: string;
  icon: LucideIcon;
  tone: 'positive' | 'neutral' | 'critical';
  loading: boolean;
  loadingLabel: string;
}

const TONE_STYLES = {
  positive: {
    icon: 'bg-emerald-100 text-emerald-800',
    value: 'text-emerald-900',
    border: 'border-emerald-200',
  },
  neutral: {
    icon: 'bg-blue-100 text-blue-800',
    value: 'text-brown',
    border: 'border-brown/15',
  },
  critical: {
    icon: 'bg-rose-100 text-rose-800',
    value: 'text-rose-800',
    border: 'border-rose-300',
  },
};

function MetricCard({
  label,
  value,
  description,
  href,
  icon: Icon,
  tone,
  loading,
  loadingLabel,
}: MetricCardProps) {
  const styles = TONE_STYLES[tone];

  return (
    <Link
      href={href}
      aria-label={`${label}: ${loading ? loadingLabel : value}. ${description}`}
      aria-busy={loading}
      className={`group flex min-w-0 items-center gap-4 rounded-2xl border bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--token-accent)] ${styles.border}`}
    >
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${styles.icon}`}>
        <Icon aria-hidden="true" size={23} strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-brown/70">{label}</span>
        <span className={`mt-0.5 block truncate text-2xl font-bold ${styles.value}`}>
          {loading ? '—' : value}
        </span>
        <span className="mt-1 block text-xs text-brown/60">{description}</span>
      </span>
      <ArrowUpRight
        aria-hidden="true"
        size={18}
        className="shrink-0 text-brown/40 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

export default function DashboardMetricStrip({
  loans,
  collaterals,
  atRiskCount,
  loading = false,
}: Props) {
  const { t } = useI18n();
  const activeLoanCount = loans.filter(
    (loan) => !['repaid', 'liquidated'].includes(loan.status.toLowerCase()),
  ).length;
  const totalCollateralValue = collaterals.reduce(
    (total, item) => total + (Number.isFinite(item.appraised_value) ? item.appraised_value : 0),
    0,
  );

  const loadingLabel = t('dashboard.metrics.loading');

  return (
    <section aria-label={t('dashboard.metrics.sectionLabel')} className="mb-6 px-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          label={t('dashboard.metrics.activeLoans.label')}
          value={String(activeLoanCount)}
          description={t('dashboard.metrics.activeLoans.description')}
          href="/loans"
          icon={ClipboardList}
          tone="positive"
          loading={loading}
          loadingLabel={loadingLabel}
        />
        <MetricCard
          label={t('dashboard.metrics.collateralValue.label')}
          value={formatXlmFromStroops(totalCollateralValue)}
          description={t('dashboard.metrics.collateralValue.description')}
          href="/collateral"
          icon={Beef}
          tone="neutral"
          loading={loading}
          loadingLabel={loadingLabel}
        />
        <MetricCard
          label={t('dashboard.metrics.atRiskLoans.label')}
          value={String(atRiskCount)}
          description={
            atRiskCount > 0
              ? t('dashboard.metrics.atRiskLoans.descriptionAtRisk')
              : t('dashboard.metrics.atRiskLoans.descriptionHealthy')
          }
          href="/loans"
          icon={ShieldAlert}
          tone={atRiskCount > 0 ? 'critical' : 'positive'}
          loading={loading}
          loadingLabel={loadingLabel}
        />
      </div>
    </section>
  );
}
