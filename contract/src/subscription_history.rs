use soroban_sdk::{Address, Env, Vec};

use crate::DataKey;

/// Maximum number of charge timestamps retained per subscriber.
const MAX_HISTORY: u32 = 12;

/// Returns the stored charge timestamps for a subscriber (oldest → newest).
pub fn get_charge_history(env: &Env, user: &Address) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(&DataKey::ChargeHistory(user.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

/// Appends `timestamp` to the subscriber's charge history.
/// Drops the oldest entry when the buffer exceeds `MAX_HISTORY`.
pub fn record_charge(env: &Env, user: &Address, timestamp: u64) {
    let mut history = get_charge_history(env, user);

    if history.len() >= MAX_HISTORY {
        // Remove the oldest entry (index 0)
        let mut trimmed: Vec<u64> = Vec::new(env);
        for i in 1..history.len() {
            trimmed.push_back(history.get(i).unwrap());
        }
        history = trimmed;
    }

    history.push_back(timestamp);

    env.storage()
        .persistent()
        .set(&DataKey::ChargeHistory(user.clone()), &history);
}

/// Clears the stored charge history for a subscriber.
pub fn clear_charge_history(env: &Env, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistory(user.clone()));
}

/// Returns a paginated slice of charge timestamps for a subscriber.
/// `limit` is capped at 12.
pub fn get_charge_history_page(env: &Env, user: &Address, offset: u32, limit: u32) -> Vec<u64> {
    let history = get_charge_history(env, user);
    let mut page = Vec::new(env);

    let effective_limit = if limit > MAX_HISTORY {
        MAX_HISTORY
    } else {
        limit
    };

    let total = history.len();
    if offset >= total {
        return page;
    }

    let end = if offset + effective_limit > total {
        total
    } else {
        offset + effective_limit
    };

    for i in offset..end {
        page.push_back(history.get(i).unwrap());
    }

    page
}

/// Removes the most recent charge entry from the subscriber's charge history.
/// Returns silently if history is empty.
pub fn remove_last_charge(env: &Env, user: &Address) {
    let mut history = get_charge_history(env, user);

    if history.len() > 0 {
        // Remove the last entry
        let mut trimmed: Vec<u64> = Vec::new(env);
        for i in 0..(history.len() - 1) {
            trimmed.push_back(history.get(i).unwrap());
        }
        env.storage()
            .persistent()
            .set(&DataKey::ChargeHistory(user.clone()), &trimmed);
    }
}
