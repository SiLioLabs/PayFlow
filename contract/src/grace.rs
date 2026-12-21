use crate::{
    caps::PENDING_PROPOSAL_TTL_LEDGERS, DataKey, Subscription, SUBSCRIPTION_TTL_LEDGERS,
};
use soroban_sdk::Env;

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
    let grace_period = get_grace_period(env);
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
    if seconds > u64::MAX / 2 {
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
