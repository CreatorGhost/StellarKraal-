# Freighter Wallet Integration

[Freighter](https://www.freighter.app/) is a browser extension that manages Stellar key pairs and
signs transactions without ever exposing the private key to the web page. StellarKraal uses
Freighter to sign XDR transactions returned by the backend before they are submitted to the
Stellar network.

This guide covers:

- How the `freighterClient.ts` wrapper works
- The connect, disconnect, and sign-transaction flow
- The `getTestApi()` mock used in testing
- Network switching and mismatch detection
- A complete Jest testing guide with state cleanup

---

## Installation

Install the Freighter browser extension from the official site:
[https://www.freighter.app/](https://www.freighter.app/)

> Freighter is available for Chrome, Brave, Firefox, and Edge.

The frontend depends on `@stellar/freighter-api` (npm package). This is already listed as a
dependency in `frontend/package.json`.

---

## The `freighterClient.ts` Wrapper

`frontend/src/lib/freighterClient.ts` is a thin abstraction over `@stellar/freighter-api` that:

1. Delegates every call to the real Freighter extension in production.
2. Falls back to `window.__STELLARKRAAL_E2E__` (a test mock) when that property is set.

This design means tests and E2E runners never need the browser extension.

### Exported Functions

#### `isConnected(): Promise<{ isConnected: boolean }>`

Returns whether the Freighter extension is installed and reachable in the current browser. A
result of `{ isConnected: false }` means the extension is not installed (or the API is
unreachable); it does **not** mean the user has no account selected.

```ts
import { isConnected } from "@/lib/freighterClient";

const { isConnected: installed } = await isConnected();
if (!installed) {
  // prompt user to install Freighter
}
```

#### `isAllowed(): Promise<{ isAllowed: boolean }>`

Returns whether the current page has been granted permission to read the user's public key. The
permission is granted once via `setAllowed()` and persists until the user revokes it.

```ts
import { isAllowed } from "@/lib/freighterClient";

const { isAllowed: permitted } = await isAllowed();
```

#### `setAllowed(): Promise<{ isAllowed: boolean }>`

Opens the Freighter permission prompt asking the user to grant this origin access to their public
key. Must be called before `getAddress()` if the page has not been allowed yet.

```ts
import { setAllowed } from "@/lib/freighterClient";

await setAllowed(); // triggers the Freighter popup
```

#### `getAddress(): Promise<{ address: string }>`

Returns the public key (G… address) of the currently selected Freighter account.

```ts
import { getAddress } from "@/lib/freighterClient";

const { address } = await getAddress();
// address === "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN"
```

#### `getNetworkDetails(): Promise<FreighterNetworkDetails>`

Returns the active network information from the Freighter extension.

```ts
import { getNetworkDetails } from "@/lib/freighterClient";

const details = await getNetworkDetails();
// details.network === "TESTNET"
```

The return type is:

```ts
type FreighterNetworkDetails = {
  network: string;         // e.g. "TESTNET", "PUBLIC"
  networkUrl?: string;
  networkPassphrase?: string;
  sorobanRpcUrl?: string;
};
```

#### `signTransaction(xdr, opts?): Promise<{ signedTxXdr: string }>`

Passes an unsigned XDR transaction to Freighter for the user to review and sign. Returns the
signed XDR string.

```ts
import { signTransaction } from "@/lib/freighterClient";

const { signedTxXdr } = await signTransaction(unsignedXdr, {
  networkPassphrase: "Test SDF Network ; September 2015",
  address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
});
```

Options:

| Option | Type | Description |
|--------|------|-------------|
| `network` | string | Alias for `networkPassphrase` (accepted for backwards compatibility) |
| `networkPassphrase` | string | Full Stellar network passphrase. Use this for explicit network identification. |
| `address` | string | The signing account's public key. Freighter will warn if it does not match the active account. |

---

## Connect, Disconnect, and Sign — The `useWallet` Hook

The React hook `frontend/src/hooks/useWallet.ts` encapsulates the full wallet lifecycle and is
the primary integration point for UI components.

```ts
import { useWallet } from "@/hooks/useWallet";

function MyComponent() {
  const { address, freighterInstalled, connecting, error, connect, disconnect } = useWallet();
  // ...
}
```

### State fields

| Field | Type | Description |
|-------|------|-------------|
| `address` | `string \| null` | The connected Stellar public key, or `null` when disconnected |
| `freighterInstalled` | `boolean \| null` | `true` = extension detected, `false` = not found, `null` = still detecting |
| `connecting` | `boolean` | `true` while the connect flow is in progress |
| `error` | `string \| null` | Error message from the last failed operation, or `null` |
| `networkMismatch` | `boolean` | `true` when the wallet is on a different network than the app expects |

### `connect()`

Runs the full connection flow:

1. Calls `isConnected()` — verifies the extension is present.
2. Calls `setAllowed()` — opens the Freighter permission prompt if not already granted.
3. Calls `getAddress()` — retrieves the public key.
4. Persists the address to `localStorage` under the key `stellarkraal_wallet`.

On subsequent page loads the hook restores the persisted address automatically after verifying
the extension still reports `isAllowed()`.

```ts
await connect();
// address is now populated if the user approved the prompt
```

### `disconnect()`

Clears `address` from React state, resets `error` and `networkMismatch` to their defaults, and
removes the persisted value from `localStorage` under the key `stellarkraal_wallet`. Does **not**
revoke the Freighter permission — the user must do that manually from the extension.

```ts
disconnect();
// address === null, localStorage key "stellarkraal_wallet" is gone
```

### Signing a transaction from a component

After obtaining an unsigned XDR from the backend, pass it to `signTransaction`:

```ts
import { signTransaction } from "@/lib/freighterClient";
import { useWallet } from "@/hooks/useWallet";

function LoanRequestButton({ xdr }: { xdr: string }) {
  const { address } = useWallet();

  async function handleSign() {
    const { signedTxXdr } = await signTransaction(xdr, {
      networkPassphrase: process.env.NEXT_PUBLIC_NETWORK === "mainnet"
        ? "Public Global Stellar Network ; September 2015"
        : "Test SDF Network ; September 2015",
      address: address ?? undefined,
    });

    // Submit signedTxXdr to the Stellar network or backend
  }

  return <button onClick={handleSign}>Sign & Submit</button>;
}
```

---

## Network Switching and Mismatch Detection

`frontend/src/hooks/useNetworkMismatch.ts` compares the wallet's active network to the
app-configured network (`NEXT_PUBLIC_NETWORK`). It polls Freighter every 5 seconds while a
wallet address is set so the mismatch state stays current when the user switches networks in
the extension without disconnecting.

### Hook signature and return type

```ts
function useNetworkMismatch(walletAddress: string | null): boolean
```

- **`walletAddress`** — pass the address from `useWallet`. When `null`, the hook immediately
  returns `false` and stops polling.
- **Returns** `true` when the wallet's active network differs from `NEXT_PUBLIC_NETWORK`,
  `false` otherwise.

### Complete network mismatch detection example

The example below imports `getNetworkDetails` directly from `freighterClient.ts` (not from
`@stellar/freighter-api`) so that the test mock is respected.

```ts
// frontend/src/hooks/useNetworkMismatch.ts (simplified view of the real implementation)
import { useEffect, useRef, useState } from 'react';
import { getNetworkDetails } from '@/lib/freighterClient'; // ← wrapper, not the raw package

const POLL_INTERVAL_MS = 5_000;

function normalizeNetwork(network: string | null | undefined): string | null {
  const normalized = network?.trim().toLowerCase();
  if (!normalized) return null;
  // Freighter reports the mainnet as "PUBLIC"; normalise it to "mainnet"
  return normalized === 'public' ? 'mainnet' : normalized;
}

async function getFreighterNetwork(): Promise<string | null> {
  try {
    const result = await getNetworkDetails();
    return normalizeNetwork(result.network);
  } catch {
    // Extension not installed or user dismissed — treat as no-mismatch rather than
    // blocking the UI with an error. The connect flow handles the missing-extension case.
    return null;
  }
}

export function useNetworkMismatch(walletAddress: string | null): boolean {
  const [mismatch, setMismatch] = useState(false);
  const addressRef = useRef(walletAddress);
  addressRef.current = walletAddress;

  useEffect(() => {
    if (!walletAddress) {
      setMismatch(false);
      return;
    }

    let cancelled = false;

    const check = async () => {
      if (!addressRef.current) {
        if (!cancelled) setMismatch(false);
        return;
      }
      const walletNetwork = await getFreighterNetwork();
      if (cancelled) return;
      if (!walletNetwork) return; // extension unavailable — keep last known state
      const appNetwork =
        normalizeNetwork(process.env.NEXT_PUBLIC_NETWORK ?? 'testnet') ?? 'testnet';
      setMismatch(walletNetwork !== appNetwork);
    };

    void check();                                       // immediate first check
    const id = setInterval(() => void check(), POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [walletAddress]);

  return mismatch;
}
```

**When `getNetworkDetails()` throws:** The inner `getFreighterNetwork` helper catches all
errors and returns `null`. The hook then skips the state update (`if (!walletNetwork) return`)
so the UI neither falsely shows nor clears a mismatch warning. This matters in two scenarios:

- The Freighter extension is not installed (the error originates inside `@stellar/freighter-api`).
- The user dismissed the network-details prompt.

The `cancelled` flag prevents a stale async callback from updating state after the effect
has been cleaned up (component unmount or `walletAddress` change).

### Wiring `NetworkMismatchBanner` with the hook

```tsx
import { useWallet } from "@/hooks/useWallet";
import { useNetworkMismatch } from "@/hooks/useNetworkMismatch";

function NetworkMismatchBanner() {
  const { address } = useWallet();
  const isMismatch = useNetworkMismatch(address);

  if (!isMismatch) return null;

  return (
    <div role="alert" className="banner banner--warning">
      Your Freighter wallet is on a different network than this app.
      Please open Freighter and switch to{" "}
      <strong>{process.env.NEXT_PUBLIC_NETWORK ?? "testnet"}</strong>.
    </div>
  );
}
```

Place `NetworkMismatchBanner` near the top of the layout so it appears on every page while the
mismatch persists. The hook clears the warning automatically once the user switches their wallet
to the correct network (within the next 5-second polling cycle).

### Network values

| `NEXT_PUBLIC_NETWORK` value | Freighter `network` value | Normalized to |
|-----------------------------|---------------------------|---------------|
| `testnet` | `TESTNET` | `testnet` |
| `mainnet` | `PUBLIC` | `mainnet` |
| `local` | (sandbox-specific) | `local` |

The `normalizeNetwork` helper lower-cases both sides and maps `"public"` → `"mainnet"` before
comparing, so the comparison is both case-insensitive and network-alias-aware.

### Handling a mismatch

Instruct the user to open Freighter and switch the active network. Freighter allows multiple
network profiles and the active one can be changed from the extension popup's settings. The
mismatch state updates automatically within the next polling cycle after the user switches.

---

## The Mock API (`getTestApi`)

`freighterClient.ts` checks for `window.__STELLARKRAAL_E2E__` before calling the real Freighter
API. If the property is set, its methods take precedence. All fields are optional — only override
the methods your test actually exercises.

### Type definition

```ts
type FreighterTestApi = Partial<{
  isConnected:     () => Promise<{ isConnected: boolean }>;
  isAllowed:       () => Promise<{ isAllowed: boolean }>;
  setAllowed:      () => Promise<{ isAllowed: boolean }>;
  getAddress:      () => Promise<{ address: string }>;
  getNetworkDetails: () => Promise<FreighterNetworkDetails>;
  signTransaction: (
    xdr: string,
    opts?: { network?: string }
  ) => Promise<{ signedTxXdr: string }>;
  submitSignedXdr: (signedXdr: string) => Promise<string> | string;
}>;
```

### Mock method reference

Every method is **optional**. If a method is absent from the mock object, `freighterClient.ts`
falls through to the real Freighter API for that call.

| Method | Input parameters | Return type | Minimal mock implementation |
|--------|-----------------|-------------|------------------------------|
| `isConnected` | _(none)_ | `Promise<{ isConnected: boolean }>` | `async () => ({ isConnected: true })` |
| `isAllowed` | _(none)_ | `Promise<{ isAllowed: boolean }>` | `async () => ({ isAllowed: true })` |
| `setAllowed` | _(none)_ | `Promise<{ isAllowed: boolean }>` | `async () => ({ isAllowed: true })` |
| `getAddress` | _(none)_ | `Promise<{ address: string }>` | `async () => ({ address: 'GTEST...' })` |
| `getNetworkDetails` | _(none)_ | `Promise<FreighterNetworkDetails>` | `async () => ({ network: 'TESTNET' })` |
| `signTransaction` | `xdr: string`, `opts?: { network?: string }` | `Promise<{ signedTxXdr: string }>` | `async (xdr) => ({ signedTxXdr: 'SIGNED_' + xdr })` |
| `submitSignedXdr` | `signedXdr: string` | `Promise<string> \| string` | `async () => 'TX_HASH_MOCK'` |

`submitSignedXdr` is defined on the extended type (`FreighterTestApi & { submitSignedXdr?: ... }`)
rather than on `FreighterTestApi` itself because it is not a Freighter API method — it represents
the app's own submission step and is only relevant to E2E scenarios that need to intercept
network submission.

### Using the mock in Playwright E2E tests

In the Playwright config or a fixture, set the mock before navigating:

```ts
await page.addInitScript(() => {
  window.__STELLARKRAAL_E2E__ = {
    isConnected:     async () => ({ isConnected: true }),
    isAllowed:       async () => ({ isAllowed: true }),
    setAllowed:      async () => ({ isAllowed: true }),
    getAddress:      async () => ({ address: "GPLAYWRIGHTTEST1234567890" }),
    getNetworkDetails: async () => ({ network: "TESTNET" }),
    signTransaction: async (xdr) => ({ signedTxXdr: "SIGNED_" + xdr }),
    submitSignedXdr: async (signed) => "TX_HASH_MOCK",
  };
});
```

This allows E2E scenarios to test the full wallet-connected flow without requiring the Freighter
extension to be installed in the test browser.

---

## Jest Testing Guide

### How the mock is picked up

`freighterClient.ts` reads `window.__STELLARKRAAL_E2E__` at **call time** (inside each exported
function), not at module load time. This means you can set the mock in `beforeEach` and it will
be in effect for any call that happens after the assignment, regardless of import order.

If your test file imports `freighterClient` or a module that uses it at the top of the file,
the mock still works as long as it is set before any function in `freighterClient` is actually
**called**. Setting it in `beforeEach` (which runs before each `it`/`test` block) covers the
common case.

If you need the mock in place before `useEffect` fires on mount, use
`jest.resetModules()` together with dynamic `require()` inside `beforeEach`:

```ts
// jest.setup.ts or at the top of your test file:
beforeEach(() => {
  jest.resetModules();
  Object.defineProperty(window, "__STELLARKRAAL_E2E__", {
    value: { /* your mock */ },
    writable: true,
    configurable: true,
  });
});
```

### Step-by-step: testing a component that calls `connect()`

Suppose you have a `ConnectButton` component that renders an address after a successful connect,
or an error message on failure.

**1. Install the mock before the component renders.**

```tsx
// frontend/src/components/__tests__/ConnectButton.test.tsx
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ConnectButton from "../ConnectButton";

const TEST_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";

beforeEach(() => {
  // Set the mock before the component (and therefore useWallet) loads.
  Object.defineProperty(window, "__STELLARKRAAL_E2E__", {
    value: {
      isConnected:     jest.fn().mockResolvedValue({ isConnected: true }),
      isAllowed:       jest.fn().mockResolvedValue({ isAllowed: true }),
      setAllowed:      jest.fn().mockResolvedValue({ isAllowed: true }),
      getAddress:      jest.fn().mockResolvedValue({ address: TEST_ADDRESS }),
      getNetworkDetails: jest.fn().mockResolvedValue({ network: "TESTNET" }),
    },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  // Remove the mock so it does not bleed into the next test.
  delete (window as any).__STELLARKRAAL_E2E__;
  // Clear the wallet key that useWallet persists on a successful connect.
  localStorage.removeItem("stellarkraal_wallet");
});
```

**2. Assert the happy path.**

```tsx
test("shows the public key after a successful connect", async () => {
  render(<ConnectButton />);

  fireEvent.click(screen.getByRole("button", { name: /connect/i }));

  await waitFor(() => {
    expect(screen.getByText(TEST_ADDRESS)).toBeInTheDocument();
  });
});
```

**3. Test the error path — mock returns a rejected promise.**

```tsx
test("shows an error message when Freighter is not installed", async () => {
  // Override only the method that needs to behave differently for this test.
  window.__STELLARKRAAL_E2E__ = {
    isConnected: jest.fn().mockResolvedValue({ isConnected: false }),
  };

  render(<ConnectButton />);

  fireEvent.click(screen.getByRole("button", { name: /connect/i }));

  await waitFor(() => {
    expect(
      screen.getByText(/freighter wallet is not installed/i)
    ).toBeInTheDocument();
  });
});

test("shows an error message when the user rejects the permission prompt", async () => {
  window.__STELLARKRAAL_E2E__ = {
    isConnected: jest.fn().mockResolvedValue({ isConnected: true }),
    isAllowed:   jest.fn().mockResolvedValue({ isAllowed: false }),
    setAllowed:  jest.fn().mockRejectedValue(new Error("User rejected")),
  };

  render(<ConnectButton />);

  fireEvent.click(screen.getByRole("button", { name: /connect/i }));

  await waitFor(() => {
    expect(screen.getByText(/user rejected/i)).toBeInTheDocument();
  });
});
```

**4. Testing `getNetworkDetails()` throwing (extension unavailable).**

The `useNetworkMismatch` hook returns `false` (no banner shown) when `getNetworkDetails`
rejects, so verify the graceful path explicitly:

```tsx
test("does not show a mismatch banner when getNetworkDetails throws", async () => {
  window.__STELLARKRAAL_E2E__ = {
    isConnected:       jest.fn().mockResolvedValue({ isConnected: true }),
    isAllowed:         jest.fn().mockResolvedValue({ isAllowed: true }),
    setAllowed:        jest.fn().mockResolvedValue({ isAllowed: true }),
    getAddress:        jest.fn().mockResolvedValue({ address: TEST_ADDRESS }),
    getNetworkDetails: jest.fn().mockRejectedValue(new Error("Extension unavailable")),
  };

  render(<NetworkMismatchBanner />); // hypothetical component wrapping the hook

  // The banner should NOT appear because the hook swallows the error.
  await waitFor(() => {
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
```

---

## Disconnect Flow and Cleanup

### What `disconnect()` does

Calling `disconnect()` from `useWallet` performs three things in order:

1. Sets `address` to `null` in React state.
2. Sets `error` and `networkMismatch` back to their initial values (`null` and `false`).
3. Calls `localStorage.removeItem("stellarkraal_wallet")`.

The underlying `disconnectFreighter()` function in `freighterClient.ts` removes a separate,
lower-level key — `stellarkraal.freighter.publicKey` — that is written by `connectFreighter()`
when you use the client directly (outside of `useWallet`). The two keys are independent:

| Key | Written by | Cleared by |
|-----|-----------|-----------|
| `stellarkraal_wallet` | `useWallet.connect()` | `useWallet.disconnect()` |
| `stellarkraal.freighter.publicKey` | `connectFreighter()` in `freighterClient.ts` | `disconnectFreighter()` in `freighterClient.ts` |

If you are using `connectFreighter()` / `disconnectFreighter()` directly (not via `useWallet`),
clear `stellarkraal.freighter.publicKey`. If you are using `useWallet`, clear
`stellarkraal_wallet`.

### Why cleanup matters in tests

Jest's default test environment is **jsdom**, which runs all tests in the same process with a
shared `localStorage` instance. A key written during one test persists for every subsequent test
in the file unless you remove it explicitly. This causes:

- A test that expects the wallet to start disconnected to find a stale address in storage.
- `useWallet`'s mount effect restoring a persisted address before the test sets up its mock,
  leading to unexpected initial state.

### Preventing wallet state leaks between tests

Always clear `localStorage` in `afterEach`. Clear both keys if your test file covers both usage
paths:

```ts
afterEach(() => {
  // Remove the key written by useWallet / useWallet.connect()
  localStorage.removeItem("stellarkraal_wallet");

  // Remove the key written by connectFreighter() (freighterClient.ts direct usage)
  localStorage.removeItem("stellarkraal.freighter.publicKey");

  // Remove the mock so it does not affect the next test
  delete (window as any).__STELLARKRAAL_E2E__;
});
```

If your test suite only uses `useWallet`, you only need to clear `"stellarkraal_wallet"`. If it
only calls `connectFreighter()` directly, clear `"stellarkraal.freighter.publicKey"`. Clearing
both is always safe.

### Complete `afterEach` block for a `useWallet` test file

```ts
afterEach(() => {
  jest.clearAllMocks();
  delete (window as any).__STELLARKRAAL_E2E__;
  localStorage.removeItem("stellarkraal_wallet");
  localStorage.removeItem("stellarkraal.freighter.publicKey");
});
```

---

## Troubleshooting

| Symptom | Cause | Resolution |
|---------|-------|------------|
| `freighterInstalled === false` | Extension not installed | Install Freighter from [freighter.app](https://www.freighter.app/) |
| `connect()` shows no popup | Permission already granted | `setAllowed()` is a no-op if permission is already held; `getAddress()` will succeed immediately |
| `signTransaction` rejected | User dismissed the Freighter popup | Catch the error and show a user-friendly message |
| `signedTxXdr` rejected by network | Wrong `networkPassphrase` | Verify the passphrase matches the network in your `.env` |
| Network mismatch warning shown | Wallet on wrong network | Switch network in Freighter extension settings |
| `window.__STELLARKRAAL_E2E__ is not defined` in tests | Mock not installed | Set the mock in `beforeEach` before any `freighterClient` function is called |
| Stale address in state at start of test | `localStorage` not cleared | Add `localStorage.removeItem("stellarkraal_wallet")` to `afterEach` |
| Mock not taking effect in `useEffect` on mount | Mock set after component imported | Use `jest.resetModules()` and dynamic `require()` inside `beforeEach`, or ensure the mock is assigned before the component renders |

---

## Further Reading

- [Freighter API npm package](https://www.npmjs.com/package/@stellar/freighter-api)
- [Freighter Developer Docs](https://docs.freighter.app/)
- [Stellar Developer Docs — Transaction Signing](https://developers.stellar.org/docs/learn/fundamentals/transactions)
- [API Quickstart](./api-quickstart.md) — how to obtain unsigned XDR from the backend
- [XDR Transaction Building Guide](./xdr-transaction-building.md)
- [E2E Tests Guide](../testing/e2e-tests.md)
