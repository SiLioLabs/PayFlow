use crate::errors::ContractErrorExt;
use crate::{
    caps::PENDING_PROPOSAL_TTL_LEDGERS, DataKey, Subscription, MERCHANT_STATE_TTL_LEDGERS,
    SUBSCRIPTION_TTL_LEDGERS,
};
use soroban_sdk::{Address, Env};

/// Largest grace period any layer accepts. Mirrors the overflow guard on the
/// contract-wide proposal flow: `last_charged + interval + grace_period` must
/// stay safely inside `u64` without wrapping.
pub const MAX_GRACE_PERIOD_SECONDS: u64 = u64::MAX / 2;

pub fn get_grace_period(env: &Env) -> u64 {
    if let Some(seconds) = env.storage().instance().get(&DataKey::GracePeriod) {
        let lower = SUBSCRIPTION_TTL_LEDGERS / 2;
        let upper = SUBSCRIPTION_TTL_LEDGERS;
        env.storage().instance().extend_ttl(lower, upper);
        seconds
    } else {
        0
    }
}

/// Returns `true` when a subscription's grace window has definitively closed:
/// grace_period > 0 AND now > last_charged + interval + grace_period.
/// Uses the same math as charge/batch_charge paths.
/// See docs/SUBSCRIBER-LIFECYCLE.md for the single recovery rule:
/// cancel is always allowed; re-subscribe to restore chargeability.
pub fn is_grace_lapsed(env: &Env, sub: &Subscription) -> bool {
    let grace_period = get_effective_grace_period(env, &sub.merchant);
    if grace_period == 0 {
        return false;
    }
    let now = env.ledger().timestamp();
    // Checked arithmetic: an extreme interval or grace_period must not wrap
    // u64 and flip the comparison. Saturate to u64::MAX on overflow — any
    // timestamp that would require an overflowed sum is definitively in the
    // future, so the grace window is NOT yet lapsed.
    let next = sub.last_charged.saturating_add(sub.interval);
    let deadline = next.saturating_add(grace_period);
    now > deadline
}

/// Proposes a new contract-wide grace period.
pub fn propose_grace_period(env: &Env, seconds: u64) {
    if seconds > MAX_GRACE_PERIOD_SECONDS {
        env.panic_with_error(crate::errors::ContractError::ArithmeticOverflow);
    }
    crate::admin::require_admin(env);

    env.storage()
        .temporary()
        .set(&DataKey::PendingGracePeriod, &seconds);
    env.storage().temporary().extend_ttl(
        &DataKey::PendingGracePeriod,
        PENDING_PROPOSAL_TTL_LEDGERS,
        PENDING_PROPOSAL_TTL_LEDGERS,
    );
    crate::events::publish_grace_period_proposed(env, seconds);
}

/// Commits a pending grace period proposal.
pub fn commit_grace_period(env: &Env) {
    crate::admin::require_admin(env);

    let seconds: u64 = env
        .storage()
        .temporary()
        .get(&DataKey::PendingGracePeriod)
        .unwrap_or_else(|| env.panic_with_error(crate::errors::ContractError::NoPendingProposal));

    env.storage()
        .temporary()
        .remove(&DataKey::PendingGracePeriod);

    env.storage()
        .instance()
        .set(&DataKey::GracePeriod, &seconds);

    let lower = SUBSCRIPTION_TTL_LEDGERS / 2;
    let upper = SUBSCRIPTION_TTL_LEDGERS;
    env.storage().instance().extend_ttl(lower, upper);

    crate::events::publish_grace_period_committed(env, seconds);
}

/// Returns the admin-configured `(min_seconds, max_seconds)` bounds that
/// per-merchant grace period overrides must stay within. Defaults to
/// `(0, MAX_GRACE_PERIOD_SECONDS)` when governance has not set bounds.
pub fn get_grace_period_bounds(env: &Env) -> (u64, u64) {
    let min_seconds = env
        .storage()
        .instance()
        .get(&DataKey::MinMerchantGracePeriod)
        .unwrap_or(0u64);
    let max_seconds = env
        .storage()
        .instance()
        .get(&DataKey::MaxMerchantGracePeriod)
        .unwrap_or(MAX_GRACE_PERIOD_SECONDS);
    (min_seconds, max_seconds)
}

/// Admin-only: sets the allowed `[min_seconds, max_seconds]` range for
/// per-merchant grace period overrides. Panics with
/// `InvalidGracePeriodBounds` when the range is inverted or the upper bound
/// exceeds the overflow-safe grace cap.
pub fn set_grace_period_bounds(env: &Env, min_seconds: u64, max_seconds: u64) {
    crate::admin::require_admin(env);
    if min_seconds > max_seconds || max_seconds > MAX_GRACE_PERIOD_SECONDS {
        env.panic_with_error(ContractErrorExt::InvalidGracePeriodBounds);
    }
    env.storage()
        .instance()
        .set(&DataKey::MinMerchantGracePeriod, &min_seconds);
    env.storage()
        .instance()
        .set(&DataKey::MaxMerchantGracePeriod, &max_seconds);
    let lower = SUBSCRIPTION_TTL_LEDGERS / 2;
    let upper = SUBSCRIPTION_TTL_LEDGERS;
    env.storage().instance().extend_ttl(lower, upper);
    crate::events::publish_grace_period_bounds_set(env, min_seconds, max_seconds);
}

/// Returns `merchant`'s stored grace period override, or `None` when the
/// merchant inherits the contract-wide grace period.
pub fn get_merchant_grace_period(env: &Env, merchant: &Address) -> Option<u64> {
    env.storage()
        .persistent()
        .get(&DataKey::MerchantGracePeriod(merchant.clone()))
}

/// Returns the grace period applied to charges for `merchant`: its override
/// when set, otherwise the contract-wide `GracePeriod`.
pub fn get_effective_grace_period(env: &Env, merchant: &Address) -> u64 {
    get_merchant_grace_period(env, merchant).unwrap_or_else(|| get_grace_period(env))
}

/// Merchant-authenticated: sets or clears `merchant`'s grace period override.
/// `Some(seconds)` must be within the current admin-configured bounds;
/// `None` removes the override and restores the contract-wide fallback.
pub fn set_merchant_grace_period(env: &Env, merchant: &Address, seconds: Option<u64>) {
    merchant.require_auth();

    if let Some(value) = seconds {
        let (min_seconds, max_seconds) = get_grace_period_bounds(env);
        if value < min_seconds || value > max_seconds {
            env.panic_with_error(ContractErrorExt::MerchantGracePeriodOutOfBounds);
        }
    }

    let key = DataKey::MerchantGracePeriod(merchant.clone());
    match seconds {
        Some(value) => {
            env.storage().persistent().set(&key, &value);
            env.storage().persistent().extend_ttl(
                &key,
                MERCHANT_STATE_TTL_LEDGERS / 2,
                MERCHANT_STATE_TTL_LEDGERS,
            );
        }
        None => {
            env.storage().persistent().remove(&key);
        }
    }

    crate::events::publish_merchant_grace_period_set(env, merchant, seconds);
}
