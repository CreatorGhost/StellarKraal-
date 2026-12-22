#![no_main]
//! Fuzz target: `repay_loan` / `request_extension` sequencing invariants.
//!
//! Mirrors the repayment and extension logic of `StellarKraal::repay_loan` and
//! `StellarKraal::request_extension` in `contracts/stellarkraal/src/lib.rs`. It
//! feeds an arbitrary sequence of repayments and extension requests into the
//! same arithmetic the contract uses and asserts the invariants the protocol
//! relies on:
//!
//! * a repayment never reduces the outstanding balance below zero;
//! * interest is paid before principal, and the total paid never exceeds the
//!   effective outstanding balance;
//! * a loan is marked repaid only when both outstanding and accrued interest
//!   reach zero;
//! * an extension is rejected once the extension limit is reached, and never
//!   when the health factor is below 10 000 bps;
//! * an accepted extension strictly increases the deadline and the count;
//! * no arithmetic panic or undefined behaviour occurs for any accepted input.

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;

/// Basis-points denominator (1.0 == 10 000 bps), matching the contract.
const BPS_DENOMINATOR: i128 = 10_000;

/// Default extension limit, matching `DEFAULT_MAX_EXTENSIONS`.
const DEFAULT_MAX_EXTENSIONS: u32 = 3;

// ── Input ────────────────────────────────────────────────────────────────────

#[derive(Arbitrary, Debug)]
enum Step {
    /// Repay `amount` of the loan.
    Repay { amount: i128 },
    /// Request an extension of `extra_ledgers` ledgers.
    Extend { extra_ledgers: u64 },
}

#[derive(Arbitrary, Debug)]
struct Input {
    /// Total oracle-appraised value of all collateral backing the loan.
    total_collateral_value: i128,
    /// Original loan principal (amount borrowed).
    principal: i128,
    /// Accrued interest at the start of the sequence.
    interest_accrued: i128,
    /// Liquidation threshold in basis points (e.g. 8 000 = 80 %).
    liq_threshold_bps: u32,
    /// Interest fee rate in basis points.
    int_fee_bps: u32,
    /// Maximum number of extensions allowed for the loan.
    max_extensions: u32,
    /// Sequence of repay / extend operations to apply.
    steps: Vec<Step>,
}

// ── Model ────────────────────────────────────────────────────────────────────

#[derive(Debug, PartialEq)]
enum Outcome {
    Ok,
    InvalidAmount,
    LoanAlreadyClosed,
    ExtensionLimitReached,
    ExtensionDenied,
    ArithmeticOverflow,
}

#[derive(Debug)]
struct Loan {
    total_collateral_value: i128,
    outstanding: i128,
    interest_accrued: i128,
    due_ledger: u64,
    extension_count: u32,
    closed: bool,
}

impl Loan {
    /// Mirrors `compute_health_factor_with_thr`.
    fn health_factor(&self, liq_thr: u32) -> Option<i128> {
        let total_debt = self.outstanding.checked_add(self.interest_accrued)?;
        if total_debt == 0 {
            return Some(i128::MAX);
        }
        let numerator = self.total_collateral_value.checked_mul(liq_thr as i128)?;
        let denominator = self.outstanding.checked_mul(BPS_DENOMINATOR)?;
        if denominator == 0 {
            return None;
        }
        numerator.checked_mul(BPS_DENOMINATOR)?.checked_div(denominator)
    }

    /// Mirrors `repay_loan`'s balance arithmetic (interest first, then
    /// principal) without the token transfer.
    fn repay(&mut self, amount: i128, int_fee_bps: u32) -> Outcome {
        if amount <= 0 {
            return Outcome::InvalidAmount;
        }
        if self.closed {
            return Outcome::LoanAlreadyClosed;
        }
        let effective_outstanding = match self.outstanding.checked_add(self.interest_accrued) {
            Some(v) => v,
            None => return Outcome::InvalidAmount,
        };
        let repay_amount = amount.min(effective_outstanding);

        let interest_paid = self.interest_accrued.min(repay_amount);
        self.interest_accrued = match self.interest_accrued.checked_sub(interest_paid) {
            Some(v) => v,
            None => return Outcome::InvalidAmount,
        };
        let principal_paid = match repay_amount.checked_sub(interest_paid) {
            Some(v) => v,
            None => return Outcome::InvalidAmount,
        };
        self.outstanding = match self.outstanding.checked_sub(principal_paid) {
            Some(v) => v,
            None => return Outcome::InvalidAmount,
        };

        // Interest fee is charged on the interest portion only.
        let interest_fee = match interest_paid.checked_mul(int_fee_bps as i128) {
            Some(v) => v / BPS_DENOMINATOR,
            None => return Outcome::InvalidAmount,
        };
        assert!(
            interest_fee >= 0 && interest_fee <= interest_paid,
            "interest fee {interest_fee} out of range for interest paid {interest_paid}"
        );

        if self.outstanding == 0 && self.interest_accrued == 0 {
            self.closed = true;
        }
        Outcome::Ok
    }

    /// Mirrors `request_extension`.
    fn extend(&mut self, extra_ledgers: u64, liq_thr: u32, max_extensions: u32) -> Outcome {
        if extra_ledgers == 0 {
            return Outcome::InvalidAmount;
        }
        if self.closed {
            return Outcome::LoanAlreadyClosed;
        }
        if self.extension_count >= max_extensions {
            return Outcome::ExtensionLimitReached;
        }
        let health_factor = match self.health_factor(liq_thr) {
            Some(hf) => hf,
            None => return Outcome::InvalidAmount,
        };
        if health_factor < BPS_DENOMINATOR {
            return Outcome::ExtensionDenied;
        }
        let new_deadline = match self.due_ledger.checked_add(extra_ledgers) {
            Some(v) => v,
            None => return Outcome::ArithmeticOverflow,
        };
        let new_count = match self.extension_count.checked_add(1) {
            Some(v) => v,
            None => return Outcome::ArithmeticOverflow,
        };
        self.due_ledger = new_deadline;
        self.extension_count = new_count;
        Outcome::Ok
    }
}

// ── Fuzz target ──────────────────────────────────────────────────────────────

fuzz_target!(|input: Input| {
    let Input {
        total_collateral_value,
        principal,
        interest_accrued,
        liq_threshold_bps,
        int_fee_bps,
        max_extensions,
        steps,
    } = input;

    // Constrain inputs to the contract's valid domain.
    if total_collateral_value < 0 || principal <= 0 || interest_accrued < 0 {
        return;
    }
    let liq_threshold_bps = liq_threshold_bps % (BPS_DENOMINATOR as u32 + 1);
    let int_fee_bps = int_fee_bps % (BPS_DENOMINATOR as u32 + 1);
    let max_extensions = max_extensions % (DEFAULT_MAX_EXTENSIONS + 1);

    let mut loan = Loan {
        total_collateral_value,
        outstanding: principal,
        interest_accrued,
        due_ledger: 0,
        extension_count: 0,
        closed: false,
    };

    for step in steps {
        match step {
            Step::Repay { amount } => {
                let before_outstanding = loan.outstanding;
                let before_interest = loan.interest_accrued;
                let outcome = loan.repay(amount, int_fee_bps);
                if outcome == Outcome::Ok {
                    // Invariant: balances never go negative.
                    assert!(loan.outstanding >= 0, "outstanding went negative");
                    assert!(loan.interest_accrued >= 0, "interest_accrued went negative");
                    // Invariant: a repayment never increases either balance.
                    assert!(loan.outstanding <= before_outstanding);
                    assert!(loan.interest_accrued <= before_interest);
                    // Invariant: interest is cleared before principal is reduced.
                    if loan.outstanding < before_outstanding {
                        assert_eq!(loan.interest_accrued, 0, "principal paid before interest");
                    }
                    // Invariant: the loan is closed only when fully repaid.
                    if loan.closed {
                        assert_eq!(loan.outstanding, 0);
                        assert_eq!(loan.interest_accrued, 0);
                    }
                }
            }
            Step::Extend { extra_ledgers } => {
                let before_deadline = loan.due_ledger;
                let before_count = loan.extension_count;
                let outcome = loan.extend(extra_ledgers, liq_threshold_bps, max_extensions);
                if outcome == Outcome::Ok {
                    // Invariant: an accepted extension advances the deadline and
                    // increments the count, staying within the configured limit.
                    assert!(loan.due_ledger > before_deadline, "deadline did not advance");
                    assert_eq!(loan.extension_count, before_count + 1);
                    assert!(loan.extension_count <= max_extensions);
                } else {
                    // Invariant: a rejected extension leaves state untouched.
                    assert_eq!(loan.due_ledger, before_deadline);
                    assert_eq!(loan.extension_count, before_count);
                }
            }
        }
    }

    // Invariant: after the whole sequence the loan is either open with a
    // non-negative balance or closed with a zero balance.
    assert!(loan.outstanding >= 0);
    assert!(loan.interest_accrued >= 0);
    if loan.closed {
        assert_eq!(loan.outstanding, 0);
        assert_eq!(loan.interest_accrued, 0);
    }
});
