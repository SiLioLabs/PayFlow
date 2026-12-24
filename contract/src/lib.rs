#![no_std]
#![allow(clippy::inconsistent_digit_grouping)]

#[cfg(test)]
extern crate std;

// Note on Limits:
// Limit validation and constraints are modularized across:
// - `validation.rs` / `min_amount.rs`: Amount validation and the configurable minimum payment floor.
// - `min_interval.rs`: Minimum billing interval configuration.
// - `batch.rs`: Batch size limits (`MAX_BATCH_SIZE`, `MAX_BATCH_PAUSE_SUBSCRIPTIONS`, `MAX_WHITELIST_BATCH_SIZE`).
// - `spending_limit.rs`: Daily pay-per-use spending limits.

mod admin;
mod admin_api;
mod batch;
#[cfg(feature = "bench")]
#[path = "test/bench.rs"]
mod bench;
mod caps;
mod charge_exec;
mod errors;
mod events;
mod fee;
mod grace;
mod limits;
mod merchant_api;
mod merchant_stats;
mod migration;
mod migration_api;
mod min_amount;
mod min_interval;
mod multi_subscription;
mod plans;
mod referral;
mod referral_api;
#[cfg(test)]
#[path = "test/scenario.rs"]
mod scenario;
mod spending_limit;
mod storage;
mod subscriber_scan;
mod subscription_api;
mod subscription_count;
mod subscription_history;
mod subscription_metadata;
mod test;
#[cfg(test)]
#[path = "test/test_auth_matrix.rs"]
mod test_auth_matrix;
#[path = "test/test_freeze_matrix.rs"]
mod test_freeze_matrix;
#[cfg(test)]
#[path = "test/test_keeper.rs"]
mod test_keeper;
#[cfg(test)]
#[path = "test/test_migration.rs"]
mod test_migration;
#[cfg(test)]
#[path = "test/test_pause_matrix.rs"]
mod test_pause_matrix;
#[cfg(test)]
mod test_plans;
#[cfg(test)]
#[path = "test/test_subscription_limits.rs"]
mod test_subscription_limits;
mod trial;
mod types;
mod upgrade;
mod validation;
mod views;
mod whitelist;

use crate::errors::ContractError;
use soroban_sdk::{contract, Address, Env, String, Symbol};

pub use batch::CancelResult;
pub use batch::ChargeResult;
pub use charge_exec::ChargeSimResult;
pub use charge_exec::PayPerUseSimResult;

pub use types::*;

// ─────────────────────────────────────────────────────────────
// Contract
// ─────────────────────────────────────────────────────────────

pub(crate) fn cancel_inner(env: &Env, user: &Address) -> Subscription {
    let key = storage::subscription_key(env, user);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

    // Counters only move on the active -> inactive edge. Cancelling an
    // already-cancelled subscription is a no-op: without this guard a second
    // `cancel` decrements `ActiveCount` and the per-merchant subscriber count
    // again. The decrement helpers floor at 0, so a double cancel on a
    // single-subscriber contract looks correct and hides the under-count until
    // a second subscriber exists — the protocol then reports fewer active
    // subscribers than it has, and keepers skip live subscriptions.
    // `batch_cancel` already guards this by reporting `AlreadyCancelled`
    // without calling `cancel_inner`; the single-call path now matches it.
    // sub.active required here: paused subscriptions must not be charged/acted upon —
    // the active->inactive edge is the only time counters should move.
    let was_active = sub.active;
    sub.active = false;

    env.storage().persistent().set(&key, &sub);
    extend_subscription_ttl(env, user);

    if was_active {
        subscription_count::decrement(env);
        subscription_count::remove_subscriber_index(env, user);
        merchant_stats::decrement_subscriber_count_with_user(env, &sub.merchant, user);
        referral::remove_referral(env, user);
    }

    sub
}

#[contract]
pub struct FlowPay;

/// Requests an instance TTL extension and records the maintenance ledger.
pub(crate) fn bump_instance_ttl(env: &Env) {
    maintain_instance_ttl(env, SUBSCRIPTION_TTL_LEDGERS / 2);
}

fn maintain_instance_ttl(env: &Env, threshold: u32) {
    let instance = env.storage().instance();
    instance.extend_ttl(threshold, SUBSCRIPTION_TTL_LEDGERS);
    let ledger = env.ledger().sequence();
    if instance.get::<_, u32>(&DataKey::LastInstanceBumpLedger) != Some(ledger) {
        instance.set(&DataKey::LastInstanceBumpLedger, &ledger);
    }
}

fn extend_subscription_ttl(env: &Env, user: &Address) {
    storage::extend_subscription_ttl(env, user);
    maintain_instance_ttl(env, SUBSCRIPTION_TTL_LEDGERS);
}

/// Extends a single persistent key to the merchant-state TTL window, if it
/// exists. No-op for absent keys so the sweep is safe over sparse indexes.
fn bump_merchant_state_ttl(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage().persistent().extend_ttl(
            key,
            MERCHANT_STATE_TTL_LEDGERS,
            MERCHANT_STATE_TTL_LEDGERS,
        );
    }
}

/// Shared implementation for `pay_per_use` and `pay_per_use_to`. `recipient`
/// is `None` for `pay_per_use` (defaults to `sub.merchant`, matching its
/// existing behavior exactly) and `Some(addr)` for `pay_per_use_to`.
fn pay_per_use_inner(env: &Env, user: Address, amount: i128, recipient: Option<Address>, id: u64) {
    ensure_contract_not_paused(env);
    user.require_auth();

    if amount <= 0 {
        env.panic_with_error(ContractError::AmountMustBePositive);
    }
    if amount > MAX_AMOUNT {
        env.panic_with_error(ContractError::AmountExceedsMaximum);
    }
    validation::require_minimum_amount(env, amount);

    let key = multi_subscription::key(env, &user, id);

    let sub: Subscription = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

    if sub.paused {
        env.panic_with_error(ContractError::SubscriptionPaused);
    }
    if !sub.active {
        // sub.active required here: paused subscriptions must not be charged/acted upon
        env.panic_with_error(ContractError::SubscriptionInactive);
    }

    // Only the explicit `pay_per_use_to` path re-validates the whitelist;
    // `pay_per_use` (recipient == None) keeps its existing behavior of not
    // re-checking a merchant that was already whitelisted at subscribe time.
    let is_pay_per_use_to = recipient.is_some();
    let recipient = recipient.unwrap_or_else(|| sub.merchant.clone());

    if is_pay_per_use_to {
        if recipient == env.current_contract_address() {
            env.panic_with_error(ContractError::InvalidRecipient);
        }
        if whitelist::is_whitelist_enabled(env) && !whitelist::is_whitelisted(env, &recipient) {
            env.panic_with_error(ContractError::MerchantNotWhitelisted);
        }
    }

    charge_exec::enforce_merchant_max_per_use(env, &recipient, amount);
    spending_limit::enforce_limit(env, &user, amount);

    // Checks-effects-interactions (issue #1434): plan the fee split (checks +
    // fee accrual), commit every state write below, then transfer last via
    // `settle_pay_per_use`. No state is written after the token interaction.
    let plan = fee::plan_pay_per_use(env, &user, &sub.token, amount, &recipient);
    let net_amount = plan.net;

    check_and_update_global_volume(env, amount);
    spending_limit::record_spend(env, &user, amount);
    if id == 0 {
        merchant_stats::increment_revenue_with_daily(env, &recipient, net_amount);
        extend_subscription_ttl(env, &user);
        events::publish_pay_per_use(env, &user, &recipient, amount);
    } else {
        multi_subscription::record_revenue(env, &recipient, &sub.token, net_amount);
        multi_subscription::bump(env, &user, id);
        multi_subscription::publish_payment(env, &user, id, &sub, amount, plan.fee_amount, true);
    }

    // Interaction: transfers last.
    fee::settle_pay_per_use(env, &user, &sub.token, &recipient, &plan);
}

fn subscribe_inner(env: &Env, user: Address, params: SubscribeParams) {
    if params.label.as_ref().is_some_and(|label| label.len() > 64) {
        env.panic_with_error(ContractError::MetadataLabelTooLong);
    }

    let sub = prepare_subscription(env, &user, &params);
    // `prepare_subscription` already performed every validation above
    // (TTL bump, migration gate, address/amount/interval/token checks, the
    // whitelist and pause gates, `user.require_auth()` and the allowance
    // preflight). Repeating them here re-ran `require_auth` in the same frame,
    // which the host rejects with `Error(Auth, ExistingValue)`, and duplicated
    // both the token allowance call and the auth check.
    store_subscription(
        env,
        &user,
        sub,
        params.referrer,
        params.max_cycles,
        params.end_at,
    );
    if let Some(label) = params.label {
        let _ = subscription_metadata::set_metadata(env, &user, label);
    }
}

/// Persists a prepared subscription in the primary (ID 0) slot and updates
/// all derived counters and indexes. Shared by `subscribe*` and
/// `subscribe_to_plan`.
///
/// Any previous plan binding is cleared here: a direct subscribe replaces the
/// plan's terms, and `subscribe_to_plan` writes its new binding afterwards.
fn store_subscription(
    env: &Env,
    user: &Address,
    sub: Subscription,
    referrer: Option<Address>,
    max_cycles: Option<u32>,
    end_at: Option<u64>,
) {
    let merchant = &sub.merchant;

    let now = env.ledger().timestamp();
    if max_cycles == Some(0) || end_at.is_some_and(|end| end <= now) {
        env.panic_with_error(crate::errors::ContractErrorExt::InvalidEndCondition);
    }

    if sub.trial_duration > 0 {
        // Marked used here, at grant time — not on trial completion — so a
        // cancel followed by re-subscribing with a new trial_period cannot
        // reset eligibility and grant unlimited free trials.
        trial::require_trial_unused(env, user, merchant);
        trial::mark_trial_used(env, user, merchant);
    }

    let existing = storage::get_subscription(env, user);
    // sub.active required here: paused subscriptions must not be charged/acted upon —
    // only count/index a new subscription when re-subscribing from a cancelled state.
    let should_increment = existing.as_ref().is_none_or(|s| !s.active);

    // A re-subscribe to the *same* merchant while the existing subscription is
    // still active is a no-op for the merchant subscriber counter: the user was
    // already counted and must not be counted twice. Only a merchant *change*
    // moves the count from the old merchant to the new one.
    let merchant_changed = existing
        .as_ref()
        .is_some_and(|s| s.active && &s.merchant != merchant);

    if let Some(ref existing_sub) = existing {
        // sub.active required here: paused subscriptions must not be charged/acted upon —
        // decrement the old merchant's count only when switching from an active subscription.
        if existing_sub.active && &existing_sub.merchant != merchant {
            merchant_stats::decrement_subscriber_count_with_user(env, &existing_sub.merchant, user);
        }
    }

    env.storage()
        .persistent()
        .set(&storage::subscription_key(env, user), &sub);
    plans::clear_binding(env, user);

    // Every subscribe replaces the end conditions: a plain `subscribe` after a
    // fixed-term one must not inherit the old cycle count or end date.
    if max_cycles.is_some() || end_at.is_some() {
        storage::set_subscription_terms(
            env,
            user,
            &SubscriptionTerms {
                max_cycles,
                end_at,
                charges_made: 0,
            },
        );
    } else {
        storage::remove_subscription_terms(env, user);
    }

    extend_subscription_ttl(env, user);

    if should_increment {
        subscription_count::increment(env);
        subscription_count::append_subscriber_index(env, user);
    }
    referral::store_referral(env, user, &referrer);

    // Mirrors the decrement above: increment for a brand-new (or previously
    // inactive) subscription, or when the user switched merchants. A
    // same-merchant re-subscribe of an active subscription is skipped so
    // `MerchantSubCount` cannot be inflated.
    if should_increment || merchant_changed {
        merchant_stats::increment_subscriber_count_with_user(env, &sub.merchant, user);
    }
    events::publish_subscribed(env, user, &sub);
}

pub(crate) fn prepare_subscription(
    env: &Env,
    user: &Address,
    params: &SubscribeParams,
) -> Subscription {
    bump_instance_ttl(env);
    migration::require_current_version(env);
    validation::require_valid_subscribe_addresses(env, user, &params.merchant);
    user.require_auth();

    if whitelist::is_whitelist_enabled(env) && !whitelist::is_whitelisted(env, &params.merchant) {
        env.panic_with_error(ContractError::MerchantNotWhitelisted);
    }

    if whitelist::is_frozen(env, &params.merchant) {
        env.panic_with_error(ContractError::MerchantFrozen);
    }

    // Prevent new subscriptions when contract is paused
    ensure_contract_not_paused(env);

    validation::require_valid_amount(env, params.amount);
    validation::validate_interval(env, params.interval);

    if !validation::is_contract_address(&params.token) {
        env.panic_with_error(ContractError::InvalidTokenAddress);
    }

    validation::check_allowance(env, user, &params.token, params.amount);

    let now = env.ledger().timestamp();
    let trial_duration = params.trial_period.unwrap_or(0);
    let last_charged = now
        .checked_add(trial_duration)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

    last_charged
        .checked_add(params.interval)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

    Subscription {
        merchant: params.merchant.clone(),
        amount: params.amount,
        interval: params.interval,
        last_charged,
        active: true,
        paused: false,
        token: params.token.clone(),
        referrer: params.referrer.clone(),
        label: Symbol::new(env, ""),
        trial_duration,
        created_at: now,
    }
}

pub(crate) fn check_and_update_global_volume(env: &Env, amount: i128) {
    let now = env.ledger().timestamp();
    let mut window: GlobalVolumeWindow = env
        .storage()
        .instance()
        .get(&DataKey::GlobalVolumeWindow)
        .unwrap_or(GlobalVolumeWindow {
            current_window_start: now,
            accumulated_volume: 0,
        });

    // Checked: a window start near u64::MAX must not wrap the rollover test
    // into an accidental (or permanently suppressed) window reset.
    let window_end = window
        .current_window_start
        .checked_add(HOUR_IN_SECONDS)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

    if now >= window_end {
        window.current_window_start = now;
        window.accumulated_volume = 0;
    }

    // Overflow and cap breach are distinct failure modes: an accumulator that
    // cannot represent the sum is a typed `ArithmeticOverflow`, not a policy
    // rejection, so clients can tell "the protocol is at its hourly cap" from
    // "this amount is not representable".
    let new_volume = window
        .accumulated_volume
        .checked_add(amount)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

    // Use the admin-configurable override when set, falling back to the
    // compile-time constant. This makes set_global_volume_cap effective.
    let cap: i128 = effective_global_volume_cap(env);

    if new_volume > cap {
        env.panic_with_error(ContractError::GlobalVolumeExceeded);
    }

    window.accumulated_volume = new_volume;
    env.storage()
        .instance()
        .set(&DataKey::GlobalVolumeWindow, &window);
}

/// Returns the effective global hourly volume cap, reading the admin override
/// if set, otherwise the compile-time constant. Shared by `get_global_volume_cap`,
/// `get_contract_config`, `check_and_update_global_volume`, `contract_health_check`,
/// and `set_global_volume_cap` so enforcement and reporting agree.
pub(crate) fn effective_global_volume_cap(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::GlobalVolumeCapOverride)
        .unwrap_or(GLOBAL_MAX_VOLUME_PER_HOUR)
}

/// Returns the admin-configured maximum pause duration in seconds.
/// Returns `0` when no limit has been set, which preserves the pre-feature
/// behavior of allowing indefinite pauses.
pub(crate) fn get_max_pause_seconds(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::MaxPauseSeconds)
        .unwrap_or(0u64)
}

/// Enforces the max pause duration against a proposed expiry timestamp.
/// When `max_pause_seconds` is 0 (the default), no limit is enforced.
/// Panics with `PauseExceedsMaxDuration` when the requested duration
/// exceeds the configured cap.
pub(crate) fn enforce_max_pause(env: &Env, now: u64, expiry: u64) {
    let max = get_max_pause_seconds(env);
    if max == 0 {
        return; // unlimited — preserve backward-compatible behavior
    }
    let duration = expiry.saturating_sub(now);
    if duration > max {
        env.panic_with_error(crate::errors::ContractErrorExt::PauseExceedsMaxDuration);
    }
}

fn is_contract_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::ContractPaused)
        .unwrap_or(false)
}

/// Shared pause implementation for both admin pause entrypoints (issue #1616).
fn pause_contract_inner(env: &Env, actor: Address, reason: Option<String>) {
    if let Some(ref r) = reason {
        if r.len() > caps::MAX_PAUSE_REASON_BYTES {
            env.panic_with_error(crate::errors::ContractErrorExt::PauseReasonTooLong);
        }
    }
    let info = ContractPauseInfo {
        reason,
        actor,
        paused_at: env.ledger().timestamp(),
    };
    storage::set_contract_paused(env, true);
    storage::set_contract_pause_info(env, &info);
    events::publish_contract_paused(env, &info);
}

/// Shared unpause implementation; pause provenance is intentionally discarded.
fn unpause_contract_inner(env: &Env) {
    storage::set_contract_paused(env, false);
    storage::clear_contract_pause_info(env);
    events::publish_contract_unpaused(env);
}

/// Shared body of `charge` and `charge_with_tip`. `keeper` is `None` for a plain
/// charge; `Some(addr)` routes the keeper tip to `addr` (see `charge_with_tip`).
/// Callers are responsible for any auth on `keeper`.
fn charge_inner(env: Env, user: Address, keeper: Option<Address>, id: u64) {
    bump_instance_ttl(&env);
    ensure_contract_not_paused(&env);
    let key = multi_subscription::key(&env, &user, id);

    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

    let now = env.ledger().timestamp();

    if sub.paused {
        if charge_exec::try_auto_resume(&env, &user, id, &mut sub, now) {
            // Auto-resumed; fall through to charge immediately
        } else {
            env.panic_with_error(ContractError::SubscriptionPaused);
        }
    } else if !sub.active {
        // sub.active required here: paused subscriptions must not be charged/acted upon
        env.panic_with_error(ContractError::SubscriptionInactive);
    }

    let next = charge_exec::compute_next_charge_at(&sub)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

    if now < next {
        env.panic_with_error(ContractError::IntervalNotElapsed);
    }

    let grace_period = grace::get_effective_grace_period(&env, &sub.merchant);
    if grace_period > 0 && now > next.saturating_add(grace_period) {
        env.panic_with_error(ContractError::GracePeriodElapsed);
    }

    if charge_exec::end_condition_reached(
        storage::get_subscription_terms_by_id(&env, &user, id).as_ref(),
        now,
    ) {
        env.panic_with_error(ContractError::SubscriptionInactive);
    }

    if id == 0 {
        charge_exec::execute_charge(&env, &user, &key, &mut sub, now, keeper.as_ref());
    } else {
        multi_subscription::settle(&env, &user, id, &mut sub, now, keeper.as_ref());
    }
}

fn ensure_contract_not_paused(env: &Env) {
    if is_contract_paused(env) {
        env.panic_with_error(ContractError::ContractPaused);
    }
}
