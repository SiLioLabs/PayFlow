use crate::caps::MAX_PAUSE_REASON_BYTES;
use crate::errors::{ContractError, ContractErrorExt};
use crate::events;
use crate::merchant_stats;
use crate::DataKey;
use crate::MerchantProfile;
use crate::{
    MAX_BATCH_SIZE_CEILING, MAX_MERCHANT_METADATA_HASH_LEN, MAX_MERCHANT_NAME_LEN,
    MAX_WHITELIST_BATCH_SIZE, MERCHANT_STATE_TTL_LEDGERS,
    MAX_WHITELIST_BATCH_SIZE, MERCHANT_STATE_TTL_LEDGERS, SUBSCRIPTION_TTL_LEDGERS,
};
use soroban_sdk::{Address, Env, String, Vec};

// ─────────────────────────────────────────────────────────────
// Whitelist batch limit
// ─────────────────────────────────────────────────────────────
//
// Design note (CONTRACT-16 follow-up):
//
// Whitelist batches get their *own* configurable cap rather than reusing
// `DataKey::MaxBatchSize` (which bounds `batch_charge` / `batch_extend_*`).
// The two batch families have very different per-entry costs — a whitelist
// entry is a handful of persistent writes plus one event, while a charge
// entry performs token `transfer_from` calls — so a single shared knob would
// force operators to tune the cheap path down whenever they tune the
// expensive one down (and vice versa). Keeping them separate lets admins size
// each batch against its real instruction cost.
//
// Both knobs share `MAX_BATCH_SIZE_CEILING` so no configuration can produce an
// unbounded batch, and the default here stays at the historical
// `MAX_WHITELIST_BATCH_SIZE` (50) so behaviour is unchanged until an admin
// deliberately opts into a different value.

/// Returns the effective whitelist batch cap, defaulting to
/// `MAX_WHITELIST_BATCH_SIZE` (50) when no override has been configured.
pub fn get_max_whitelist_batch_size(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::MaxWhitelistBatchSize)
        .unwrap_or(MAX_WHITELIST_BATCH_SIZE)
}

/// Sets the whitelist batch cap. Callers must gate this on admin auth.
///
/// Panics with `InvalidBatchSize` when `size` is zero (which would brick the
/// admin batch entrypoints) or above `MAX_BATCH_SIZE_CEILING`.
pub fn set_max_whitelist_batch_size(env: &Env, size: u32) {
    if size == 0 || size > MAX_BATCH_SIZE_CEILING {
        env.panic_with_error(ContractError::InvalidBatchSize);
    }
    env.storage()
        .instance()
        .set(&DataKey::MaxWhitelistBatchSize, &size);
}

/// Panics with `BatchTooLarge` when `len` exceeds the configured whitelist cap.
pub fn require_batch_within_limit(env: &Env, len: u32) {
    if len > get_max_whitelist_batch_size(env) {
        env.panic_with_error(ContractError::BatchTooLarge);
    }
}

/// Checks if a merchant is whitelisted.
pub fn is_whitelisted(env: &Env, merchant: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::MerchantWhitelist(merchant.clone()))
}

/// Returns the total count of whitelisted merchants in the index.
pub fn get_whitelist_size(env: &Env) -> u32 {
    env.storage()
        .persistent()
        .get(&DataKey::WhitelistIndexSize)
        .unwrap_or(0u32)
}

/// Adds a merchant to the whitelist.
///
/// # Idempotency (Issue #1236)
///
/// If the merchant is already whitelisted, this is a no-op: no storage is
/// written and no `merchant_added` event is emitted — the same event-suppression
/// rule that `freeze` / `unfreeze` follow (Issue #820). Returns `true` when the
/// merchant was actually added and `false` when the call was a no-op, so batch
/// callers can count real state changes instead of entries processed.
pub fn add_merchant(env: &Env, merchant: &Address) -> bool {
    if is_whitelisted(env, merchant) {
        return false;
    }
    let key = DataKey::MerchantWhitelist(merchant.clone());
    env.storage().persistent().set(&key, &true);
    env.storage().persistent().extend_ttl(
        &key,
        MERCHANT_STATE_TTL_LEDGERS,
        MERCHANT_STATE_TTL_LEDGERS,
    );

    let size = get_whitelist_size(env);
    let index_key = DataKey::WhitelistIndex(size);
    env.storage().persistent().set(&index_key, merchant);
    env.storage().persistent().extend_ttl(
        &index_key,
        MERCHANT_STATE_TTL_LEDGERS,
        MERCHANT_STATE_TTL_LEDGERS,
    );

    // Write reverse index so remove_merchant can look up the slot in O(1).
    let slot_key = DataKey::WhitelistIndexSlot(merchant.clone());
    env.storage().persistent().set(&slot_key, &size);
    env.storage().persistent().extend_ttl(
        &slot_key,
        MERCHANT_STATE_TTL_LEDGERS,
        MERCHANT_STATE_TTL_LEDGERS,
    );

    let size_key = DataKey::WhitelistIndexSize;
    env.storage().persistent().set(&size_key, &(size + 1));
    env.storage().persistent().extend_ttl(
        &size_key,
        MERCHANT_STATE_TTL_LEDGERS,
        MERCHANT_STATE_TTL_LEDGERS,
    );

    merchant_stats::index_merchant(env, merchant);
    events::publish_merchant_added(env, merchant);
    true
}

/// Removes a merchant from the whitelist.
///
/// # Idempotency (Issue #1236)
///
/// If the merchant is not currently whitelisted, this is a no-op: no storage
/// is modified and no `merchant_removed` event is emitted — the same
/// event-suppression rule that `freeze` / `unfreeze` follow (Issue #820).
/// Returns `true` when the merchant was actually removed and `false` when the
/// call was a no-op, so batch callers can count real state changes instead of
/// entries processed.
pub fn remove_merchant(env: &Env, merchant: &Address) -> bool {
    if !is_whitelisted(env, merchant) {
        return false;
    }
    env.storage()
        .persistent()
        .remove(&DataKey::MerchantWhitelist(merchant.clone()));

    let size = get_whitelist_size(env);
    if size > 0 {
        // O(1) lookup via reverse index; fall back to full scan only for
        // entries written before the WhitelistIndexSlot variant existed.
        let slot_key = DataKey::WhitelistIndexSlot(merchant.clone());
        let maybe_slot: Option<u32> = env.storage().persistent().get(&slot_key);
        if let Some(i) = maybe_slot {
            let last_idx = size - 1;
            if i != last_idx {
                // Swap the last entry into the vacated slot.
                let last_key = DataKey::WhitelistIndex(last_idx);
                if let Some(last_addr) = env.storage().persistent().get::<_, Address>(&last_key) {
                    env.storage()
                        .persistent()
                        .set(&DataKey::WhitelistIndex(i), &last_addr);
                    env.storage().persistent().extend_ttl(
                        &DataKey::WhitelistIndex(i),
                        1555200,
                        1555200,
                    );
                    env.storage().persistent().extend_ttl(
                        &DataKey::WhitelistIndex(i),
                        MERCHANT_STATE_TTL_LEDGERS,
                        MERCHANT_STATE_TTL_LEDGERS,
                    );
                    // Update the reverse index for the moved merchant.
                    let moved_slot_key = DataKey::WhitelistIndexSlot(last_addr);
                    env.storage().persistent().set(&moved_slot_key, &i);
                    env.storage().persistent().extend_ttl(
                        &moved_slot_key,
                        MERCHANT_STATE_TTL_LEDGERS,
                        MERCHANT_STATE_TTL_LEDGERS,
                    );
                }
            }
            env.storage()
                .persistent()
                .remove(&DataKey::WhitelistIndex(last_idx));
            env.storage().persistent().remove(&slot_key);
            let size_key = DataKey::WhitelistIndexSize;
            env.storage().persistent().set(&size_key, &(size - 1));
            env.storage().persistent().extend_ttl(
                &size_key,
                MERCHANT_STATE_TTL_LEDGERS,
                MERCHANT_STATE_TTL_LEDGERS,
            );
        } else {
            // Legacy path: no reverse index entry — fall back to linear scan.
            for i in 0..size {
                let key = DataKey::WhitelistIndex(i);
                if let Some(addr) = env.storage().persistent().get::<_, Address>(&key) {
                    if addr == *merchant {
                        let last_idx = size - 1;
                        if i != last_idx {
                            let last_key = DataKey::WhitelistIndex(last_idx);
                            if let Some(last_addr) =
                                env.storage().persistent().get::<_, Address>(&last_key)
                            {
                                env.storage().persistent().set(&key, &last_addr);
                                env.storage().persistent().extend_ttl(
                                    &key,
                                    MERCHANT_STATE_TTL_LEDGERS,
                                    MERCHANT_STATE_TTL_LEDGERS,
                                );
                                // Also write the reverse index for the moved entry.
                                let moved_slot_key = DataKey::WhitelistIndexSlot(last_addr);
                                env.storage().persistent().set(&moved_slot_key, &i);
                                env.storage().persistent().extend_ttl(
                                    &moved_slot_key,
                                    MERCHANT_STATE_TTL_LEDGERS,
                                    MERCHANT_STATE_TTL_LEDGERS,
                                );
                            }
                        }
                        env.storage()
                            .persistent()
                            .remove(&DataKey::WhitelistIndex(last_idx));
                        let size_key = DataKey::WhitelistIndexSize;
                        env.storage().persistent().set(&size_key, &(size - 1));
                        env.storage().persistent().extend_ttl(
                            &size_key,
                            MERCHANT_STATE_TTL_LEDGERS,
                            MERCHANT_STATE_TTL_LEDGERS,
                        );
                        break;
                    }
                }
            }
        }
    }

    merchant_stats::unindex_merchant(env, merchant);

    events::publish_merchant_removed(env, merchant);
    crate::fee::clear_merchant_fee_recipient(env, merchant);
    true
}

/// Returns a paginated vector of whitelisted merchants.
///
/// `limit` is clamped to [`crate::caps::WHITELIST_PAGE_SIZE`] before the offset
/// arithmetic, and the `offset + page` addition is saturating, so no
/// `(offset, limit)` pair (including `u32::MAX`) can trap. `limit == 0`
/// returns an empty page, matching the other `*_page` readers.
pub fn get_whitelist_page(env: &Env, offset: u32, limit: u32) -> Vec<Address> {
    let size = get_whitelist_size(env);
    let page = crate::caps::effective_page_size(Some(limit), crate::caps::WHITELIST_PAGE_SIZE);
    if offset >= size || page == 0 {
        return Vec::new(env);
    }
    let end = offset.saturating_add(page).min(size);
    let mut out = Vec::new(env);
    for i in offset..end {
        let key = DataKey::WhitelistIndex(i);
        if let Some(addr) = env.storage().persistent().get::<_, Address>(&key) {
            out.push_back(addr);
        }
    }
    out
}

/// Checks if the merchant whitelist is currently enabled. Defaults to true.
pub fn is_whitelist_enabled(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::WhitelistEnabled)
        .unwrap_or(true)
}

/// Enables or disables the merchant whitelist.
pub fn set_whitelist_enabled(env: &Env, enabled: bool) {
    env.storage()
        .instance()
        .set(&DataKey::WhitelistEnabled, &enabled);
}

/// Checks if a merchant is frozen. Independent of whitelist status.
pub fn is_frozen(env: &Env, merchant: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::MerchantFrozen(merchant.clone()))
}

/// Freezes a merchant, blocking new subscriptions. Idempotent.
///
/// # Idempotency (Issue #820)
///
/// If the merchant is already frozen, this is a no-op: no storage is
/// written and no event is emitted. This prevents event spam when
/// keepers or admin scripts retry freeze calls.
///
/// # TTL (Issue #821)
///
/// Both `MerchantFrozen` and `MerchantFreezeReason` are extended to the same
/// 1 555 200-ledger window used by `add_merchant` for whitelist entries (~90
/// days at 5 s/ledger). Without this extension the keys archive at the SDK
/// default live-until, which silently allows a banned merchant to subscribe
/// again without any operator action — a security-relevant state lapse.
pub fn freeze(env: &Env, merchant: &Address, reason: Option<soroban_sdk::String>) {
    if is_frozen(env, merchant) {
        return;
    }

    if let Some(r) = &reason {
        if r.len() > MAX_PAUSE_REASON_BYTES {
            env.panic_with_error(crate::errors::ContractError::FreezeReasonTooLong);
        }
        let reason_key = DataKey::MerchantFreezeReason(merchant.clone());
        env.storage().persistent().set(&reason_key, r);
        env.storage().persistent().extend_ttl(
            &reason_key,
            MERCHANT_STATE_TTL_LEDGERS,
            MERCHANT_STATE_TTL_LEDGERS,
        );
    }

    let frozen_key = DataKey::MerchantFrozen(merchant.clone());
    env.storage().persistent().set(&frozen_key, &true);
    env.storage().persistent().extend_ttl(
        &frozen_key,
        MERCHANT_STATE_TTL_LEDGERS,
        MERCHANT_STATE_TTL_LEDGERS,
    );

    merchant_stats::index_merchant(env, merchant);
    events::publish_merchant_frozen(env, merchant);
    crate::fee::clear_merchant_fee_recipient(env, merchant);
}

/// Unfreezes a merchant, allowing new subscriptions again. Idempotent.
///
/// # Idempotency (Issue #820)
///
/// If the merchant is not currently frozen, this is a no-op: no storage is
/// modified and no event is emitted. This prevents event spam when
/// keepers or admin scripts retry unfreeze calls.
pub fn unfreeze(env: &Env, merchant: &Address) {
    if !is_frozen(env, merchant) {
        return;
    }

    env.storage()
        .persistent()
        .remove(&DataKey::MerchantFrozen(merchant.clone()));
    env.storage()
        .persistent()
        .remove(&DataKey::MerchantFreezeReason(merchant.clone()));
    events::publish_merchant_unfrozen(env, merchant);
}

pub fn get_freeze_reason(env: &Env, merchant: &Address) -> Option<soroban_sdk::String> {
    env.storage()
        .persistent()
        .get(&DataKey::MerchantFreezeReason(merchant.clone()))
}

/// Sets or replaces the optional profile for `merchant`.
///
/// `name` is capped at `MAX_MERCHANT_NAME_LEN` (64 bytes) and `metadata_hash`
/// at `MAX_MERCHANT_METADATA_HASH_LEN` (128 bytes). Callers must gate this on
/// merchant auth.
pub fn set_merchant_profile(
    env: &Env,
    merchant: &Address,
    name: String,
    metadata_hash: String,
) {
    if name.len() > MAX_MERCHANT_NAME_LEN {
        env.panic_with_error(ContractErrorExt::MerchantNameTooLong);
    }
    if metadata_hash.len() > MAX_MERCHANT_METADATA_HASH_LEN {
        env.panic_with_error(ContractErrorExt::MerchantMetadataHashTooLong);
        env.panic_with_error(crate::errors::ContractErrorExt::MerchantNameTooLong);
    }
    if metadata_hash.len() > MAX_MERCHANT_METADATA_HASH_LEN {
        env.panic_with_error(crate::errors::ContractErrorExt::MerchantMetadataHashTooLong);
    }

    let profile = MerchantProfile {
        name: name.clone(),
        metadata_hash: metadata_hash.clone(),
    };
    let key = DataKey::MerchantProfile(merchant.clone());
    env.storage().persistent().set(&key, &profile);
    env.storage().persistent().extend_ttl(
        &key,
        crate::SUBSCRIPTION_TTL_LEDGERS,
        crate::SUBSCRIPTION_TTL_LEDGERS,
        SUBSCRIPTION_TTL_LEDGERS,
        SUBSCRIPTION_TTL_LEDGERS,
    );

    events::publish_merchant_profile_set(env, merchant, &name, &metadata_hash);
}

/// Returns the on-chain profile for `merchant`, or `None` when unset.
pub fn get_merchant_profile(env: &Env, merchant: &Address) -> Option<MerchantProfile> {
    env.storage()
        .persistent()
        .get(&DataKey::MerchantProfile(merchant.clone()))
}
