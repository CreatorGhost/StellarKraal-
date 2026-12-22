# Contract Storage Layout & TTL Strategy

Reference for how the StellarKraal contract (`contracts/stellarkraal/src/lib.rs`)
uses Soroban's three storage buckets — **instance**, **persistent**, and
**temporary** — and how entry lifetimes (TTL) are managed.

See also: [`DataKey` Enum Reference](./datakey-enum.md) and the
[contract interface](./stellarkraal-interface.md).

---

## Storage buckets at a glance

| Bucket | Lifetime | Cost model | Used for |
| --- | --- | --- | --- |
| **Instance** | Tied to the contract instance; extended whenever the contract is invoked | Cheapest to read, shared across all calls | Small, global protocol configuration and counters |
| **Persistent** | Survives until explicitly removed or its TTL lapses; must be extended per entry | Highest per-entry cost, but durable | Per-loan and per-collateral records, per-address state |
| **Temporary** | Expires automatically after its TTL; never needs explicit removal | Cheapest to write, not durable | Short-lived, self-cleaning flags (reentrancy guard) |

---

## Key table

### Instance storage

Global configuration written once in `initialize` (or by admin setters) and
read on nearly every call. Stored under `Symbol` keys declared at the top of
`lib.rs`.

| Key (symbol) | Value | Purpose |
| --- | --- | --- |
| `ADMIN` | `Address` | Contract administrator |
| `ORACLE` | `Address` | Primary oracle address |
| `TOKEN` | `Address` | SAC token used by the protocol |
| `TREASURY` | `Address` | Fee recipient |
| `LTV` | `u32` | Loan-to-value ratio (bps) |
| `LIQTHR` | `u32` | Liquidation threshold (bps) |
| `ORIGFEE` | `u32` | Origination fee (bps) |
| `INTFEE` | `u32` | Interest fee (bps) |
| `CLSFACT` | `u32` | Close factor (bps) |
| `LIQBONUS` | `u32` | Liquidation bonus (bps) |
| `PAUSED` | `bool` | Pause flag |
| `PAUSEXP` | `u64` | Pause expiry timestamp |
| `PAUSEDUR` | `u64` | Maximum pause duration |
| `PEND_ADM` | `Address` | Pending admin (two-step transfer) |
| `ORACLES` | `Vec<Address>` | Registered oracle set |
| `MINQRM` | `u32` | Minimum oracle quorum |
| `WLCOUNT` | `u32` | Whitelisted liquidator count |
| `TOT_BORR` | `i128` | Total borrowed |
| `TOT_LIQ` | `i128` | Total liquidity |
| `BASERATE`, `SLOPE1`, `SLOPE2`, `KINK` | `u32` | Interest-rate curve parameters |
| `PRC_MIN`, `PRC_MAX`, `STALE_THR`, `DEV_BPS` | `i128`/`u32` | Oracle price sanity bounds |
| `LST_PRC`, `LST_TIME` | `i128`/`u64` | Last oracle price and timestamp |
| `TWAP_PRC`, `TWAP_SUM`, `TWAP_CNT`, `TWAP_WIN` | mixed | TWAP accumulator state |
| `TWAP_BUF`, `TWAP_LEN`, `TWAP_CAP`, `TWAP_MO` | mixed | TWAP ring-buffer metadata |
| `MINLOAN`, `MAXLOAN`, `MAXEXT`, `MIN_COLL`, `LN_CD` | mixed | Loan/collateral limits and cooldown |
| `PNDGWASM`, `UPGTIME`, `ACT_WASM` | `BytesN`/`u64` | WASM upgrade proposal state |

### Persistent storage (`DataKey`)

Per-entity records keyed by the `DataKey` enum. Each entry is extended
individually (see TTL strategy below).

| `DataKey` variant | Value | Purpose |
| --- | --- | --- |
| `Loan(u64)` | `LoanRecord` | Full loan record |
| `Collateral(u64)` | `CollateralRecord` | Full collateral record |
| `LoanCounter` | `u64` | Last assigned loan ID |
| `CollateralCounter` | `u64` | Last assigned collateral ID |
| `WhitelistEntry(Address)` | `bool` | Liquidator whitelist membership |
| `ExtensionCount(u64)` | `u32` | Extensions granted for a loan |
| `AnimalCap(Symbol)` | `i128` | Per-animal-type value cap |
| `CollateralMaxLtv(Symbol)` | `u32` | Per-collateral-type max LTV (bps) |
| `OraclePrice(Address)` | `i128` | Most recent price from an oracle |
| `PendingWasm` | `BytesN<32>` | Proposed upgrade WASM hash |
| `UpgradeTime` | `u64` | Timestamp the upgrade was proposed |
| `LastLoanRequest(Address)` | `u32` | Last loan-request ledger (cooldown) |
| `TwapSlot(u32)` | `TwapEntry` | One TWAP ring-buffer observation |

### Temporary storage

| Key | Value | Purpose |
| --- | --- | --- |
| `DataKey::Guard` | `()` | Reentrancy guard flag, set on entry and removed on drop |

Temporary storage is used for the guard because it is written and cleared
within a single invocation and must never outlive the call. If a transaction
traps before `Drop` runs, the entry expires on its own rather than leaving a
permanent lock.

---

## TTL constants and rationale

Declared in `contracts/stellarkraal/src/lib.rs`:

```rust
/// Minimum remaining TTL (in ledgers) below which a persistent entry is extended.
pub const PERSISTENT_TTL_THRESHOLD: u32 = 100_000; // ~5.7 days
/// Target TTL (in ledgers) applied when extending a persistent entry.
pub const PERSISTENT_TTL_LEDGERS: u32 = 518_400;   // ~30 days
```

| Constant | Value (ledgers) | Approx. wall time | Rationale |
| --- | --- | --- | --- |
| `PERSISTENT_TTL_THRESHOLD` | `100_000` | ~5.7 days | Entries are only extended once their remaining TTL drops below this floor, avoiding a storage write on every read while still leaving a comfortable buffer before expiry. |
| `PERSISTENT_TTL_LEDGERS` | `518_400` | ~30 days | Target lifetime applied on extension. Matches `MAX_PAUSE_DURATION` (30 days) so an active loan or collateral record survives at least one full pause window without interaction. |

### Extension policy

- **Persistent entries** (`Loan`, `Collateral`, and other `DataKey` records)
  are extended to `PERSISTENT_TTL_LEDGERS` whenever their remaining TTL falls
  below `PERSISTENT_TTL_THRESHOLD`. This keeps active records alive across
  long idle periods while bounding the number of extension writes.
- **Instance storage** is extended automatically by Soroban whenever the
  contract instance is invoked, so no explicit TTL constant is required for
  configuration keys.
- **Temporary storage** (`DataKey::Guard`) relies on its short default TTL and
  is explicitly removed on `Drop`; it is never extended.

### Ledger-time conversion

Soroban ledgers close at roughly 5 seconds, so:

- `100_000` ledgers ≈ 5.8 days
- `518_400` ledgers ≈ 30 days

These approximations are noted in the inline comments next to each constant.
