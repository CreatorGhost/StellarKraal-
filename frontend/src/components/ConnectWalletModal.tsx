'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useWallet } from '@/context/WalletContext';
import {
  WALLET_ADAPTERS,
  getWalletAdapter,
  type WalletAdapter,
  type WalletId,
} from '@/lib/walletAdapters';

export const WALLET_STORAGE_KEY = 'stellarkraal_wallet';

const DEFAULT_NETWORK = 'testnet';
const EXTENSION_NOT_INSTALLED =
  'Freighter extension is not installed. Install Freighter to connect your wallet.';

function extensionNotInstalledMessage(adapter: WalletAdapter): string {
  return `${adapter.name} is not available. Install ${adapter.name} to connect your wallet.`;
}

export interface ConnectWalletModalProps {
  open: boolean;
  onClose: () => void;
  onConnected?: (address: string) => void;
  onDisconnected?: () => void;
}

function normalizeNetwork(network: string | null | undefined): string | null {
  const normalized = network?.trim().toLowerCase();
  if (!normalized) return null;
  return normalized === 'public' ? 'mainnet' : normalized;
}

function networkLabel(network: string): string {
  if (network === 'mainnet') return 'Mainnet';
  if (network === 'testnet') return 'Testnet';
  return network.charAt(0).toUpperCase() + network.slice(1);
}

function getErrorMessage(error: unknown, walletName = 'Freighter'): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = error.message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return `Unable to connect to ${walletName}. Please try again.`;
}

function isExtensionError(message: string): boolean {
  return /not installed|not detected|not found|unavailable|extension/i.test(message);
}

function notifyConnected(callback: ((address: string) => void) | undefined, address: string): void {
  if (!callback) return;
  try {
    callback(address);
  } catch {
    return;
  }
}

function notifyDisconnected(callback: (() => void) | undefined): void {
  if (!callback) return;
  try {
    callback();
  } catch {
    return;
  }
}

export function ConnectWalletModal({
  open,
  onClose,
  onConnected,
  onDisconnected,
}: ConnectWalletModalProps) {
  const generatedTitleId = useId();
  const titleId = `${generatedTitleId}-title`;
  const expectedNetwork =
    normalizeNetwork(process.env.NEXT_PUBLIC_NETWORK ?? DEFAULT_NETWORK) ?? DEFAULT_NETWORK;
  const expectedNetworkLabel = networkLabel(expectedNetwork);
  const {
    publicKey: address,
    isConnected: walletConnected,
    network: connectedNetwork,
    connect,
    disconnect,
  } = useWallet();
  const [selectedWalletId, setSelectedWalletId] = useState<WalletId>('freighter');
  const [walletAvailable, setWalletAvailable] = useState<boolean | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const detectionRef = useRef<Promise<boolean> | null>(null);

  const selectedAdapter = getWalletAdapter(selectedWalletId);
  const selectedWalletName = selectedAdapter.name;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const checkWallet = useCallback(
    async (adapter: WalletAdapter): Promise<boolean> => {
      if (detectionRef.current) return detectionRef.current;

      const request = (async () => {
        try {
          const installed = await adapter.isAvailable();
          if (mountedRef.current) {
            setWalletAvailable(installed);
            setError(installed ? null : extensionNotInstalledMessage(adapter));
          }
          return installed;
        } catch (connectionError) {
          const message = getErrorMessage(connectionError, adapter.name);
          const extensionMissing = isExtensionError(message);
          if (mountedRef.current) {
            if (extensionMissing) setWalletAvailable(false);
            setError(extensionMissing ? extensionNotInstalledMessage(adapter) : message);
          }
          return false;
        }
      })();

      detectionRef.current = request.finally(() => {
        detectionRef.current = null;
      });
      return detectionRef.current;
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    void checkWallet(selectedAdapter);
  }, [checkWallet, open, selectedAdapter]);

  function handleSelectWallet(walletId: WalletId) {
    if (walletId === selectedWalletId) return;
    requestIdRef.current += 1;
    setIsConnecting(false);
    setError(null);
    setWalletAvailable(null);
    setSelectedWalletId(walletId);
  }

  function isCurrentRequest(requestId: number): boolean {
    return mountedRef.current && requestId === requestIdRef.current;
  }

  async function handleConnect() {
    if (isConnecting) return;

    const adapter = selectedAdapter;
    const requestId = ++requestIdRef.current;
    setIsConnecting(true);
    setError(null);

    try {
      const installed = await checkWallet(adapter);
      if (!installed || !isCurrentRequest(requestId)) return;

      const connectedAddress = await connect(adapter.id);
      if (!isCurrentRequest(requestId)) return;
      if (!connectedAddress) {
        throw new Error(`${adapter.name} did not return a wallet address. Please try again.`);
      }
      notifyConnected(onConnected, connectedAddress);
    } catch (connectionError) {
      if (!isCurrentRequest(requestId)) return;
      const message = getErrorMessage(connectionError, adapter.name);
      if (isExtensionError(message)) {
        setWalletAvailable(false);
        setError(extensionNotInstalledMessage(adapter));
      } else {
        setError(message);
      }
    } finally {
      if (isCurrentRequest(requestId)) setIsConnecting(false);
    }
  }

  function handleDisconnect() {
    requestIdRef.current += 1;
    setIsConnecting(false);
    setError(null);
    disconnect();
    notifyDisconnected(onDisconnected);
  }

  function handleClose() {
    requestIdRef.current += 1;
    setIsConnecting(false);
    onClose();
  }

  const isChecking = walletAvailable === null && !error;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Connect Wallet"
      titleId={titleId}
      size="sm"
    >
      {address && walletConnected ? (
        <div className="space-y-4">
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            aria-label={`Wallet connected: ${address}`}
            className="rounded-xl border border-[color:var(--token-success)] bg-[color:var(--token-success-subtle)] px-4 py-3"
          >
            <p className="text-sm font-semibold text-[color:var(--token-success)]">
              Wallet connected
            </p>
            <p
              data-testid="connect-wallet-address"
              className="mt-2 break-all font-mono text-sm text-[color:var(--token-text)]"
            >
              {address}
            </p>
          </div>
          {connectedNetwork && connectedNetwork !== expectedNetwork ? (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-xl border border-[color:var(--token-warning)] bg-[color:var(--token-warning-subtle)] px-4 py-3 text-sm text-[color:var(--token-text)]"
            >
              <p className="font-semibold">Network mismatch: wrong wallet network</p>
              <p className="mt-1">
                Your wallet is connected to {networkLabel(connectedNetwork)}. This app expects{' '}
                {expectedNetworkLabel}. Please switch to {expectedNetworkLabel} in your wallet and
                try again.
              </p>
            </div>
          ) : null}
          <Button variant="danger" onClick={handleDisconnect} fullWidth>
            Disconnect
          </Button>
        </div>
      ) : isConnecting ? (
        <div className="space-y-4" aria-live="polite" aria-busy="true">
          <p className="text-sm text-[color:var(--token-text-subtle)]">
            Connecting to {selectedWalletName}…
          </p>
          <Button isLoading aria-label={`Connecting to ${selectedWalletName} wallet`} fullWidth>
            Connect Wallet
          </Button>
        </div>
      ) : error ? (
        <div
          role="alert"
          aria-live="assertive"
          className="space-y-4 rounded-xl border border-[color:var(--token-danger)] bg-[color:var(--token-danger-subtle)] px-4 py-3 text-sm"
        >
          <p className="font-semibold text-[color:var(--token-danger)]">{error}</p>
          {walletAvailable === false && selectedAdapter.installUrl ? (
            <a
              href={selectedAdapter.installUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block font-semibold text-[color:var(--token-accent)] underline"
            >
              Install {selectedWalletName}
            </a>
          ) : null}
          <Button variant="secondary" onClick={handleConnect} fullWidth>
            Retry connection
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            role="radiogroup"
            aria-label="Select a wallet"
            className="grid grid-cols-2 gap-2"
          >
            {WALLET_ADAPTERS.map((adapter) => {
              const isSelected = adapter.id === selectedWalletId;
              return (
                <button
                  key={adapter.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`wallet-option-${adapter.id}`}
                  onClick={() => handleSelectWallet(adapter.id)}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                    isSelected
                      ? 'border-[color:var(--token-accent)] bg-[color:var(--token-accent-subtle)] text-[color:var(--token-text)]'
                      : 'border-[color:var(--token-border)] bg-[color:var(--token-surface-raised)] text-[color:var(--token-text-muted)]'
                  }`}
                >
                  {adapter.name}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl border border-[color:var(--token-border)] bg-[color:var(--token-surface-raised)] px-4 py-3 text-sm text-[color:var(--token-text)]">
            <p className="font-semibold">Public-key access only</p>
            <p className="mt-1 text-[color:var(--token-text-muted)]">
              StellarKraal can read your public wallet address to identify your account. Your private
              key never leaves {selectedWalletName} and this app cannot access it.
            </p>
          </div>
          {isChecking ? (
            <div
              role="status"
              aria-live="polite"
              className="text-sm text-[color:var(--token-text-subtle)]"
            >
              Checking for {selectedWalletName}…
            </div>
          ) : (
            <p className="text-sm text-[color:var(--token-text-subtle)]">
              Connect your {selectedWalletName} wallet to continue.
            </p>
          )}
          <p className="text-sm text-[color:var(--token-text-muted)]">
            This app expects {expectedNetworkLabel}.
          </p>
          <Button onClick={handleConnect} fullWidth>
            Connect Wallet
          </Button>
        </div>
      )}
    </Modal>
  );
}

export default ConnectWalletModal;
