use soroban_sdk::unwrap::UnwrapOptimized;
use soroban_sdk::{Address, Env, Vec};

use crate::{ChargeRecord, DataKey, SUBSCRIPTION_TTL_LEDGERS};

/// Maximum number of charge entries retained per subscriber.
const MAX_HISTORY: u32 = 12;

/// Reads the legacy timestamp-only history, if present.
fn get_legacy_history(env: &Env, user: &Address) -> Option<Vec<u64>> {
    env.storage()
        .persistent()
        .get(&DataKey::ChargeHistory(user.clone()))
}

/// Reads the detailed history, if the subscriber has been written or migrated
/// to the v5 schema.
fn get_detailed_raw(env: &Env, user: &Address) -> Option<Vec<ChargeRecord>> {
    env.storage()
        .persistent()
        .get(&DataKey::ChargeHistoryV2(user.clone()))
}

/// Returns the stored charge timestamps for a subscriber (oldest -> newest).
///
/// Compatibility getter: reads the v5 detailed records when present and falls
/// back to the legacy timestamp vector for unmigrated subscribers.
pub fn get_charge_history(env: &Env, user: &Address) -> Vec<u64> {
    if let Some(records) = get_detailed_raw(env, user) {
        let mut timestamps = Vec::new(env);
        for record in records.iter() {
            timestamps.push_back(record.timestamp);
        }
        return timestamps;
    }
    get_legacy_history(env, user).unwrap_or_else(|| Vec::new(env))
}

/// Returns the detailed charge records for a subscriber (oldest -> newest).
///
/// Legacy timestamp-only entries are returned with `amount = 0, fee = 0` until
/// the v4 -> v5 migration converts them.
pub fn get_charge_history_detailed(env: &Env, user: &Address) -> Vec<ChargeRecord> {
    if let Some(records) = get_detailed_raw(env, user) {
        return records;
    }
    let mut records = Vec::new(env);
    if let Some(timestamps) = get_legacy_history(env, user) {
        for timestamp in timestamps.iter() {
            records.push_back(ChargeRecord {
                timestamp,
                amount: 0,
                fee: 0,
            });
        }
    }
    records
}

/// Returns the count of stored charge entries for a subscriber.
pub fn get_charge_history_count(env: &Env, user: &Address) -> u32 {
    if let Some(records) = get_detailed_raw(env, user) {
        return records.len();
    }
    match get_legacy_history(env, user) {
        Some(history) => history.len(),
        None => 0,
    }
}

/// Appends a charge record to the subscriber's history.
/// Drops the oldest entry when the buffer exceeds `MAX_HISTORY`.
///
/// Writes to `DataKey::ChargeHistoryV2` and removes the legacy timestamp key,
/// so a subscriber never holds both shapes after a new charge.
pub fn record_charge(env: &Env, user: &Address, timestamp: u64, amount: i128, fee: i128) {
    let mut history = get_charge_history_detailed(env, user);

    if history.len() >= MAX_HISTORY {
        // Remove the oldest entry (index 0)
        let mut trimmed: Vec<ChargeRecord> = Vec::new(env);
        for i in 1..history.len() {
            // Safety: `i < history.len()` by the loop range.
            trimmed.push_back(history.get(i).unwrap_optimized());
        }
        history = trimmed;
    }

    history.push_back(ChargeRecord {
        timestamp,
        amount,
        fee,
    });

    let key = DataKey::ChargeHistoryV2(user.clone());
    env.storage().persistent().set(&key, &history);
    env.storage().persistent().extend_ttl(
        &key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistory(user.clone()));
}

/// Converts a legacy timestamp-only history entry to the v5 detailed shape.
///
/// Idempotent: does nothing when `ChargeHistoryV2` already exists or when the
/// subscriber has no legacy history. Returns `true` when a legacy entry was
/// converted.
pub fn migrate_charge_history(env: &Env, user: &Address) -> bool {
    let detailed_key = DataKey::ChargeHistoryV2(user.clone());
    if env.storage().persistent().has(&detailed_key) {
        return false;
    }
    let legacy_key = DataKey::ChargeHistory(user.clone());
    let Some(timestamps) = env.storage().persistent().get::<_, Vec<u64>>(&legacy_key) else {
        return false;
    };

    let mut records = Vec::new(env);
    for timestamp in timestamps.iter() {
        records.push_back(ChargeRecord {
            timestamp,
            amount: 0,
            fee: 0,
        });
    }
    if !records.is_empty() {
        env.storage().persistent().set(&detailed_key, &records);
        env.storage().persistent().extend_ttl(
            &detailed_key,
            SUBSCRIPTION_TTL_LEDGERS / 2,
            SUBSCRIPTION_TTL_LEDGERS,
        );
    }
    env.storage().persistent().remove(&legacy_key);
    true
}

/// ChargeHistory TTL helper.
///
/// - Test/testutils: real persistent TTL of the present key (`ChargeHistoryV2`
///   first, then legacy `ChargeHistory`), or `0` if neither exists.
/// - Production: always `0`. Soroban does not expose `get_ttl()` on-chain;
///   callers must not treat `0` as “expired” or as a measured remaining TTL.
#[cfg(any(test, feature = "testutils"))]
pub fn get_charge_history_ttl(_env: &Env, _user: &Address) -> u32 {
    #[cfg(any(test, feature = "testutils"))]
    {
        use soroban_sdk::testutils::storage::Persistent;
        let detailed_key = DataKey::ChargeHistoryV2(_user.clone());
        if _env.storage().persistent().has(&detailed_key) {
            return _env.storage().persistent().get_ttl(&detailed_key);
        }
        let legacy_key = DataKey::ChargeHistory(_user.clone());
        if _env.storage().persistent().has(&legacy_key) {
            return _env.storage().persistent().get_ttl(&legacy_key);
        }
        0
    }
    #[cfg(not(any(test, feature = "testutils")))]
    {
        0
    }
}

/// Clears the stored charge history for a subscriber (both key shapes).
pub fn clear_charge_history(env: &Env, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistoryV2(user.clone()));
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistory(user.clone()));
}

/// Returns a paginated slice of charge timestamps for a subscriber.
/// `limit` is capped at 12. If `ascending` is false, records are returned in descending order (newest first).
pub fn get_charge_history_page(
    env: &Env,
    user: &Address,
    offset: u32,
    limit: u32,
    ascending: bool,
) -> Vec<u64> {
    let history = get_charge_history(env, user);
    let mut ordered_history = Vec::new(env);

    let total = history.len();
    if !ascending && total > 0 {
        let mut i = total;
        while i > 0 {
            i -= 1;
            // Safety: `i` starts below `total == history.len()` and only
            // decreases while non-negative, so it is a valid index.
            ordered_history.push_back(history.get(i).unwrap_optimized());
        }
    } else {
        ordered_history = history;
    }

    let mut page = Vec::new(env);

    let effective_limit = if limit > MAX_HISTORY {
        MAX_HISTORY
    } else {
        limit
    };

    let total_ordered = ordered_history.len();
    if offset >= total_ordered {
        return page;
    }

    let start = u64::from(offset);
    let end = (start + u64::from(effective_limit)).min(u64::from(total_ordered));
    let mut index = start;
    while index < end {
        // Safety: `offset < total_ordered` was checked above and
        // `end <= total_ordered`, so `index` is in range and fits in u32
        // because it is bounded by the vector length.
        page.push_back(ordered_history.get(index as u32).unwrap_optimized());
        index += 1;
    }

    page
}

/// Transfers the charge history from one subscriber to another.
/// Moves the detailed entry when present, otherwise the legacy entry, clears
/// the old address's keys, and extends TTL.
pub fn transfer_charge_history(env: &Env, old_user: &Address, new_user: &Address) {
    let old_detailed = DataKey::ChargeHistoryV2(old_user.clone());
    let new_detailed = DataKey::ChargeHistoryV2(new_user.clone());
    let old_legacy = DataKey::ChargeHistory(old_user.clone());
    let new_legacy = DataKey::ChargeHistory(new_user.clone());

    if let Some(records) = env
        .storage()
        .persistent()
        .get::<DataKey, Vec<ChargeRecord>>(&old_detailed)
    {
        env.storage().persistent().set(&new_detailed, &records);
        env.storage().persistent().extend_ttl(
            &new_detailed,
            SUBSCRIPTION_TTL_LEDGERS / 2,
            SUBSCRIPTION_TTL_LEDGERS,
        );
    } else if let Some(history) = env
        .storage()
        .persistent()
        .get::<DataKey, Vec<u64>>(&old_legacy)
    {
        env.storage().persistent().set(&new_legacy, &history);
        env.storage().persistent().extend_ttl(
            &new_legacy,
            SUBSCRIPTION_TTL_LEDGERS / 2,
            SUBSCRIPTION_TTL_LEDGERS,
        );
    }

    // Clear the old address's history
    env.storage().persistent().remove(&old_detailed);
    env.storage().persistent().remove(&old_legacy);
}
