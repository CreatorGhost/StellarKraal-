import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import OnboardingModal from '../components/OnboardingModal';
import { useOnboarding } from '../hooks/useOnboarding';

const COMPLETED_KEY = 'stellarkraal_onboarding_completed';
const PROGRESS_KEY = 'stellarkraal_onboarding_progress';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

function renderModal() {
  return render(<OnboardingModal isOpen onClose={jest.fn()} />);
}

describe('OnboardingModal (#1349)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders the welcome step when open', () => {
    renderModal();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /welcome to stellarkraal/i })).toBeInTheDocument();
  });

  it('does not render when closed', () => {
    render(<OnboardingModal isOpen={false} onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains collateral, LTV, health factor, and liquidation', () => {
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByRole('heading', { name: /^collateral$/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByRole('heading', { name: /loan-to-value/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByRole('heading', { name: /health factor/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByRole('heading', { name: /liquidation/i })).toBeInTheDocument();
  });

  it('persists progress when moving between steps', () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /next/i }));

    expect(JSON.parse(window.localStorage.getItem(PROGRESS_KEY) ?? '{}')).toEqual({
      step: 1,
      completed: false,
    });
  });

  it('marks the tour complete when the final action is used', () => {
    renderModal();
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
    }
    fireEvent.click(screen.getByRole('button', { name: /start borrowing/i }));

    expect(window.localStorage.getItem(COMPLETED_KEY)).toBe('true');
    expect(JSON.parse(window.localStorage.getItem(PROGRESS_KEY) ?? '{}')).toEqual({
      step: 0,
      completed: true,
    });
  });

  it('allows the tour to be skipped and records completion', () => {
    const onClose = jest.fn();
    render(<OnboardingModal isOpen onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /skip tour/i }));

    expect(window.localStorage.getItem(COMPLETED_KEY)).toBe('true');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('useOnboarding wallet activation (#1349)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('does not launch before a wallet is connected', () => {
    const { result } = renderHook(({ wallet }) => useOnboarding(wallet), {
      initialProps: { wallet: null as string | null },
    });

    expect(result.current.showOnboarding).toBe(false);
  });

  it('launches after a wallet is connected', async () => {
    const { result, rerender } = renderHook(({ wallet }) => useOnboarding(wallet), {
      initialProps: { wallet: null as string | null },
    });
    rerender({ wallet: 'GTESTWALLET' });

    await waitFor(() => expect(result.current.showOnboarding).toBe(true));
  });

  it('does not automatically replay a completed tour', async () => {
    window.localStorage.setItem(COMPLETED_KEY, 'true');
    const { result, rerender } = renderHook(({ wallet }) => useOnboarding(wallet), {
      initialProps: { wallet: null as string | null },
    });
    rerender({ wallet: 'GTESTWALLET' });

    expect(result.current.showOnboarding).toBe(false);
  });

  it('can reopen the tour from the help menu after completion', () => {
    window.localStorage.setItem(COMPLETED_KEY, 'true');
    const { result } = renderHook(() => useOnboarding('GTESTWALLET'));

    act(() => {
      result.current.openOnboarding();
    });
    expect(result.current.showOnboarding).toBe(true);
  });
});
