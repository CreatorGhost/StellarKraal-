export const FREIGHTER_INSTALL_URL = "https://www.freighter.app/";

/**
 * Unified wallet adapter error. Every Freighter interaction funnels failures
 * through this type so hooks and UI can branch on a stable `code` instead of
 * parsing arbitrary SDK messages.
 */
export type WalletErrorCode =
  | "not-installed"
  | "not-allowed"
  | "no-address"
  | "wrong-network"
  | "unknown";

export class WalletAdapterError extends Error {
  readonly code: WalletErrorCode;

  constructor(code: WalletErrorCode, message: string) {
    super(message);
    this.name = "WalletAdapterError";
    this.code = code;
  }
}

export function isWalletAdapterError(err: unknown): err is WalletAdapterError {
  return err instanceof WalletAdapterError;
}

/** Normalizes any thrown value into a WalletAdapterError. */
export function toWalletAdapterError(err: unknown): WalletAdapterError {
  if (isWalletAdapterError(err)) return err;
  const message = err instanceof Error ? err.message : String(err ?? "Unknown wallet error");
  const lower = message.toLowerCase();
  if (lower.includes("not detected") || lower.includes("not installed")) {
    return new WalletAdapterError("not-installed", message);
  }
  if (lower.includes("not granted") || lower.includes("denied") || lower.includes("reject")) {
    return new WalletAdapterError("not-allowed", message);
  }
  if (lower.includes("network") || lower.includes("passphrase")) {
    return new WalletAdapterError("wrong-network", message);
  }
  if (lower.includes("public key") || lower.includes("address")) {
    return new WalletAdapterError("no-address", message);
  }
  return new WalletAdapterError("unknown", message);
}

/**
 * Shape of the subset of the Freighter API we rely on. The SDK is loaded
 * lazily so it is not part of the initial bundle.
 */
export interface FreighterApi {
  getPublicKey: () => Promise<unknown>;
  isConnected: () => Promise<unknown>;
  getNetworkDetails: () => Promise<unknown>;
  isAllowed?: () => Promise<unknown>;
  setAllowed?: () => Promise<unknown>;
  getAddress?: () => Promise<unknown>;
  signTransaction?: (
    xdr: string,
    opts?: { network?: string; networkPassphrase?: string; address?: string },
  ) => Promise<unknown>;
}

export type FreighterNetworkDetails = {
  network: string;
  networkUrl?: string;
  networkPassphrase?: string;
  sorobanRpcUrl?: string;
};

type FreighterTestApi = Partial<{
  isConnected: () => Promise<{ isConnected: boolean }>;
  isAllowed: () => Promise<{ isAllowed: boolean }>;
  setAllowed: () => Promise<{ isAllowed: boolean }>;
  getAddress: () => Promise<{ address: string }>;
  getNetworkDetails: () => Promise<FreighterNetworkDetails>;
  signTransaction: (xdr: string, opts?: { network?: string }) => Promise<{ signedTxXdr: string }>;
}>;

declare global {
  interface Window {
    __STELLARKRAAL_E2E__?: FreighterTestApi & {
      submitSignedXdr?: (signedXdr: string) => Promise<string> | string;
    };
  }
}

const STORAGE_KEY = "stellarkraal.freighter.publicKey";

function getTestApi(): FreighterTestApi | undefined {
  if (typeof window === "undefined") return undefined;
  return window.__STELLARKRAAL_E2E__;
}

/** True when the Freighter extension (or the E2E test seam) is present. */
export function isFreighterAvailable(): boolean {
  if (typeof window === "undefined") return false;
  if (getTestApi()) return true;
  const win = window as unknown as { freighter?: unknown; freighterApi?: unknown };
  return Boolean(win.freighter || win.freighterApi);
}

export async function isConnected() {
  const mock = getTestApi();
  if (mock?.isConnected) return mock.isConnected();
  const freighter = await loadFreighter();
  if (!freighter) throw new WalletAdapterError("not-installed", "Freighter wallet extension not detected.");
  return freighter.isConnected();
}

export async function isAllowed() {
  const mock = getTestApi();
  if (mock?.isAllowed) return mock.isAllowed();
  const freighter = await loadFreighter();
  if (!freighter?.isAllowed) return { isAllowed: false };
  return freighter.isAllowed();
}

export async function setAllowed() {
  const mock = getTestApi();
  if (mock?.setAllowed) return mock.setAllowed();
  const freighter = await loadFreighter();
  if (!freighter?.setAllowed) throw new WalletAdapterError("not-installed", "Freighter wallet extension not detected.");
  return freighter.setAllowed();
}

export async function getAddress() {
  const mock = getTestApi();
  if (mock?.getAddress) return mock.getAddress();
  const freighter = await loadFreighter();
  if (!freighter?.getAddress) throw new WalletAdapterError("not-installed", "Freighter wallet extension not detected.");
  return freighter.getAddress();
}

export async function getNetworkDetails() {
  const mock = getTestApi();
  if (mock?.getNetworkDetails) return mock.getNetworkDetails();
  const freighter = await loadFreighter();
  if (!freighter) throw new WalletAdapterError("not-installed", "Freighter wallet extension not detected.");
  return freighter.getNetworkDetails();
}

export async function signTransaction(
  xdr: string,
  opts?: { network?: string; networkPassphrase?: string; address?: string },
) {
  const mock = getTestApi();
  if (mock?.signTransaction) return mock.signTransaction(xdr, opts);
  const freighter = await loadFreighter();
  if (!freighter?.signTransaction) {
    throw new WalletAdapterError("not-installed", "Freighter wallet extension not detected.");
  }
  return freighter.signTransaction(xdr, {
    networkPassphrase: opts?.networkPassphrase ?? opts?.network,
    address: opts?.address,
  });
}

/**
 * Detects whether the Freighter browser extension is available.
 * Returns false in non-browser environments or when the extension is absent.
 */
export async function isFreighterInstalled(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (getTestApi()) return true;
  try {
    const result = await isConnected();
    return Boolean((result as { isConnected?: boolean } | null)?.isConnected ?? result);
  } catch {
    return false;
  }
}

/**
 * Opens the Freighter install page in a new tab. Used when the extension is
 * not detected so users can install it before connecting.
 */
export function promptFreighterInstall(): void {
  if (typeof window === "undefined") return;
  window.open(FREIGHTER_INSTALL_URL, "_blank", "noopener,noreferrer");
}

export type FreighterConnection = {
  publicKey: string;
  network?: FreighterNetworkDetails;
};

/**
 * Requests Freighter permission and retrieves the user's public key.
 * Throws a WalletAdapterError when the extension is missing or access is denied.
 */
export async function connectFreighter(): Promise<FreighterConnection> {
  const installed = await isFreighterInstalled();
  if (!installed) {
    throw new WalletAdapterError(
      "not-installed",
      "Freighter wallet extension not detected. Please install Freighter to continue.",
    );
  }

  const allowed = await isAllowed();
  if (!(allowed as { isAllowed?: boolean } | null)?.isAllowed) {
    const permission = await setAllowed();
    if (!(permission as { isAllowed?: boolean } | null)?.isAllowed) {
      throw new WalletAdapterError(
        "not-allowed",
        "Freighter access was not granted. Please approve the connection request.",
      );
    }
  }

  const addressResult = await getAddress();
  const publicKey = (addressResult as { address?: string } | null)?.address;
  if (!publicKey) {
    throw new WalletAdapterError("no-address", "Unable to retrieve public key from Freighter.");
  }

  let network: FreighterNetworkDetails | undefined;
  try {
    network = (await getNetworkDetails()) as FreighterNetworkDetails;
  } catch {
    network = undefined;
  }

  persistPublicKey(publicKey);
  return { publicKey, network };
}

/**
 * Clears the persisted wallet state. Callers are responsible for clearing
 * React context and redirecting unauthenticated users.
 */
export function disconnectFreighter(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors (e.g. private mode).
  }
}

/**
 * Restores a previously connected public key from localStorage so the
 * connection survives page refreshes.
 */
export function getPersistedPublicKey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistPublicKey(publicKey: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, publicKey);
  } catch {
    // Ignore storage errors (e.g. private mode).
  }
}

let freighterModulePromise: Promise<FreighterApi | null> | null = null;

/**
 * Dynamically imports the Freighter SDK. The module is only fetched the first
 * time a wallet interaction is initiated; subsequent calls reuse the promise.
 * Returns null when the SDK cannot be loaded (e.g. not installed / SSR).
 */
export async function loadFreighter(): Promise<FreighterApi | null> {
  if (typeof window === "undefined") return null;
  if (!freighterModulePromise) {
    freighterModulePromise = import("@stellar/freighter-api")
      .then((mod) => mod as unknown as FreighterApi)
      .catch(() => {
        // Allow a later retry if the import failed transiently.
        freighterModulePromise = null;
        return null;
      });
  }
  return freighterModulePromise;
}

export const EXPECTED_NETWORK = "TESTNET";

export type WalletConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "not-installed"
  | "wrong-network"
  | "error";

export interface WalletConnectionState {
  status: WalletConnectionStatus;
  address: string | null;
  network: string | null;
  message: string;
  installUrl?: string;
}

export const initialWalletState: WalletConnectionState = {
  status: "idle",
  address: null,
  network: null,
  message: "",
};

export function truncateAddress(address: string, lead = 6, tail = 4): string {
  if (!address) return "";
  if (address.length <= lead + tail + 3) return address;
  return `${address.slice(0, lead)}...${address.slice(-tail)}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to failure
  }
  return false;
}

export async function connectWallet(): Promise<WalletConnectionState> {
  if (!isFreighterAvailable()) {
    return {
      status: "not-installed",
      address: null,
      network: null,
      message:
        "Freighter wallet was not detected. Install the Freighter extension to connect your Stellar wallet.",
      installUrl: FREIGHTER_INSTALL_URL,
    };
  }

  try {
    const freighter = await loadFreighter();
    if (!freighter) {
      return {
        status: "not-installed",
        address: null,
        network: null,
        message:
          "Freighter wallet was not detected. Install the Freighter extension to connect your Stellar wallet.",
        installUrl: FREIGHTER_INSTALL_URL,
      };
    }

    const connected = await freighter.isConnected();
    if (!connected || (typeof connected === "object" && !connected.isConnected)) {
      return {
        status: "error",
        address: null,
        network: null,
        message: "Freighter is installed but not connected. Open the extension and try again.",
      };
    }

    const networkDetails = await freighter.getNetworkDetails();
    const network =
      typeof networkDetails === "object" && networkDetails !== null
        ? (networkDetails as { network?: string }).network ?? null
        : null;

    if (network && network.toUpperCase() !== EXPECTED_NETWORK) {
      return {
        status: "wrong-network",
        address: null,
        network,
        message: `Wrong network detected (${network}). Switch Freighter to ${EXPECTED_NETWORK} and reconnect.`,
      };
    }

    const publicKey = await freighter.getPublicKey();
    const address =
      typeof publicKey === "string"
        ? publicKey
        : (publicKey as { publicKey?: string })?.publicKey ?? null;

    if (!address) {
      return {
        status: "error",
        address: null,
        network,
        message: "Unable to retrieve your wallet address. Please approve the connection in Freighter.",
      };
    }

    return {
      status: "connected",
      address,
      network,
      message: "Wallet connected successfully.",
    };
  } catch (err) {
    const detail = toWalletAdapterError(err).message;
    return {
      status: "error",
      address: null,
      network: null,
      message: `Wallet connection failed: ${detail}`,
    };
  }
}

export interface WalletStatusSnapshot {
  isConnected: boolean;
  address: string | null;
  network: string | null;
}

/**
 * Reads the current wallet status from Freighter. Returns null when the SDK
 * cannot be loaded or the extension is unavailable.
 */
export async function getWalletStatus(): Promise<WalletStatusSnapshot | null> {
  const freighter = await loadFreighter();
  if (!freighter) return null;

  try {
    const connected = await freighter.isConnected();
    const isConn =
      typeof connected === "boolean"
        ? connected
        : Boolean((connected as { isConnected?: boolean } | null)?.isConnected);

    if (!isConn) {
      return { isConnected: false, address: null, network: null };
    }

    const networkDetails = await freighter.getNetworkDetails();
    const network =
      typeof networkDetails === "object" && networkDetails !== null
        ? (networkDetails as { network?: string }).network ?? null
        : null;

    const publicKey = await freighter.getPublicKey();
    const address =
      typeof publicKey === "string"
        ? publicKey
        : (publicKey as { publicKey?: string })?.publicKey ?? null;

    return { isConnected: Boolean(address), address, network };
  } catch {
    return { isConnected: false, address: null, network: null };
  }
}

/**
 * Polls Freighter for connection/network changes and invokes `onChange` with
 * the latest snapshot. Returns a cleanup function that stops polling.
 */
export function pollWalletStatus(
  onChange: (snapshot: WalletStatusSnapshot | null) => void,
  intervalMs = 3000,
): () => void {
  if (typeof window === "undefined") return () => {};

  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async () => {
    if (!active) return;
    const snapshot = await getWalletStatus();
    if (!active) return;
    onChange(snapshot);
    if (active) {
      timer = setTimeout(tick, intervalMs);
    }
  };

  void tick();

  return () => {
    active = false;
    if (timer) clearTimeout(timer);
  };
}
