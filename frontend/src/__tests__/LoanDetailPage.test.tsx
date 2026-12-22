import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import LoanDetailPage, { StickyLoanAction } from '@/app/(authenticated)/loans/[id]/page';

expect.extend(toHaveNoViolations);

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'loan-001' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('next/link', () => {
  const Link = ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  );
  Link.displayName = 'Link';
  return Link;
});

jest.mock('@/components/DetailSkeleton', () => ({
  __esModule: true,
  default: () => <div data-testid="detail-skeleton" />,
}));

jest.mock('@/components/ErrorState', () => ({
  __esModule: true,
  default: ({ message, onRetry }: { message: string; onRetry: () => void }) => (
    <div role="alert">
      <p>{message}</p>
      <button onClick={onRetry}>Retry</button>
    </div>
  ),
}));

jest.mock('@/hooks/useHealthFactor', () => ({
  useHealthFactor: jest.fn(),
}));

const mockLoan = {
  loan: {
    id: 'loan-001',
    borrower: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN',
    collateral_id: 'col-001',
    amount: 15_000_000,
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  collateral: null,
  onChainStatus: null,
};

let intersectionCallback: IntersectionObserverCallback | null = null;
const mockObserve = jest.fn();
const mockUnobserve = jest.fn();
const mockDisconnect = jest.fn();
const originalIntersectionObserver = window.IntersectionObserver;

class MockIntersectionObserver {
  readonly root = null;
  readonly rootMargin = '';
  readonly thresholds = [];
  observe = mockObserve;
  unobserve = mockUnobserve;
  disconnect = mockDisconnect;
  takeRecords = () => [];

  constructor(callback: IntersectionObserverCallback) {
    intersectionCallback = callback;
  }
}

function StickyActionHarness({
  action,
  onAction,
  disabled = false,
}: {
  action: 'repay' | 'liquidate';
  onAction: () => void;
  disabled?: boolean;
}) {
  const targetRef = React.useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={targetRef} type="button">
        Main action
      </button>
      <StickyLoanAction
        targetRef={targetRef}
        action={action}
        onAction={onAction}
        disabled={disabled}
      />
    </>
  );
}

function setIntersection(isIntersecting: boolean, bottom: number) {
  act(() => {
    intersectionCallback?.(
      [
        {
          isIntersecting,
          boundingClientRect: { bottom },
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver
    );
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  intersectionCallback = null;
  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: MockIntersectionObserver,
  });
  Object.defineProperty(global, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: MockIntersectionObserver,
  });
});

afterAll(() => {
  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: originalIntersectionObserver,
  });
});

describe('LoanDetailPage', () => {
  it('renders loan details when data is available', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => mockLoan,
    } as Response);

    render(<LoanDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/loan-001/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/active/i)).toBeInTheDocument();
    expect(screen.getByText(/col-001/)).toBeInTheDocument();
  });

  it('renders the health gauge with the loaded loan ID and mocked health state', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => mockLoan,
    } as Response);

    render(<LoanDetailPage />);

    expect(useHealthFactor).toHaveBeenNthCalledWith(1, '');
    await waitFor(() => {
      expect(useHealthFactor).toHaveBeenLastCalledWith('loan-001');
    });

    expect(screen.getByRole('heading', { name: 'Loan Health' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Health factor: 1.50x, Safe' })).toBeInTheDocument();
    expect(screen.getByText('1.50x')).toBeInTheDocument();
    expect(screen.getByText(/Last updated/)).toBeInTheDocument();
  });

  it('shows a loading state until health data is available', async () => {
    jest.mocked(useHealthFactor).mockReturnValue({
      healthFactor: null,
      loading: true,
      error: null,
      lastUpdated: null,
      refresh: jest.fn(),
    });
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => mockLoan,
    } as Response);

    const { rerender } = render(<LoanDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Loan Health' })).toBeInTheDocument();
    });
    expect(screen.getByTestId('health-gauge-skeleton')).toBeInTheDocument();

    jest.mocked(useHealthFactor).mockReturnValue({
      healthFactor: 15_000,
      loading: false,
      error: null,
      lastUpdated: new Date('2026-01-01T12:00:00.000Z'),
      refresh: jest.fn(),
    });
    rerender(<LoanDetailPage />);

    expect(screen.queryByTestId('health-gauge-skeleton')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Health factor: 1.50x, Safe' })).toBeInTheDocument();
  });

  it('shows a health error with a retry action', async () => {
    const refreshHealth = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useHealthFactor).mockReturnValue({
      healthFactor: null,
      loading: false,
      error: 'Server error: 500',
      lastUpdated: null,
      refresh: refreshHealth,
    });
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => mockLoan,
    } as Response);

    render(<LoanDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('Unable to load the loan health factor.')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry health check' }));
    expect(refreshHealth).toHaveBeenCalledTimes(1);
  });

  it('renders 404 error when loan is not found', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 404,
      ok: false,
    } as Response);

    render(<LoanDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/Loan Not Found/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/loan-001/)).toBeInTheDocument();
  });

  it('renders network error state with retry', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network error'));

    render(<LoanDetailPage />);

    await waitFor(() => {
      expect(screen.getByText(/Could not load loan/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  describe('copy loan ID (#864)', () => {
    it('renders a copy button next to the loan ID', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => mockLoan,
      } as Response);

      render(<LoanDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/loan-001/i)).toBeInTheDocument();
      });

      const copyBtn = screen.getByRole('button', { name: /copy loan id/i });
      expect(copyBtn).toBeInTheDocument();
    });

    it('copies the loan ID to clipboard and shows Copied feedback', async () => {
      const clipboardMock = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: clipboardMock },
        writable: true,
        configurable: true,
      });

      global.fetch = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => mockLoan,
      } as Response);

      render(<LoanDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/loan-001/i)).toBeInTheDocument();
      });

      const copyBtn = screen.getByRole('button', { name: /copy loan id/i });
      fireEvent.click(copyBtn);

      expect(clipboardMock).toHaveBeenCalledWith('loan-001');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /loan id copied/i })).toBeInTheDocument()
      );
    });
  });

  describe('StickyLoanAction (#827)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('appears only after the main CTA scrolls above the viewport', () => {
      jest.useFakeTimers();
      const onAction = jest.fn();
      render(<StickyActionHarness action="repay" onAction={onAction} />);

      expect(mockObserve).toHaveBeenCalledWith(screen.getByRole('button', { name: 'Main action' }));
      expect(screen.queryByRole('region', { name: 'Quick loan action' })).not.toBeInTheDocument();

      setIntersection(false, 600);
      act(() => jest.advanceTimersByTime(150));
      expect(screen.queryByRole('region', { name: 'Quick loan action' })).not.toBeInTheDocument();

      setIntersection(false, -1);
      act(() => jest.advanceTimersByTime(0));

      const region = screen.getByRole('region', { name: 'Quick loan action' });
      expect(region).toHaveAttribute('data-visible', 'true');
      expect(region).toHaveClass('bottom-16', 'duration-150', 'sm:hidden');

      fireEvent.click(screen.getByRole('button', { name: 'Repay loan' }));
      expect(onAction).toHaveBeenCalledTimes(1);

      setIntersection(true, 100);
      expect(region).toHaveAttribute('data-visible', 'false');
      act(() => jest.advanceTimersByTime(150));
      expect(screen.queryByRole('region', { name: 'Quick loan action' })).not.toBeInTheDocument();
    });

    it.each([
      ['repay', 'Repay loan'],
      ['liquidate', 'Liquidate loan'],
    ] as const)('renders the %s role action', (action, label) => {
      jest.useFakeTimers();
      render(<StickyActionHarness action={action} onAction={jest.fn()} />);

      setIntersection(false, -1);
      act(() => jest.advanceTimersByTime(0));

      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    });

    it('supports keyboard focus and activation', async () => {
      const user = userEvent.setup();
      const onAction = jest.fn();
      render(<StickyActionHarness action="repay" onAction={onAction} />);

      await user.tab();
      expect(screen.getByRole('button', { name: 'Main action' })).toHaveFocus();

      setIntersection(false, -1);
      expect(await screen.findByRole('region', { name: 'Quick loan action' })).toBeInTheDocument();

      await user.tab();
      const stickyButton = screen.getByRole('button', { name: 'Repay loan' });
      expect(stickyButton).toHaveFocus();

      await user.keyboard('{Enter}');
      expect(onAction).toHaveBeenCalledTimes(1);
    });

    it('keeps the action disabled when requested', () => {
      jest.useFakeTimers();
      render(<StickyActionHarness action="repay" onAction={jest.fn()} disabled />);

      setIntersection(false, -1);
      act(() => jest.advanceTimersByTime(0));

      expect(screen.getByRole('button', { name: 'Repay loan' })).toBeDisabled();
    });

    it('has no detectable accessibility violations when visible', async () => {
      const { container } = render(<StickyActionHarness action="liquidate" onAction={jest.fn()} />);

      setIntersection(false, -1);
      expect(await screen.findByRole('region', { name: 'Quick loan action' })).toBeInTheDocument();

      expect(await axe(container)).toHaveNoViolations();
    });

    it('disconnects the observer on unmount', () => {
      const { unmount } = render(<StickyActionHarness action="repay" onAction={jest.fn()} />);

      expect(mockObserve).toHaveBeenCalledTimes(1);
      unmount();
      expect(mockDisconnect).toHaveBeenCalledTimes(1);
    });
  });

  describe('repayment calculator (#536)', () => {
    it('shows the repayment calculator for an active loan', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => mockLoan,
      } as Response);

      render(<LoanDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/loan-001/i)).toBeInTheDocument();
      });

      expect(screen.getByText(/repayment calculator/i)).toBeInTheDocument();
      expect(screen.getByRole('main')).toHaveClass('pb-44', 'sm:pb-10');
      // Loan is already known from the page context — no separate loan ID input.
      expect(screen.queryByPlaceholderText('Enter loan ID')).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter repayment amount')).toBeInTheDocument();
    });

    it.each(['repaid', 'liquidated'])(
      'hides the repayment calculator for a %s loan',
      async (status) => {
        global.fetch = jest.fn().mockResolvedValue({
          status: 200,
          ok: true,
          json: async () => ({ ...mockLoan, loan: { ...mockLoan.loan, status } }),
        } as Response);

        render(<LoanDetailPage />);

        await waitFor(() => {
          expect(screen.getByText(new RegExp(status, 'i'))).toBeInTheDocument();
        });

        expect(screen.queryByText(/repayment calculator/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Loan Health' })).not.toBeInTheDocument();
      }
    );
  });
});
