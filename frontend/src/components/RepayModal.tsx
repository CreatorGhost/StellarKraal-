import { useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useContractError } from '../hooks/useContractError';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18nContext';

interface RepayModalProps {
  isOpen: boolean;
  onClose: () => void;
  outstandingBalance: number;
  currentHealthFactor: number;
  collateralValue: number;
  onRepay: (amount: number) => Promise<{ healthFactor: number; remainingBalance: number }>;
}

type RepayStep = 'form' | 'confirm' | 'success';
type RepayMode = 'partial' | 'full';

const formatAmount = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(2) : '0.00';

const formatHealthFactor = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(2) : '\u221e';

// Flat network fee estimate (in the loan asset) shown before submission.
const ESTIMATED_FEE = 0.01;

export default function RepayModal({
  isOpen,
  onClose,
  outstandingBalance,
  currentHealthFactor,
  collateralValue,
  onRepay,
}: RepayModalProps) {
  const [step, setStep] = useState<RepayStep>('form');
  const [amountInput, setAmountInput] = useState('');
  const [repayMode, setRepayMode] = useState<RepayMode>('partial');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<{ healthFactor: number; remainingBalance: number } | null>(null);
  const { error, handleError, clearError } = useContractError();
  const { showSuccess, showError } = useToast();
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);

  // Focus the heading on open, trap Tab inside the dialog and restore focus to
  // the element that opened it on close — Issue #1454 / #1735.
  useDialogFocus({
    isOpen,
    containerRef: dialogRef,
    headingRef,
    triggerRef: step === 'confirm' ? reviewButtonRef : step === 'form' ? backButtonRef : undefined,
    onEscape: () => handleClose(),
  });

  const isFullRepay = repayMode === 'full';

  const minimumRepayment = useMemo(
    () => calculateMinimumRepayment(outstandingBalance, collateralValue),
    [outstandingBalance, collateralValue],
  );

  const proposedAmount = useMemo(() => {
    if (isFullRepay) return outstandingBalance;
    const parsed = parseFloat(amountInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [amountInput, isFullRepay, outstandingBalance]);

  const remainingBalance = Math.max(outstandingBalance - proposedAmount, 0);
  const projectedHealthFactor = calculateHealthFactor(collateralValue, remainingBalance);
  const isAmountValid =
    proposedAmount > 0 &&
    proposedAmount <= outstandingBalance &&
    (isFullRepay || proposedAmount >= minimumRepayment);
  const isBelowMinimum = !isFullRepay && proposedAmount > 0 && proposedAmount < minimumRepayment;

  const resetState = () => {
    setStep('form');
    setAmountInput('');
    setRepayMode('partial');
    setIsSubmitting(false);
    setResult(null);
    clearError();
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleSelectMode = (mode: RepayMode) => {
    setRepayMode(mode);
    if (mode === 'full') {
      setAmountInput(outstandingBalance.toString());
    }
  };

  const handleSelectFull = () => {
    handleSelectMode('full');
  };

  const handleAmountChange = (value: string) => {
    setRepayMode('partial');
    setAmountInput(value);
  };

  const handleReview = () => {
    if (!isAmountValid) return;
    clearError();
    setStep('confirm');
  };

  const handleConfirm = async () => {
    if (!isAmountValid) return;
    setIsSubmitting(true);
    clearError();
    try {
      const response = await onRepay(proposedAmount);
      setResult(response);
      setStep('success');
      showSuccess(
        response.remainingBalance <= 0
          ? t('repay.toast.fullyRepaid', { amount: formatAmount(proposedAmount) })
          : t('repay.toast.partialRepaid', {
              amount: formatAmount(proposedAmount),
              remaining: formatAmount(response.remainingBalance),
            }),
        { link: { label: t('repay.toast.viewLoan'), href: '/loans' } },
      );
    } catch (err) {
      handleError(err);
      setStep('form');
      showError(
        err instanceof Error && err.message
          ? err.message
          : t('repay.toast.failed'),
        {
          retry: () => {
            void handleConfirm();
          },
          supportHref: '/support',
        },
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="repay-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
    >
      <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="repay-modal-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
            {t('repay.title')}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            className="text-gray-500 hover:text-gray-700"
            aria-label={t('common.close')}
          >
            &times;
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">
            {error.message}
          </div>
        )}

        {step === 'form' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelectMode('partial')}
                aria-pressed={repayMode === 'partial'}
                className={`rounded border px-3 py-2 text-sm font-medium ${
                  repayMode === 'partial'
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                }`}
              >
                {t('repay.mode.partial')}
              </button>
              <button
                type="button"
                onClick={handleSelectFull}
                aria-pressed={repayMode === 'full'}
                className={`rounded border px-3 py-2 text-sm font-medium ${
                  repayMode === 'full'
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                }`}
              >
                {t('repay.mode.full')}
              </button>
            </div>

            <div className="rounded border border-gray-200 bg-gray-50 p-3 text-sm">
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.outstandingBalance')}</span>
                <span className="text-base font-semibold">{formatAmount(outstandingBalance)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.minimumRepayment')}</span>
                <span className="font-semibold">{formatAmount(minimumRepayment)}</span>
              </div>
            </div>

            <div>
              <label htmlFor="repay-amount" className="mb-1 block text-sm font-medium text-gray-700">
                {t('repay.amountLabel')}
              </label>
              <input
                id="repay-amount"
                type="number"
                min="0"
                step="any"
                value={amountInput}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0.00"
                disabled={isFullRepay}
                className="w-full rounded border border-gray-300 px-3 py-2 focus:border-blue-500 focus:outline-none disabled:bg-gray-100"
              />
              {isFullRepay && (
                <p className="mt-1 text-xs text-gray-500">
                  {t('repay.fullRepayHint')}
                </p>
              )}
            </div>

            <div className="rounded bg-gray-50 p-3 text-sm">
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.remainingAfter')}</span>
                <span className="font-medium">{formatAmount(remainingBalance)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.currentHealthFactor')}</span>
                <span className="font-medium">{formatHealthFactor(currentHealthFactor)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.projectedHealthFactor')}</span>
                <span className="font-medium text-green-600">
                  {formatHealthFactor(projectedHealthFactor)}
                </span>
              </div>
            </div>

            {!isAmountValid && proposedAmount > outstandingBalance && (
              <p className="text-sm text-red-600">{t('repay.error.exceedsBalance')}</p>
            )}

            {isBelowMinimum && (
              <p className="text-sm text-red-600">
                {t('repay.error.belowMinimum', { amount: formatAmount(minimumRepayment) })}
              </p>
            )}

            <button
              ref={reviewButtonRef}
              type="button"
              onClick={handleReview}
              disabled={!isAmountValid}
              className="w-full rounded bg-blue-600 py-2 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('repay.reviewButton')}
            </button>
          </div>
        )}

        {step === 'confirm' && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              {t('repay.confirm.description')}
            </p>
            <div className="rounded bg-gray-50 p-3 text-sm">
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.type')}</span>
                <span className="font-medium">
                  {isFullRepay ? t('repay.mode.full') : t('repay.mode.partial')}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.amount')}</span>
                <span className="font-medium">{formatAmount(proposedAmount)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.remainingBalance')}</span>
                <span className="font-medium">{formatAmount(remainingBalance)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.newHealthFactor')}</span>
                <span className="font-medium text-green-600">
                  {formatHealthFactor(projectedHealthFactor)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.estimatedFee')}</span>
                <span className="font-medium">{formatAmount(ESTIMATED_FEE)}</span>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                ref={backButtonRef}
                type="button"
                onClick={() => setStep('form')}
                disabled={isSubmitting}
                className="flex-1 rounded border border-gray-300 py-2 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                {t('common.back')}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={isSubmitting}
                className="flex-1 rounded bg-blue-600 py-2 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? t('repay.signing') : t('repay.confirmButton')}
              </button>
            </div>
          </div>
        )}

        {step === 'success' && result && (
          <div className="space-y-4">
            <div className="rounded border border-green-300 bg-green-50 p-3 text-sm text-green-700">
              {t('repay.success.confirmed')}
            </div>
            <div className="rounded bg-gray-50 p-3 text-sm">
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.success.loanStatus')}</span>
                <span className="font-medium">
                  {result.remainingBalance <= 0
                    ? t('repay.status.repaid')
                    : t('repay.status.active')}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.remainingBalance')}</span>
                <span className="font-medium">{formatAmount(result.remainingBalance)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">{t('repay.confirm.newHealthFactor')}</span>
                <span className="font-medium text-green-600">
                  {formatHealthFactor(result.healthFactor)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="w-full rounded bg-blue-600 py-2 font-medium text-white hover:bg-blue-700"
            >
              {t('common.done')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
