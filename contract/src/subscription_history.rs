use soroban_sdk::{Address, Env, Vec};

use crate::{ChargeRecord, DataKey, SUBSCRIPTION_TTL_LEDGERS};

/// Maximum number of charge records retained per subscriber.
const MAX_HISTORY: u32 = 12;

/// Returns the detailed charge records for a subscriber (oldest → newest).
///
/// Reads the v4 `ChargeHistoryV2` key when present. When only the legacy
/// timestamp-only `ChargeHistory` key exists (pre-v4 storage or an unmigrated
/// slot), each timestamp is returned as a record with `amount = 0` and
/// `fee = 0` so callers keep working before `migrate()` runs.
pub fn get_charge_history_detailed(env: &Env, user: &Address) -> Vec<ChargeRecord> {
    let v2_key = DataKey::ChargeHistoryV2(user.clone());
    if let Some(records) = env
        .storage()
        .persistent()
        .get::<_, Vec<ChargeRecord>>(&v2_key)
    {
        return records;
    }

    let legacy_key = DataKey::ChargeHistory(user.clone());
    let legacy: Option<Vec<u64>> = env.storage().persistent().get(&legacy_key);
    let mut records: Vec<ChargeRecord> = Vec::new(env);
    if let Some(timestamps) = legacy {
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

/// Returns the stored charge timestamps for a subscriber (oldest → newest).
pub fn get_charge_history(env: &Env, user: &Address) -> Vec<u64> {
    let records = get_charge_history_detailed(env, user);
    let mut timestamps: Vec<u64> = Vec::new(env);
    for record in records.iter() {
        timestamps.push_back(record.timestamp);
    }
    timestamps
}

/// Returns the count of stored charge entries for a subscriber.
pub fn get_charge_history_count(env: &Env, user: &Address) -> u32 {
    get_charge_history_detailed(env, user).len()
}

/// Appends a charge record to the subscriber's charge history.
/// Drops the oldest entry when the buffer exceeds `MAX_HISTORY`.
///
/// Any legacy timestamp-only entry is folded into the new v4 buffer and the
/// legacy key is removed, so one charge never leaves two history keys behind.
pub fn record_charge(env: &Env, user: &Address, timestamp: u64, amount: i128, fee: i128) {
    let mut history = get_charge_history_detailed(env, user);

    if history.len() >= MAX_HISTORY {
        // Remove the oldest entry (index 0)
        let mut trimmed: Vec<ChargeRecord> = Vec::new(env);
        for i in 1..history.len() {
            trimmed.push_back(history.get(i).unwrap());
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

    let legacy_key = DataKey::ChargeHistory(user.clone());
    if env.storage().persistent().has(&legacy_key) {
        env.storage().persistent().remove(&legacy_key);
    }
}

/// Converts a subscriber's legacy timestamp-only charge history into the v4
/// detailed format during `migrate()`. Legacy timestamps are kept as-is with
/// `amount = 0` and `fee = 0` because those values were never stored.
///
/// Returns `true` when a legacy entry was converted. Already-migrated or
/// history-less users return `false`, so repeated calls are safe.
pub fn migrate_charge_history(env: &Env, user: &Address) -> bool {
    let v2_key = DataKey::ChargeHistoryV2(user.clone());
    if env.storage().persistent().has(&v2_key) {
        return false;
    }

    let legacy_key = DataKey::ChargeHistory(user.clone());
    let legacy: Option<Vec<u64>> = env.storage().persistent().get(&legacy_key);
    let timestamps = match legacy {
        Some(timestamps) => timestamps,
        None => return false,
    };

    if timestamps.len() == 0 {
        env.storage().persistent().remove(&legacy_key);
        return false;
    }

    let mut records: Vec<ChargeRecord> = Vec::new(env);
    for timestamp in timestamps.iter() {
        records.push_back(ChargeRecord {
            timestamp,
            amount: 0,
            fee: 0,
        });
    }

    env.storage().persistent().set(&v2_key, &records);
    env.storage().persistent().extend_ttl(
        &v2_key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
    env.storage().persistent().remove(&legacy_key);
    true
}

/// Removes the ChargeHistory entries for a subscriber entirely.
pub fn prune_charge_history(env: &Env, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistory(user.clone()));
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistoryV2(user.clone()));
}

/// Returns the current TTL (in ledgers) of the active ChargeHistory entry, or 0 if absent.
pub fn get_charge_history_ttl(_env: &Env, _user: &Address) -> u32 {
    #[cfg(any(test, feature = "testutils"))]
    {
        use soroban_sdk::testutils::storage::Persistent;
        let v2_key = DataKey::ChargeHistoryV2(_user.clone());
        if _env.storage().persistent().has(&v2_key) {
            return _env.storage().persistent().get_ttl(&v2_key);
        }
        let key = DataKey::ChargeHistory(_user.clone());
        if _env.storage().persistent().has(&key) {
            _env.storage().persistent().get_ttl(&key)
        } else {
            0
        }
    }
    #[cfg(not(any(test, feature = "testutils")))]
    {
        0
    }
}

/// Clears the stored charge history for a subscriber.
pub fn clear_charge_history(env: &Env, user: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistory(user.clone()));
    env.storage()
        .persistent()
        .remove(&DataKey::ChargeHistoryV2(user.clone()));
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
            ordered_history.push_back(history.get(i).unwrap());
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

    let end = if offset + effective_limit > total_ordered {
        total_ordered
    } else {
        offset + effective_limit
    };

    for i in offset..end {
        page.push_back(ordered_history.get(i).unwrap());
    }

    page
}
