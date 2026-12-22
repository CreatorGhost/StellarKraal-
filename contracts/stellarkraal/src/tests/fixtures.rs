//! Shared test fixtures for the StellarKraal contract test suite.
//!
//! Every per-feature test module under `tests/` imports `setup`, `init` and
//! `MockToken` from here so that the environment bootstrap lives in exactly
//! one place.

use crate::*;
use soroban_sdk::{Address, Env};

#[contract]
pub struct MockToken;

#[contractimpl]
impl MockToken {
    pub fn transfer(_env: Env, _from: Address, _to: Address, _amount: i128) {}
    pub fn balance(_env: Env, _id: Address) -> i128 {
        0
    }
}

/// Register the contract plus a mock token and generate the standard set of
/// actors used by the tests.
pub fn setup() -> (Env, Address, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, StellarKraal);
    let admin = Address::generate(&env);
    let oracle = Address::generate(&env);
    let token = env.register_contract(None, MockToken);
    let treasury = Address::generate(&env);
    (env, contract_id, admin, oracle, token, treasury)
}

/// Initialize the contract with the default risk parameters used across the
/// suite (LTV 6000 bps, liquidation threshold 8000 bps, 1 oracle) and set the
/// default loan limits.
pub fn init(
    env: &Env,
    contract_id: &Address,
    admin: &Address,
    oracle: &Address,
    token: &Address,
    treasury: &Address,
) {
    let client = StellarKraalClient::new(env, contract_id);
    client.initialize(admin, oracle, token, treasury, &6000u32, &8000u32, &1u32);
    client.set_loan_limits(admin, &1i128, &DEFAULT_MAX_LOAN);
}
