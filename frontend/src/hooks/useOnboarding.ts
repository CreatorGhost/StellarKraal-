'use client';

import { useCallback, useEffect, useState } from 'react';

export const ONBOARDING_COMPLETED_KEY = 'stellarkraal_onboarding_completed';

/**
 * Controls first-run and help-menu access to the product tour.
 *
 * The tour is deliberately tied to a connected wallet: connecting a wallet is
 * the activation point at which collateral, borrowing, and liquidation risk
 * become meaningful. Completion is stored in localStorage so a refresh or a
 * later visit does not replay the tour automatically.
 */
export function useOnboarding(walletAddress?: string | null) {
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    if (!walletAddress) return;

    if (localStorage.getItem(ONBOARDING_COMPLETED_KEY) === 'true') return;

    // The wallet transition is the first moment the user can act on the tour.
    setShowOnboarding(true);
  }, [walletAddress]);

  const openOnboarding = useCallback(() => setShowOnboarding(true), []);
  const closeOnboarding = useCallback(() => setShowOnboarding(false), []);

  return { showOnboarding, openOnboarding, closeOnboarding };
}
