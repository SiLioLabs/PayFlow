use soroban_sdk::Env;

use crate::events;
use crate::DataKey;

pub const DEFAULT_MIN_AMOUNT: i128 = 1;

/// Returns the minimum recurring and pay-per-use amount in token base units.
pub fn get_min_amount(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::MinAmount)
        .unwrap_or(DEFAULT_MIN_AMOUNT)
}

/// Persists the minimum amount and emits the corresponding configuration event.
pub fn set_min_amount(env: &Env, amount: i128) {
    let old = get_min_amount(env);
    env.storage().instance().set(&DataKey::MinAmount, &amount);
    events::publish_min_amount_set(env, old, amount);
}
