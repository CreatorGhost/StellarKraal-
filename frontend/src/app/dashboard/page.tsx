import type { Metadata } from "next";
import DashboardClient from "./DashboardClient";
import { getDashboardPublicData } from "@/lib/dashboardPublicData";

export const metadata: Metadata = {
  title: "Dashboard — StellarKraal",
  description: "Manage your livestock collateral, loans, and health factor on StellarKraal.",
  alternates: { canonical: "https://stellarkraal.io/dashboard" },
  openGraph: {
    title: "Dashboard — StellarKraal",
    description: "Manage your livestock collateral, loans, and health factor on StellarKraal.",
    url: "https://stellarkraal.io/dashboard",
    images: [{ url: "https://stellarkraal.io/og-banner.png" }],
  },
};

// Static/public dashboard data is fetched on the server so it is present in the
// first HTML response (improves first meaningful paint). Wallet-specific data
// (portfolio, health factor, collateral, transactions) stays client-side.
export const revalidate = 60;

export default async function DashboardPage() {
  const publicData = await getDashboardPublicData();
  return <DashboardClient publicData={publicData} />;
}
