import type { Metadata } from "next";
import FaqClient from "./FaqClient";

export const metadata: Metadata = {
  title: "FAQ — StellarKraal",
  description: "Frequently asked questions about livestock-backed micro-lending on StellarKraal.",
  alternates: { canonical: "https://stellarkraal.io/help/faq" },
  openGraph: {
    title: "FAQ — StellarKraal",
    description: "Frequently asked questions about livestock-backed micro-lending on StellarKraal.",
    url: "https://stellarkraal.io/help/faq",
    images: [{ url: "https://stellarkraal.io/og-banner.png" }],
  },
};

export default function FaqPage() {
  return (
    <>
      <div className="mx-auto max-w-4xl px-4 pt-8">
        <a
          href="/help/interest-rate-model"
          className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-emerald-900 transition-colors hover:bg-emerald-100"
        >
          <span>
            <span className="block text-sm font-semibold">
              How are interest rates calculated?
            </span>
            <span className="block text-sm text-emerald-800">
              Read the interest rate model documentation with the formula, chart, and worked
              examples.
            </span>
          </span>
          <span aria-hidden="true" className="text-lg font-semibold">
            →
          </span>
        </a>
      </div>
      <FaqClient />
    </>
  );
}