import Link from 'next/link';

const FEATURES = [
  {
    title: 'Register livestock',
    description: 'Appraised cattle, goats, and sheep become transparent on-chain collateral.',
    href: '/collateral/new',
    action: 'Add collateral',
  },
  {
    title: 'Borrow with clear limits',
    description: 'See loan-to-value and projected repayments before you sign a transaction.',
    href: '/borrow',
    action: 'Start borrowing',
  },
  {
    title: 'Monitor risk',
    description: 'Track health factor and liquidation thresholds from your dashboard.',
    href: '/dashboard',
    action: 'Open dashboard',
  },
] as const;

export default function BelowTheFold() {
  return (
    <section aria-labelledby="how-it-works" className="mt-16 w-full max-w-3xl">
      <h2 id="how-it-works" className="mb-6 text-2xl font-bold text-brown dark:text-cream-100">
        How StellarKraal works
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        {FEATURES.map((feature) => (
          <article
            key={feature.title}
            className="flex flex-col gap-3 rounded-2xl border border-brown-100 bg-white p-5 text-left shadow-sm dark:border-brown-700 dark:bg-brown-800"
          >
            <h3 className="text-lg font-semibold text-brown dark:text-cream-100">{feature.title}</h3>
            <p className="flex-1 text-sm text-brown/70 dark:text-cream-100/70">{feature.description}</p>
            <Link
              href={feature.href}
              className="font-semibold text-gold-700 underline-offset-4 hover:underline dark:text-gold-400"
            >
              {feature.action}
            </Link>
          </article>
        ))}
      </div>
    </section>
  );
}
