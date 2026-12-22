'use strict';

/**
 * Loan state machine.
 *
 * Thin compatibility wrapper around the single source of truth in
 * `src/loanStateMachine.ts`. The transition table, state list and error
 * type all live there; this module only re-exports them in the CommonJS
 * shape that legacy service-layer code expects.
 */

const {
  LOAN_STATES,
  TRANSITIONS,
  INVALID_LOAN_TRANSITION_CODE,
  InvalidLoanTransitionError,
  isKnownState,
  canTransition,
  assertTransition,
} = require('../loanStateMachine');

const VALID_TRANSITIONS = TRANSITIONS;
const ERROR_CODE = INVALID_LOAN_TRANSITION_CODE;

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

  static allowedTransitions(fromState) {
    return VALID_TRANSITIONS[fromState] || [];
  }

  static canTransition(fromState, toState) {
    return canTransition(fromState, toState);
  }

  /**
   * Guard used by service methods. Throws a typed error when the
   * transition is not permitted by the state diagram.
   */
  static assertTransition(fromState, toState) {
    return assertTransition(fromState, toState);
  }
}

module.exports = {
  LOAN_STATES,
  VALID_TRANSITIONS,
  ERROR_CODE,
  InvalidLoanTransitionError,
  LoanStateMachine,
};
