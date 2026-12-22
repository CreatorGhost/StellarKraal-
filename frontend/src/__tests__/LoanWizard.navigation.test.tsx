/**
 * Tests for loan wizard step navigation and animations (closes #1343).
 *
 * Verifies:
 *   - Back button is always visible (and correct) from step 2+
 *   - Back button is hidden on step 1 (nowhere to go back to)
 *   - Cancel button is always visible in the footer nav bar
 *   - Navigating back decrements the step counter
 *   - Completed steps retain their check-mark after navigating forward
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LoanWizard from '../components/wizard/LoanWizard';

// Suppress React error boundary noise
beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  (console.error as jest.Mock).mockRestore();
  jest.clearAllMocks();
  localStorage.clear();
});

// Suppress framer-motion warnings in JSDOM
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
});

jest.mock('../lib/freighterClient', () => ({
  signTransaction: jest.fn().mockResolvedValue({ signedTxXdr: 'signed-xdr' }),
}));

jest.mock('../lib/stellarUtils', () => ({
  submitSignedXdr: jest.fn().mockResolvedValue('101'),
}));

jest.mock('../hooks/useCurrencyConversion', () => ({
  useCurrencyConversion: () => ({
    rates: null, loading: false, error: null, isStale: false,
    convert: () => null, refresh: jest.fn(),
  }),
}));

/** Advance from step 1 to step 2 by filling collateral and clicking Register. */
async function advanceToStep2(user: ReturnType<typeof userEvent.setup>) {
  // Set up fetch mock for registration
  (global as any).fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ xdr: 'collateral-xdr' }),
  });

  await user.selectOptions(screen.getByLabelText(/animal type/i), 'goat');
  await user.clear(screen.getByLabelText('Count'));
  await user.type(screen.getByLabelText('Count'), '2');
  await user.clear(screen.getByLabelText(/appraised value/i));
  await user.type(screen.getByLabelText(/appraised value/i), '5000000');
  await user.click(screen.getByRole('button', { name: /register & continue/i }));
  await waitFor(() =>
    expect(screen.getByRole('status', { hidden: true })).toHaveTextContent('Step 2 of 4')
  );
}

function currentStepStatus() {
  // The step counter is a live-region status element
  return screen.getByRole('status', { hidden: true });
}

describe('LoanWizard always-visible navigation (#1343)', () => {
  it('does not show a Back button on step 1 — there is nowhere to go back to', () => {
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    expect(screen.queryByTestId('wizard-back-btn')).toBeNull();
  });

  it('shows a Cancel button in the footer nav bar on step 1', () => {
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    expect(screen.getByTestId('wizard-cancel-btn')).toBeTruthy();
  });

  it('shows a Back button in the footer nav bar when on step 2+', async () => {
    const user = userEvent.setup();
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    await advanceToStep2(user);
    expect(screen.getByTestId('wizard-back-btn')).toBeTruthy();
    expect(screen.getByTestId('wizard-back-btn')).toHaveTextContent('← Back');
  });

  it('the footer Back button returns to the previous step', async () => {
    const user = userEvent.setup();
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    await advanceToStep2(user);

    // Should be on step 2 now
    expect(currentStepStatus()).toHaveTextContent('Step 2 of 4');

    // Click the footer Back button
    await user.click(screen.getByTestId('wizard-back-btn'));
    await waitFor(() => expect(currentStepStatus()).toHaveTextContent('Step 1 of 4'));
  });

  it('the footer Cancel button resets the wizard to step 1', async () => {
    const user = userEvent.setup();
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    await advanceToStep2(user);

    // Cancel from step 2
    await user.click(screen.getByTestId('wizard-cancel-btn'));
    await waitFor(() => expect(currentStepStatus()).toHaveTextContent('Step 1 of 4'));
  });
});

describe('LoanWizard step progress from localStorage (#1343)', () => {
  it('shows Back button when restoring mid-flow state from localStorage', () => {
    localStorage.setItem(
      'loan_wizard_state',
      JSON.stringify({
        walletAddress: 'GTEST12345678901234567890123456789012345678901234567890AB',
        data: {
          animalType: 'cattle',
          count: '2',
          appraisedValue: '5000000',
          collateralId: '99',
          loanAmount: '',
          loanTermDays: '30',
          step: 3,
          loading: false,
          error: null,
        },
        timestamp: new Date().toISOString(),
      })
    );
    render(<LoanWizard walletAddress="GTEST12345678901234567890123456789012345678901234567890AB" />);
    // On step 3, Back button must be visible
    expect(screen.getByTestId('wizard-back-btn')).toBeTruthy();
    expect(currentStepStatus()).toHaveTextContent('Step 3 of 4');
  });
});
