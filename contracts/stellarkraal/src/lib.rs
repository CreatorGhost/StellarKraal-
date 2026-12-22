//! # StellarKraal Smart Contract
//!
//! Livestock-backed micro-lending protocol on Stellar/Soroban.
//! Borrowers register livestock as on-chain collateral and receive
//! token loans up to a configured loan-to-value (LTV) ratio.
//!
//! ## Security
//! - All state-mutating functions require `require_auth()` from the relevant party.
//! - Admin-only functions verify the caller against the stored admin address.
//! - The contract can be paused (with optional auto-expiry) to halt new operations
//!   while still allowing repayments.
#![warn(missing_docs)]
#![cfg_attr(not(test), deny(clippy::unwrap_used))]
#![no_std]
#[cfg(test)]
mod tests;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, BytesN,
    Env, String, Symbol, Vec,
};

pub fn compute_health_factor(
    collateral_value: i128,
    liquidation_threshold_bps: u32,
    debt: i128,
) -> Option<i128> {
    if collateral_value <= 0 || debt <= 0 {
        return None;
    }
    collateral_value
        .checked_mul(liquidation_threshold_bps as i128)?
        .checked_mul(10_000)?
        .checked_div(debt)
}

pub fn compute_ltv(collateral_value: i128, ltv_bps: u32) -> Option<i128> {
    if collateral_value <= 0 || ltv_bps == 0 || ltv_bps > 10_000 {
        return None;
    }
    collateral_value.checked_mul(ltv_bps as i128)?.checked_div(10_000)
}

pub fn compute_interest_accrual(
    outstanding: i128,
    rate_bps: u32,
    elapsed_seconds: u64,
) -> Option<i128> {
    if outstanding <= 0 || rate_bps == 0 || elapsed_seconds == 0 {
        return None;
    }
    outstanding
        .checked_mul(rate_bps as i128)?
        .checked_mul(elapsed_seconds as i128)?
        .checked_div(10_000i128 * 31_536_000i128)
}

/// Accrue interest on a loan record up to `now`, returning the updated record.
///
/// Interest is computed from `loan.outstanding` over the elapsed time since
/// `loan.last_interest_time` and added to `loan.interest_accrued`. The
/// `last_interest_time` cursor is advanced to `now` so that repeated calls
/// (e.g. repay followed by extend) never double-count the same interval.
///
/// Returns `None` if the arithmetic would overflow.
pub fn accrue_loan(loan: &LoanRecord, rate_bps: u32, now: u64) -> Option<LoanRecord> {
    let mut updated = loan.clone();
    if now <= updated.last_interest_time {
        return Some(updated);
    }
    let elapsed = now - updated.last_interest_time;
    if let Some(interest) = compute_interest_accrual(updated.outstanding, rate_bps, elapsed) {
        updated.interest_accrued = updated.interest_accrued.checked_add(interest)?;
    }
    updated.last_interest_time = now;
    Some(updated)
}

// ── Storage keys ────────────────────────────────────────────────────────────
const ADMIN: Symbol = symbol_short!("ADMIN");
const ORACLE: Symbol = symbol_short!("ORACLE");
const TOKEN: Symbol = symbol_short!("TOKEN");
const LTV: Symbol = symbol_short!("LTV");        // loan-to-value bps  e.g. 6000 = 60%
const LIQ_THR: Symbol = symbol_short!("LIQTHR"); // liquidation threshold bps e.g. 8000
const TREASURY: Symbol = symbol_short!("TREASURY");
const ORIG_FEE: Symbol = symbol_short!("ORIGFEE"); // origination fee bps e.g. 50 = 0.5%
const INT_FEE: Symbol = symbol_short!("INTFEE");   // interest fee bps e.g. 1000 = 10%
const CLOSE_FACTOR: Symbol = symbol_short!("CLSFACT"); // close factor bps e.g. 5000 = 50%
const PAUSED: Symbol = symbol_short!("PAUSED");   // pause state flag
const PAUSE_EXP: Symbol = symbol_short!("PAUSEXP"); // pause expiry timestamp
const ORACLES: Symbol = symbol_short!("ORACLES");
const PAUSE_DUR: Symbol = symbol_short!("PAUSEDUR");
const PENDING_ADMIN: Symbol = symbol_short!("PEND_ADM");
const TOTAL_BORROWED: Symbol = symbol_short!("TOT_BORR");
const TOTAL_LIQUIDITY: Symbol = symbol_short!("TOT_LIQ");
const BASE_RATE: Symbol = symbol_short!("BASERATE");
const SLOPE1: Symbol = symbol_short!("SLOPE1");
const SLOPE2: Symbol = symbol_short!("SLOPE2");
const KINK: Symbol = symbol_short!("KINK");
const PRICE_MIN: Symbol = symbol_short!("PRC_MIN");
const PRICE_MAX: Symbol = symbol_short!("PRC_MAX");
const STALE_THR: Symbol = symbol_short!("STALE_THR");
const DEV_BPS: Symbol = symbol_short!("DEV_BPS");
const LAST_PRICE: Symbol = symbol_short!("LST_PRC");
const LAST_PRICE_TIME: Symbol = symbol_short!("LST_TIME");
const TWAP_PRICE: Symbol = symbol_short!("TWAP_PRC");
const TWAP_SUM: Symbol = symbol_short!("TWAP_SUM");
const TWAP_COUNT: Symbol = symbol_short!("TWAP_CNT");
const TWAP_WINDOW: Symbol = symbol_short!("TWAP_WIN");
const MIN_QUORUM: Symbol = symbol_short!("MINQRM"); // minimum oracle response quorum
const WL_COUNT: Symbol = symbol_short!("WLCOUNT");  // number of whitelisted liquidators

// ── Issue #700 storage keys ──────────────────────────────────────────────────
const MIN_LOAN: Symbol = symbol_short!("MINLOAN"); // minimum loan amount in stroops
const MAX_LOAN: Symbol = symbol_short!("MAXLOAN"); // maximum loan amount in stroops
const MAX_EXTENSIONS: Symbol = symbol_short!("MAXEXT");
const MIN_COLLATERAL: Symbol = symbol_short!("MIN_COLL");
const LOAN_COOLDOWN: Symbol = symbol_short!("LN_CD");

// ── TWAP ring-buffer storage keys ─────────────────────────────────────────────
const TWAP_BUF: Symbol = symbol_short!("TWAP_BUF");
const TWAP_LEN: Symbol = symbol_short!("TWAP_LEN");
const TWAP_CAP: Symbol = symbol_short!("TWAP_CAP");
const TWAP_MIN_OBS: Symbol = symbol_short!("TWAP_MO");

// ── Issue #1046 storage key ───────────────────────────────────────────────────
const LIQ_BONUS: Symbol = symbol_short!("LIQBONUS"); // liquidation bonus bps e.g. 500 = 5%
const BAD_DEBT: Symbol = symbol_short!("BAD_DEBT"); // cumulative written-off debt (#1641)

// ── Issue #669 storage keys ──────────────────────────────────────────────────
const PNDG_WASM: Symbol = symbol_short!("PNDGWASM");
const UPG_TIME: Symbol = symbol_short!("UPGTIME");
const ACTIVE_WASM: Symbol = symbol_short!("ACT_WASM");

// ── Constants ────────────────────────────────────────────────────────────────

/// Maximum allowed pause duration in seconds (~30 days).
pub const MAX_PAUSE_DURATION: u64 = 518_400;

/// Timelock enforced between a WASM upgrade proposal and its execution, in seconds (24 hours).
pub const UPGRADE_TIMELOCK_SECS: u64 = 86_400;

/// Maximum accepted oracle price (exclusive). Any price ≥ `MAX_PRICE` is
/// rejected as invalid.
pub const MAX_PRICE: i128 = 1_000_000_000_000_000_000i128; // 10^18

/// Default minimum loan amount: 10,000,000 stroops (1 XLM).
pub const DEFAULT_MIN_LOAN: i128 = 10_000_000;

/// Default maximum loan amount: 1,000,000,000,000 stroops (100,000 XLM).
pub const DEFAULT_MAX_LOAN: i128 = 1_000_000_000_000;

/// Default maximum number of extensions allowed for one loan.
pub const DEFAULT_MAX_EXTENSIONS: u32 = 3;

/// Default minimum collateral appraised value (1,000 stroops).
pub const DEFAULT_MIN_COLLATERAL: i128 = 1_000;

/// Default cooldown between loan requests for the same borrower, in ledgers.
pub const DEFAULT_LOAN_COOLDOWN: u32 = 0;

/// Default TWAP ring-buffer capacity (number of price observations stored).
pub const DEFAULT_TWAP_CAP: u32 = 60;

/// Default minimum number of observations required for TWAP enforcement (#488).
pub const DEFAULT_TWAP_MIN_OBS: u32 = 2;

/// Default TWAP averaging window, in **ledgers** (720 ledgers ≈ 1 hour at
/// ~5 s per ledger).  Used by `initialize`, `get_twap_window` and
/// `set_twap_window` so all three agree on the same default (#1624).
pub const DEFAULT_TWAP_WINDOW: u64 = 720;

// ── TTL management ───────────────────────────────────────────────────────────

/// Minimum remaining TTL (in ledgers) below which a persistent entry is extended.
pub const PERSISTENT_TTL_THRESHOLD: u32 = 100_000; // ~5.7 days
/// Target TTL (in ledgers) applied when extending a persistent entry.
pub const PERSISTENT_TTL_LEDGERS: u32 = 518_400;   // ~30 days

// ── Errors ───────────────────────────────────────────────────────────────────

/// Contract-level errors returned by all public functions.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Contract has not been initialised yet.
    NotInitialized = 1,
    /// `initialize` was called on an already-initialised contract.
    AlreadyInitialized = 2,
    /// Caller is not authorised to perform the operation.
    Unauthorized = 3,
    /// Requested loan amount exceeds the maximum allowed by the LTV ratio.
    InsufficientCollateral = 4,
    /// No loan record exists for the given loan ID.
    LoanNotFound = 5,
    /// No collateral record exists for the given collateral ID.
    CollateralNotFound = 6,
    /// Liquidation attempted on a loan whose health factor is ≥ 1 (safe).
    HealthFactorSafe = 7,
    /// A numeric argument is zero, negative, or would cause overflow.
    InvalidAmount = 8,
    /// Operation requires an active loan but the loan is already closed.
    LoanAlreadyClosed = 9,
    /// Fee rate exceeds the protocol maximum (500 bps / 5 %).
    InvalidFeeRate = 10,
    /// Repay amount in liquidation exceeds the close-factor cap.
    ExceedsCloseFactor = 11,
    /// Close factor must be between 1 and 10 000 bps.
    InvalidCloseFactor = 12,
    /// Contract is currently paused — new operations are blocked.
    ContractPaused = 13,
    /// Oracle is already in the trusted list.
    OracleAlreadyRegistered = 14,
    /// Trusted oracle list is full (max 5).
    OracleLimitReached = 15,
    /// Oracle address not found in the trusted list.
    OracleNotFound = 16,
    /// Not enough oracles have submitted prices to meet the quorum.
    InsufficientOracleQuorum = 17,
    /// Submitted price is out of the valid range.
    InvalidPrice = 18,
    /// `unpause` called while the contract is not paused.
    NotPaused = 19,
    /// Reentrancy guard: another call is already in progress.
    AlreadyInProgress = 20,
    /// Contract is already paused.
    AlreadyPaused = 21,
    /// Arithmetic overflow detected.
    ArithmeticOverflow = 22,
    /// Caller is not on the approved liquidator whitelist.
    LiquidatorNotWhitelisted = 23,
    /// `execute_upgrade` called with no pending upgrade proposal.
    NoUpgradePending = 24,
    /// `execute_upgrade` called before the 24-hour timelock has elapsed.
    TimelockNotElapsed = 25,
    /// `remove_oracle` would leave zero oracles while active loans exist.
    OracleRequired = 26,
    /// The loan health factor is below the safe extension threshold.
    ExtensionDenied = 29,
    /// The loan has reached the configured extension limit.
    ExtensionLimitReached = 30,
    /// The collateral appraised value is below the protocol minimum.
    CollateralValueTooLow = 27,
    /// Another loan request was made too recently (cooldown period active).
    CooldownActive = 28,
    /// Insufficient TWAP data points to compute a reliable average.
    InsufficientTwapData = 31,
    /// Requested amount exceeds per-collateral max LTV.
    ExceedsMaxLtv = 32,
    /// Collateral is locked to an active loan and cannot be transferred.
    CollateralLocked = 33,
    /// Risk parameters are inconsistent: LTV must be strictly below the
    /// liquidation threshold.
    InvalidRiskParams = 34,
    /// Loan is past its `due_ledger` deadline; extensions are not allowed.
    LoanPastDue = 35,
    /// Requested loan would exceed the protocol-level borrow cap for the animal type.
    BorrowCapExceeded = 36,
}

// ── Types ────────────────────────────────────────────────────────────────────

/// Lifecycle state of a loan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LoanStatus {
    /// Loan is open and outstanding balance is > 0.
    Active,
    /// Loan was fully repaid by the borrower.
    Repaid,
    /// Loan was closed via liquidation.
    Liquidated,
}

/// On-chain record for a single piece of livestock collateral.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CollateralRecord {
    /// Stellar address of the collateral owner.
    pub owner: Address,
    /// Animal type symbol (e.g. `cattle`, `goat`, `sheep`).
    pub animal_type: Symbol,
    /// Number of animals registered.
    pub count: u32,
    /// Oracle-appraised total value in the protocol token's base unit.
    pub appraised_value: i128,
    /// ID of the loan this collateral is locked to; `0` means unlocked.
    pub loan_id: u64,
    /// Rolling log of the last 3 appraised values (newest last).
    pub appraisal_history: Vec<i128>,
}

/// On-chain record for a loan.
#[contracttype]
#[derive(Clone, Debug)]
pub struct LoanRecord {
    /// Unique loan identifier.
    pub id: u64,
    /// Stellar address of the borrower.
    pub borrower: Address,
    /// IDs of all collateral records backing this loan.
    pub collateral_ids: Vec<u64>,
    /// Sum of appraised values of all collaterals at origination time.
    pub total_collateral_value: i128,
    /// Original disbursed principal (before fees).
    pub principal: i128,
    /// Remaining outstanding principal balance (excluding accrued interest).
    pub outstanding: i128,
    /// Interest accrued since the last repayment, in token base units.
    pub interest_accrued: i128,
    /// Ledger timestamp of the last interest-accrual update.
    pub last_interest_time: u64,
    /// Current lifecycle status.
    pub status: LoanStatus,
    /// Optional ledger timestamp by which the loan must be repaid in full.
    /// `None` means no deadline. When set and `env.ledger().timestamp()` exceeds
    /// this value, `health_factor` treats the loan as past-due and returns 0.
    pub due_ledger: Option<u64>,
    /// Rolling log of the last 5 computed health factor values (scaled by 1e7,
    /// newest appended last). Updated on every successful `health_factor` call.
    pub hf_history: Vec<i128>,
}

/// Protocol fee configuration.
#[contracttype]
#[derive(Clone, Debug)]
pub struct FeeConfig {
    /// Origination fee in basis points (e.g. 50 = 0.5 %).
    pub origination_fee_bps: u32,
    /// Interest fee in basis points applied to the interest portion of repayments.
    pub interest_fee_bps: u32,
}

/// Admin-readable summary of key contract state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractState {
    /// Current admin address.
    pub admin: Address,
    /// SAC token address used by the protocol.
    pub token: Address,
    /// Loan-to-value ratio in basis points.
    pub ltv_bps: u32,
    /// Liquidation threshold in basis points.
    pub liq_threshold_bps: u32,
    /// Current pause status after applying any pause expiry.
    pub is_paused: bool,
    /// Number of registered oracle addresses.
    pub oracle_count: u32,
    /// Number of loan records created.
    pub total_loans: u64,
    /// Number of collateral records created.
    pub total_collaterals: u64,
    /// Cumulative debt written off as bad debt by liquidations (#1641).
    pub bad_debt_total: i128,
}

/// Aggregated result of a multi-oracle price submission.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleReport {
    /// Median of the submitted prices.
    pub median: i128,
    /// Number of price responses included in the aggregation.
    pub responses: u32,
    /// Number of submitted prices that deviated > 50% from the median.
    pub flagged_count: u32,
}

/// Current TWAP state returned by [`StellarKraal::get_twap_data`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TWAPData {
    /// Most recent price submitted by the oracle.
    pub current_price: i128,
    /// Time-weighted average price over the current TWAP window.
    pub twap_price: i128,
    /// Ledger timestamp of the most recent price submission.
    pub last_update: u64,
}

/// Pause status with optional expiry returned by [`StellarKraal::is_paused_with_expiry`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PauseStatus {
    /// Whether the contract is currently paused.
    pub is_paused: bool,
    /// Ledger timestamp at which the pause expires, or `None` if not paused or paused indefinitely.
    pub expires_at: Option<u64>,
}

/// A single (price, timestamp) observation stored in the TWAP ring buffer (#1042).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TwapEntry {
    /// Oracle price in the protocol token's base unit.
    pub price: i128,
    /// Ledger timestamp of this observation.
    pub timestamp: u64,
}

/// A price observation with timestamp for TWAP enforcement (#488).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceObservation {
    /// Oracle price in the protocol token's base unit.
    pub price: i128,
    /// Ledger timestamp of this observation.
    pub timestamp: u64,
}

// ── Storage helpers ──────────────────────────────────────────────────────────

/// Persistent storage keys used by the contract.
#[contracttype]
pub enum DataKey {
    /// Full [`LoanRecord`] for the loan identified by the inner `u64` ID.
    Loan(u64),
    /// Full [`CollateralRecord`] for the collateral identified by the inner `u64` ID.
    Collateral(u64),
    /// Monotonically increasing counter used to assign unique loan IDs.
    LoanCounter,
    /// Monotonically increasing counter used to assign unique collateral IDs.
    CollateralCounter,
    /// Collateral IDs registered by an owner.
    OwnerCollateralIds(Address),
    /// Reentrancy guard flag stored in *temporary* storage.
    Guard,
    /// Liquidator whitelist entry keyed by address.
    WhitelistEntry(Address),
    /// Number of extensions already granted for a loan.
    ExtensionCount(u64),
    /// Per-animal-type maximum appraised value cap.
    AnimalCap(Symbol),
    /// Per-collateral-type maximum loan-to-value ratio in basis points (#1044).
    CollateralMaxLtv(Symbol),
    /// Most-recent price submitted by a specific oracle address (#1043).
    OraclePrice(Address),
    /// Pending WASM hash for a proposed contract upgrade (issue #669).
    PendingWasm,
    /// Ledger timestamp when an upgrade was proposed (issue #669).
    UpgradeTime,
    /// Last loan request ledger sequence for a borrower (used for cooldown).
    LastLoanRequest(Address),
    /// A single entry in the TWAP ring buffer, indexed by slot position.
    TwapSlot(u32),
    /// Protocol-level maximum outstanding debt per animal type (#1637).
    BorrowCap(Symbol),
    /// Current outstanding debt per animal type (#1637).
    OutstandingByType(Symbol),
    /// Cold protocol configuration grouped into a single persistent entry (#1626).
    ProtocolConfig,
}

/// Cold protocol configuration moved out of instance storage (#1626).
///
/// These parameters are only read on administrative paths (oracle
/// configuration, fee updates, pause management) and never on the hot paths
/// `request_loan`, `repay_loan` or `health_factor`, so they live in a single
/// persistent entry keyed by [`DataKey::ProtocolConfig`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolConfig {
    /// Origination fee in basis points.
    pub orig_fee_bps: u32,
    /// Interest fee in basis points.
    pub int_fee_bps: u32,
    /// Close factor in basis points.
    pub close_factor_bps: u32,
    /// Liquidation bonus in basis points.
    pub liq_bonus_bps: u32,
    /// Maximum number of extensions per loan.
    pub max_extensions: u32,
    /// Minimum collateral amount.
    pub min_collateral: i128,
    /// Oracle price deviation tolerance in basis points.
    pub dev_bps: u32,
    /// Oracle price staleness threshold in seconds.
    pub stale_thr: u64,
    /// Minimum oracle response quorum.
    pub min_quorum: u32,
    /// TWAP window in seconds.
    pub twap_window: u64,
    /// TWAP ring buffer capacity.
    pub twap_cap: u32,
    /// Minimum TWAP observations required.
    pub twap_min_obs: u32,
    /// Pause duration in seconds.
    pub pause_dur: u64,
}

// ── Contract ─────────────────────────────────────────────────────────────────

/// StellarKraal lending contract.
#[contract]
pub struct StellarKraal;


/// RAII guard to prevent reentrancy.
///
/// Sets a temporary storage flag on creation and removes it on drop.
pub struct ReentrancyGuard {
    env: Env,
}

impl ReentrancyGuard {
    /// Create a new guard, returning [`Error::AlreadyInProgress`] if already set.
    pub fn new(env: &Env) -> Result<Self, Error> {
        if env.storage().temporary().has(&DataKey::Guard) {
            return Err(Error::AlreadyInProgress);
        }
        env.storage().temporary().set(&DataKey::Guard, &());
        Ok(Self { env: env.clone() })
    }
}

impl Drop for ReentrancyGuard {
    fn drop(&mut self) {
        self.env.storage().temporary().remove(&DataKey::Guard);
    }
}

#[contractimpl]
impl StellarKraal {
    // ── initialize ────────────────────────────────────────────────────────
    /// Initialise the contract with protocol parameters.
    pub fn initialize(
        env: Env,
        admin: Address,
        oracle: Address,
        token: Address,
        treasury: Address,
        ltv_bps: u32,
        liquidation_threshold_bps: u32,
        min_quorum: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&ADMIN) {
            return Err(Error::AlreadyInitialized);
        }
        let zero = Address::from_string(&String::from_str(&env, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"));
        if admin == zero {
            return Err(Error::Unauthorized);
        }
        if ltv_bps == 0 || ltv_bps > 9000 {
            return Err(Error::InvalidAmount);
        }
        if liquidation_threshold_bps < ltv_bps {
            return Err(Error::InvalidAmount);
        }
        admin.require_auth();

        env.storage().instance().set(&ADMIN, &admin);
        env.storage().instance().set(&ORACLE, &oracle);
        env.storage().instance().set(&TOKEN, &token);
        env.storage().instance().set(&TREASURY, &treasury);
        env.storage().instance().set(&LTV, &ltv_bps);
        env.storage().instance().set(&LIQ_THR, &liquidation_threshold_bps);
        env.storage().instance().set(&MIN_QUORUM, &min_quorum);
        env.storage().instance().set(&ORIG_FEE, &50u32); // 0.5%
        env.storage().instance().set(&INT_FEE, &1000u32); // 10%
        env.storage().instance().set(&CLOSE_FACTOR, &5000u32); // 50%
        env.storage().instance().set(&BASE_RATE, &200u32);
        env.storage().instance().set(&SLOPE1, &500u32);
        env.storage().instance().set(&SLOPE2, &4500u32);
        env.storage().instance().set(&KINK, &8000u32);
        env.storage().instance().set(&TOTAL_BORROWED, &0i128);
        env.storage().instance().set(&TOTAL_LIQUIDITY, &0i128);
        env.storage().instance().set(&TWAP_WINDOW, &DEFAULT_TWAP_WINDOW);
        env.storage().instance().set(&LAST_PRICE, &0i128);
        env.storage().instance().set(&LAST_PRICE_TIME, &env.ledger().timestamp());
        env.storage().instance().set(&TWAP_PRICE, &0i128);
        env.storage().instance().set(&TWAP_SUM, &0i128);
        env.storage().instance().set(&TWAP_COUNT, &0u32);
        env.storage().instance().set(&PRICE_MIN, &0i128);
        env.storage().instance().set(&PRICE_MAX, &0i128);
        env.storage().instance().set(&STALE_THR, &3600u64);
        env.storage().instance().set(&DEV_BPS, &2000u32);
        // Issue #700: loan amount limits (configurable, defaulting to 1 XLM / 100 000 XLM)
        env.storage().instance().set(&MIN_LOAN, &DEFAULT_MIN_LOAN);
        env.storage().instance().set(&MAX_LOAN, &DEFAULT_MAX_LOAN);
        env.storage().instance().set(&MAX_EXTENSIONS, &DEFAULT_MAX_EXTENSIONS);
        // Issue #1039/#1041: min collateral + loan cooldown
        env.storage().instance().set(&MIN_COLLATERAL, &DEFAULT_MIN_COLLATERAL);
        env.storage().instance().set(&LOAN_COOLDOWN, &DEFAULT_LOAN_COOLDOWN);
        // Issue #1042: TWAP ring buffer
        env.storage().instance().set(&TWAP_BUF, &0u32); // head index
        env.storage().instance().set(&TWAP_LEN, &0u32); // current length
        env.storage().instance().set(&TWAP_CAP, &DEFAULT_TWAP_CAP);
        env.storage().instance().set(&TWAP_MIN_OBS, &DEFAULT_TWAP_MIN_OBS);
        Ok(())
    }

    // ── is_initialized ────────────────────────────────────────────────────
    /// Returns `true` if the contract has been initialized, `false` otherwise.
    ///
    /// This is a read-only view function that requires no authentication.
    /// Off-chain tools (deployment scripts, dashboards, tests) can call this
    /// before any other function to verify the contract is ready to accept
    /// transactions.
    ///
    /// # Examples
    ///
    /// Using `stellar-cli`:
    /// ```bash
    /// stellar contract invoke \
    ///   --id $CONTRACT_ID \
    ///   --rpc-url https://soroban-testnet.stellar.org \
    ///   --network-passphrase "Test SDF Network ; September 2015" \
    ///   -- is_initialized
    /// ```
    ///
    /// Returns `true` (Boolean) if initialized, `false` otherwise.
    pub fn is_initialized(env: Env) -> bool {
        env.storage().instance().has(&ADMIN)
    }

    // ── set_twap_window ───────────────────────────────────────────────────
    /// Update the TWAP window (in ledgers) used to smooth oracle prices.
    ///
    /// A larger window provides stronger protection against flash-loan
    /// price manipulation at the cost of slower response to genuine market
    /// moves.  The default is [`DEFAULT_TWAP_WINDOW`] (720 ledgers, ~1 hour).
    ///
    /// Passing `0` returns [`Error::InvalidAmount`].
    ///
    /// # Access control
    ///
    /// Only the current admin may call this function.
    pub fn set_twap_window(env: Env, admin: Address, window_ledgers: u64) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if window_ledgers == 0 {
            return Err(Error::InvalidAmount);
        }

        let old_window: u64 = env
            .storage()
            .instance()
            .get(&TWAP_WINDOW)
            .unwrap_or(DEFAULT_TWAP_WINDOW);
        env.storage().instance().set(&TWAP_WINDOW, &window_ledgers);

        env.events().publish(
            (symbol_short!("TWAP"), symbol_short!("winUpd")),
            (old_window, window_ledgers),
        );
        Ok(())
    }

    // ── get_twap_window ───────────────────────────────────────────────────
    /// Return the current TWAP window in ledgers.
    ///
    /// Falls back to [`DEFAULT_TWAP_WINDOW`] when unset.
    pub fn get_twap_window(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&TWAP_WINDOW)
            .unwrap_or(DEFAULT_TWAP_WINDOW)
    }

    // ── is_paused ─────────────────────────────────────────────────────────
    /// Returns `true` if the contract is currently paused.
    pub fn is_paused(env: Env) -> bool {
        Self::is_paused_raw(&env)
    }

    // ── is_paused_with_expiry ──────────────────────────────────────────────
    /// Returns the pause status along with optional expiry time.
    ///
    /// Read-only — no authentication required.
    pub fn is_paused_with_expiry(env: Env) -> PauseStatus {
        let paused: bool = env.storage().instance().get(&PAUSED).unwrap_or(false);
        if !paused {
            return PauseStatus {
                is_paused: false,
                expires_at: None,
            };
        }
        let expires_at: u64 = env.storage().instance().get(&PAUSE_EXP).unwrap_or(0);
        let now = env.ledger().timestamp();
        if now >= expires_at && expires_at != 0 {
            // Pause has expired
            PauseStatus {
                is_paused: false,
                expires_at: Some(expires_at),
            }
        } else if expires_at == 0 {
            // Indefinite pause (no expiry)
            PauseStatus {
                is_paused: true,
                expires_at: None,
            }
        } else {
            // Active pause with expiry
            PauseStatus {
                is_paused: true,
                expires_at: Some(expires_at),
            }
        }
    }

    // ── pause ─────────────────────────────────────────────────────────────
    /// Pause the contract, blocking new loans and liquidations.
    ///
    /// Emits `pause_activated` with:
    /// - `paused_by`           – the admin address that triggered the pause
    /// - `pause_expiry_ledger` – the ledger timestamp at which the pause expires
    pub fn pause(env: Env, admin: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if Self::is_paused_raw(&env) {
            return Err(Error::AlreadyPaused);
        }

        let duration: u64 = env.storage().instance().get(&PAUSE_DUR).unwrap_or(0);
        let (store_expiry, event_expiry) = if duration == 0 {
            // Indefinite pause: store 0 (sentinel for "no expiry"), publish u64::MAX in event.
            (0u64, u64::MAX)
        } else {
            let expires_at = env.ledger().timestamp().checked_add(duration).ok_or(Error::ArithmeticOverflow)?;
            (expires_at, expires_at)
        };
        env.storage().instance().set(&PAUSED, &true);
        env.storage().instance().set(&PAUSE_EXP, &store_expiry);

        env.events().publish(
            (symbol_short!("Pause"), symbol_short!("activated")),
            (admin.clone(), event_expiry),
        );
        env.events().publish(
            (Symbol::new(&env, "ContractPaused"),),
            (admin, event_expiry),
        );
        Ok(())
    }

    // ── unpause ───────────────────────────────────────────────────────────
    /// Unpause the contract.
    ///
    /// Emits `pause_lifted` with:
    /// - `lifted_by`   – the admin address that triggered the unpause
    /// - `was_manual`  – `true` (manual unpause always sets this to true)
    pub fn unpause(env: Env, admin: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if !Self::is_paused_raw(&env) {
            return Err(Error::NotPaused);
        }

        env.storage().instance().set(&PAUSED, &false);
        env.storage().instance().set(&PAUSE_EXP, &0u64);
        env.events().publish(
            (symbol_short!("Pause"), symbol_short!("lifted")),
            (admin.clone(), true),
        );
        env.events().publish((Symbol::new(&env, "ContractUnpaused"),), admin);
        Ok(())
    }

    // ── set_pause_duration ────────────────────────────────────────────────
    /// Set the default duration (in seconds) applied when the contract is paused.
    ///
    /// Capped at [`MAX_PAUSE_DURATION`] (~30 days). Passing a value strictly
    /// greater than `MAX_PAUSE_DURATION` returns [`Error::InvalidAmount`].
    pub fn set_pause_duration(env: Env, admin: Address, duration: u64) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if duration > MAX_PAUSE_DURATION {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&PAUSE_DUR, &duration);
        Ok(())
    }

    // ── update_oracle ─────────────────────────────────────────────────────
    /// Update the oracle address and optionally the minimum quorum.
    pub fn update_oracle(env: Env, admin: Address, new_oracle: Address, new_min_quorum: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        env.storage().instance().set(&ORACLE, &new_oracle);
        if new_min_quorum > 0 {
            env.storage().instance().set(&MIN_QUORUM, &new_min_quorum);
        }
        env.events().publish((symbol_short!("Admin"), symbol_short!("OracleUpd")), new_oracle);
        Ok(())
    }

    // ── set_animal_cap ───────────────────────────────────────────────────
    /// Set the maximum appraised value accepted for an animal type.
    pub fn set_animal_cap(
        env: Env,
        admin: Address,
        animal_type: Symbol,
        max_value: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if max_value <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage()
            .persistent()
            .set(&DataKey::AnimalCap(animal_type.clone()), &max_value);
        env.events()
            .publish((symbol_short!("Admin"), symbol_short!("AnimalCap")), (animal_type, max_value));
        Ok(())
    }

    // ── set_borrow_cap ────────────────────────────────────────────────────
    /// Set the protocol-level maximum outstanding debt for an animal type.
    pub fn set_borrow_cap(
        env: Env,
        admin: Address,
        animal_type: Symbol,
        cap: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if cap <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage()
            .persistent()
            .set(&DataKey::BorrowCap(animal_type.clone()), &cap);
        env.events()
            .publish((symbol_short!("Admin"), symbol_short!("BorrowCap")), (animal_type, cap));
        Ok(())
    }

    // ── get_borrow_cap ────────────────────────────────────────────────────
    /// Return the configured borrow cap for an animal type, or `0` if unset.
    pub fn get_borrow_cap(env: Env, animal_type: Symbol) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;
        Ok(env
            .storage()
            .persistent()
            .get::<_, i128>(&DataKey::BorrowCap(animal_type))
            .unwrap_or(0))
    }

    // ── get_outstanding_by_type ───────────────────────────────────────────
    /// Return the current outstanding debt tracked for an animal type.
    pub fn get_outstanding_by_type(env: Env, animal_type: Symbol) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;
        Ok(env
            .storage()
            .persistent()
            .get::<_, i128>(&DataKey::OutstandingByType(animal_type))
            .unwrap_or(0))
    }

    pub fn set_min_collateral_value(
        env: Env,
        admin: Address,
        min_value: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if min_value <= 0 {
            return Err(Error::InvalidAmount);
        }
        let old_value: i128 = env
            .storage()
            .instance()
            .get(&MIN_COLLATERAL)
            .unwrap_or(DEFAULT_MIN_COLLATERAL);
        env.storage().instance().set(&MIN_COLLATERAL, &min_value);
        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("MinColl")),
            (old_value, min_value),
        );
        Ok(())
    }

    pub fn get_min_collateral_value(env: Env) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&MIN_COLLATERAL).unwrap_or(DEFAULT_MIN_COLLATERAL))
    }

    // ── get_liquidation_threshold ─────────────────────────────────────────
    /// Return the current liquidation threshold in basis points.
    ///
    /// Read-only — no authentication required.
    pub fn get_liquidation_threshold(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Self::get_required(&env, &LIQ_THR)
    }

    // ── set_liquidation_threshold ─────────────────────────────────────────
    /// Update the liquidation threshold in basis points.
    ///
    /// Emits a `liquidation_threshold_updated` event containing both the old
    /// and the new threshold values so off-chain systems can detect the change.
    pub fn set_liquidation_threshold(env: Env, admin: Address, threshold_bps: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if threshold_bps == 0 || threshold_bps > 10_000 {
            return Err(Error::InvalidAmount);
        }
        let current_ltv: u32 = env.storage().instance().get(&LTV).unwrap_or(0);
        if current_ltv >= threshold_bps {
            return Err(Error::InvalidRiskParams);
        }
        let old_threshold: u32 = env.storage().instance().get(&LIQ_THR).unwrap_or(0);
        env.storage().instance().set(&LIQ_THR, &threshold_bps);
        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("LiqThrUpd")),
            (old_threshold, threshold_bps),
        );
        Ok(())
    }

    // ── propose_new_admin ─────────────────────────────────────────────────
    /// Propose a new admin address (Step 1 of transfer).
    pub fn propose_new_admin(env: Env, admin: Address, new_admin: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        env.storage().instance().set(&PENDING_ADMIN, &new_admin);
        env.events().publish((symbol_short!("Admin"), symbol_short!("PropNewAd")), new_admin);
        Ok(())
    }

    // ── accept_admin_role ─────────────────────────────────────────────────
    /// Accept the admin role (Step 2 of transfer).
    pub fn accept_admin_role(env: Env, new_admin: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        let pending: Address = env.storage().instance().get(&PENDING_ADMIN).ok_or(Error::Unauthorized)?;
        if new_admin != pending {
            return Err(Error::Unauthorized);
        }
        new_admin.require_auth();
        env.storage().instance().set(&ADMIN, &new_admin);
        env.storage().instance().remove(&PENDING_ADMIN);
        env.events().publish((symbol_short!("Admin"), symbol_short!("AdminUpd")), new_admin);
        Ok(())
    }

    // ── register_livestock ────────────────────────────────────────────────
    /// Register livestock as on-chain collateral.
    pub fn register_livestock(
        env: Env,
        owner: Address,
        animal_type: Symbol,
        count: u32,
        appraised_value: i128,
    ) -> Result<u64, Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        if appraised_value <= 0 || count == 0 {
            return Err(Error::InvalidAmount);
        }
        let min_value: i128 = env
            .storage()
            .instance()
            .get(&MIN_COLLATERAL)
            .unwrap_or(DEFAULT_MIN_COLLATERAL);
        if appraised_value < min_value {
            return Err(Error::CollateralValueTooLow);
        }
        if let Some(max_value) = env
            .storage()
            .persistent()
            .get::<_, i128>(&DataKey::AnimalCap(animal_type.clone()))
        {
            if appraised_value > max_value {
                return Err(Error::InvalidAmount);
            }
        }
        owner.require_auth();

        let id = Self::next_id(&env, DataKey::CollateralCounter)?;
        let mut history = Vec::new(&env);
        history.push_back(appraised_value);
        let record = CollateralRecord {
            owner: owner.clone(),
            animal_type: animal_type.clone(),
            count,
            appraised_value,
            loan_id: 0,
            appraisal_history: history,
        };
        env.storage().persistent().set(&DataKey::Collateral(id), &record);
        let owner_key = DataKey::OwnerCollateralIds(owner.clone());
        let mut ids: Vec<u64> = env.storage().persistent().get(&owner_key).unwrap_or(Vec::new(&env));
        ids.push_back(id);
        env.storage().persistent().set(&owner_key, &ids);
        env.storage().persistent().extend_ttl(&owner_key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);
        env.storage().persistent().extend_ttl(&DataKey::Collateral(id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        env.events().publish(
            (symbol_short!("livestock"), Symbol::new(&env, "registered")),
            (id, owner, animal_type, count, appraised_value),
        );

        Ok(id)
    }

    // ── reappraise_collateral ──────────────────────────────────────────────
    /// Update the appraised value of an existing collateral record.
    ///
    /// # Authorization
    /// Callable by either the collateral owner or an approved oracle.
    ///
    /// # Arguments
    /// * `id` - The collateral record ID to reappraise
    /// * `new_value` - The new appraised value (must be > 0)
    ///
    /// # Events
    /// Emits a "collateral_reappraised" event with the collateral ID and new value.
    pub fn reappraise_collateral(
        env: Env,
        caller: Address,
        id: u64,
        new_value: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        caller.require_auth();

        if new_value <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut collateral: CollateralRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Collateral(id))
            .ok_or(Error::CollateralNotFound)?;

        let oracles = Self::get_oracles(env.clone());
        let is_oracle = oracles.contains(&caller);
        let is_owner = collateral.owner == caller;

        if !is_owner && !is_oracle {
            return Err(Error::Unauthorized);
        }

        let old_value = collateral.appraised_value;
        collateral.appraised_value = new_value;

        if collateral.appraisal_history.len() >= 3 {
            collateral.appraisal_history.remove(0);
        }
        collateral.appraisal_history.push_back(new_value);

        env.storage()
            .persistent()
            .set(&DataKey::Collateral(id), &collateral);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Collateral(id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        env.events().publish(
            (symbol_short!("livestock"), Symbol::new(&env, "reappraised")),
            (id, old_value, new_value),
        );

        Ok(())
    }

    // ── transfer_collateral ───────────────────────────────────────────────
    /// Transfer an unlocked collateral record to a new owner.
    ///
    /// # Authorization
    /// Only the current owner may initiate the transfer, and the new owner
    /// must authorise receipt of the collateral.
    ///
    /// # Errors
    /// * [`Error::CollateralNotFound`] – no record exists for `collateral_id`.
    /// * [`Error::Unauthorized`] – `caller` is not the current owner.
    /// * [`Error::CollateralLocked`] – the collateral is locked to a loan.
    ///
    /// # Events
    /// Emits a `collateral/transferred` event with the collateral ID, the
    /// previous owner and the new owner.
    pub fn transfer_collateral(
        env: Env,
        caller: Address,
        collateral_id: u64,
        new_owner: Address,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        caller.require_auth();

        let mut collateral: CollateralRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Collateral(collateral_id))
            .ok_or(Error::CollateralNotFound)?;

        if collateral.owner != caller {
            return Err(Error::Unauthorized);
        }
        if collateral.loan_id != 0 {
            return Err(Error::CollateralLocked);
        }

        new_owner.require_auth();

        let previous_owner = collateral.owner.clone();
        collateral.owner = new_owner.clone();
        env.storage()
            .persistent()
            .set(&DataKey::Collateral(collateral_id), &collateral);
        env.storage().persistent().extend_ttl(
            &DataKey::Collateral(collateral_id),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        env.events().publish(
            (Symbol::new(&env, "collateral"), Symbol::new(&env, "transferred")),
            (collateral_id, previous_owner, new_owner),
        );

        Ok(())
    }

    // ── request_loan ──────────────────────────────────────────────────────
    /// Request a new loan against one or more collateral records.
    ///
    /// `loan_duration_ledgers` is an optional deadline expressed as a number of
    /// seconds from the current ledger timestamp. When provided the stored
    /// `due_ledger` is set to `now + loan_duration_ledgers`. Pass `None` for
    /// open-ended loans with no repayment deadline.
    pub fn request_loan(
        env: Env,
        borrower: Address,
        collateral_ids: Vec<u64>,
        amount: i128,
        loan_duration_ledgers: Option<u64>,
    ) -> Result<u64, Error> {
        let _guard = ReentrancyGuard::new(&env)?;
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        // Issue #700: enforce configurable min/max loan bounds
        let min_loan_limit: i128 = env.storage().instance().get(&MIN_LOAN).unwrap_or(DEFAULT_MIN_LOAN);
        let max_loan_limit: i128 = env.storage().instance().get(&MAX_LOAN).unwrap_or(DEFAULT_MAX_LOAN);
        if amount < min_loan_limit {
            return Err(Error::InvalidAmount);
        }
        if amount > max_loan_limit {
            return Err(Error::InvalidAmount);
        }
        if collateral_ids.is_empty() {
            return Err(Error::CollateralNotFound);
        }
        borrower.require_auth();

        let now_sequence = env.ledger().sequence();
        let cooldown: u32 = env.storage().instance().get(&LOAN_COOLDOWN).unwrap_or(DEFAULT_LOAN_COOLDOWN);
        if let Some(last_sequence) = env
            .storage()
            .persistent()
            .get::<_, u32>(&DataKey::LastLoanRequest(borrower.clone()))
        {
            if now_sequence.saturating_sub(last_sequence) < cooldown {
                return Err(Error::CooldownActive);
            }
        }

        let mut total_collateral_value: i128 = 0;
        let mut animal_types: Vec<Symbol> = Vec::new(&env);
        for col_id in collateral_ids.iter() {
            let collateral: CollateralRecord = env
                .storage()
                .persistent()
                .get(&DataKey::Collateral(col_id))
                .ok_or(Error::CollateralNotFound)?;
            if collateral.owner != borrower {
                return Err(Error::Unauthorized);
            }
            total_collateral_value = total_collateral_value
                .checked_add(collateral.appraised_value)
                .ok_or(Error::InvalidAmount)?;
            if !animal_types.contains(&collateral.animal_type) {
                animal_types.push_back(collateral.animal_type.clone());
            }

            // ── Per-collateral-type max LTV check (#1044) ───────────────
            // If a max LTV is configured for this animal type, ensure the
            // requested amount does not exceed it against this collateral alone.
            if let Some(max_ltv_bps) = env
                .storage()
                .persistent()
                .get::<_, u32>(&DataKey::CollateralMaxLtv(collateral.animal_type.clone()))
            {
                let col_max = collateral
                    .appraised_value
                    .checked_mul(max_ltv_bps as i128)
                    .ok_or(Error::InvalidAmount)?
                    / 10_000;
                if amount > col_max {
                    return Err(Error::ExceedsMaxLtv);
                }
            }
        }

        // ── TWAP price enforcement (#488) ───────────────────────────
        // Prevent single-block oracle manipulation from artificially inflating borrow capacity.
        // If the spot price has spiked above TWAP and sufficient observations exist,
        // scale down the effective collateral value by twap_price / last_price.
        let last_price: i128 = env.storage().instance().get(&LAST_PRICE).unwrap_or(0);
        let twap_price: i128 = env.storage().instance().get(&TWAP_PRICE).unwrap_or(0);
        let twap_len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);
        let min_obs: u32 = env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS);

        let effective_collateral_value = if twap_price > 0 && last_price > twap_price && twap_len >= min_obs {
            total_collateral_value
                .checked_mul(twap_price)
                .ok_or(Error::ArithmeticOverflow)?
                / last_price
        } else {
            total_collateral_value
        };

        let ltv: u32 = Self::get_required(&env, &LTV)?;
        let max_loan = compute_ltv(effective_collateral_value, ltv).ok_or(Error::InvalidAmount)?;

        if amount > max_loan {
            return Err(Error::InsufficientCollateral);
        }

        let orig_fee_bps: u32 = Self::get_required(&env, &ORIG_FEE)?;
        // ── Protocol-level borrow cap per animal type (#1637) ───────────
        for animal_type in animal_types.iter() {
            if let Some(cap) = env
                .storage()
                .persistent()
                .get::<_, i128>(&DataKey::BorrowCap(animal_type.clone()))
            {
                let outstanding: i128 = env
                    .storage()
                    .persistent()
                    .get(&DataKey::OutstandingByType(animal_type.clone()))
                    .unwrap_or(0);
                let projected = outstanding
                    .checked_add(amount)
                    .ok_or(Error::ArithmeticOverflow)?;
                if projected > cap {
                    return Err(Error::BorrowCapExceeded);
                }
            }
        }

        let fee = amount.checked_mul(orig_fee_bps as i128).ok_or(Error::InvalidAmount)? / 10_000;
        let disbursement = amount.checked_sub(fee).ok_or(Error::InvalidAmount)?;

        let loan_id = Self::next_id(&env, DataKey::LoanCounter)?;
        let due_ledger = loan_duration_ledgers.map(|dur| {
            env.ledger().timestamp().saturating_add(dur)
        });
        let loan = LoanRecord {
            id: loan_id,
            borrower: borrower.clone(),
            collateral_ids: collateral_ids.clone(),
            total_collateral_value: effective_collateral_value,
            principal: amount,
            outstanding: amount,
            interest_accrued: 0,
            last_interest_time: env.ledger().timestamp(),
            status: LoanStatus::Active,
            due_ledger,
            hf_history: Vec::new(&env),
        };
        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(&DataKey::Loan(loan_id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        // Track outstanding debt per animal type (#1637).
        for animal_type in animal_types.iter() {
            let outstanding: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::OutstandingByType(animal_type.clone()))
                .unwrap_or(0);
            let updated = outstanding
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            env.storage()
                .persistent()
                .set(&DataKey::OutstandingByType(animal_type.clone()), &updated);
            env.storage().persistent().extend_ttl(
                &DataKey::OutstandingByType(animal_type.clone()),
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_LEDGERS,
            );
        }

        for col_id in collateral_ids.iter() {
            let mut col: CollateralRecord = env
                .storage()
                .persistent()
                .get(&DataKey::Collateral(col_id))
                .ok_or(Error::CollateralNotFound)?;
            col.loan_id = loan_id;
            env.storage().persistent().set(&DataKey::Collateral(col_id), &col);
            env.storage().persistent().extend_ttl(&DataKey::Collateral(col_id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);
        }

        let token_addr: Address = Self::get_required(&env, &TOKEN)?;
        let token_client = token::Client::new(&env, &token_addr);

        if fee > 0 {
            let treasury: Address = Self::get_required(&env, &TREASURY)?;
            token_client.transfer(&env.current_contract_address(), &treasury, &fee);
            env.events().publish((symbol_short!("FeeCol"), loan_id), (symbol_short!("originate"), fee));
        }

        token_client.transfer(&env.current_contract_address(), &borrower, &disbursement);

        env.storage()
            .persistent()
            .set(&DataKey::LastLoanRequest(borrower.clone()), &now_sequence);
        env.storage().persistent().extend_ttl(
            &DataKey::LastLoanRequest(borrower.clone()),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        env.events().publish(
            (symbol_short!("loan"), Symbol::new(&env, "requested")),
            (loan_id, borrower.clone(), amount, disbursement, total_collateral_value),
        );
        Self::publish_loan_transition(
            &env,
            loan_id,
            &borrower,
            Symbol::new(&env, "pending"),
            Symbol::new(&env, "active"),
        );

        Ok(loan_id)
    }

    // ── repay_loan ────────────────────────────────────────────────────────
    /// Repay part or all of an active loan.
    ///
    /// Repayment is intentionally **not** blocked when the contract is paused.
    pub fn repay_loan(env: Env, borrower: Address, loan_id: u64, amount: i128) -> Result<(), Error> {
        let _guard = ReentrancyGuard::new(&env)?;
        Self::assert_initialized(&env)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        borrower.require_auth();

        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;

        if loan.borrower != borrower {
            return Err(Error::Unauthorized);
        }
        let previous_status = loan.status.clone();
        if loan.status != LoanStatus::Active {
            return Err(Error::LoanAlreadyClosed);
        }

        // ── On-chain interest accrual ──────────────────────────────────
        let int_fee_bps: u32 = env.storage().instance().get(&INT_FEE).unwrap();
        let now = env.ledger().timestamp();
        let elapsed = now.saturating_sub(loan.last_interest_time);
        if elapsed > 0 && loan.outstanding > 0 {
            let accrued = loan.outstanding
                .checked_mul(int_fee_bps as i128)
                .unwrap_or(i128::MAX)
                .checked_mul(elapsed as i128)
                .unwrap_or(i128::MAX)
                / (10_000i128 * 31_536_000i128);
            loan.interest_accrued = loan.interest_accrued.saturating_add(accrued);
        }
        loan.last_interest_time = now;

        let effective_outstanding = loan.outstanding
            .checked_add(loan.interest_accrued)
            .ok_or(Error::InvalidAmount)?;
        let repay_amount = amount.min(effective_outstanding);

        // Reduce interest_accrued first, then principal outstanding
        let interest_paid = loan.interest_accrued.min(repay_amount);
        loan.interest_accrued = loan.interest_accrued
            .checked_sub(interest_paid)
            .ok_or(Error::InvalidAmount)?;
        let principal_paid = repay_amount
            .checked_sub(interest_paid)
            .ok_or(Error::InvalidAmount)?;
        loan.outstanding = loan.outstanding
            .checked_sub(principal_paid)
            .ok_or(Error::InvalidAmount)?;

        let interest_fee = interest_paid
            .checked_mul(int_fee_bps as i128)
            .ok_or(Error::InvalidAmount)?
            / 10_000;

        let token_addr: Address = Self::get_required(&env, &TOKEN)?;
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&borrower, &env.current_contract_address(), &repay_amount);

        if interest_fee > 0 {
            let treasury: Address = Self::get_required(&env, &TREASURY)?;
            token_client.transfer(&env.current_contract_address(), &treasury, &interest_fee);
            env.events().publish((symbol_short!("FeeCol"), loan_id), (symbol_short!("interest"), interest_fee));
        }

        if loan.outstanding == 0 && loan.interest_accrued == 0 {
            loan.status = LoanStatus::Repaid;
        }

        // Reduce tracked outstanding debt per animal type (#1637).
        if principal_paid > 0 {
            Self::reduce_outstanding_by_type(&env, &loan, principal_paid)?;
        }

        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(&DataKey::Loan(loan_id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        // Emit LoanPartiallyRepaid when principal is reduced but not fully cleared (#1041).
        if loan.outstanding > 0 {
            env.events().publish(
                (Symbol::new(&env, "LoanPartiallyRepaid"),),
                (loan_id, borrower.clone(), principal_paid, loan.outstanding),
            );
        }

        env.events().publish(
            (Symbol::new(&env, "loan_repaid"), borrower.clone()),
            (loan_id, principal_paid, interest_paid, loan.outstanding),
        );
        Self::publish_loan_transition(
            &env,
            loan_id,
            &borrower,
            Self::status_symbol(&env, &previous_status),
            Self::status_symbol(&env, &loan.status),
        );

        Ok(())
    }

    pub fn set_max_extensions(env: Env, admin: Address, max_extensions: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        env.storage().instance().set(&MAX_EXTENSIONS, &max_extensions);
        Ok(())
    }

    pub fn get_max_extensions(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&MAX_EXTENSIONS).unwrap_or(DEFAULT_MAX_EXTENSIONS))
    }

    pub fn request_extension(
        env: Env,
        borrower: Address,
        loan_id: u64,
        extra_ledgers: u64,
    ) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        if extra_ledgers == 0 {
            return Err(Error::InvalidAmount);
        }
        borrower.require_auth();

        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;
        if loan.borrower != borrower {
            return Err(Error::Unauthorized);
        }
        if loan.status != LoanStatus::Active {
            return Err(Error::LoanAlreadyClosed);
        }

        let extension_count: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::ExtensionCount(loan_id))
            .unwrap_or(0);
        let max_extensions: u32 = env
            .storage()
            .instance()
            .get(&MAX_EXTENSIONS)
            .unwrap_or(DEFAULT_MAX_EXTENSIONS);
        if extension_count >= max_extensions {
            return Err(Error::ExtensionLimitReached);
        }

        // Past-due loans are immediately liquidatable and cannot be extended.
        if let Some(due) = loan.due_ledger {
            if env.ledger().timestamp() > due {
                return Err(Error::LoanPastDue);
            }
        }

        let liquidation_threshold: u32 = env.storage().instance().get(&LIQ_THR).unwrap();
        let health_factor = Self::compute_health_factor_with_thr(&loan, liquidation_threshold)?;
        if health_factor < 10_000 {
            return Err(Error::ExtensionDenied);
        }

        let current_deadline = loan.due_ledger.unwrap_or_else(|| env.ledger().timestamp());
        let new_deadline = current_deadline
            .checked_add(extra_ledgers)
            .ok_or(Error::ArithmeticOverflow)?;
        let new_count = extension_count + 1;
        loan.due_ledger = Some(new_deadline);
        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().set(&DataKey::ExtensionCount(loan_id), &new_count);
        env.storage().persistent().extend_ttl(
            &DataKey::ExtensionCount(loan_id),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );
        env.events().publish(
            (Symbol::new(&env, "LoanExtended"),),
            (loan_id, borrower, new_deadline, new_count),
        );
        Ok(new_count)
    }

    // ── liquidate ─────────────────────────────────────────────────────────
    /// Liquidate an undercollateralised loan position.
    pub fn liquidate(env: Env, liquidator: Address, loan_id: u64, repay_amount: i128) -> Result<(), Error> {
        let _guard = ReentrancyGuard::new(&env)?;
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        if repay_amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        liquidator.require_auth();

        let wl_count: u32 = env.storage().instance().get(&WL_COUNT).unwrap_or(0);
        if wl_count > 0 && !env.storage().persistent().has(&DataKey::WhitelistEntry(liquidator.clone())) {
            return Err(Error::LiquidatorNotWhitelisted);
        }

        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;

        if loan.status != LoanStatus::Active {
            return Err(Error::LoanAlreadyClosed);
        }
        let previous_status = loan.status.clone();

        let liq_thr: u32 = env.storage().instance().get(&LIQ_THR).unwrap();
        let close_factor: u32 = env.storage().instance().get(&CLOSE_FACTOR).unwrap();

        let last_price: i128 = env.storage().instance().get(&LAST_PRICE).unwrap_or(0);
        let twap_price: i128 = env.storage().instance().get(&TWAP_PRICE).unwrap_or(0);
        let twap_len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);
        let min_obs: u32 = env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS);

        let mut eval_loan = loan.clone();
        if twap_price > 0 && last_price > twap_price && twap_len >= min_obs {
            eval_loan.total_collateral_value = loan
                .total_collateral_value
                .checked_mul(twap_price)
                .ok_or(Error::ArithmeticOverflow)?
                / last_price;
        }

        let hf = Self::compute_health_factor_with_thr(&eval_loan, liq_thr)?;
        if hf >= 10_000 {
            return Err(Error::HealthFactorSafe);
        }

        let max_repay = loan.outstanding
            .checked_mul(close_factor as i128)
            .ok_or(Error::InvalidAmount)?
            / 10_000;
        if repay_amount > max_repay {
            return Err(Error::ExceedsCloseFactor);
        }

        let token_addr: Address = env.storage().instance().get(&TOKEN).unwrap();
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&liquidator, &env.current_contract_address(), &repay_amount);

        let outstanding_before = loan.outstanding;
        loan.outstanding = loan.outstanding.checked_sub(repay_amount).ok_or(Error::InvalidAmount)?;

        // ── Bad debt (#1641) ───────────────────────────────────────────
        // When the collateral (valued exactly as for the health check above)
        // is worth less than the debt, the shortfall can never be recovered
        // from it. Write that shortfall off the loan and record it in the
        // BAD_DEBT accumulator instead of leaving it as unbacked debt.
        let shortfall = outstanding_before
            .checked_sub(eval_loan.total_collateral_value)
            .ok_or(Error::ArithmeticOverflow)?
            .max(0);
        let bad_debt = shortfall.min(loan.outstanding);
        let mut bad_debt_total: i128 = env.storage().instance().get(&BAD_DEBT).unwrap_or(0);
        if bad_debt > 0 {
            loan.outstanding -= bad_debt;
            bad_debt_total = bad_debt_total
                .checked_add(bad_debt)
                .ok_or(Error::ArithmeticOverflow)?;
            env.storage().instance().set(&BAD_DEBT, &bad_debt_total);
        }

        if loan.outstanding == 0 {
            loan.status = LoanStatus::Liquidated;
        }

        // ── Liquidation bonus (#1046) ──────────────────────────────────
        // Collateral seized = repay_amount × (10_000 + bonus_bps) / 10_000,
        // scaled by the ratio of total collateral to outstanding debt.
        // This gives the liquidator a premium above the debt they repaid,
        // incentivising timely liquidations.
        let bonus_bps: u32 = env.storage().instance().get(&LIQ_BONUS).unwrap_or(0);
        let collateral_seized = if outstanding_before > 0 {
            let base_seized = repay_amount
                .checked_mul(loan.total_collateral_value)
                .unwrap_or(0)
                / outstanding_before;
            // Apply bonus: base_seized × (10_000 + bonus_bps) / 10_000
            base_seized
                .checked_mul(10_000i128 + bonus_bps as i128)
                .unwrap_or(base_seized)
                / 10_000
        } else {
            0
        };

        // Reduce tracked outstanding debt per animal type (#1637), including
        // any amount written off as bad debt.
        Self::reduce_outstanding_by_type(&env, &loan, repay_amount + bad_debt)?;

        let borrower = loan.borrower.clone();
        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(&DataKey::Loan(loan_id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        env.events().publish(
            (symbol_short!("loan"), Symbol::new(&env, "liquidated")),
            (loan_id, liquidator.clone(), repay_amount, loan.outstanding, loan.status.clone()),
        );
        Self::publish_loan_transition(
            &env,
            loan_id,
            &borrower,
            Self::status_symbol(&env, &previous_status),
            Self::status_symbol(&env, &loan.status),
        );

        env.events().publish(
            (symbol_short!("loan"), symbol_short!("liqbonus")),
            (loan_id, collateral_seized, bonus_bps),
        );

        if bad_debt > 0 {
            env.events().publish(
                (symbol_short!("loan"), symbol_short!("baddebt")),
                (loan_id, borrower.clone(), bad_debt, bad_debt_total),
            );
        }

        let _ = borrower;

        Ok(())
    }

    // ── get_bad_debt ──────────────────────────────────────────────────────
    /// Cumulative debt written off as bad debt by liquidations of loans whose
    /// collateral was worth less than the outstanding balance (#1641).
    pub fn get_bad_debt(env: Env) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&BAD_DEBT).unwrap_or(0))
    }

    // ── set_close_factor ──────────────────────────────────────────────────
    /// Update the close factor used to cap liquidation repayments.
    pub fn set_close_factor(env: Env, admin: Address, close_factor_bps: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if close_factor_bps == 0 || close_factor_bps > 10_000 {
            return Err(Error::InvalidCloseFactor);
        }
        env.storage().instance().set(&CLOSE_FACTOR, &close_factor_bps);
        Ok(())
    }

    // ── get_close_factor ──────────────────────────────────────────────────
    /// Returns the current close factor in basis points.
    pub fn get_close_factor(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&CLOSE_FACTOR).unwrap())
    }

    // ── add_liquidator ────────────────────────────────────────────────────
    /// Add an address to the approved liquidator whitelist.
    pub fn add_liquidator(env: Env, admin: Address, liquidator: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if env.storage().persistent().has(&DataKey::WhitelistEntry(liquidator.clone())) {
            return Ok(());
        }

        env.storage().persistent().set(&DataKey::WhitelistEntry(liquidator.clone()), &());

        let count: u32 = env.storage().instance().get(&WL_COUNT).unwrap_or(0);
        env.storage().instance().set(&WL_COUNT, &(count + 1));

        env.events().publish(
            (symbol_short!("whitelist"), symbol_short!("added")),
            liquidator,
        );
        Ok(())
    }

    // ── remove_liquidator ─────────────────────────────────────────────────
    /// Remove an address from the approved liquidator whitelist.
    pub fn remove_liquidator(env: Env, admin: Address, liquidator: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if !env.storage().persistent().has(&DataKey::WhitelistEntry(liquidator.clone())) {
            return Ok(());
        }

        env.storage().persistent().remove(&DataKey::WhitelistEntry(liquidator.clone()));

        let count: u32 = env.storage().instance().get(&WL_COUNT).unwrap_or(0);
        env.storage().instance().set(&WL_COUNT, &count.saturating_sub(1));

        env.events().publish(
            (symbol_short!("whitelist"), symbol_short!("removed")),
            liquidator,
        );
        Ok(())
    }

    // ── is_whitelisted ────────────────────────────────────────────────────
    /// Returns `true` if the given address is on the approved liquidator whitelist,
    /// or if the whitelist is empty (open liquidation mode).
    pub fn is_whitelisted(env: Env, liquidator: Address) -> bool {
        let wl_count: u32 = env.storage().instance().get(&WL_COUNT).unwrap_or(0);
        if wl_count == 0 {
            return true;
        }
        env.storage().persistent().has(&DataKey::WhitelistEntry(liquidator))
    }

    // ── health_factor ─────────────────────────────────────────────────────
    /// Compute the health factor for a loan (scaled by 10 000). Rejects with
    /// [`Error::InvalidPrice`] if the oracle price is older than `STALE_THR`.
    ///
    /// Past-due loans (where `due_ledger` is `Some(t)` and the current ledger
    /// timestamp has exceeded `t`) are treated as immediately liquidatable and
    /// return `0` rather than the collateral-derived health factor.
    /// Each successful call appends the result to `LoanRecord::hf_history`,
    /// keeping only the last 5 values (oldest evicted when the cap is reached).
    pub fn health_factor(env: Env, loan_id: u64) -> Result<i128, Error> {
        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;
        let last_price_time: u64 = env.storage().instance().get(&LAST_PRICE_TIME).unwrap_or(0);
        let stale_threshold: u64 = env.storage().instance().get(&STALE_THR).unwrap_or(3600);
        let now = env.ledger().timestamp();
        if now.saturating_sub(last_price_time) > stale_threshold {
            return Err(Error::InvalidPrice);
        }
        // Past-due loans are considered immediately liquidatable.
        if let Some(due) = loan.due_ledger {
            if now > due {
                return Ok(0);
            }
        }
        let last_price: i128 = env.storage().instance().get(&LAST_PRICE).unwrap_or(0);
        let twap_price: i128 = env.storage().instance().get(&TWAP_PRICE).unwrap_or(0);
        let twap_len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);
        let min_obs: u32 = env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS);

        let mut eval_loan = loan.clone();
        if twap_price > 0 && last_price > twap_price && twap_len >= min_obs {
            eval_loan.total_collateral_value = loan
                .total_collateral_value
                .checked_mul(twap_price)
                .ok_or(Error::ArithmeticOverflow)?
                / last_price;
        }

        let liq_thr: u32 = env.storage().instance().get(&LIQ_THR).unwrap();
        let hf = Self::compute_health_factor_with_thr(&eval_loan, liq_thr)?;

        // ── Update rolling history (cap = 5) ──────────────────────────
        const HF_HISTORY_CAP: u32 = 5;
        if loan.hf_history.len() >= HF_HISTORY_CAP {
            let mut new_hist = Vec::new(&env);
            let start = loan.hf_history.len() - (HF_HISTORY_CAP - 1);
            for i in start..loan.hf_history.len() {
                new_hist.push_back(loan.hf_history.get(i).unwrap());
            }
            loan.hf_history = new_hist;
        }
        loan.hf_history.push_back(hf);
        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(&DataKey::Loan(loan_id), PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_LEDGERS);

        Ok(hf)
    }

    // ── update_appraisal ──────────────────────────────────────────────────
    /// Update the appraised value of a collateral record.
    pub fn update_appraisal(
        env: Env,
        owner: Address,
        collateral_id: u64,
        new_value: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        if new_value <= 0 {
            return Err(Error::InvalidAmount);
        }
        owner.require_auth();

        let mut record: CollateralRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Collateral(collateral_id))
            .ok_or(Error::CollateralNotFound)?;

        if record.owner != owner {
            return Err(Error::Unauthorized);
        }

        if record.appraisal_history.len() >= 3 {
            let mut new_hist = Vec::new(&env);
            let start = record.appraisal_history.len() - 2;
            for i in start..record.appraisal_history.len() {
                new_hist.push_back(record.appraisal_history.get(i).unwrap());
            }
            record.appraisal_history = new_hist;
        }
        record.appraisal_history.push_back(new_value);
        record.appraised_value = new_value;

        env.storage()
            .persistent()
            .set(&DataKey::Collateral(collateral_id), &record);

        env.events().publish(
            (symbol_short!("collat"), symbol_short!("appraised")),
            (collateral_id, new_value),
        );

        Ok(())
    }

    // ── get_appraisal_history ─────────────────────────────────────────────
    /// Return the rolling appraisal history (up to 3 entries) for a collateral.
    pub fn get_appraisal_history(
        env: Env,
        collateral_id: u64,
    ) -> Result<Vec<i128>, Error> {
        let record: CollateralRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Collateral(collateral_id))
            .ok_or(Error::CollateralNotFound)?;
        Ok(record.appraisal_history)
    }

    // ── get_loan ──────────────────────────────────────────────────────────
    /// Fetch a loan record by ID.
    pub fn get_loan(env: Env, loan_id: u64) -> Result<LoanRecord, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)
    }

    // ── get_collateral ────────────────────────────────────────────────────
    /// Fetch a collateral record by ID.
    pub fn get_collateral(env: Env, collateral_id: u64) -> Result<CollateralRecord, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Collateral(collateral_id))
            .ok_or(Error::CollateralNotFound)
    }

    // ── get_loan_collaterals ──────────────────────────────────────────────
    /// Return all collateral records associated with a loan.
    pub fn get_loan_collaterals(env: Env, loan_id: u64) -> Result<Vec<CollateralRecord>, Error> {
        let loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;
        let mut records: Vec<CollateralRecord> = Vec::new(&env);
        for col_id in loan.collateral_ids.iter() {
            let col: CollateralRecord = env
                .storage()
                .persistent()
                .get(&DataKey::Collateral(col_id))
                .ok_or(Error::CollateralNotFound)?;
            records.push_back(col);
        }
        Ok(records)
    }

    /// Return a page of collateral IDs registered by an owner.
    ///
    /// `offset` is a zero-based index. The requested limit is capped at 100.
    /// This index contains registrations made after this feature is deployed;
    /// existing deployments require an index backfill for older records.
    pub fn get_collateral_by_owner(env: Env, owner: Address, offset: u32, limit: u32) -> Vec<u64> {
        let ids: Vec<u64> = env.storage().persistent()
            .get(&DataKey::OwnerCollateralIds(owner))
            .unwrap_or(Vec::new(&env));
        let mut page = Vec::new(&env);
        let end = offset.saturating_add(limit.min(100)).min(ids.len());
        for i in offset..end {
            if let Some(id) = ids.get(i) {
                page.push_back(id);
            }
        }
        page
    }

    // ── get_collateral_count ──────────────────────────────────────────────
    /// Get the number of non-liquidated collaterals for an owner.
    pub fn get_collateral_count(env: Env, owner: Address) -> u32 {
        let counter: u64 = env.storage().instance().get(&DataKey::CollateralCounter).unwrap_or(0);
        let mut count: u32 = 0;
        for id in 1..=counter {
            if let Some(col) = env.storage().persistent().get::<_, CollateralRecord>(&DataKey::Collateral(id)) {
                if col.owner == owner {
                    let mut is_liquidated = false;
                    if col.loan_id > 0 {
                        if let Some(loan) = env.storage().persistent().get::<_, LoanRecord>(&DataKey::Loan(col.loan_id)) {
                            if loan.status == LoanStatus::Liquidated {
                                is_liquidated = true;
                            }
                        }
                    }
                    if !is_liquidated {
                        count += 1;
                    }
                }
            }
        }
        count
    }

    // ── get_loan_count ────────────────────────────────────────────────────
    /// Get the number of active loans for a borrower.
    pub fn get_loan_count(env: Env, borrower: Address) -> u32 {
        let counter: u64 = env.storage().instance().get(&DataKey::LoanCounter).unwrap_or(0);
        let mut count: u32 = 0;
        for id in 1..=counter {
            if let Some(loan) = env.storage().persistent().get::<_, LoanRecord>(&DataKey::Loan(id)) {
                if loan.borrower == borrower && loan.status == LoanStatus::Active {
                    count += 1;
                }
            }
        }
        count
    }

    // ── get_loans ─────────────────────────────────────────────────────────
    /// Batch-fetch up to 20 loan records by explicit ID list (issue #670).
    ///
    /// Non-existent IDs are silently skipped. More than 20 IDs returns
    /// [`Error::InvalidAmount`].
    pub fn get_loans(env: Env, ids: Vec<u64>) -> Result<Vec<LoanRecord>, Error> {
        if ids.len() > 20 {
            return Err(Error::InvalidAmount);
        }
        let mut loans: Vec<LoanRecord> = Vec::new(&env);
        for id in ids.iter() {
            if let Some(loan) = env.storage().persistent().get::<_, LoanRecord>(&DataKey::Loan(id)) {
                loans.push_back(loan);
            }
        }
        Ok(loans)
    }

    // ── set_staleness_threshold ───────────────────────────────────────────
    /// Set the price staleness threshold in ledgers/seconds.
    pub fn set_staleness_threshold(
        env: Env,
        admin: Address,
        threshold: u64,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if threshold == 0 {
            return Err(Error::InvalidAmount);
        }

        env.storage().instance().set(&STALE_THR, &threshold);
        env.events().publish((symbol_short!("StaleThr"),), threshold);
        Ok(())
    }

    // ── get_staleness_threshold ───────────────────────────────────────────
    /// Get the current price staleness threshold.
    pub fn get_staleness_threshold(env: Env) -> u64 {
        env.storage().instance().get(&STALE_THR).unwrap_or(3600)
    }

    // ── update_fee_config ─────────────────────────────────────────────────
    /// Update origination and interest fee rates.
    pub fn update_fee_config(
        env: Env,
        admin: Address,
        origination_fee_bps: u32,
        interest_fee_bps: u32,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if origination_fee_bps > 500 || interest_fee_bps > 500 {
            return Err(Error::InvalidFeeRate);
        }

        let old_orig: u32 = env.storage().instance().get(&ORIG_FEE).unwrap();
        let old_int: u32 = env.storage().instance().get(&INT_FEE).unwrap();

        env.storage().instance().set(&ORIG_FEE, &origination_fee_bps);
        env.storage().instance().set(&INT_FEE, &interest_fee_bps);

        env.events().publish(
            (symbol_short!("fee"), symbol_short!("cfgUpd")),
            (old_orig, old_int, origination_fee_bps, interest_fee_bps),
        );
        Ok(())
    }

    // ── get_fee_config ────────────────────────────────────────────────────
    /// Return the current fee configuration.
    pub fn get_fee_config(env: Env) -> Result<FeeConfig, Error> {
        Self::assert_initialized(&env)?;
        let orig: u32 = env.storage().instance().get(&ORIG_FEE).unwrap();
        let int: u32 = env.storage().instance().get(&INT_FEE).unwrap();
        Ok(FeeConfig {
            origination_fee_bps: orig,
            interest_fee_bps: int,
        })
    }

    // ── set_treasury ──────────────────────────────────────────────────────
    /// Update the treasury address (admin-only).
    ///
    /// # Arguments
    /// * `admin` - The current admin address
    /// * `new_treasury` - The new treasury address (must not be zero address)
    ///
    /// # Events
    /// Emits a "treasury_updated" event with both the old and new addresses.
    pub fn set_treasury(env: Env, admin: Address, new_treasury: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        let zero = Address::from_string(&String::from_str(&env, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"));
        if new_treasury == zero {
            return Err(Error::Unauthorized);
        }

        let old_treasury: Address = env.storage().instance().get(&TREASURY).unwrap();
        env.storage().instance().set(&TREASURY, &new_treasury);

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("TreaUpd")),
            (old_treasury, new_treasury),
        );

        Ok(())
    }

    // ── get_treasury ──────────────────────────────────────────────────────
    /// Retrieve the current treasury address (read-only).
    pub fn get_treasury(env: Env) -> Result<Address, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&TREASURY).unwrap())
    }

    // ── emergency_withdraw ─────────────────────────────────────────────
    /// Emergency withdrawal of all token reserves (admin-only, contract must be paused).
    pub fn emergency_withdraw(env: Env, admin: Address, recipient: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if !Self::is_paused_raw(&env) {
            return Err(Error::NotPaused);
        }

        let token_addr: Address = env.storage().instance().get(&TOKEN).unwrap();
        let token_client = token::Client::new(&env, &token_addr);
        let balance = token_client.balance(&env.current_contract_address());

        if balance > 0 {
            token_client.transfer(&env.current_contract_address(), &recipient, &balance);
        }

        env.events().publish(
            (symbol_short!("emergency"),),
            (recipient, balance),
        );

        Ok(())
    }

    // ── set_loan_limits ───────────────────────────────────────────────────
    /// Update the minimum and maximum loan amounts (Issue #700).
    ///
    /// - `min_loan` must be ≥ 1 (stroops).
    /// - `max_loan` must be > `min_loan`.
    pub fn set_loan_limits(
        env: Env,
        admin: Address,
        min_loan: i128,
        max_loan: i128,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if min_loan <= 0 || max_loan <= 0 || max_loan <= min_loan {
            return Err(Error::InvalidAmount);
        }

        env.storage().instance().set(&MIN_LOAN, &min_loan);
        env.storage().instance().set(&MAX_LOAN, &max_loan);

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("LoanLim")),
            (min_loan, max_loan),
        );

        Ok(())
    }

    // ── get_loan_limits ───────────────────────────────────────────────────
    /// Return the current `(min_loan, max_loan)` configuration.
    pub fn get_loan_limits(env: Env) -> Result<(i128, i128), Error> {
        Self::assert_initialized(&env)?;
        let min_loan: i128 = env.storage().instance().get(&MIN_LOAN).unwrap_or(DEFAULT_MIN_LOAN);
        let max_loan: i128 = env.storage().instance().get(&MAX_LOAN).unwrap_or(DEFAULT_MAX_LOAN);
        Ok((min_loan, max_loan))
    }

    pub fn set_loan_cooldown(
        env: Env,
        admin: Address,
        cooldown_ledgers: u32,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        env.storage().instance().set(&LOAN_COOLDOWN, &cooldown_ledgers);
        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("LoanCd")),
            cooldown_ledgers,
        );
        Ok(())
    }

    pub fn get_loan_cooldown(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&LOAN_COOLDOWN).unwrap_or(DEFAULT_LOAN_COOLDOWN))
    }

    // ── get_ltv ──────────────────────────────────────────────────────────
    /// Return the current loan-to-value ratio in basis points.
    ///
    /// Read-only — no authentication required.
    pub fn get_ltv(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&LTV).unwrap())
    }

    // ── set_ltv ──────────────────────────────────────────────────────────
    /// Update the loan-to-value ratio (1000–9000 bps).
    pub fn set_ltv(env: Env, admin: Address, ltv_bps: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if ltv_bps < 1000 || ltv_bps > 9000 {
            return Err(Error::InvalidAmount);
        }

        let current_threshold: u32 = env.storage().instance().get(&LIQ_THR).unwrap_or(0);
        if ltv_bps >= current_threshold {
            return Err(Error::InvalidRiskParams);
        }

        let old_ltv: u32 = env.storage().instance().get(&LTV).unwrap();
        env.storage().instance().set(&LTV, &ltv_bps);

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("LtvUpd")),
            (old_ltv, ltv_bps),
        );

        Ok(())
    }

    // ── get_state ─────────────────────────────────────────────────────────
    /// Return an admin-readable summary of key contract state.
    pub fn get_state(env: Env, admin: Address) -> Result<ContractState, Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        let token: Address = env.storage().instance().get(&TOKEN).unwrap();
        let ltv_bps: u32 = env.storage().instance().get(&LTV).unwrap();
        let liq_threshold_bps: u32 = env.storage().instance().get(&LIQ_THR).unwrap();
        let is_paused = Self::is_paused_raw(&env);
        let oracle_count = Self::get_oracles(env.clone()).len();
        let total_loans: u64 = env.storage().instance().get(&DataKey::LoanCounter).unwrap_or(0);
        let total_collaterals: u64 = env.storage().instance().get(&DataKey::CollateralCounter).unwrap_or(0);
        let bad_debt_total: i128 = env.storage().instance().get(&BAD_DEBT).unwrap_or(0);
        Ok(ContractState {
            admin,
            token,
            ltv_bps,
            liq_threshold_bps,
            is_paused,
            oracle_count,
            total_loans,
            total_collaterals,
            bad_debt_total,
        })
    }

    // ── add_oracle ────────────────────────────────────────────────────────
    pub fn add_oracle(env: Env, admin: Address, oracle: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_not_paused(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        let mut oracles = Self::get_oracles(env.clone());
        if oracles.contains(&oracle) {
            return Err(Error::OracleAlreadyRegistered);
        }
        if oracles.len() >= 5 {
            return Err(Error::OracleLimitReached);
        }
        oracles.push_back(oracle);
        env.storage().instance().set(&ORACLES, &oracles);
        Ok(())
    }

    // ── remove_oracle ─────────────────────────────────────────────────────
    /// Remove an oracle from the registered list.
    ///
    /// Returns [`Error::OracleRequired`] if removing the oracle would leave
    /// zero registered oracles **and** at least one active loan exists.
    pub fn remove_oracle(env: Env, admin: Address, oracle: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        let mut oracles = Self::get_oracles(env.clone());
        let mut index = None;
        for i in 0..oracles.len() {
            if oracles.get(i).unwrap() == oracle {
                index = Some(i);
                break;
            }
        }
        if let Some(idx) = index {
            // Guard: refuse if this is the last oracle and active loans exist.
            if oracles.len() == 1 {
                let loan_counter: u64 = env.storage().instance().get(&DataKey::LoanCounter).unwrap_or(0);
                for loan_id in 1..=loan_counter {
                    if let Some(loan) = env.storage().persistent().get::<_, LoanRecord>(&DataKey::Loan(loan_id)) {
                        if loan.status == LoanStatus::Active {
                            return Err(Error::OracleRequired);
                        }
                    }
                }
            }
            oracles.remove(idx);
            env.storage().instance().set(&ORACLES, &oracles);
            Ok(())
        } else {
            Err(Error::OracleNotFound)
        }
    }

    // ── get_oracles ───────────────────────────────────────────────────────
    pub fn get_oracles(env: Env) -> Vec<Address> {
        if let Some(oracles) = env.storage().instance().get::<_, Vec<Address>>(&ORACLES) {
            oracles
        } else {
            let mut oracles = Vec::new(&env);
            if let Some(oracle) = env.storage().instance().get::<_, Address>(&ORACLE) {
                oracles.push_back(oracle);
            }
            oracles
        }
    }

    // ── submit_oracle_prices ──────────────────────────────────────────────
    pub fn submit_oracle_prices(
        env: Env,
        submitter: Address,
        prices: Vec<i128>,
    ) -> Result<OracleReport, Error> {
        Self::assert_initialized(&env)?;
        submitter.require_auth();

        let oracles = Self::get_oracles(env.clone());
        if prices.len() != oracles.len() {
            return Err(Error::InvalidPrice);
        }

        for price in prices.iter() {
            if price <= 0 || price >= MAX_PRICE {
                return Err(Error::InvalidPrice);
            }
        }

        let mut non_zero_prices = Vec::new(&env);
        let mut responses = 0;
        for price in prices.iter() {
            non_zero_prices.push_back(price);
            responses += 1;
        }

        let min_quorum: u32 = env.storage().instance().get(&MIN_QUORUM).unwrap_or(if oracles.len() >= 3 { 3 } else { oracles.len() });
        if responses < min_quorum {
            return Err(Error::InsufficientOracleQuorum);
        }

        let mut arr = [0i128; 5];
        for i in 0..responses {
            arr[i as usize] = non_zero_prices.get(i).unwrap();
        }

        for i in 0..responses {
            for j in (i+1)..responses {
                if arr[i as usize] > arr[j as usize] {
                    let tmp = arr[i as usize];
                    arr[i as usize] = arr[j as usize];
                    arr[j as usize] = tmp;
                }
            }
        }

        let median = if responses % 2 == 1 {
            arr[(responses / 2) as usize]
        } else {
            let mid = (responses / 2) as usize;
            (arr[mid - 1] + arr[mid]) / 2
        };

        let mut flagged_count = 0;
        for price in prices.iter() {
            let diff = if price > median { price - median } else { median - price };
            if median > 0 && diff * 100 > median * 50 {
                flagged_count += 1;
            }
        }

        Self::record_price_observation(&env, median);

        Ok(OracleReport {
            median,
            responses,
            flagged_count,
        })
    }

    // ── record_price_observation ──────────────────────────────────────────
    fn record_price_observation(env: &Env, price: i128) {
        let now = env.ledger().timestamp();

        // ── Ring buffer write ─────────────────────────────────────────
        let cap: u32 = env.storage().instance().get(&TWAP_CAP).unwrap_or(DEFAULT_TWAP_CAP);
        let head: u32 = env.storage().instance().get(&TWAP_BUF).unwrap_or(0);
        let len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);

        let entry = TwapEntry { price, timestamp: now };
        env.storage().persistent().set(&DataKey::TwapSlot(head), &entry);
        env.storage().persistent().extend_ttl(
            &DataKey::TwapSlot(head),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        let new_head = (head + 1) % cap;
        let new_len = if len < cap { len + 1 } else { len };
        env.storage().instance().set(&TWAP_BUF, &new_head);
        env.storage().instance().set(&TWAP_LEN, &new_len);

        // ── Legacy instance-storage fields (backward compat) ──────────
        let window: u64 = env.storage().instance().get(&TWAP_WINDOW).unwrap_or(3600);
        let last_time: u64 = env.storage().instance().get(&LAST_PRICE_TIME).unwrap_or(0);

        let sum: i128 = env.storage().instance().get(&TWAP_SUM).unwrap_or(0);
        let count: u32 = env.storage().instance().get(&TWAP_COUNT).unwrap_or(0);

        let (new_sum, new_count) = if count == 0 || (last_time > 0 && now.saturating_sub(last_time) > window) {
            (price, 1u32)
        } else {
            let new_count = count.saturating_add(1);
            (sum.checked_add(price).unwrap_or(i128::MAX), new_count)
        };

        let twap = new_sum / new_count as i128;
        env.storage().instance().set(&LAST_PRICE, &price);
        env.storage().instance().set(&LAST_PRICE_TIME, &now);
        env.storage().instance().set(&TWAP_SUM, &new_sum);
        env.storage().instance().set(&TWAP_COUNT, &new_count);
        env.storage().instance().set(&TWAP_PRICE, &twap);
        env.events().publish(
            (symbol_short!("TWAP"), symbol_short!("price")),
            (price, twap, now),
        );
    }

    // ── submit_price ──────────────────────────────────────────────────────
    /// Submit a single price observation to update the TWAP.
    ///
    /// The caller must be either the legacy single-oracle address (`ORACLE`)
    /// *or* any address in the trusted oracle list (`ORACLES`), satisfying
    /// ADR-006's requirement for a multi-oracle setup (#1043).
    pub fn submit_price(env: Env, oracle: Address, price: i128) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        oracle.require_auth();
        // Accept the legacy single oracle *or* any trusted oracle in the list.
        let stored_oracle: Address = env.storage().instance().get(&ORACLE).unwrap();
        let oracles = Self::get_oracles(env.clone());
        let is_trusted = oracle == stored_oracle || oracles.contains(&oracle);
        if !is_trusted {
            return Err(Error::Unauthorized);
        }
        if price <= 0 {
            return Err(Error::InvalidPrice);
        }

        Self::record_price_observation(&env, price);
        Ok(())
    }

    // ── get_twap ──────────────────────────────────────────────────────────
    /// Compute the time-weighted average price over `window_seconds` using
    /// the ring buffer of price observations (ADR-007, issue #1042).
    ///
    /// Each observation is weighted by the duration it was the active price
    /// (i.e. the time gap to the *next* observation, or to `now` for the most
    /// recent entry).  Entries older than `window_seconds` from `now` are
    /// excluded.
    ///
    /// Returns [`Error::InsufficientTwapData`] when fewer than 2 valid entries
    /// exist within the window (a single observation cannot produce a
    /// time-weighted average).
    ///
    /// # Arguments
    /// * `window_seconds` – Look-back period in seconds. Pass `0` to use the
    ///   configured default TWAP window.
    pub fn get_twap(env: Env, window_seconds: u64) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;

        let win = if window_seconds == 0 {
            env.storage().instance().get(&TWAP_WINDOW).unwrap_or(3600)
        } else {
            window_seconds
        };

        let cap: u32 = env.storage().instance().get(&TWAP_CAP).unwrap_or(DEFAULT_TWAP_CAP);
        let head: u32 = env.storage().instance().get(&TWAP_BUF).unwrap_or(0);
        let len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);

        if len == 0 {
            return Err(Error::InsufficientTwapData);
        }

        let now = env.ledger().timestamp();
        let cutoff = now.saturating_sub(win);

        // Collect all entries within the window into a temporary sorted vec.
        // The ring buffer slots are written oldest-first wrapping around, so
        // we iterate from (head - len) mod cap to head.
        let mut entries: Vec<TwapEntry> = Vec::new(&env);
        for i in 0..len {
            let slot = (head + cap - len + i) % cap;
            if let Some(e) = env.storage().persistent().get::<_, TwapEntry>(&DataKey::TwapSlot(slot)) {
                if e.timestamp >= cutoff {
                    entries.push_back(e);
                }
            }
        }

        let n = entries.len();
        if n < 2 {
            return Err(Error::InsufficientTwapData);
        }

        // Compute time-weighted sum.  Weight of observation i = entries[i+1].timestamp - entries[i].timestamp
        // Weight of last observation = now - entries[n-1].timestamp
        let mut weighted_sum: i128 = 0i128;
        let mut total_weight: i128 = 0i128;

        for i in 0..n {
            let entry = entries.get(i).unwrap();
            let next_ts = if i + 1 < n {
                entries.get(i + 1).unwrap().timestamp
            } else {
                now
            };
            let weight = next_ts.saturating_sub(entry.timestamp) as i128;
            weighted_sum = weighted_sum
                .checked_add(
                    entry.price.checked_mul(weight).ok_or(Error::ArithmeticOverflow)?,
                )
                .ok_or(Error::ArithmeticOverflow)?;
            total_weight = total_weight.checked_add(weight).ok_or(Error::ArithmeticOverflow)?;
        }

        if total_weight == 0 {
            return Err(Error::InsufficientTwapData);
        }

        Ok(weighted_sum / total_weight)
    }

    // ── set_twap_cap ──────────────────────────────────────────────────────
    /// Update the TWAP ring-buffer capacity (admin-only, issue #1042).
    ///
    /// The capacity controls how many `(price, timestamp)` observations are
    /// retained. Existing entries beyond the new cap will be naturally overwritten
    /// by future submissions.
    pub fn set_twap_cap(env: Env, admin: Address, cap: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if cap == 0 {
            return Err(Error::InvalidAmount);
        }
        let old_cap: u32 = env.storage().instance().get(&TWAP_CAP).unwrap_or(DEFAULT_TWAP_CAP);
        env.storage().instance().set(&TWAP_CAP, &cap);
        env.events().publish(
            (symbol_short!("TWAP"), symbol_short!("capUpd")),
            (old_cap, cap),
        );
        Ok(())
    }

    // ── get_twap_cap ──────────────────────────────────────────────────────
    /// Return the current TWAP ring-buffer capacity.
    pub fn get_twap_cap(env: Env) -> u32 {
        env.storage().instance().get(&TWAP_CAP).unwrap_or(DEFAULT_TWAP_CAP)
    }

    // ── set_twap_min_observations ─────────────────────────────────────────
    /// Update the minimum number of observations required for TWAP enforcement (admin-only, #488).
    pub fn set_twap_min_observations(env: Env, admin: Address, min_obs: u32) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();
        if min_obs == 0 {
            return Err(Error::InvalidAmount);
        }
        let old_min_obs: u32 = env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS);
        env.storage().instance().set(&TWAP_MIN_OBS, &min_obs);
        env.events().publish(
            (symbol_short!("TWAP"), Symbol::new(&env, "minObsUpd")),
            (old_min_obs, min_obs),
        );
        Ok(())
    }

    // ── get_twap_min_observations ─────────────────────────────────────────
    /// Return the minimum number of observations required for TWAP enforcement (#488).
    pub fn get_twap_min_observations(env: Env) -> u32 {
        env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS)
    }

    // ── get_twap_data ─────────────────────────────────────────────────────
    /// Return the current TWAP state.
    pub fn get_twap_data(env: Env) -> Result<TWAPData, Error> {
        Self::assert_initialized(&env)?;
        Ok(TWAPData {
            current_price: env.storage().instance().get(&LAST_PRICE).unwrap_or(0),
            twap_price: env.storage().instance().get(&TWAP_PRICE).unwrap_or(0),
            last_update: env.storage().instance().get(&LAST_PRICE_TIME).unwrap_or(0),
        })
    }

    // ── upgrade ───────────────────────────────────────────────────────────
    /// Upgrade the contract WASM immediately when authorized by the admin.
    pub fn upgrade(env: Env, admin: Address, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        let old_wasm_hash: BytesN<32> = env
            .storage()
            .instance()
            .get(&ACTIVE_WASM)
            .unwrap_or(BytesN::from_array(&env, &[0u8; 32]));
        env.deployer().update_current_contract_wasm(new_wasm_hash.clone());
        env.storage().instance().set(&ACTIVE_WASM, &new_wasm_hash);
        env.events().publish(
            (Symbol::new(&env, "ContractUpgraded"), symbol_short!("upgrade")),
            (old_wasm_hash, new_wasm_hash),
        );
        Ok(())
    }

    // ── propose_upgrade ───────────────────────────────────────────────────
    /// Propose a WASM upgrade (Step 1 of two-step upgrade, issue #669).
    pub fn propose_upgrade(
        env: Env,
        admin: Address,
        new_wasm_hash: BytesN<32>,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        let proposal_time = env.ledger().timestamp();
        env.storage().persistent().set(&DataKey::PendingWasm, &new_wasm_hash);
        env.storage().persistent().set(&DataKey::UpgradeTime, &proposal_time);

        env.events().publish(
            (symbol_short!("upgrade"), symbol_short!("proposed")),
            (new_wasm_hash, proposal_time),
        );
        Ok(())
    }

    // ── execute_upgrade ───────────────────────────────────────────────────
    /// Execute the pending WASM upgrade after the 24-hour timelock (issue #669).
    pub fn execute_upgrade(env: Env) -> Result<(), Error> {
        let wasm_hash: BytesN<32> = env
            .storage()
            .persistent()
            .get(&DataKey::PendingWasm)
            .ok_or(Error::NoUpgradePending)?;
        let proposal_time: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::UpgradeTime)
            .ok_or(Error::NoUpgradePending)?;

        let now = env.ledger().timestamp();
        if now < proposal_time.saturating_add(UPGRADE_TIMELOCK_SECS) {
            return Err(Error::TimelockNotElapsed);
        }

        env.storage().persistent().remove(&DataKey::PendingWasm);
        env.storage().persistent().remove(&DataKey::UpgradeTime);

        let old_wasm_hash: BytesN<32> = env
            .storage()
            .instance()
            .get(&ACTIVE_WASM)
            .unwrap_or(BytesN::from_array(&env, &[0u8; 32]));
        env.deployer().update_current_contract_wasm(wasm_hash.clone());
        env.storage().instance().set(&ACTIVE_WASM, &wasm_hash);
        env.events().publish(
            (Symbol::new(&env, "ContractUpgraded"), symbol_short!("upgrade")),
            (old_wasm_hash, wasm_hash.clone()),
        );

        Ok(())
    }

    // ── cancel_upgrade ────────────────────────────────────────────────────
    /// Cancel a pending WASM upgrade proposal (issue #669).
    pub fn cancel_upgrade(env: Env, admin: Address) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if !env.storage().persistent().has(&DataKey::PendingWasm) {
            return Err(Error::NoUpgradePending);
        }

        env.storage().persistent().remove(&DataKey::PendingWasm);
        env.storage().persistent().remove(&DataKey::UpgradeTime);

        env.events().publish(
            (symbol_short!("upgrade"), symbol_short!("canceled")),
            env.ledger().timestamp(),
        );
        Ok(())
    }

    // ── accrue_interest ───────────────────────────────────────────────────
    /// Accrue interest on an active loan up to the current ledger timestamp.
    ///
    /// Returns the amount of interest accrued in this call (0 if no time has
    /// elapsed or the loan is not active).  The updated `interest_accrued`
    /// field is stored back to persistent storage.
    pub fn accrue_interest(env: Env, loan_id: u64) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;

        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;

        if loan.status != LoanStatus::Active {
            return Err(Error::LoanAlreadyClosed);
        }

        let int_fee_bps: u32 = env.storage().instance().get(&INT_FEE).unwrap_or(1000);
        let now = env.ledger().timestamp();
        let elapsed = now.saturating_sub(loan.last_interest_time);

        if elapsed == 0 || loan.outstanding == 0 {
            return Ok(0);
        }

        let accrued = loan.outstanding
            .checked_mul(int_fee_bps as i128)
            .unwrap_or(i128::MAX)
            .checked_mul(elapsed as i128)
            .unwrap_or(i128::MAX)
            / (10_000i128 * 31_536_000i128);

        loan.interest_accrued = loan.interest_accrued.saturating_add(accrued);
        loan.last_interest_time = now;

        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(
            &DataKey::Loan(loan_id),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        Ok(accrued)
    }

    // ── recalculate_health_factor ─────────────────────────────────────────
    /// Recompute the health factor for `loan_id` using the latest oracle price
    /// and update the stored `total_collateral_value` accordingly (issue #1040).
    ///
    /// When the new health factor drops below 10 000 (i.e. HF < 1.0) the
    /// function emits a `LoanAtRisk` event so off-chain listeners can react.
    ///
    /// Returns the newly computed health factor (scaled by 10 000).
    pub fn recalculate_health_factor(env: Env, loan_id: u64) -> Result<i128, Error> {
        Self::assert_initialized(&env)?;

        // Require a fresh oracle price.
        let last_price: i128 = env.storage().instance().get(&LAST_PRICE).unwrap_or(0);
        let last_price_time: u64 = env.storage().instance().get(&LAST_PRICE_TIME).unwrap_or(0);
        let stale_threshold: u64 = env.storage().instance().get(&STALE_THR).unwrap_or(3600);
        let now = env.ledger().timestamp();

        if last_price <= 0 || now.saturating_sub(last_price_time) > stale_threshold {
            return Err(Error::InvalidPrice);
        }

        let mut loan: LoanRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Loan(loan_id))
            .ok_or(Error::LoanNotFound)?;

        if loan.status != LoanStatus::Active {
            return Err(Error::LoanAlreadyClosed);
        }

        // Re-sum the current appraised values of all collaterals backing this loan.
        let new_collateral_value: i128 = {
            let mut total: i128 = 0;
            for col_id in loan.collateral_ids.iter() {
                if let Some(col) = env
                    .storage()
                    .persistent()
                    .get::<_, CollateralRecord>(&DataKey::Collateral(col_id))
                {
                    total = total
                        .checked_add(col.appraised_value)
                        .ok_or(Error::ArithmeticOverflow)?;
                }
            }
            total
        };
        let twap_price: i128 = env.storage().instance().get(&TWAP_PRICE).unwrap_or(0);
        let twap_len: u32 = env.storage().instance().get(&TWAP_LEN).unwrap_or(0);
        let min_obs: u32 = env.storage().instance().get(&TWAP_MIN_OBS).unwrap_or(DEFAULT_TWAP_MIN_OBS);

        let effective_collateral_value = if twap_price > 0 && last_price > twap_price && twap_len >= min_obs {
            new_collateral_value
                .checked_mul(twap_price)
                .ok_or(Error::ArithmeticOverflow)?
                / last_price
        } else {
            new_collateral_value
        };
        loan.total_collateral_value = effective_collateral_value;

        let liq_thr: u32 = env.storage().instance().get(&LIQ_THR).unwrap();
        let hf = Self::compute_health_factor_with_thr(&loan, liq_thr)?;

        // Update rolling hf_history (cap = 5).
        const HF_HISTORY_CAP: u32 = 5;
        if loan.hf_history.len() >= HF_HISTORY_CAP {
            let mut new_hist = Vec::new(&env);
            let start = loan.hf_history.len() - (HF_HISTORY_CAP - 1);
            for i in start..loan.hf_history.len() {
                new_hist.push_back(loan.hf_history.get(i).unwrap());
            }
            loan.hf_history = new_hist;
        }
        loan.hf_history.push_back(hf);

        env.storage().persistent().set(&DataKey::Loan(loan_id), &loan);
        env.storage().persistent().extend_ttl(
            &DataKey::Loan(loan_id),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        // Emit LoanAtRisk when health factor drops below 1.0 (< 10 000).
        if hf < 10_000 {
            env.events().publish(
                (Symbol::new(&env, "LoanAtRisk"),),
                (loan_id, loan.borrower.clone(), hf, last_price),
            );
        }

        Ok(hf)
    }

    // ── migrate_storage ───────────────────────────────────────────────────
    /// Standard hook called after a contract upgrade to migrate on-chain storage
    /// to the new layout (Issue #699).
    ///
    /// This is the canonical upgrade migration hook. Every new contract version
    /// should implement any required data-layout migrations here.  The current
    /// version is a no-op (idempotent stub) because no breaking storage changes
    /// have been made.
    ///
    /// ## Versioning
    /// Returns the migration version number.  The first version is `1`.
    /// Callers can use this value to verify that migration ran and to gate
    /// version-specific logic.
    ///
    /// ## Access
    /// Admin-only.
    pub fn migrate_storage(env: Env, admin: Address) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        // Current migration version: 1 (no-op / stub for future use).
        // Future versions add actual field migrations here before bumping the
        // constant to the next version number.
        const MIGRATION_VERSION: u32 = 1;

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("MigDone")),
            MIGRATION_VERSION,
        );

        Ok(MIGRATION_VERSION)
    }

    // ── set_collateral_max_ltv (#1044) ────────────────────────────────
    /// Set the maximum allowed loan-to-value ratio (in basis points) for a
    /// specific collateral type.
    ///
    /// When set, `request_loan()` will reject any loan where the requested
    /// amount exceeds `appraised_value × max_ltv_bps / 10_000` for *any*
    /// individual collateral of that type.
    ///
    /// Passing `0` for `max_ltv_bps` *removes* the per-collateral cap so the
    /// global LTV applies once more.
    ///
    /// # Access control
    ///
    /// Admin-only.
    pub fn set_collateral_max_ltv(
        env: Env,
        admin: Address,
        animal_type: Symbol,
        max_ltv_bps: u32,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        if max_ltv_bps > 10_000 {
            return Err(Error::InvalidAmount);
        }

        if max_ltv_bps == 0 {
            // Remove the per-collateral cap — fall back to global LTV.
            env.storage()
                .persistent()
                .remove(&DataKey::CollateralMaxLtv(animal_type.clone()));
        } else {
            env.storage()
                .persistent()
                .set(&DataKey::CollateralMaxLtv(animal_type.clone()), &max_ltv_bps);
            env.storage().persistent().extend_ttl(
                &DataKey::CollateralMaxLtv(animal_type.clone()),
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_LEDGERS,
            );
        }

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("MaxLtvSet")),
            (animal_type, max_ltv_bps),
        );
        Ok(())
    }

    // ── get_collateral_max_ltv (#1044) ────────────────────────────────
    /// Return the per-collateral-type max LTV in basis points, or `None` if
    /// no cap has been set for that type (meaning the global LTV applies).
    pub fn get_collateral_max_ltv(env: Env, animal_type: Symbol) -> Option<u32> {
        env.storage()
            .persistent()
            .get::<_, u32>(&DataKey::CollateralMaxLtv(animal_type))
    }

    // ── set_liquidation_bonus_bps (#1046) ─────────────────────────────
    /// Set the liquidation bonus in basis points (e.g. 500 = 5 %).
    ///
    /// When a liquidator repays debt, they receive collateral worth
    /// `repay_amount × (10_000 + bonus_bps) / 10_000` instead of
    /// exactly `repay_amount`.  The bonus incentivises liquidators to
    /// act promptly and keep the protocol solvent.
    ///
    /// Valid range: 0 – 5 000 bps (0 % – 50 %). Setting `0` disables the bonus.
    ///
    /// # Access control
    ///
    /// Admin-only.
    pub fn set_liquidation_bonus_bps(
        env: Env,
        admin: Address,
        bonus_bps: u32,
    ) -> Result<(), Error> {
        Self::assert_initialized(&env)?;
        Self::assert_admin(&env, &admin)?;
        admin.require_auth();

        // Cap bonus at 50 % to prevent protocol insolvency.
        if bonus_bps > 5_000 {
            return Err(Error::InvalidAmount);
        }

        let old_bonus: u32 = env.storage().instance().get(&LIQ_BONUS).unwrap_or(0);
        env.storage().instance().set(&LIQ_BONUS, &bonus_bps);

        env.events().publish(
            (symbol_short!("Admin"), symbol_short!("LiqBonUpd")),
            (old_bonus, bonus_bps),
        );
        Ok(())
    }

    // ── get_liquidation_bonus_bps (#1046) ─────────────────────────────
    /// Return the current liquidation bonus in basis points.
    ///
    /// Returns `0` if no bonus has been configured.
    pub fn get_liquidation_bonus_bps(env: Env) -> Result<u32, Error> {
        Self::assert_initialized(&env)?;
        Ok(env.storage().instance().get(&LIQ_BONUS).unwrap_or(0))
    }

    // ── submit_price_from_oracle (#1043) ──────────────────────────────
    /// Submit a price from a single trusted oracle and trigger a median
    /// recomputation across all oracle submissions for the current window.
    ///
    /// Unlike `submit_price` (which requires the single legacy `ORACLE`
    /// address), this function:
    ///
    /// 1. Verifies `oracle` is in the registered trusted-oracle list.
    /// 2. Stores the oracle's latest price in persistent storage.
    /// 3. Collects all current oracle prices and computes the median.
    /// 4. Updates `LAST_PRICE` and `LAST_PRICE_TIME` with the median.
    ///
    /// Once at least `min_quorum` oracles have submitted prices, the stored
    /// price (used for health-factor and liquidation checks) becomes the
    /// quorum-derived median rather than any individual oracle's reading.
    /// This satisfies ADR-006's requirement to resist outlier manipulation.
    pub fn submit_price_from_oracle(
        env: Env,
        oracle: Address,
        price: i128,
    ) -> Result<OracleReport, Error> {
        Self::assert_initialized(&env)?;
        oracle.require_auth();

        if price <= 0 || price >= MAX_PRICE {
            return Err(Error::InvalidPrice);
        }

        // 1. Verify this oracle is in the trusted list.
        let oracles = Self::get_oracles(env.clone());
        if !oracles.contains(&oracle) {
            return Err(Error::Unauthorized);
        }

        // 2. Store the oracle's latest price.
        env.storage()
            .persistent()
            .set(&DataKey::OraclePrice(oracle.clone()), &price);
        env.storage().persistent().extend_ttl(
            &DataKey::OraclePrice(oracle.clone()),
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_LEDGERS,
        );

        // 3. Collect all current prices from the trusted oracle list.
        let mut prices = Vec::new(&env);
        for o in oracles.iter() {
            if let Some(p) = env
                .storage()
                .persistent()
                .get::<_, i128>(&DataKey::OraclePrice(o.clone()))
            {
                prices.push_back(p);
            }
        }

        let responses = prices.len();
        let min_quorum: u32 = env
            .storage()
            .instance()
            .get(&MIN_QUORUM)
            .unwrap_or(if oracles.len() >= 3 { 3 } else { oracles.len() });

        if responses < min_quorum {
            // Not enough oracles yet — store price without updating median.
            return Ok(OracleReport {
                median: price,
                responses,
                flagged_count: 0,
            });
        }

        // 4. Compute median (insertion sort; list is capped at 5).
        let mut arr = [0i128; 5];
        for i in 0..responses {
            arr[i as usize] = prices.get(i).unwrap();
        }
        for i in 0..responses {
            for j in (i + 1)..responses {
                if arr[i as usize] > arr[j as usize] {
                    let tmp = arr[i as usize];
                    arr[i as usize] = arr[j as usize];
                    arr[j as usize] = tmp;
                }
            }
        }
        let median = if responses % 2 == 1 {
            arr[(responses / 2) as usize]
        } else {
            let mid = (responses / 2) as usize;
            (arr[mid - 1] + arr[mid]) / 2
        };

        // Count outlier submissions (> 50 % deviation from median).
        let mut flagged_count = 0u32;
        let dev_bps: u32 = env.storage().instance().get(&DEV_BPS).unwrap_or(2000);
        for p in prices.iter() {
            let diff = if p > median { p - median } else { median - p };
            if median > 0 && diff * 10_000 > median * dev_bps as i128 {
                flagged_count += 1;
            }
        }

        // 5. Update the stored price and TWAP with the median.
        Self::record_price_observation(&env, median);

        env.events().publish(
            (symbol_short!("oracle"), symbol_short!("median")),
            (oracle, median, responses, flagged_count),
        );

        Ok(OracleReport {
            median,
            responses,
            flagged_count,
        })
    }

    // ── internal helpers ──────────────────────────────────────────────────
    fn status_symbol(env: &Env, status: &LoanStatus) -> Symbol {
        match status {
            LoanStatus::Active => Symbol::new(env, "active"),
            LoanStatus::Repaid => Symbol::new(env, "repaid"),
            LoanStatus::Liquidated => Symbol::new(env, "liquidated"),
        }
    }

    fn publish_loan_transition(
        env: &Env,
        loan_id: u64,
        borrower: &Address,
        from_status: Symbol,
        to_status: Symbol,
    ) {
        env.events().publish(
            (symbol_short!("loan"), Symbol::new(env, "transition")),
            (loan_id, borrower.clone(), from_status, to_status, env.ledger().timestamp()),
        );
    }

    /// Read a required instance-storage key, returning `Error::NotInitialized`
    /// when the key is absent instead of panicking.
    fn get_required<T>(env: &Env, key: &Symbol) -> Result<T, Error>
    where
        T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
    {
        env.storage()
            .instance()
            .get(key)
            .ok_or(Error::NotInitialized)
    }

    fn assert_initialized(env: &Env) -> Result<(), Error> {
        if !env.storage().instance().has(&ADMIN) {
            return Err(Error::NotInitialized);
        }
        Ok(())
    }

    fn assert_admin(env: &Env, caller: &Address) -> Result<(), Error> {
        let admin: Address = Self::get_required(env, &ADMIN)?;
        if *caller != admin {
            return Err(Error::Unauthorized);
        }
        Ok(())
    }

    fn is_paused_raw(env: &Env) -> bool {
        let paused: bool = env.storage().instance().get(&PAUSED).unwrap_or(false);
        if !paused {
            return false;
        }
        let expires_at: u64 = env.storage().instance().get(&PAUSE_EXP).unwrap_or(0);
        if expires_at == 0 {
            return true;
        }
        let now = env.ledger().timestamp();
        now < expires_at
    }

    fn assert_not_paused(env: &Env) -> Result<(), Error> {
        if Self::is_paused_raw(env) {
            return Err(Error::ContractPaused);
        }
        Ok(())
    }

    /// Reduce the tracked outstanding debt for each animal type backing `loan`.
    fn reduce_outstanding_by_type(env: &Env, loan: &LoanRecord, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Ok(());
        }
        let mut seen: Vec<Symbol> = Vec::new(env);
        for col_id in loan.collateral_ids.iter() {
            let collateral: CollateralRecord = match env
                .storage()
                .persistent()
                .get(&DataKey::Collateral(col_id))
            {
                Some(c) => c,
                None => continue,
            };
            if seen.contains(&collateral.animal_type) {
                continue;
            }
            seen.push_back(collateral.animal_type.clone());
            let outstanding: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::OutstandingByType(collateral.animal_type.clone()))
                .unwrap_or(0);
            let updated = outstanding.saturating_sub(amount).max(0);
            env.storage()
                .persistent()
                .set(&DataKey::OutstandingByType(collateral.animal_type.clone()), &updated);
            env.storage().persistent().extend_ttl(
                &DataKey::OutstandingByType(collateral.animal_type.clone()),
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_LEDGERS,
            );
        }
        Ok(())
    }

    fn next_id(env: &Env, key: DataKey) -> Result<u64, Error> {
        let id: u64 = env.storage().instance().get(&key).unwrap_or(0u64);
        let next = id.checked_add(1).ok_or(Error::ArithmeticOverflow)?;
        env.storage().instance().set(&key, &next);
        Ok(next)
    }

    /// Pure arithmetic health-factor computation (zero storage access).
    ///
    /// Formula: `(collateral_value × liq_thr_bps) / outstanding`
    fn compute_health_factor_with_thr(loan: &LoanRecord, liq_thr: u32) -> Result<i128, Error> {
        let total_debt = loan.outstanding
            .checked_add(loan.interest_accrued)
            .ok_or(Error::InvalidAmount)?;
        if total_debt == 0 {
            return Ok(i128::MAX);
        }
        let numerator = loan
            .total_collateral_value
            .checked_mul(liq_thr as i128)
            .ok_or(Error::InvalidAmount)?;
        let denominator = loan.outstanding.checked_mul(10_000).ok_or(Error::InvalidAmount)?;
        Ok(numerator * 10_000 / denominator)
    }

    #[allow(dead_code)]
    fn calculate_utilization(env: &Env) -> Result<u32, Error> {
        let total_borrowed: i128 = env.storage().instance().get(&TOTAL_BORROWED).unwrap_or(0);
        let total_liquidity: i128 = env.storage().instance().get(&TOTAL_LIQUIDITY).unwrap_or(1);
        if total_liquidity <= 0 {
            return Ok(0);
        }
        let utilization = total_borrowed
            .checked_mul(10_000)
            .ok_or(Error::InvalidAmount)?
            / total_liquidity;
        Ok(utilization.min(10_000) as u32)
    }

    #[allow(dead_code)]
    fn calculate_interest_rate(env: &Env, utilization_bps: u32) -> Result<u32, Error> {
        let base: u32 = env.storage().instance().get(&BASE_RATE).unwrap_or(200);
        let slope1: u32 = env.storage().instance().get(&SLOPE1).unwrap_or(500);
        let slope2: u32 = env.storage().instance().get(&SLOPE2).unwrap_or(4500);
        let kink: u32 = env.storage().instance().get(&KINK).unwrap_or(8000);

        let rate = if utilization_bps <= kink {
            let slope1_component = (slope1 as u64)
                .checked_mul(utilization_bps as u64)
                .unwrap_or(u64::MAX)
                / 10_000;
            base.checked_add(slope1_component as u32).unwrap_or(u32::MAX)
        } else {
            let slope1_component = (slope1 as u64)
                .checked_mul(kink as u64)
                .unwrap_or(u64::MAX)
                / 10_000;
            let excess_util = utilization_bps.saturating_sub(kink);
            let slope2_component = (slope2 as u64)
                .checked_mul(excess_util as u64)
                .unwrap_or(u64::MAX)
                / 10_000;
            base.checked_add(slope1_component as u32)
                .and_then(|r| r.checked_add(slope2_component as u32))
                .unwrap_or(u32::MAX)
        };

        Ok(rate)
    }
}
