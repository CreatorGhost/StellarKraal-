import type { Metadata } from 'next';
import LoanDetailClient from './LoanDetailClient';

export const metadata: Metadata = {
  title: 'Loan details',
  description: 'View collateral coverage, repayment status, and health factor for a StellarKraal loan.',
};

export default function LoanDetailPage() {
  return <LoanDetailClient />;
}
