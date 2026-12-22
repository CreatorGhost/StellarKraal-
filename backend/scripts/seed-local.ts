#!/usr/bin/env ts-node
/**
 * Seed sample collateral and loans for a local Soroban development network.
 *
 * Usage:
 *   cd backend && npx ts-node scripts/seed-local.ts
 *
 * Idempotent: records use stable, well-known IDs so re-running the script
 * updates nothing and never duplicates data.
 */
import { insertCollateral, insertLoan, listCollateral, listLoans } from '../src/db/store';

const SAMPLE_COLLATERAL = [
  {
    id: 'seed-col-cow-001',
    owner: 'GSEEDOWNERCOW000000000000000000000000000000000000000001',
    animal_type: 'cattle',
    breed: 'Angus',
    age_years: 3,
    weight_kg: 520,
    count: 1,
    appraised_value: 1_800_000_000,
  },
  {
    id: 'seed-col-goat-001',
    owner: 'GSEEDOWNERGOAT00000000000000000000000000000000000000002',
    animal_type: 'goat',
    breed: 'Boer',
    age_years: 2,
    weight_kg: 65,
    count: 1,
    appraised_value: 350_000_000,
  },
  {
    id: 'seed-col-sheep-001',
    owner: 'GSEEDOWNERSHEEP0000000000000000000000000000000000000003',
    animal_type: 'sheep',
    breed: 'Merino',
    age_years: 2,
    weight_kg: 70,
    count: 1,
    appraised_value: 400_000_000,
  },
];

const SAMPLE_LOANS = [
  {
    id: 'seed-loan-active-001',
    borrower: 'GSEEDOWNERCOW000000000000000000000000000000000000000001',
    collateral_id: 'seed-col-cow-001',
    amount: 1_000_000_000,
    status: 'active' as const,
    health_factor: 1.8,
  },
  {
    id: 'seed-loan-atrisk-001',
    borrower: 'GSEEDOWNERGOAT00000000000000000000000000000000000000002',
    collateral_id: 'seed-col-goat-001',
    amount: 300_000_000,
    status: 'at_risk' as const,
    health_factor: 1.05,
  },
];

function main(): void {
  const existingCollateral = new Set(listCollateral({ limit: 100 }).data.map((c) => c.id));
  let collateralCreated = 0;
  for (const asset of SAMPLE_COLLATERAL) {
    if (existingCollateral.has(asset.id)) continue;
    insertCollateral(asset);
    collateralCreated += 1;
  }

  const existingLoans = new Set(listLoans({ limit: 100 }).data.map((l) => l.id));
  let loansCreated = 0;
  for (const loan of SAMPLE_LOANS) {
    if (existingLoans.has(loan.id)) continue;
    insertLoan(loan);
    loansCreated += 1;
  }

  console.log(
    `Seed complete: ${collateralCreated} collateral, ${loansCreated} loans created ` +
      `(${SAMPLE_COLLATERAL.length} collateral and ${SAMPLE_LOANS.length} loans total).`
  );
}

main();
