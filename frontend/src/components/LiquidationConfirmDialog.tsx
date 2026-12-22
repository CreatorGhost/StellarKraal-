"use client";

import ConfirmDialog from "@/components/ConfirmDialog";

/**
 * LiquidationConfirmDialog — #1742
 *
 * Confirmation step shown before a liquidation is submitted. Displays the
 * simulated outcome (expected seized collateral and repay amount) and requires
 * the liquidator to explicitly confirm before the transaction is sent.
 */

export interface LiquidationSimulation {
  /** Amount of debt the liquidator will repay, in stroops. */
  repayAmount: number;
  /** Collateral the liquidator is expected to seize, in stroops. */
  seizedCollateral: number;
  /** Optional liquidation bonus applied, as a percentage. */
  bonusPct?: number;
}

export interface LiquidationConfirmDialogProps {
  open: boolean;
  loanId: string;
  simulation: LiquidationSimulation | null;
  /** True while the simulated outcome is being fetched. */
  simulating?: boolean;
  /** Error message if the simulation could not be computed. */
  simulationError?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

const STROOPS_PER_UNIT = 1e7;

function formatAmount(stroops: number): string {
  return `${(stroops / STROOPS_PER_UNIT).toFixed(2)} XLM`;
}

export default function LiquidationConfirmDialog({
  open,
  loanId,
  simulation,
  simulating = false,
  simulationError = null,
  onConfirm,
  onCancel,
}: LiquidationConfirmDialogProps) {
  const details = simulation
    ? [
        { label: "Loan ID", value: loanId },
        { label: "Repay amount", value: formatAmount(simulation.repayAmount) },
        {
          label: "Expected seized collateral",
          value: formatAmount(simulation.seizedCollateral),
        },
        ...(simulation.bonusPct !== undefined
          ? [{ label: "Liquidation bonus", value: `${simulation.bonusPct}%` }]
          : []),
      ]
    : [{ label: "Loan ID", value: loanId }];

  const message = simulating
    ? "Simulating the liquidation outcome…"
    : simulationError
      ? `Unable to simulate this liquidation: ${simulationError}`
      : "Review the simulated outcome below. Submitting will repay the debt and seize the collateral shown. This action cannot be undone.";

  return (
    <ConfirmDialog
      open={open}
      title="Confirm liquidation"
      message={message}
      confirmLabel="Liquidate"
      cancelLabel="Cancel"
      variant="destructive"
      destructiveAriaLabel="Confirm liquidation of this loan"
      details={details}
      confirmationId={simulation && !simulating && !simulationError ? loanId : undefined}
      confirmationPlaceholder="Type the loan ID to confirm"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
