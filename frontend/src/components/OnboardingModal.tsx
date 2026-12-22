'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { ONBOARDING_COMPLETED_KEY } from '@/hooks/useOnboarding';

const ONBOARDING_PROGRESS_KEY = 'stellarkraal_onboarding_progress';

interface OnboardingStep {
  title: string;
  description: string;
  target?: string;
  primaryActionLabel?: string;
  primaryActionHref?: string;
}

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    title: 'Welcome to StellarKraal',
    description:
      'This short tour explains how livestock collateral protects a loan and which signals to watch before borrowing.',
  },
  {
    title: 'Collateral',
    description:
      'Register livestock such as cattle, goats, or sheep. Each animal is appraised and recorded on-chain as the asset backing your loan.',
    target: 'collateral',
  },
  {
    title: 'Loan-to-value (LTV)',
    description:
      'LTV compares your loan amount to the appraised collateral value. A lower LTV leaves more protective equity and reduces the chance of liquidation.',
  },
  {
    title: 'Health factor',
    description:
      'Health factor measures collateral coverage after price changes and repayments. Values above 1.5 are comfortable; values near 1 require immediate action.',
    target: 'health-factor',
  },
  {
    title: 'Liquidation',
    description:
      'If collateral coverage falls too far, part of the livestock collateral can be liquidated to repay the loan. Repaying early or adding collateral raises your health factor.',
    primaryActionLabel: 'Start borrowing',
    primaryActionHref: '/borrow',
  },
];

interface OnboardingProgress {
  step: number;
  completed: boolean;
}

function readProgress(): OnboardingProgress {
  if (typeof window === 'undefined') return { step: 0, completed: false };

  try {
    const raw = window.localStorage.getItem(ONBOARDING_PROGRESS_KEY);
    if (!raw) return { step: 0, completed: false };

    const parsed = JSON.parse(raw) as Partial<OnboardingProgress>;
    const step = Number(parsed.step);
    return {
      step: Number.isInteger(step) && step >= 0 && step < ONBOARDING_STEPS.length ? step : 0,
      completed: parsed.completed === true,
    };
  } catch {
    return { step: 0, completed: false };
  }
}

function writeProgress(progress: OnboardingProgress) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ONBOARDING_PROGRESS_KEY, JSON.stringify(progress));
}

interface OnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function OnboardingModal({ isOpen, onClose }: OnboardingModalProps) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(0);
  const [spotlight, setSpotlight] = useState<DOMRect | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const step = ONBOARDING_STEPS[currentStep];
  const isLast = currentStep === ONBOARDING_STEPS.length - 1;

  useDialogFocus({
    isOpen,
    containerRef: dialogRef,
    headingRef,
    onEscape: () => handleSkip(),
  });

  // Restore only incomplete progress. A completed tour reopened from Help starts
  // from the beginning while its completion flag still prevents auto-replay.
  useEffect(() => {
    if (!isOpen) return;
    const progress = readProgress();
    setCurrentStep(progress.completed ? 0 : progress.step);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !step.target) {
      setSpotlight(null);
      return;
    }

    const target = document.querySelector(`[data-onboarding-target="${step.target}"]`);
    if (!target) {
      setSpotlight(null);
      return;
    }

    const updateSpotlight = () => setSpotlight(target.getBoundingClientRect());
    updateSpotlight();
    window.addEventListener('resize', updateSpotlight);
    window.addEventListener('scroll', updateSpotlight, true);
    return () => {
      window.removeEventListener('resize', updateSpotlight);
      window.removeEventListener('scroll', updateSpotlight, true);
    };
  }, [currentStep, isOpen, step.target]);

  function persistStep(nextStep: number) {
    setCurrentStep(nextStep);
    writeProgress({ step: nextStep, completed: false });
  }

  function completeOnboarding() {
    window.localStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
    // Keep completed progress, but reset the step so a Help-menu replay starts
    // at the welcome step rather than the final concept.
    writeProgress({ step: 0, completed: true });
    onClose();
  }

  function handleSkip() {
    completeOnboarding();
  }

  function handleBack() {
    persistStep(Math.max(0, currentStep - 1));
  }

  function handleNext() {
    if (isLast) {
      completeOnboarding();
      return;
    }
    persistStep(currentStep + 1);
  }

  function handlePrimaryAction() {
    if (step.primaryActionHref) {
      completeOnboarding();
      router.push(step.primaryActionHref);
      return;
    }
    handleNext();
  }

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      aria-describedby="onboarding-description"
      className="fixed inset-0 z-50 flex items-center justify-center bg-brown-900/80 p-4"
      data-testid="onboarding-modal"
    >
      <div className="relative w-full max-w-lg rounded-2xl bg-cream-50 p-6 shadow-xl dark:bg-brown-800">
        <button
          type="button"
          onClick={handleSkip}
          aria-label="Close onboarding"
          className="absolute right-4 top-4 min-h-[44px] min-w-[44px] rounded-lg text-xl leading-none text-brown-600 transition hover:bg-brown-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold dark:text-brown-300 dark:hover:bg-brown-700"
        >
          ×
        </button>

        <div className="text-center">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-gold-700 dark:text-gold-400">
            Getting started
          </p>
          <h2
            id="onboarding-title"
            ref={headingRef}
            tabIndex={-1}
            className="mb-3 text-2xl font-bold text-brown-700 dark:text-cream-50"
          >
            {step.title}
          </h2>
          <p
            id="onboarding-description"
            className="mb-6 text-sm leading-relaxed text-brown-600 dark:text-brown-300"
          >
            {step.description}
          </p>

          <div
            className="mb-6 flex items-center justify-center gap-2"
            aria-label={`Onboarding step ${currentStep + 1} of ${ONBOARDING_STEPS.length}`}
          >
            {ONBOARDING_STEPS.map((onboardingStep, index) => (
              <span
                key={onboardingStep.title}
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  index <= currentStep ? 'bg-gold-600' : 'bg-gold-200 dark:bg-brown-600'
                }`}
              />
            ))}
            <span className="sr-only" aria-live="polite">
              Step {currentStep + 1} of {ONBOARDING_STEPS.length}: {step.title}
            </span>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button variant="ghost" onClick={handleSkip} className="flex-1">
              Skip tour
            </Button>
            {currentStep > 0 && (
              <Button variant="ghost" onClick={handleBack} className="flex-1">
                Back
              </Button>
            )}
            <Button onClick={handlePrimaryAction} className="flex-1">
              {isLast ? (step.primaryActionLabel ?? 'Finish') : 'Next'}
            </Button>
          </div>
        </div>

        {spotlight && (
          <div
            data-testid="onboarding-spotlight"
            aria-hidden="true"
            className="pointer-events-none fixed rounded-xl border-2 border-gold"
            style={{
              left: spotlight.left - 6,
              top: spotlight.top - 6,
              width: spotlight.width + 12,
              height: spotlight.height + 12,
            }}
          />
        )}
      </div>
    </div>
  );
}
