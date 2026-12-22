'use strict';

/**
 * Loan state machine.
 *
 * Re-exports the single source of truth from `src/loanStateMachine.ts`.
 * Documented state diagram:
 *
 *   pending  -> approved | active | cancelled
 *   approved -> active   | cancelled
 *   active   -> repaid   | liquidated | at_risk | defaulted
 *   at_risk  -> repaid   | liquidated | active   | defaulted
 *   defaulted-> liquidated | repaid
 *   repaid / liquidated / cancelled -> (terminal)
 */

const {
  LOAN_STATES,
  TRANSITIONS,
  InvalidLoanTransitionError,
  isKnownState,
  canTransition,
  assertTransition,
} = require('../loanStateMachine');

const VALID_TRANSITIONS = TRANSITIONS;

class LoanStateMachine {
  static get states() {
    return LOAN_STATES;
  }

  static get transitions() {
    return VALID_TRANSITIONS;
  }

  static isKnownState(state) {
    return isKnownState(state);
  }

  static canTransition(fromState, toState) {
    return canTransition(fromState, toState);
  }

  static assertTransition(fromState, toState) {
    return assertTransition(fromState, toState);
  }

  static nextStates(fromState) {
    return VALID_TRANSITIONS[fromState] ? [...VALID_TRANSITIONS[fromState]] : [];
  }
}

module.exports = {
  LOAN_STATES,
  VALID_TRANSITIONS,
  LoanStateMachine,
  InvalidLoanTransitionError,
};
