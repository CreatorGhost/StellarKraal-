import type { Metadata } from 'next';
import CollateralDetailClient from './CollateralDetailClient';

export const metadata: Metadata = {
  title: 'Collateral details',
  description: 'View appraisal history, linked loans, and location for registered livestock collateral.',
};

export default function CollateralDetailPage() {
  return <CollateralDetailClient />;
}
