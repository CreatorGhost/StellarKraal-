'use client';

import React from 'react';
import Link from 'next/link';

const BASE_RATE = 200; // bps
const SLOPE1 = 500; // bps
const SLOPE2 = 4500; // bps
const KINK = 8000; // bps (80% utilisation)

const MAX_UTILISATION = 10000; // bps (100%)

function rateAt(utilisationBps: number): number {
  if (utilisationBps <= KINK) {
    return BASE_RATE + (SLOPE1 * utilisationBps) / 10000;
  }
  return (
    BASE_RATE +
    (SLOPE1 * KINK) / 10000 +
    (SLOPE2 * (utilisationBps - KINK)) / 10000
  );
}

function formatBps(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 320;
const PADDING = { top: 24, right: 24, bottom: 48, left: 64 };

const MAX_RATE_BPS = rateAt(MAX_UTILISATION); // 200 + 400 + 900 = 1500 bps

function xFor(utilisationBps: number): number {
  const plotWidth = CHART_WIDTH - PADDING.left - PADDING.right;
  return PADDING.left + (utilisationBps / MAX_UTILISATION) * plotWidth;
}

function yFor(rateBps: number): number {
  const plotHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  return (
    PADDING.top + plotHeight - (rateBps / MAX_RATE_BPS) * plotHeight
  );
}

const KINK_RATE = rateAt(KINK);

const chartPoints = [
  { u: 0, r: rateAt(0) },
  { u: KINK, r: KINK_RATE },
  { u: MAX_UTILISATION, r: MAX_RATE_BPS },
];

const polylinePoints = chartPoints
  .map((p) => `${xFor(p.u)},${yFor(p.r)}`)
  .join(' ');

const utilisationTicks = [0, 2000, 4000, 6000, 8000, 10000];
const rateTicks = [0, 300, 600, 900, 1200, 1500];

export default function InterestRateModelPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 text-slate-800">
      <nav className="mb-6 text-sm text-slate-500" aria-label="Breadcrumb">
        <Link href="/help" className="hover:underline">
          Help
        </Link>
        <span className="mx-2">/</span>
        <span>Interest Rate Model</span>
      </nav>

      <h1 className="mb-4 text-3xl font-bold text-slate-900">
        Interest Rate Model
      </h1>

      <p className="mb-6 text-base leading-relaxed">
        Borrowing costs on this protocol are determined by a{' '}
        <strong>kinked interest rate model</strong>. The interest rate you pay
        depends on how much of the available liquidity is being borrowed —
        known as the <strong>utilisation rate</strong> (U). Below a set
        threshold (the &ldquo;kink&rdquo;), rates rise gently. Above the kink,
        rates rise steeply to encourage repayment and protect liquidity.
      </p>

      <section className="mb-10">
        <h2 className="mb-3 text-2xl font-semibold text-slate-900">
          The Formula
        </h2>
        <p className="mb-4">
          Utilisation is the ratio of borrowed funds to total supplied
          liquidity, expressed as a fraction between 0 and 1:
        </p>
        <pre className="mb-4 overflow-x-auto rounded-lg bg-slate-100 p-4 text-sm">
          <code>U = totalBorrowed / totalSupplied</code>
        </pre>
        <p className="mb-4">
          The borrow rate is piecewise linear, with a kink at{' '}
          <strong>U = {formatBps(KINK)}</strong>:
        </p>
        <div className="mb-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div>
            <p className="mb-1 text-sm font-medium text-slate-600">
              When U &le; KINK:
            </p>
            <pre className="overflow-x-auto rounded bg-white p-3 text-sm">
              <code>rate = BASE_RATE + SLOPE1 × U</code>
            </pre>
          </div>
          <div>
            <p className="mb-1 text-sm font-medium text-slate-600">
              When U &gt; KINK:
            </p>
            <pre className="overflow-x-auto rounded bg-white p-3 text-sm">
              <code>
                rate = BASE_RATE + SLOPE1 × KINK + SLOPE2 × (U − KINK)
              </code>
            </pre>
          </div>
        </div>
        <p className="mb-4">
          All rates are expressed in basis points (bps), where 100 bps = 1%.
        </p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-300 text-left">
              <th className="py-2 pr-4 font-semibold">Parameter</th>
              <th className="py-2 pr-4 font-semibold">Value (bps)</th>
              <th className="py-2 font-semibold">Value (%)</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-200">
              <td className="py-2 pr-4">BASE_RATE</td>
              <td className="py-2 pr-4">{BASE_RATE}</td>
              <td className="py-2">{formatBps(BASE_RATE)}</td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="py-2 pr-4">SLOPE1</td>
              <td className="py-2 pr-4">{SLOPE1}</td>
              <td className="py-2">{formatBps(SLOPE1)}</td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="py-2 pr-4">SLOPE2</td>
              <td className="py-2 pr-4">{SLOPE2}</td>
              <td className="py-2">{formatBps(SLOPE2)}</td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="py-2 pr-4">KINK</td>
              <td className="py-2 pr-4">{KINK}</td>
              <td className="py-2">{formatBps(KINK)}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-2xl font-semibold text-slate-900">
          Rate vs. Utilisation
        </h2>
        <p className="mb-4">
          The chart below shows the borrow rate as utilisation increases. The
          kink at {formatBps(KINK)} utilisation is where the slope steepens
          sharply.
        </p>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            className="h-auto w-full"
            role="img"
            aria-label="Chart of borrow rate versus utilisation, showing a kink at 80 percent utilisation"
          >
            {/* Grid lines */}
            {rateTicks.map((tick) => (
              <g key={`y-${tick}`}>
                <line
                  x1={PADDING.left}
                  y1={yFor(tick)}
                  x2={CHART_WIDTH - PADDING.right}
                  y2={yFor(tick)}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />
                <text
                  x={PADDING.left - 8}
                  y={yFor(tick) + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="#64748b"
                >
                  {formatBps(tick)}
                </text>
              </g>
            ))}

            {/* X axis ticks */}
            {utilisationTicks.map((tick) => (
              <g key={`x-${tick}`}>
                <line
                  x1={xFor(tick)}
                  y1={CHART_HEIGHT - PADDING.bottom}
                  x2={xFor(tick)}
                  y2={CHART_HEIGHT - PADDING.bottom + 6}
                  stroke="#94a3b8"
                  strokeWidth={1}
                />
                <text
                  x={xFor(tick)}
                  y={CHART_HEIGHT - PADDING.bottom + 20}
                  textAnchor="middle"
                  fontSize={11}
                  fill="#64748b"
                >
                  {formatBps(tick)}
                </text>
              </g>
            ))}

            {/* Axes */}
            <line
              x1={PADDING.left}
              y1={PADDING.top}
              x2={PADDING.left}
              y2={CHART_HEIGHT - PADDING.bottom}
              stroke="#94a3b8"
              strokeWidth={1}
            />
            <line
              x1={PADDING.left}
              y1={CHART_HEIGHT - PADDING.bottom}
              x2={CHART_WIDTH - PADDING.right}
              y2={CHART_HEIGHT - PADDING.bottom}
              stroke="#94a3b8"
              strokeWidth={1}
            />

            {/* Kink marker */}
            <line
              x1={xFor(KINK)}
              y1={PADDING.top}
              x2={xFor(KINK)}
              y2={CHART_HEIGHT - PADDING.bottom}
              stroke="#f59e0b"
              strokeWidth={1}
              strokeDasharray="4 4"
            />
            <text
              x={xFor(KINK) + 6}
              y={PADDING.top + 12}
              fontSize={11}
              fill="#b45309"
            >
              Kink ({formatBps(KINK)})
            </text>

            {/* Rate curve */}
            <polyline
              points={polylinePoints}
              fill="none"
              stroke="#2563eb"
              strokeWidth={2.5}
              strokeLinejoin="round"
            />

            {/* Kink point */}
            <circle
              cx={xFor(KINK)}
              cy={yFor(KINK_RATE)}
              r={4}
              fill="#2563eb"
            />

            {/* Axis labels */}
            <text
              x={(PADDING.left + CHART_WIDTH - PADDING.right) / 2}
              y={CHART_HEIGHT - 8}
              textAnchor="middle"
              fontSize={12}
              fill="#475569"
            >
              Utilisation (U)
            </text>
            <text
              x={16}
              y={(PADDING.top + CHART_HEIGHT - PADDING.bottom) / 2}
              textAnchor="middle"
              fontSize={12}
              fill="#475569"
              transform={`rotate(-90 16 ${
                (PADDING.top + CHART_HEIGHT - PADDING.bottom) / 2
              })`}
            >
              Borrow Rate
            </text>
          </svg>
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-2xl font-semibold text-slate-900">
          Worked Examples
        </h2>

        <div className="mb-6 rounded-lg border border-slate-200 p-4">
          <h3 className="mb-2 text-lg font-semibold text-slate-900">
            Example 1: Below the kink (U = 50%)
          </h3>
          <p className="mb-2">
            Suppose 50% of supplied liquidity is borrowed, so U = 0.50 (5000
            bps). Since 5000 &le; {KINK}, we use the first branch:
          </p>
          <pre className="mb-2 overflow-x-auto rounded bg-slate-100 p-3 text-sm">
            <code>
              rate = BASE_RATE + SLOPE1 × U{'\n'}
              {'     '}= {BASE_RATE} + {SLOPE1} × 0.50{'\n'}
              {'     '}= {BASE_RATE} + {SLOPE1 * 0.5}
              {'\n'}
              {'     '}= {BASE_RATE + SLOPE1 * 0.5} bps ={' '}
              {formatBps(BASE_RATE + SLOPE1 * 0.5)}
            </code>
          </pre>
          <p>
            At 50% utilisation, borrowers pay an annualised rate of{' '}
            <strong>{formatBps(rateAt(5000))}</strong>.
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 p-4">
          <h3 className="mb-2 text-lg font-semibold text-slate-900">
            Example 2: Above the kink (U = 90%)
          </h3>
          <p className="mb-2">
            Suppose 90% of supplied liquidity is borrowed, so U = 0.90 (9000
            bps). Since 9000 &gt; {KINK}, we use the second branch:
          </p>
          <pre className="mb-2 overflow-x-auto rounded bg-slate-100 p-3 text-sm">
            <code>
              rate = BASE_RATE + SLOPE1 × KINK + SLOPE2 × (U − KINK){'\n'}
              {'     '}= {BASE_RATE} + {SLOPE1} × 0.80 + {SLOPE2} × (0.90 −
              0.80){'\n'}
              {'     '}= {BASE_RATE} + {SLOPE1 * 0.8} + {SLOPE2 * 0.1}
              {'\n'}
              {'     '}= {BASE_RATE + SLOPE1 * 0.8 + SLOPE2 * 0.1} bps ={' '}
              {formatBps(BASE_RATE + SLOPE1 * 0.8 + SLOPE2 * 0.1)}
            </code>
          </pre>
          <p>
            At 90% utilisation, borrowers pay an annualised rate of{' '}
            <strong>{formatBps(rateAt(9000))}</strong> — significantly higher
            than below the kink, reflecting the increased liquidity risk.
          </p>
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-2xl font-semibold text-slate-900">
          Why the Kink?
        </h2>
        <p className="mb-4">
          The kink creates a strong incentive to keep utilisation below{' '}
          {formatBps(KINK)}. When utilisation approaches 100%, liquidity
          becomes scarce and withdrawals may be delayed. The steep SLOPE2
          above the kink makes borrowing expensive, encouraging borrowers to
          repay and suppliers to deposit more liquidity.
        </p>
        <p>
          At the kink itself (U = {formatBps(KINK)}), the rate is{' '}
          <strong>{formatBps(KINK_RATE)}</strong>. At 100% utilisation, the
          rate reaches <strong>{formatBps(MAX_RATE_BPS)}</strong>.
        </p>
      </section>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
        <p>
          Have more questions? Visit the{' '}
          <Link href="/help" className="font-medium text-blue-600 hover:underline">
            Help &amp; FAQ
          </Link>{' '}
          page.
        </p>
      </div>
    </main>
  );
}