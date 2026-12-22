//! Shared contract types, errors and pure math helpers for StellarKraal.

use soroban_sdk::{contracterror, contracttype, Address, Symbol, Vec};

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
    InsufficientQuorum = 17,
    /// Arithmetic overflow or underflow occurred.
    ArithmeticOverflow = 18,
    /// Reentrant call detected while a guard is active.
    AlreadyInProgress = 19,
    /// Contract is already paused.
    AlreadyPaused = 20,
    /// Contract is not paused.
    NotPaused = 21,
    /// No pending admin transfer exists.
    NoPendingAdmin = 22,
    /// No pending upgrade proposal exists.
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
}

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
}
