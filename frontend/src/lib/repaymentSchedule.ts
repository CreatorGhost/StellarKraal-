/**
 * repaymentSchedule — build a borrower-facing repayment schedule and export it.
 *
 * The protocol has no fixed monthly instalments (borrowers repay when they
 * choose), so the schedule is derived from the loan terms: the outstanding
 * balance is split into equal monthly instalments running from the loan's
 * creation date to its repayment deadline.  When no deadline is set the
 * schedule falls back to a single bullet repayment.
 *
 * Closes #1741.
 */
import { toCsvString, downloadCsv, csvFilename, type CsvColumn } from './exportCsv';

export interface RepaymentScheduleInput {
  /** Loan identifier. */
  loanId: string;
  /** Outstanding balance in stroops (1 XLM = 1e7 stroops). */
  outstanding: number;
  /** ISO 8601 loan creation timestamp. */
  createdAt: string;
  /** ISO 8601 repayment deadline, if the loan has one. */
  repaymentDeadline?: string | null;
}

export interface RepaymentScheduleRow {
  /** 1-based instalment number. */
  installment: number;
  /** ISO 8601 due date (YYYY-MM-DD). */
  dueDate: string;
  /** Instalment amount in stroops. */
  amount: number;
  /** Instalment amount in XLM, formatted to 2 decimals. */
  amountXlm: string;
  /** Remaining balance after this instalment, in stroops. */
  remaining: number;
}

const STROOPS_PER_XLM = 1e7;
const MAX_INSTALMENTS = 60;

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + months);
  // Clamp overflow (e.g. Jan 31 + 1 month → Feb 28/29)
  if (next.getUTCDate() < day) {
    next.setUTCDate(0);
  }
  return next;
}

/**
 * Build the repayment schedule for a loan.
 *
 * Instalments are equal monthly amounts; the final instalment absorbs any
 * rounding remainder so the schedule always sums exactly to `outstanding`.
 */
export function buildRepaymentSchedule({
  outstanding,
  createdAt,
  repaymentDeadline,
}: RepaymentScheduleInput): RepaymentScheduleRow[] {
  const balance = Number.isFinite(outstanding) && outstanding > 0 ? Math.round(outstanding) : 0;
  if (balance === 0) return [];

  const start = new Date(createdAt);
  const deadline = repaymentDeadline ? new Date(repaymentDeadline) : null;

  if (!deadline || Number.isNaN(deadline.getTime()) || deadline.getTime() <= start.getTime()) {
    // No usable deadline — single bullet repayment.
    return [
      {
        installment: 1,
        dueDate: toIsoDate(Number.isNaN(start.getTime()) ? new Date() : start),
        amount: balance,
        amountXlm: (balance / STROOPS_PER_XLM).toFixed(2),
        remaining: 0,
      },
    ];
  }

  const months = Math.max(
    1,
    Math.min(
      MAX_INSTALMENTS,
      (deadline.getUTCFullYear() - start.getUTCFullYear()) * 12 +
        (deadline.getUTCMonth() - start.getUTCMonth()) +
        (deadline.getUTCDate() > start.getUTCDate() ? 1 : 0)
    )
  );

  const perInstalment = Math.floor(balance / months);
  const rows: RepaymentScheduleRow[] = [];
  let remaining = balance;

  for (let i = 1; i <= months; i += 1) {
    const isLast = i === months;
    const amount = isLast ? remaining : perInstalment;
    remaining -= amount;
    const due = isLast ? deadline : addMonths(start, i);
    rows.push({
      installment: i,
      dueDate: toIsoDate(due),
      amount,
      amountXlm: (amount / STROOPS_PER_XLM).toFixed(2),
      remaining,
    });
  }

  return rows;
}

/** CSV column definitions for a repayment schedule export. */
export const REPAYMENT_SCHEDULE_CSV_COLUMNS: CsvColumn<RepaymentScheduleRow>[] = [
  { header: 'Instalment', value: (row) => String(row.installment) },
  { header: 'Due Date', value: (row) => row.dueDate },
  { header: 'Amount (XLM)', value: (row) => row.amountXlm },
  { header: 'Remaining Balance (XLM)', value: (row) => (row.remaining / STROOPS_PER_XLM).toFixed(2) },
];

/** Serialise a repayment schedule to a CSV string. */
export function repaymentScheduleToCsv(rows: RepaymentScheduleRow[]): string {
  return toCsvString(rows, REPAYMENT_SCHEDULE_CSV_COLUMNS);
}

/** Trigger a browser download of the repayment schedule CSV. */
export function downloadRepaymentScheduleCsv(loanId: string, rows: RepaymentScheduleRow[]): void {
  downloadCsv(repaymentScheduleToCsv(rows), csvFilename(`repayment-schedule-${loanId}`));
}
