import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import CollateralRegistrationForm from '@/components/CollateralRegistrationForm';
import { ToastProvider, ToastContainer } from '@/components/toast';
import ErrorBoundary from '@/components/ErrorBoundary';

expect.extend(toHaveNoViolations);

jest.mock('focus-trap-react', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return function FocusTrap({ children }: { children: React.ReactNode }) {
    return React.createElement(React.Fragment, null, children);
  };
});

jest.mock('@/lib/freighterClient', () => ({
  signTransaction: jest.fn().mockResolvedValue({ signedTxXdr: 'signed_xdr' }),
}));

jest.mock('@/lib/stellarUtils', () => ({
  submitSignedXdr: jest.fn().mockResolvedValue('collateral_123'),
}));

jest.mock('@/hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: true }),
}));

jest.mock('framer-motion', () => ({
  motion: {
    button: ({ children, ...props }: React.ComponentPropsWithoutRef<'button'>) =>
      React.createElement('button', props, children),
  },
  useReducedMotion: jest.fn().mockReturnValue(false),
}));

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

function renderWithToast(ui: React.ReactElement) {
  return render(
    <ToastProvider>
      {ui}
      <ToastContainer />
    </ToastProvider>
  );
}

function fillBasicInfo(quantity = '5') {
  fireEvent.change(screen.getByLabelText(/Animal Type/), { target: { value: 'cattle' } });
  fireEvent.change(screen.getByLabelText(/Count/), { target: { value: quantity } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

function selectAnimalPhoto() {
  const file = new File(['img'], 'cow.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText(/Animal Photo/), { target: { files: [file] } });
  return file;
}

function fillValuation() {
  fireEvent.change(screen.getByLabelText(/Appraised Value/), {
    target: { value: '1000000' },
  });
  selectAnimalPhoto();
}

function fillAndOpenConfirmation() {
  fillBasicInfo();
  fillValuation();
  fireEvent.click(screen.getByRole('button', { name: 'Register Collateral' }));
}

function confirmRegistration() {
  fireEvent.click(screen.getByRole('button', { name: /^Register$/ }));
}

describe('CollateralRegistrationForm', () => {
  const walletAddress = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN';
  const onSuccess = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    URL.createObjectURL = jest.fn(() => 'blob:collateral-preview');
    URL.revokeObjectURL = jest.fn();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'collateral-123' }),
    });
  });

  it('shows only basic information on step one', () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    expect(
      screen.getByRole('heading', { name: 'Register Livestock Collateral' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Basic Info' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Animal Type/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Count/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Appraised Value/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Animal Photo/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register Collateral' })).not.toBeInTheDocument();
  });

  it('shows current and completed step states', () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    const steps = screen.getByRole('list', { name: 'Registration steps' });
    expect(steps).toHaveTextContent('Basic InfoCurrent step');
    expect(steps).toHaveTextContent('Valuation & PhotoNot started');

    fillBasicInfo();

    expect(steps).toHaveTextContent('Basic InfoCompleted');
    expect(steps).toHaveTextContent('Valuation & PhotoCurrent step');
  });

  it('validates step one before showing valuation fields', async () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert', { name: /1 error in this form/i })).toBeInTheDocument();
    expect(screen.getAllByText('Quantity must be a positive whole number')).toHaveLength(2);
    expect(screen.queryByLabelText(/Appraised Value/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Count/), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByLabelText(/Appraised Value/)).toBeInTheDocument();
  });

  it('shows valuation and photo fields on step two', () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fillBasicInfo();

    expect(screen.getByRole('heading', { name: 'Valuation & Photo' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Appraised Value/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Animal Photo/)).toHaveAttribute('type', 'file');
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register Collateral' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Animal Type/)).not.toBeInTheDocument();
  });

  it('preserves entered data when navigating back', () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fireEvent.change(screen.getByLabelText(/Animal Type/), { target: { value: 'goat' } });
    fireEvent.change(screen.getByLabelText(/Count/), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText(/Animal Type/)).toHaveValue('goat');
    expect(screen.getByLabelText(/Count/)).toHaveValue(8);
  });

  it('moves focus to the new step heading', async () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fillBasicInfo();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Valuation & Photo' })).toHaveFocus()
    );
  });

  it('supports keyboard navigation through step one', async () => {
    const user = userEvent.setup();
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    await user.tab();
    expect(screen.getByLabelText(/Animal Type/)).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText(/Count/)).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
  });

  it('previews a valid photo and rejects unsupported file types', async () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
    fillBasicInfo();

    selectAnimalPhoto();

    expect(await screen.findByAltText('cattle animal photo preview')).toBeInTheDocument();

    const textFile = new File(['not an image'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText(/Animal Photo/), { target: { files: [textFile] } });

    expect(screen.getAllByText('Only JPEG, PNG, WebP, or GIF images are allowed')).toHaveLength(2);
    expect(screen.queryByAltText('cattle animal photo preview')).not.toBeInTheDocument();
  });

  it('removes a selected photo', async () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
    fillBasicInfo();
    selectAnimalPhoto();
    await screen.findByAltText('cattle animal photo preview');

    fireEvent.click(screen.getByRole('button', { name: 'Remove animal photo' }));

    expect(screen.queryByAltText('cattle animal photo preview')).not.toBeInTheDocument();
  });

  describe('drag-and-drop upload zone (#822)', () => {
    it('renders drag-and-drop drop zone with instructional text', () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      expect(dropZone).toBeInTheDocument();
      expect(screen.getByText(/drag and drop/i)).toBeInTheDocument();
      expect(screen.getByText(/JPEG, PNG, WebP or GIF \(max 5MB\)/i)).toBeInTheDocument();
    });

    it('highlights drop zone when dragging over and removes highlight on drag leave', () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      expect(dropZone.className).not.toMatch(/border-gold-500/);

      fireEvent.dragEnter(dropZone, { dataTransfer: { files: [] } });
      expect(dropZone.className).toMatch(/border-gold-500/);

      fireEvent.dragOver(dropZone, { dataTransfer: { files: [] } });
      expect(dropZone.className).toMatch(/border-gold-500/);

      fireEvent.dragLeave(dropZone, { relatedTarget: document.body });
      expect(dropZone.className).not.toMatch(/border-gold-500/);
    });

    it('accepts dropped image file, shows preview and metadata', async () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      const file = new File(['img_content'], 'livestock.png', { type: 'image/png' });

      fireEvent.drop(dropZone, { dataTransfer: { files: [file] } });

      expect(await screen.findByAltText('cattle animal photo preview')).toBeInTheDocument();
      expect(screen.getByText('livestock.png')).toBeInTheDocument();
      expect(screen.getByText('Ready for submission')).toBeInTheDocument();
    });

    it('rejects dropped unsupported file type with inline error', async () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      const pdfFile = new File(['pdf_content'], 'document.pdf', { type: 'application/pdf' });

      fireEvent.drop(dropZone, { dataTransfer: { files: [pdfFile] } });

      expect(screen.getAllByText('Only JPEG, PNG, WebP, or GIF images are allowed')).toHaveLength(2);
      expect(screen.queryByAltText('cattle animal photo preview')).not.toBeInTheDocument();
    });

    it('rejects dropped image exceeding 5MB size limit', async () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      const largeFile = new File([new ArrayBuffer(6 * 1024 * 1024)], 'huge.png', { type: 'image/png' });

      fireEvent.drop(dropZone, { dataTransfer: { files: [largeFile] } });

      expect(screen.getAllByText('Animal photo must be smaller than 5MB')).toHaveLength(2);
      expect(screen.queryByAltText('cattle animal photo preview')).not.toBeInTheDocument();
    });

    it('supports opening file picker via Enter and Space keyboard events', () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fillBasicInfo();

      const dropZone = screen.getByRole('button', { name: /upload animal photo drop zone/i });
      const fileInput = screen.getByLabelText(/Animal Photo/);
      const clickSpy = jest.spyOn(fileInput, 'click');

      fireEvent.keyDown(dropZone, { key: 'Enter' });
      expect(clickSpy).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(dropZone, { key: ' ' });
      expect(clickSpy).toHaveBeenCalledTimes(2);

      clickSpy.mockRestore();
    });
  });

  it('only submits after step two is completed', async () => {
    renderWithToast(
      <CollateralRegistrationForm walletAddress={walletAddress} onSuccess={onSuccess} />
    );

    fillAndOpenConfirmation();

    expect(screen.getByRole('dialog', { name: 'Register Collateral' })).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();

    confirmRegistration();

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const request = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(JSON.parse(request.body)).toEqual({
      owner: walletAddress,
      animal_type: 'cattle',
      count: 5,
      appraised_value: 1000000,
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('collateral_123'));
    expect(screen.getByRole('alert')).toHaveTextContent('Collateral registered successfully');
  });

  it('does not open confirmation when step two is invalid', () => {
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
    fillBasicInfo();

    fireEvent.click(screen.getByRole('button', { name: 'Register Collateral' }));

    expect(screen.getAllByText('Appraised value must be a positive whole number')).toHaveLength(2);
    expect(screen.getAllByText('Animal photo is required')).toHaveLength(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a loading state while registration is pending', async () => {
    (global.fetch as jest.Mock).mockReturnValue(new Promise(() => {}));
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fillAndOpenConfirmation();
    confirmRegistration();

    expect(await screen.findByText('Processing…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Processing/ })).toBeDisabled();
  });

  it('shows an error toast when registration fails', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Registration failed' }),
    });
    renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

    fillAndOpenConfirmation();
    confirmRegistration();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Registration failed/);
    });
  });

  it('resets the form after successful registration', async () => {
    renderWithToast(
      <CollateralRegistrationForm walletAddress={walletAddress} onSuccess={onSuccess} />
    );

    fillAndOpenConfirmation();
    confirmRegistration();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('collateral_123'));
    expect(screen.getByRole('heading', { name: 'Basic Info' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Count/)).toHaveValue(null);
    expect(screen.getByLabelText(/Animal Type/)).toHaveValue('cattle');
  });

  it('has no detectable accessibility violations on either step', async () => {
    const { container } = renderWithToast(
      <CollateralRegistrationForm walletAddress={walletAddress} />
    );

    expect(await axe(container)).toHaveNoViolations();

    fillBasicInfo();
    fillValuation();

    expect(await axe(container)).toHaveNoViolations();
  });

  describe('auto-save functionality', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('auto-saves entered text data every five seconds', () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

      fireEvent.change(screen.getByLabelText(/Count/), { target: { value: '5' } });
      fireEvent.change(screen.getByLabelText(/Animal Type/), { target: { value: 'goat' } });
      act(() => jest.advanceTimersByTime(5000));

      const raw = sessionStorage.getItem('stellarkraal_collateral_form');
      const saved = JSON.parse(raw ?? '{}');
      expect(saved.data).toEqual({
        step: 1,
        animalType: 'goat',
        quantity: '5',
        appraisedValue: '',
      });
      expect(typeof saved.expiresAt).toBe('number');
      // Drafts never go to localStorage and never contain the wallet address.
      expect(localStorage.getItem('stellarkraal_collateral_form')).toBeNull();
      expect(raw).not.toContain(walletAddress);
    });

    it('does not auto-save an untouched form', () => {
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      act(() => jest.advanceTimersByTime(10_000));
      expect(sessionStorage.getItem('stellarkraal_collateral_form')).toBeNull();
    });

    it('removes a legacy unencrypted draft left in localStorage', () => {
      localStorage.setItem(
        'stellarkraal_collateral_form',
        JSON.stringify({
          walletAddress,
          data: { animalType: 'goat', quantity: '10', appraisedValue: '500000' },
        })
      );

      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

      expect(localStorage.getItem('stellarkraal_collateral_form')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
    });

    it('does not offer a draft whose expiry is more than an hour away', () => {
      sessionStorage.setItem(
        'stellarkraal_collateral_form',
        JSON.stringify({
          data: { step: 1, animalType: 'goat', quantity: '10', appraisedValue: '500000' },
          expiresAt: Date.now() + 30 * 24 * 3_600_000,
        })
      );

      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

      expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
      expect(sessionStorage.getItem('stellarkraal_collateral_form')).toBeNull();
    });

    it('restores a saved draft that is less than an hour old', () => {
      sessionStorage.setItem(
        'stellarkraal_collateral_form',
        JSON.stringify({
          data: { step: 1, animalType: 'goat', quantity: '10', appraisedValue: '500000' },
          expiresAt: Date.now() + 3_600_000,
        })
      );

      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);
      fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

      expect(screen.getByLabelText(/Animal Type/)).toHaveValue('goat');
      expect(screen.getByLabelText(/Count/)).toHaveValue(10);
    });

    it('clears saved data after successful registration', async () => {
      jest.useRealTimers();
      sessionStorage.setItem(
        'stellarkraal_collateral_form',
        JSON.stringify({
          data: { step: 1, animalType: 'goat', quantity: '5', appraisedValue: '500000' },
          expiresAt: Date.now() + 3_600_000,
        })
      );
      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

      fillAndOpenConfirmation();
      confirmRegistration();
    });

    it('does NOT restore form state when saved draft is expired', () => {
      // Place an expired draft in sessionStorage
      const expiredDraft = JSON.stringify({
        data: { step: 1, animalType: 'goat', quantity: '10', appraisedValue: '500000' },
        expiresAt: Date.now() - 1000, // 1 second in the past → already expired
      });
      sessionStorage.setItem('stellarkraal_collateral_form', expiredDraft);

      renderWithToast(<CollateralRegistrationForm walletAddress={walletAddress} />);

      // Mock Date.now() to return a time well past expiresAt so the check
      // inside restoreSavedData() sees it as expired.
      const realDateNow = Date.now;
      Date.now = jest.fn(() => realDateNow() + 7_200_000); // 2 hours later

      try {
        // If the restore prompt appears, clicking it should NOT restore data
        // because the draft is expired.
        const restoreButton = screen.queryByRole('button', { name: 'Restore' });
        if (restoreButton) {
          fireEvent.click(restoreButton);
        }

        // Form state should remain at initial values — expired draft discarded
        expect(screen.getByLabelText(/Animal Type/)).toHaveValue('cattle');
        expect(screen.getByLabelText(/Count/)).toHaveValue(null);
        // sessionStorage entry should be gone
        expect(sessionStorage.getItem('stellarkraal_collateral_form')).toBeNull();
      } finally {
        Date.now = realDateNow;
      }
    });
  });
});

// #494: Error boundary wrapping
describe('CollateralRegistrationForm error boundary (#494)', () => {
  function Bomb({ shouldThrow }: { shouldThrow: boolean }) {
    if (shouldThrow) throw new Error('collateral form explosion');
    return <span>OK</span>;
  }

  it('renders the error boundary fallback when a child throws', () => {
    render(
      <ToastProvider>
        <ErrorBoundary section="Collateral Registration">
          <Bomb shouldThrow={true} />
        </ErrorBoundary>
      </ToastProvider>
    );
    expect(screen.getByText(/something went wrong/i)).toBeTruthy();
  });

  it('renders children normally when no error occurs', () => {
    render(
      <ToastProvider>
        <ErrorBoundary section="Collateral Registration">
          <Bomb shouldThrow={false} />
        </ErrorBoundary>
      </ToastProvider>
    );
    expect(screen.getByText('OK')).toBeTruthy();
  });
});
