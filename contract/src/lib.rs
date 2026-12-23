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
mod merchant_stats;
mod migration;
mod min_amount;
mod min_interval;
mod multi_subscription;
mod plans;
mod referral;
#[cfg(test)]
#[path = "test/scenario.rs"]
mod scenario;
mod spending_limit;
mod storage;
mod subscriber_scan;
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
use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, String, Symbol, Vec};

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

#[contractimpl]
impl FlowPay {
    /// One-time deploy entrypoint: persists the default SAC token and the
    /// contract admin. Admin must authorize this invoke.
    //
    // Deploy scripts (`scripts/deploy-pipeline.ts`, `scripts/testnet-setup.ts`)
    // depend on these invariants:
    // - arity is `initialize(token, admin)`
    // - a second call returns typed `ContractError::AlreadyInitialized` (code 1)
    // - success stores both token and admin, readable via `get_token` / `get_admin`
    pub fn initialize(env: Env, token: Address, admin: Address) {
        bump_instance_ttl(&env);

        if env.storage().instance().has(&DataKey::Token) {
            env.panic_with_error(ContractError::AlreadyInitialized);
        }

        // Authorize and persist admin before writing Token so a missing/invalid
        // admin signature cannot leave a token-only (partial) initialization.
        admin::initialize_admin(&env, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        // Fresh deployments start at CURRENT_VERSION — no migration needed.
        // Upgraded contracts retain their stored version until `migrate()` is called.
        env.storage()
            .instance()
            .set(&DataKey::SchemaVersion, &migration::CURRENT_VERSION);
    }

    /// Permissionlessly refreshes the shared instance storage TTL.
    //
    // Keeper maintenance transactions can call this permissionless entrypoint
    // and record their ledger for the health probe.
    pub fn bump_instance_ttl(env: Env) {
        bump_instance_ttl(&env);
    }

    pub fn get_max_batch_size(env: Env) -> u32 {
        caps::get_max_batch_size(&env)
    }

    pub fn set_max_batch_size(env: Env, size: u32) {
        admin::require_admin(&env);
        if size == 0 || size > MAX_BATCH_SIZE_CEILING {
            env.panic_with_error(ContractError::InvalidBatchSize);
        }
        let old = batch::get_max_batch_size(&env);
        env.storage().instance().set(&DataKey::MaxBatchSize, &size);
        events::publish_max_batch_size_set(&env, old, size);
    }

    /// Returns the batch cap applied to the admin whitelist batch entrypoints
    /// (`whitelist_batch_add`, `whitelist_batch_remove`, `get_merchant_statuses`).
    //
    // This is a **separate** knob from `get_max_batch_size`, which bounds the
    // charge batches — see the design note in `whitelist.rs`. Defaults to
    // `MAX_WHITELIST_BATCH_SIZE` (50).
    pub fn get_max_whitelist_batch_size(env: Env) -> u32 {
        whitelist::get_max_whitelist_batch_size(&env)
    }

    /// Admin-only: overrides the whitelist batch cap.
    //
    // Panics with `InvalidBatchSize` when `size` is zero or exceeds
    // `MAX_BATCH_SIZE_CEILING` (200), so whitelist batches always stay bounded.
    pub fn set_max_whitelist_batch_size(env: Env, size: u32) {
        admin::require_admin(&env);
        let old = whitelist::get_max_whitelist_batch_size(&env);
        whitelist::set_max_whitelist_batch_size(&env, size);
        events::publish_max_whitelist_batch_size_set(&env, old, size);
    }

    pub fn get_contract_config(env: Env) -> ContractConfig {
        views::get_contract_config(&env)
    }

    /// Sets the minimum recurring and pay-per-use amount, in token base units.
    /// The floor must be positive and no greater than the pay-per-use maximum.
    pub fn set_min_amount(env: Env, amount: i128) {
        admin::require_admin(&env);
        if amount <= 0 {
            env.panic_with_error(ContractError::AmountMustBePositive);
        }
        if amount > MAX_AMOUNT {
            env.panic_with_error(ContractError::AmountExceedsMaximum);
        }
        min_amount::set_min_amount(&env, amount);
    }

    /// Returns the configured minimum payment amount, in token base units.
    /// Defaults to 1 when unset.
    pub fn get_min_amount(env: Env) -> i128 {
        min_amount::get_min_amount(&env)
    }

    pub fn get_batch_charge_estimate(env: Env, users: Vec<Address>) -> Vec<ChargeResult> {
        if users.len() > caps::MAX_BATCH_SIZE_CEILING {
            env.panic_with_error(ContractError::BatchTooLarge);
        }
        let max_size = batch::get_max_batch_size(&env);
        if users.len() > max_size {
            env.panic_with_error(ContractError::BatchTooLarge);
        }
        let mut results: Vec<ChargeResult> = Vec::new(&env);
        let now = env.ledger().timestamp();

        for user in users.iter() {
            let key = storage::subscription_key(&env, &user);
            let sub_opt: Option<Subscription> = env.storage().persistent().get(&key);

            let result = match sub_opt {
                None => ChargeResult::NoSubscription,
                Some(mut sub) => {
                    let grace_period = grace::get_effective_grace_period(&env, &sub.merchant);
                    if sub.paused && charge_exec::try_auto_resume(&env, &user, 0, &mut sub, now) {
                        // Auto-resumed — fall through to allowance check below.
                        // Re-run precheck on the now-active sub to be safe, then
                        // mirror the same allowance check as the live batch path.
                        match charge_exec::precheck_charge(
                            &sub,
                            storage::get_subscription_terms(&env, &user).as_ref(),
                            now,
                            grace_period,
                        ) {
                            Err(skip) => skip,
                            Ok(()) => {
                                if !validation::has_sufficient_allowance(
                                    &env, &user, &sub.token, sub.amount,
                                ) {
                                    ChargeResult::AllowanceInsufficient
                                } else {
                                    ChargeResult::Charged
                                }
                            }
                        }
                    } else {
                        match charge_exec::precheck_charge(
                            &sub,
                            storage::get_subscription_terms(&env, &user).as_ref(),
                            now,
                            grace_period,
                        ) {
                            Err(skip) => skip,
                            Ok(()) => {
                                if !validation::has_sufficient_allowance(
                                    &env, &user, &sub.token, sub.amount,
                                ) {
                                    ChargeResult::AllowanceInsufficient
                                } else {
                                    ChargeResult::Charged
                                }
                            }
                        }
                    }
                }
            };
            results.push_back(result);
        }
        results
    }

    /// Creates or replaces a recurring subscription for `user`.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    // - `merchant`: Recipient that receives recurring and pay-per-use transfers.
    // - `amount`: Amount transferred per billing period. Must be greater than zero.
    // - `interval`: Billing cadence in seconds. Must be greater than zero.
    // - `token`: Stellar Asset Contract used for this subscription.
    // - `trial_period`: Optional seconds to delay the first charge.
    // - `referrer`: Optional referrer stored for the subscriber.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if the contract is paused, the merchant whitelist rejects `merchant`,
    // `amount` or `interval` is zero, or the contract allowance is below `amount`.
    //
    // # Side Effects
    //
    // Stores the subscription, refreshes its TTL, updates active subscription
    // count and referral storage, and emits `subscribed`.
    #[expect(clippy::too_many_arguments)]
    pub fn subscribe(
        env: Env,
        user: Address,
        merchant: Address,
        amount: i128,
        interval: u64,
        token: Address,
        trial_period: Option<u64>,
        referrer: Option<Address>,
    ) {
        Self::subscribe_with_params(
            env,
            user,
            SubscribeParams {
                merchant,
                amount,
                interval,
                token,
                trial_period,
                referrer,
                max_cycles: None,
                end_at: None,
                label: None,
            },
        );
    }

    /// Creates a subscription with all supported optional settings.
    ///
    /// This is the canonical subscription entrypoint. The legacy `subscribe`,
    /// `subscribe_with_metadata`, and `subscribe_with_end_conditions` methods
    /// remain available as wrappers.
    pub fn subscribe_with_params(env: Env, user: Address, params: SubscribeParams) {
        subscribe_inner(&env, user, params);
    }

    #[expect(clippy::too_many_arguments)]
    pub fn subscribe_with_metadata(
        env: Env,
        user: Address,
        merchant: Address,
        amount: i128,
        interval: u64,
        token: Address,
        trial_period: Option<u64>,
        referrer: Option<Address>,
        label: String,
    ) {
        Self::subscribe_with_params(
            env,
            user,
            SubscribeParams {
                merchant,
                amount,
                interval,
                token,
                trial_period,
                referrer,
                max_cycles: None,
                end_at: None,
                label: Some(label),
            },
        );
    }

    /// Creates a fixed-term subscription with optional `max_cycles` and/or
    /// `end_at` end conditions (issue #1400).
    //
    // When `max_cycles` is `Some(n)` the subscription deactivates after `n`
    // successful scheduled charges and emits `subscription_completed`.
    // When `end_at` is `Some(ts)` the charge path rejects charges that arrive
    // after `ts`, then deactivates the subscription.
    // Either, both, or neither condition may be set; existing subscriptions
    // (created via `subscribe`) behave exactly as before.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    #[expect(clippy::too_many_arguments)]
    pub fn subscribe_with_end_conditions(
        env: Env,
        user: Address,
        merchant: Address,
        amount: i128,
        interval: u64,
        token: Address,
        trial_period: Option<u64>,
        referrer: Option<Address>,
        max_cycles: Option<u32>,
        end_at: Option<u64>,
    ) {
        Self::subscribe_with_params(
            env,
            user,
            SubscribeParams {
                merchant,
                amount,
                interval,
                token,
                trial_period,
                referrer,
                max_cycles,
                end_at,
                label: None,
            },
        );
    }

    /// Publishes a fixed subscription plan for `merchant` under `plan_id`.
    //
    // # Auth
    //
    // Requires authorization from `merchant`.
    pub fn create_plan(
        env: Env,
        merchant: Address,
        plan_id: u64,
        amount: i128,
        interval: u64,
        token: Address,
    ) -> SubscriptionPlan {
        plans::create_plan(&env, merchant, plan_id, amount, interval, token)
    }

    /// Replaces an active plan's terms and increments its version. Existing
    /// subscribers keep the terms and version they subscribed under.
    //
    // # Auth
    //
    // Requires authorization from `merchant`.
    pub fn update_plan(
        env: Env,
        merchant: Address,
        plan_id: u64,
        amount: i128,
        interval: u64,
        token: Address,
    ) -> SubscriptionPlan {
        plans::update_plan(&env, merchant, plan_id, amount, interval, token)
    }

    /// Stops new subscribers from joining a plan. Existing subscriptions stay
    /// active and chargeable. A deprecated plan cannot be updated.
    //
    // # Auth
    //
    // Requires authorization from `merchant`.
    pub fn deprecate_plan(env: Env, merchant: Address, plan_id: u64) {
        plans::deprecate_plan(&env, merchant, plan_id);
    }

    /// Returns a published plan, or `None` when `(merchant, plan_id)` has no
    /// record. Read-only.
    pub fn get_plan(env: Env, merchant: Address, plan_id: u64) -> Option<SubscriptionPlan> {
        plans::get_plan(&env, &merchant, plan_id)
    }

    /// Returns the plan version bound to `user`'s primary subscription, or
    /// `None` for a subscription created by `subscribe`.
    pub fn get_subscription_plan(env: Env, user: Address) -> Option<PlanBinding> {
        plans::get_binding(&env, &user)
    }

    /// Subscribes `user` to a merchant's plan using the contract's stored
    /// terms. Later plan updates do not change this subscription.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    pub fn subscribe_to_plan(env: Env, user: Address, merchant: Address, plan_id: u64) {
        let plan = plans::get_plan_for_subscribe(&env, &merchant, plan_id);
        if plan.deprecated {
            env.panic_with_error(crate::errors::ContractErrorExt::PlanDeprecated);
        }
        let sub = prepare_subscription(
            &env,
            &user,
            &SubscribeParams {
                merchant,
                amount: plan.amount,
                interval: plan.interval,
                token: plan.token.clone(),
                trial_period: None,
                referrer: None,
                max_cycles: None,
                end_at: None,
                label: None,
            },
        );
        store_subscription(&env, &user, sub, None, None, None);
        plans::set_binding(
            &env,
            &user,
            &PlanBinding {
                merchant: plan.merchant.clone(),
                plan_id: plan.plan_id,
                version: plan.version,
            },
        );
        plans::publish_plan_subscribed(&env, &user, &plan);
    }

    /// Charges the next due recurring payment for `user`.
    //
    // # Parameters
    //
    // - `user`: Subscriber whose active subscription should be charged.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // No subscriber signature is required. The contract spends through the
    // previously granted token allowance.
    //
    // # Errors
    //
    // Panics if the contract is paused, no subscription exists, the subscription
    // is inactive or paused, the interval has not elapsed, the grace period has
    // elapsed, or token transfer authorization/allowance is insufficient.
    //
    // # Side Effects
    //
    // Transfers `amount` from `user` to the merchant, records merchant revenue
    // and charge history, refreshes subscription TTL, updates `last_charged`,
    // and emits `charged`.
    pub fn charge(env: Env, user: Address) {
        charge_inner(env, user, None, 0);
    }

    /// Creates an independent subscription. ID zero addresses the legacy slot.
    pub fn subscribe_additional(
        env: Env,
        user: Address,
        merchant: Address,
        amount: i128,
        interval: u64,
        token: Address,
        trial_period: Option<u64>,
    ) -> u64 {
        multi_subscription::create(&env, user, merchant, amount, interval, token, trial_period)
    }

    /// Creates an additional subscription with the same optional settings as
    /// `subscribe_with_params`, including its own referrer, terms and label.
    pub fn subscribe_additional_with_params(
        env: Env,
        user: Address,
        params: SubscribeParams,
    ) -> u64 {
        multi_subscription::create_with_params(&env, user, params)
    }

    pub fn get_subscription_by_id(env: Env, user: Address, id: u64) -> Option<Subscription> {
        env.storage()
            .persistent()
            .get(&multi_subscription::key(&env, &user, id))
    }

    /// Returns up to 50 allocated IDs from the inclusive cursor, including cancelled records.
    pub fn get_subscription_ids(env: Env, user: Address, from: u64, limit: u32) -> Vec<u64> {
        multi_subscription::ids(&env, &user, from, limit)
    }

    pub fn charge_subscription(env: Env, user: Address, id: u64) {
        charge_inner(env, user, None, id);
    }

    pub fn pay_per_use_subscription(env: Env, user: Address, id: u64, amount: i128) {
        pay_per_use_inner(&env, user, amount, None, id);
    }

    pub fn cancel_subscription(env: Env, user: Address, id: u64) {
        if id == 0 {
            Self::cancel(env, user);
        } else {
            multi_subscription::cancel(&env, &user, id);
        }
    }

    /// Cancels one subscription ID and returns its unused-period refund.
    pub fn cancel_and_refund_prorated_by_id(env: Env, user: Address, merchant: Address, id: u64) {
        multi_subscription::cancel_and_refund_prorated(&env, &user, &merchant, id);
    }

    /// Reverses the latest scheduled charge for one subscription ID.
    pub fn refund_last_charge_by_id(env: Env, user: Address, merchant: Address, id: u64) {
        if id == 0 {
            Self::refund_last_charge(env, user, merchant);
        } else {
            multi_subscription::refund_last_charge(&env, &user, &merchant, id);
        }
    }

    pub fn get_subscription_terms_by_id(
        env: Env,
        user: Address,
        id: u64,
    ) -> Option<SubscriptionTerms> {
        storage::get_subscription_terms_by_id(&env, &user, id)
    }

    pub fn get_subscription_metadata_by_id(env: Env, user: Address, id: u64) -> Option<String> {
        multi_subscription::metadata(&env, &user, id)
    }

    pub fn next_charge_at_by_id(env: Env, user: Address, id: u64) -> Option<u64> {
        if id == 0 {
            return Self::next_charge_at(env, user);
        }
        let sub = Self::get_subscription_by_id(env, user, id)?;
        charge_exec::compute_next_charge_at(&sub)
    }

    pub fn bump_subscription_by_id(env: Env, user: Address, id: u64) {
        if id == 0 {
            extend_subscription_ttl(&env, &user);
        } else {
            multi_subscription::bump(&env, &user, id);
        }
    }

    pub fn get_settled_token_revenue(env: Env, merchant: Address, token: Address) -> i128 {
        multi_subscription::settled_revenue(&env, &merchant, &token)
    }

    /// Same as `charge`, but pays `keeper` a tip out of the protocol fee.
    //
    // The tip is `keeper_tip_bps` (see `get_keeper_tip_bps`) of the protocol fee
    // for this charge, paid from the subscriber's allowance alongside the fee. It
    // is a no-op when the tip is 0 or no protocol fee applies. The merchant's net
    // amount and the gross charge are unchanged.
    //
    // # Auth
    //
    // Requires `keeper.require_auth()`, so a keeper can only be credited by its own
    // signed transaction. The subscriber's authorization is not needed, as with `charge`.
    //
    // # Side Effects
    //
    // Everything `charge` does, plus a `keeper_tip` event when a tip is paid.
    pub fn charge_with_tip(env: Env, user: Address, keeper: Address) {
        keeper.require_auth();
        charge_inner(env, user, Some(keeper), 0);
    }

    /// Admin-only: sets the keeper tip as basis points of the protocol fee.
    //
    // Must be at most `MAX_KEEPER_TIP_BPS` (5_000, i.e. at most half of the
    // protocol fee). 0 disables tips; that is the default.
    //
    // # Errors
    //
    // - `InvalidKeeperTipBps` (53) when `bps > MAX_KEEPER_TIP_BPS`.
    // - `NotInitialized` (7) when no admin is set.
    pub fn set_keeper_tip_bps(env: Env, bps: u32) {
        admin::require_admin(&env);
        fee::set_keeper_tip_bps(&env, bps);
    }

    /// Returns the keeper tip in bps of the protocol fee. Defaults to 0 (disabled).
    pub fn get_keeper_tip_bps(env: Env) -> u32 {
        fee::get_keeper_tip_bps(&env)
    }

    pub fn extend_subscription_ttl(env: Env, user: Address) {
        extend_subscription_ttl(&env, &user);
    }

    /// Permissionlessly refreshes the TTL of any subscription entry.
    /// Returns early (no-op) if no subscription exists for `user`.
    /// No auth required — safe for keeper bots to call for dormant subscribers.
    pub fn bump_subscription(env: Env, user: Address) {
        extend_subscription_ttl(&env, &user);
    }

    /// Bumps TTL for multiple subscription entries in a single call.
    /// Returns a list of addresses whose TTLs were actually extended.
    pub fn batch_extend_subscription_ttl(env: Env, users: Vec<Address>) -> Vec<Address> {
        batch::batch_extend_subscription_ttl(&env, users)
    }

    /// Dry-run simulation of a charge call. Returns ChargeSimResult variant indicating
    /// whether charge would succeed or the reason it would fail.
    pub fn simulate_charge(env: Env, user: Address) -> ChargeSimResult {
        charge_exec::simulate_charge(&env, user)
    }

    /// Dry-run simulation of a charge for a specific subscription ID.
    pub fn simulate_charge_by_id(env: Env, user: Address, id: u64) -> ChargeSimResult {
        charge_exec::simulate_charge_for_id(&env, &user, id)
    }

    /// Dry-run simulation of a `pay_per_use` call. Returns a PayPerUseSimResult
    /// variant indicating whether the pay-per-use would succeed or the reason it
    /// would fail (contract paused, amount limits, invalid/inactive/paused
    /// subscription, daily limit exceeded, or insufficient allowance). Performs no state writes.
    pub fn simulate_pay_per_use(env: Env, user: Address, amount: i128) -> PayPerUseSimResult {
        charge_exec::simulate_pay_per_use(&env, user, amount, None)
    }

    /// Dry-run simulation of a `pay_per_use_to` call. Mirrors
    /// `simulate_pay_per_use` but also validates the `recipient` (contract-address
    /// self-reference and merchant whitelist). Performs no state writes.
    pub fn simulate_pay_per_use_to(
        env: Env,
        user: Address,
        amount: i128,
        recipient: Address,
    ) -> PayPerUseSimResult {
        charge_exec::simulate_pay_per_use(&env, user, amount, Some(recipient))
    }

    /// Executes an immediate pay-per-use charge for an active subscription.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    // - `amount`: One-time amount to transfer. Must be greater than zero.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if the contract is paused, `amount` is zero, no subscription
    // exists, the subscription is inactive or paused, the daily spending limit
    // would be exceeded, or token transfer authorization/allowance is insufficient.
    //
    // # Side Effects
    //
    // Transfers `amount` to the subscription merchant, updates merchant revenue
    // and daily spend tracking, and emits `pay_per_use`.
    pub fn pay_per_use(env: Env, user: Address, amount: i128) {
        bump_instance_ttl(&env);
        pay_per_use_inner(&env, user, amount, None, 0);
    }

    /// Executes an immediate pay-per-use charge for an active subscription,
    /// routing payment to `recipient` instead of the subscription's merchant.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    // - `amount`: One-time amount to transfer. Must be greater than zero.
    // - `recipient`: Address that receives the net payment instead of `sub.merchant`.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Same as `pay_per_use`, plus panics if the merchant whitelist is enabled
    // and `recipient` is not whitelisted.
    //
    // # Side Effects
    //
    // Transfers `amount` to `recipient`, updates `recipient`'s merchant revenue
    // and the user's daily spend tracking (shared with `pay_per_use`), and
    // emits `pay_per_use` with `recipient` in place of `sub.merchant`.
    pub fn pay_per_use_to(env: Env, user: Address, amount: i128, recipient: Address) {
        pay_per_use_inner(&env, user, amount, Some(recipient), 0);
    }

    /// Idempotent variant of `pay_per_use`: a client retry after a timeout
    /// can safely resend the same `(user, nonce)` without double-charging.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    // - `amount`: One-time amount to transfer. Must be greater than zero.
    // - `nonce`: Caller-chosen request identity. Replaying an already-seen
    //   `(user, nonce)` pair panics with `NonceAlreadyUsed` instead of
    //   charging again.
    //
    // # Errors
    //
    // Panics with `NonceAlreadyUsed` if `(user, nonce)` was already recorded
    // (within its ~1-day TTL); otherwise the same errors as `pay_per_use`.
    //
    // # Side Effects
    //
    // Same as `pay_per_use`, plus records `(user, nonce)` in temporary
    // storage (bounded TTL) once the charge succeeds.
    pub fn pay_per_use_with_nonce(env: Env, user: Address, amount: i128, nonce: u64) {
        bump_instance_ttl(&env);
        spending_limit::enforce_nonce_unused(&env, &user, nonce);
        // Effect before the interaction: the nonce is committed before
        // `pay_per_use_inner` reaches the token transfer (issue #1434). A
        // failed charge reverts the whole invocation, so the nonce is still
        // consumed only by a charge that succeeds.
        spending_limit::record_nonce(&env, &user, nonce);
        pay_per_use_inner(&env, user.clone(), amount, None, 0);
    }

    pub fn get_day_start(env: Env, user: Address) -> Option<u64> {
        spending_limit::get_day_start(&env, &user)
    }

    /// Cancels `user`'s active subscription.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if no subscription exists for `user`.
    //
    // # Side Effects
    //
    // Marks the subscription inactive, decrements active subscription count, and
    // emits `cancelled` when transitioning an active subscription. Cancelling
    // an already-inactive subscription is a no-op and emits no event.
    pub fn cancel(env: Env, user: Address) {
        bump_instance_ttl(&env);
        user.require_auth();
        // sub.active required here: paused subscriptions must not be charged/acted upon —
        // only emit `cancelled` when transitioning from an active subscription.
        let was_active = storage::get_subscription(&env, &user)
            .map(|sub| sub.active)
            .unwrap_or(false);
        cancel_inner(&env, &user);
        if was_active {
            events::publish_cancelled(&env, &user);
        }
    }

    /// Extends an active subscription's trial period (or delays next charge)
    /// by adding `additional_seconds` to its `last_charged` timestamp.
    //
    // # Panics
    // - If `additional_seconds` is 0 (`IntervalMustBePositive`).
    // - If the subscription is cancelled/inactive (`SubscriptionInactive`).
    // - If the subscription is paused (`SubscriptionPaused`).
    // - If the subscription doesn't exist (`NoSubscriptionFound`).
    // - If `last_charged + additional_seconds` overflows `u64` (`ArithmeticOverflow`).
    pub fn extend_trial(env: Env, user: Address, additional_seconds: u64) {
        bump_instance_ttl(&env);
        user.require_auth();
        trial::extend_trial(&env, &user, additional_seconds);
    }

    pub fn cancel_and_refund_prorated(env: Env, user: Address, merchant: Address) {
        bump_instance_ttl(&env);
        user.require_auth();
        merchant.require_auth();

        let key = storage::subscription_key(&env, &user);
        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        // `active == false` means cancelled (pausing never clears `active`,
        // see `storage::is_cancelled`), so this rejects refunds for cancelled
        // subscriptions only; the paused check below is what blocks
        // currently-paused subscriptions, indefinite or bounded.
        if !sub.active {
            env.panic_with_error(ContractError::SubscriptionInactive);
        }
        if sub.paused {
            env.panic_with_error(ContractError::SubscriptionPaused);
        }
        if sub.merchant != merchant {
            env.panic_with_error(ContractError::RefundMerchantMismatch);
        }

        let now = env.ledger().timestamp();
        let elapsed = now.saturating_sub(sub.last_charged);
        let remaining = sub.interval.saturating_sub(elapsed);
        if sub.interval == 0 {
            env.panic_with_error(ContractError::IntervalMustBePositive);
        }
        let refund = (sub.amount * i128::from(remaining)) / i128::from(sub.interval);

        if refund <= 0 {
            env.panic_with_error(ContractError::RefundAmountMustBePositive);
        }

        // Refunds are merchant-funded; no protocol escrow is used. Validate the
        // source balance before the transfer so an underfunded merchant cannot
        // reach an opaque SAC failure or a partial cancellation.
        let token_client = token::Client::new(&env, &sub.token);
        if token_client.balance(&merchant) < refund {
            env.panic_with_error(ContractError::InsufficientMerchantBalance);
        }

        // Checks-effects-interactions (issue #1434): clear the subscription and
        // emit before the merchant -> user transfer, so no state write follows
        // the token interaction.
        cancel_inner(&env, &user);
        events::publish_cancelled_with_refund(&env, &user, refund);
        token_client.transfer(&merchant, &user, &refund);
    }

    /// Merchant-initiated refund of the subscriber's most recent scheduled
    /// charge, **without** cancelling the subscription.
    //
    // This complements `cancel_and_refund_prorated`: that entrypoint refunds a
    // prorated unused period and ends the subscription, while this one reverses
    // one already-collected cycle and keeps the subscriber active.
    //
    // # Auth
    //
    // Requires authorization from `merchant`, and only the subscription's own
    // merchant may refund it (`RefundMerchantMismatch`).
    //
    // # Side Effects
    //
    // - Transfers the recorded gross charge from the merchant back to `user`.
    // - Reverses the booked merchant revenue (net) and protocol fees (fee) so
    //   `fee + net == amount` holds for the refund as it did for the charge.
    // - Clears the last-charge record, so a second refund fails with
    //   `NoLastChargeToRefund` (no double refunds).
    // - Emits `refunded`.
    pub fn refund_last_charge(env: Env, user: Address, merchant: Address) {
        bump_instance_ttl(&env);
        merchant.require_auth();

        let sub = storage::get_subscription(&env, &user)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        if sub.merchant != merchant {
            env.panic_with_error(ContractError::RefundMerchantMismatch);
        }

        let record = storage::get_last_charge(&env, &user)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoLastChargeToRefund));
        // Guards a resubscribe to a different merchant: the stale record still
        // belongs to the merchant that was actually paid.
        if record.merchant != merchant {
            env.panic_with_error(ContractError::RefundMerchantMismatch);
        }
        if record.amount <= 0 {
            env.panic_with_error(ContractError::NoLastChargeToRefund);
        }

        // Merchant-funded refund: validate the source balance before moving
        // funds so an underfunded merchant cannot reach an opaque SAC failure.
        let token_client = token::Client::new(&env, &record.token);
        if token_client.balance(&merchant) < record.amount {
            env.panic_with_error(ContractError::InsufficientMerchantBalance);
        }

        // Checks-effects-interactions (issue #1434): reverse the same legs
        // booked by `charge_exec::execute_charge`, clear the record and emit
        // before the merchant -> user transfer.
        merchant_stats::decrement_revenue(&env, &merchant, record.net);
        fee::decrement_protocol_fees(&env, record.fee);
        storage::clear_last_charge(&env, &user);
        extend_subscription_ttl(&env, &user);

        events::publish_refunded(
            &env,
            &user,
            &merchant,
            record.amount,
            record.fee,
            record.net,
            record.charged_at,
        );

        token_client.transfer(&merchant, &user, &record.amount);
    }

    /// Skips exactly one upcoming billing cycle for `user` without pausing or
    /// cancelling the subscription.
    //
    // Advances `last_charged` by one `interval`, which moves
    // `next_charge_at` one interval later. The subscriber may call this at most
    // once per billing interval (`SkipCooldownActive`), so a subscriber cannot
    // chain skips into an indefinite free subscription.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if no subscription exists (`NoSubscriptionFound`), it is paused
    // (`SubscriptionPaused`) or cancelled (`SubscriptionInactive`), the skip
    // cooldown has not elapsed (`SkipCooldownActive`), or the timestamp
    // arithmetic overflows (`ArithmeticOverflow`).
    //
    // # Side Effects
    //
    // Overwrites `last_charged`, records the skip timestamp, refreshes the
    // subscription TTL, and emits `charge_skipped`.
    pub fn skip_next_charge(env: Env, user: Address) {
        bump_instance_ttl(&env);
        user.require_auth();

        let key = storage::subscription_key(&env, &user);
        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        if sub.paused {
            env.panic_with_error(ContractError::SubscriptionPaused);
        }
        if !sub.active {
            env.panic_with_error(ContractError::SubscriptionInactive);
        }
        if sub.interval == 0 {
            env.panic_with_error(ContractError::IntervalMustBePositive);
        }

        let now = env.ledger().timestamp();

        // Abuse bound: at most one skip per billing interval.
        if let Some(last_skip) = storage::get_last_skip_at(&env, &user) {
            let cooldown_end = last_skip
                .checked_add(sub.interval)
                .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));
            if now < cooldown_end {
                env.panic_with_error(ContractError::SkipCooldownActive);
            }
        }

        let new_last_charged = sub
            .last_charged
            .checked_add(sub.interval)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));
        let next_charge_at = new_last_charged
            .checked_add(sub.interval)
            .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));

        sub.last_charged = new_last_charged;
        env.storage().persistent().set(&key, &sub);
        extend_subscription_ttl(&env, &user);
        storage::set_last_skip_at(&env, &user, now);

        events::publish_charge_skipped(&env, &user, sub.interval, new_last_charged, next_charge_at);
    }

    /// Returns the per-subscriber storage footprint for rent estimation.
    //
    // Lists every key the contract can create for `user` (subscription,
    // referral, metadata, charge history, subscriber-index slot, pause expiry,
    // last charge, last skip, and the temporary daily-limit keys) with presence
    // flags. TTLs are reported only in test/testutils builds; production
    // returns `0` because Soroban does not expose `get_ttl()` on-chain.
    pub fn get_storage_footprint(env: Env, user: Address) -> StorageFootprint {
        storage::get_storage_footprint(&env, &user)
    }

    /// Returns the per-subscriber storage footprint for a specific subscription ID.
    pub fn get_storage_footprint_by_id(env: Env, user: Address, id: u64) -> StorageFootprint {
        storage::get_storage_footprint_by_id(&env, &user, id)
    }

    /// Pauses `user`'s subscription without cancelling it.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if no subscription exists or the subscription is inactive.
    //
    // # Side Effects
    //
    // Sets the subscription `paused` flag and emits `paused`.
    pub fn pause(env: Env, user: Address) {
        bump_instance_ttl(&env);
        user.require_auth();

        let key = storage::subscription_key(&env, &user);

        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        if !sub.active {
            // sub.active required here: paused subscriptions must not be charged/acted upon —
            // cancelled (inactive) subscriptions cannot be paused.
            env.panic_with_error(ContractError::SubscriptionInactive);
        }

        sub.paused = true;

        env.storage().persistent().set(&key, &sub);
        extend_subscription_ttl(&env, &user);

        // Issue #1401: when max_pause_seconds > 0, cap the indefinite pause to
        // that duration. When max_pause_seconds == 0 (default), use u64::MAX
        // as before so existing behavior is fully preserved.
        let now = env.ledger().timestamp();
        let expiry = {
            let max = get_max_pause_seconds(&env);
            if max == 0 {
                u64::MAX
            } else {
                now.saturating_add(max)
            }
        };
        storage::set_pause_expiry(&env, &user, expiry);

        events::publish_paused(&env, &user);
    }

    /// Pauses `user`'s subscription until a specific expiry timestamp.
    //
    // The subscription auto-resumes via `charge` or `batch_charge` when the
    // ledger timestamp reaches `expiry`.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    // - `expiry`: Ledger timestamp after which auto-resume may fire. Must be
    //   strictly in the future.
    //
    // # Errors
    //
    // Panics if no subscription exists, the subscription is inactive, or
    // `expiry` is not strictly in the future (`InvalidPauseExpiry`).
    //
    // # Side Effects
    //
    // Sets the subscription `paused` flag (leaving `active` true — pausing
    // never deactivates a subscription, see `storage::is_cancelled`), stores
    // `PauseExpiry(user) = expiry`, extends the TTL of both the
    // `Subscription` and `PauseExpiry` entries so they archive together
    // (see `storage::extend_subscription_ttl`), and emits `pause_until`.
    pub fn pause_until(env: Env, user: Address, expiry: u64) {
        bump_instance_ttl(&env);
        user.require_auth();

        let now = env.ledger().timestamp();
        if expiry <= now {
            env.panic_with_error(ContractError::InvalidPauseExpiry);
        }

        // Issue #1401: enforce the admin-configured max pause duration.
        // When max_pause_seconds == 0 (default), no limit applies.
        enforce_max_pause(&env, now, expiry);

        let key = storage::subscription_key(&env, &user);

        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        if !sub.active {
            // sub.active required here: paused subscriptions must not be charged/acted upon —
            // cancelled (inactive) subscriptions cannot be bounded-paused.
            env.panic_with_error(ContractError::SubscriptionNotActive);
        }

        // Issue #1009: pausing — indefinite (`pause`) or bounded
        // (`pause_until`) — must never deactivate the subscription. `active`
        // is the "row is live" flag: it only turns false on cancellation
        // (see `storage::is_cancelled`). Keeping `active = true` here makes
        // `paused && !active` a legacy-only state. Active counts and active
        // readers exclude those legacy rows; raw append-only index readers
        // still enumerate their recorded slots. Resume/auto-resume flips
        // `paused` back off and restores `active`.
        sub.paused = true;

        env.storage().persistent().set(&key, &sub);

        // Issue #1009: write PauseExpiry and extend the TTL of BOTH entries
        // together. The `Subscription` row and `PauseExpiry` must archive at
        // the same time: if PauseExpiry archives first (the old behavior,
        // which wrote the key with no TTL extension), bounded-pause
        // auto-resume silently loses its trigger key while the subscription
        // itself survives.
        storage::set_pause_expiry(&env, &user, expiry);
        extend_subscription_ttl(&env, &user);

        events::publish_pause_until(&env, &user, expiry);
    }

    /// Resumes `user`'s paused subscription.
    //
    // Clears the `paused` flag, allowing the next charge to proceed once the
    // interval elapses. Does **not** trigger an immediate charge.
    //
    // # Recovery Matrix
    //
    // The interaction between `resume`, `cancel`, and `re-subscribe` depends
    // on three overlapping clocks: interval, grace period, and pause expiry.
    //
    // | State                                      | Action         | Outcome                                          |
    // |--------------------------------------------|----------------|--------------------------------------------------|
    // | Paused, grace not lapsed, pause not expired| `resume`       | Success — subscription becomes chargeable again  |
    // | Paused, grace lapsed                       | `resume`       | Error: `ResumeGraceLapsed` (code 43)             |
    // | Paused, grace lapsed                       | `cancel`       | Success — always allowed                         |
    // | Paused, grace lapsed                       | `re-subscribe` | Success — restores chargeability with new params |
    // | Paused, pause expiry elapsed, grace not lapsed | Auto-resume on next charge | Subscription auto-resumes |
    // | Paused, pause expiry elapsed, grace not lapsed | `resume`    | Success (manual resume)                          |
    // | Legacy paused (`active=false`, pre-#1009)  | `resume`       | Success — backward compatible recovery           |
    //
    // **Key rules:**
    // - `cancel` is always allowed regardless of grace or pause state.
    // - `re-subscribe` restores chargeability even after grace has lapsed.
    // - `resume` is rejected if grace has lapsed to avoid false recovery signals.
    // - Auto-resume (via `try_auto_resume` on charge path) handles expired pause_until.
    //
    // See `docs/SUBSCRIBER-LIFECYCLE.md` and `grace.rs:19-22` for full details.
    //
    // # Parameters
    //
    // - `user`: Subscriber address. Must authorize the call.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // - `NoSubscriptionFound`: No subscription exists for this user.
    // - `SubscriptionInactive`: Subscription is cancelled (`active == false`).
    // - `ResumeGraceLapsed` (code 43): Grace period has elapsed; use `cancel` or `re-subscribe`.
    //
    // # Side Effects
    //
    // Clears the subscription `paused` flag, clears pause_expiry, extends TTL, and emits `resumed`.
    pub fn resume(env: Env, user: Address) {
        bump_instance_ttl(&env);
        user.require_auth();

        let key = storage::subscription_key(&env, &user);

        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        // Reject cancelled subscriptions. `active == false` means cancelled —
        // both pause paths keep `active` true (see `pause_until` and
        // `storage::is_cancelled`). The `!paused` term only covers legacy
        // rows paused before issue #1009, when `pause_until` still wrote
        // `active = false`; those stay resumable as well.
        if storage::is_cancelled(&sub) {
            env.panic_with_error(ContractError::SubscriptionInactive);
        }

        // Recovery rule: if the grace window has closed the subscription is no longer
        // chargeable. Resume is rejected to prevent false recoverability signals.
        // The only allowed exit is cancel(); re-subscribe to restore chargeability.
        // See docs/SUBSCRIBER-LIFECYCLE.md.
        if grace::is_grace_lapsed(&env, &sub) {
            env.panic_with_error(ContractError::ResumeGraceLapsed);
        }

        sub.paused = false;
        sub.active = true;

        env.storage().persistent().set(&key, &sub);
        extend_subscription_ttl(&env, &user);
        storage::clear_pause_expiry(&env, &user);

        events::publish_resumed(&env, &user);
    }

    /// Pauses one subscription ID indefinitely.
    //
    // Mirrors [`pause`] for additional IDs: the pause is bounded by the
    // admin-configured `max_pause_seconds` cap when one is set.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if no subscription exists for `(user, id)` or it is inactive.
    //
    // # Side Effects
    //
    // Sets `paused = true`, stores the per-ID pause expiry, refreshes TTLs, and
    // emits `sub_id_paused` carrying the subscription `id`.
    pub fn pause_subscription(env: Env, user: Address, id: u64) {
        if id == 0 {
            Self::pause(env, user);
        } else {
            multi_subscription::pause(&env, &user, id);
        }
    }

    /// Pauses one subscription ID until a specific expiry timestamp.
    //
    // Mirrors [`pause_until`] for additional IDs: the subscription auto-resumes
    // via `charge_subscription` or `batch_charge_subscriptions` once the ledger
    // timestamp reaches `expiry`, and the admin-configured `max_pause_seconds`
    // cap is enforced.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if no subscription exists for `(user, id)`, it is inactive, or
    // `expiry` is not strictly in the future (`InvalidPauseExpiry`).
    //
    // # Side Effects
    //
    // Sets `paused = true`, stores the per-ID pause expiry, refreshes TTLs, and
    // emits `sub_id_pause_until` carrying the subscription `id`.
    pub fn pause_subscription_until(env: Env, user: Address, id: u64, expiry: u64) {
        if id == 0 {
            Self::pause_until(env, user, expiry);
        } else {
            multi_subscription::pause_until(&env, &user, id, expiry);
        }
    }

    /// Resumes one paused subscription ID.
    //
    // Mirrors [`resume`] for additional IDs, including the grace-lapse guard.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // - `NoSubscriptionFound`: No subscription exists for `(user, id)`.
    // - `SubscriptionInactive`: Subscription is cancelled (`active == false`).
    // - `ResumeGraceLapsed` (code 43): Grace period has elapsed; use `cancel` or `re-subscribe`.
    //
    // # Side Effects
    //
    // Clears the subscription `paused` flag and per-ID pause expiry, refreshes
    // TTLs, and emits `sub_id_resumed` carrying the subscription `id`.
    pub fn resume_subscription(env: Env, user: Address, id: u64) {
        if id == 0 {
            Self::resume(env, user);
        } else {
            multi_subscription::resume(&env, &user, id);
        }
    }

    /// Batch-pauses subscriptions for a list of user addresses.
    //
    // Admin-only emergency tool to freeze groups of related accounts in a
    // single transaction. The vector is capped at 25 items to stay within
    // ledger size constraints.
    //
    // # Parameters
    //
    // - `users`: List of subscriber addresses to pause. Max 25 items.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Side Effects
    //
    // For every valid active unpaused subscription, sets `paused = true`,
    // writes `PauseExpiry = u64::MAX` (same indefinite freeze as `pause()`),
    // persists the update, extends TTL, and emits `subscription_paused`.
    // Invalid (non-existent) and already-paused entries are silently skipped;
    // already-paused rows keep their existing expiry and only get a TTL bump.
    // The contract pause flag does **not** block this call.
    pub fn batch_pause_subscriptions(env: Env, users: Vec<Address>) {
        admin::require_admin(&env);

        // Deliberately not configurable and not the same knob as
        // `get_max_batch_size`. See docs/LIMITS.md.
        let max_batch: u32 = caps::MAX_BATCH_PAUSE_SUBSCRIPTIONS;
        if users.len() > max_batch {
            env.panic_with_error(ContractError::BatchTooLarge);
        }

        for user in users.iter() {
            let key = storage::subscription_key(&env, &user);

            let sub_opt: Option<Subscription> = env.storage().persistent().get(&key);
            if let Some(mut sub) = sub_opt {
                // sub.active required here: paused subscriptions must not be charged/acted upon —
                // only pause subscriptions that are currently active and not already paused.
                if !sub.active || sub.paused {
                    if sub.paused {
                        extend_subscription_ttl(&env, &user);
                    }
                    continue;
                }

                sub.paused = true;

                env.storage().persistent().set(&key, &sub);
                storage::set_pause_expiry(&env, &user, u64::MAX);
                extend_subscription_ttl(&env, &user);
                events::publish_subscription_paused(&env, &user);
            }
        }
    }

    pub fn batch_cancel(env: Env, users: Vec<Address>) -> Vec<CancelResult> {
        admin::require_admin(&env);
        batch::batch_cancel(&env, users)
    }

    /// Proposes a new admin (step 1 of two-step transfer).
    /// The proposed address must call `accept_admin()` to complete the transfer.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), ContractError> {
        admin::transfer_admin(&env, &new_admin)
    }

    /// Accepts a pending admin transfer (step 2 of two-step transfer).
    /// Emits `admin_transferred` and replaces the active admin.
    //
    // # Auth
    //
    // Requires authorization from the pending (new) admin.
    pub fn accept_admin(env: Env) {
        if let Err(err) = admin::accept_admin(&env) {
            env.panic_with_error(err);
        }
    }

    /// Returns the proposed admin address awaiting `accept_admin()`, or
    /// `None` if there is no pending transfer.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        admin::get_pending_admin(&env)
    }

    /// Returns whether the contract is currently paused.
    pub fn is_contract_paused(env: Env) -> bool {
        is_contract_paused(&env)
    }

    /// Returns the current admin address, or `None` if no admin has been set.
    pub fn get_admin(env: Env) -> Option<Address> {
        storage::get_admin_optional(&env)
    }

    /// Returns the default token address set during `initialize()`, or `None` if not initialized.
    pub fn get_token(env: Env) -> Option<Address> {
        storage::get_token(&env)
    }

    pub fn propose_upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        upgrade::propose_upgrade(&env, new_wasm_hash);
    }

    pub fn cancel_pending_upgrade(env: Env) {
        upgrade::cancel_pending_upgrade(&env);
    }

    pub fn commit_upgrade(env: Env) {
        upgrade::commit_upgrade(&env);
    }

    /// Returns the pending WASM hash queued for the two-step upgrade flow,
    /// or `None` if no upgrade has been proposed.
    //
    // # Auth
    //
    // None required — view-only read.
    //
    // # Storage
    //
    // Reads `DataKey::PendingUpgrade` from temporary storage (TTL ~24 h).
    // Returns `None` when the key has expired or was never set.
    pub fn get_pending_upgrade(env: Env) -> Option<BytesN<32>> {
        upgrade::get_pending_upgrade(&env)
    }

    pub fn clear_fee(env: Env) {
        admin::require_admin(&env);
        fee::clear_fee(&env);
        events::publish_fee_cleared(&env);
    }

    pub fn get_fee_collector(env: Env) -> Option<Address> {
        fee::get_fee_collector(&env)
    }

    /// Returns the cumulative protocol fees collected across all merchants,
    /// accumulated from every `charge()` and `pay_per_use()` call.
    pub fn get_total_protocol_fees(env: Env) -> i128 {
        fee::get_total_protocol_fees(&env)
    }

    /// Returns the fixed-term end conditions (`max_cycles`, `end_at`) and the
    /// number of charges collected under them, or `None` for an open-ended
    /// subscription.
    pub fn get_subscription_terms(env: Env, user: Address) -> Option<SubscriptionTerms> {
        storage::get_subscription_terms(&env, &user)
    }

    pub fn get_subscription(env: Env, user: Address) -> Option<Subscription> {
        env.storage()
            .persistent()
            .get(&storage::subscription_key(&env, &user))
    }

    /// Returns the gross SAC allowance required for `cycles` billing cycles of `user`'s subscription.
    //
    // Matches the exact validation logic in `charge` and `validation::has_sufficient_allowance`:
    // allowance must cover the gross subscription amount per cycle.
    pub fn get_required_allowance(env: Env, user: Address, cycles: u32) -> i128 {
        views::get_required_allowance(&env, &user, cycles)
    }

    /// Returns the required SAC allowance for a specific subscription ID.
    pub fn get_required_allowance_by_id(env: Env, user: Address, id: u64, cycles: u32) -> i128 {
        views::get_required_allowance_by_id(&env, &user, id, cycles)
    }

    /// Returns subscriptions for multiple users in a single call, preserving
    /// input order (`result[i]` corresponds to `users[i]`; `None` where no
    /// subscription exists, mirroring `get_subscription`).
    //
    // Capped at `MAX_SUBSCRIPTIONS_BATCH` (50); panics with `BatchTooLarge`
    // above that.
    pub fn get_subscriptions(env: Env, users: Vec<Address>) -> Vec<Option<Subscription>> {
        if users.len() > MAX_SUBSCRIPTIONS_BATCH {
            env.panic_with_error(ContractError::BatchTooLarge);
        }

        let mut result = Vec::new(&env);
        for user in users.iter() {
            result.push_back(storage::get_subscription(&env, &user));
        }
        result
    }

    pub fn get_subscription_age(env: Env, user: Address) -> Option<u64> {
        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&storage::subscription_key(&env, &user))?;

        if sub.created_at == 0 {
            return None; // sentinel for migrated/unknown subscriptions
        }

        Some(env.ledger().timestamp() - sub.created_at)
    }

    /// Returns the Unix timestamp of the next scheduled charge for a user.
    //
    // Returns `None` if no subscription exists, the subscription is inactive,
    // or the subscription is paused.
    pub fn next_charge_at(env: Env, user: Address) -> Option<u64> {
        let sub = storage::get_subscription(&env, &user)?;
        charge_exec::compute_next_charge_at(&sub)
    }

    /// Returns `true` when `user` has a charge due right now.
    //
    // A charge is due when:
    // - The subscription is active and not paused
    // - `now >= next_charge_at` (interval has elapsed)
    // - `now <= next_charge_at + grace_period` (still within grace window, or no grace period set)
    //
    // No auth required.
    pub fn is_charge_due(env: Env, user: Address) -> bool {
        views::is_charge_due(&env, &user)
    }

    /// Returns the trial end timestamp if the user is in a trial period.
    pub fn get_trial_end(env: Env, user: Address) -> Option<u64> {
        trial::get_trial_end(env, user)
    }

    /// Proposes a new contract-wide grace period for charges.
    /// Only the contract admin can call this.
    pub fn propose_grace_period(env: Env, seconds: u64) {
        bump_instance_ttl(&env);
        grace::propose_grace_period(&env, seconds);
    }

    /// Commits a pending contract-wide grace period proposal.
    /// Only the contract admin can call this.
    pub fn commit_grace_period(env: Env) {
        bump_instance_ttl(&env);
        grace::commit_grace_period(&env);
    }

    /// Returns the current grace period in seconds. Returns 0 if not set.
    pub fn get_grace_period(env: Env) -> u64 {
        grace::get_grace_period(&env)
    }

    /// Admin-only: sets the allowed `[min_seconds, max_seconds]` range for
    /// per-merchant grace period overrides.
    pub fn set_grace_period_bounds(env: Env, min_seconds: u64, max_seconds: u64) {
        bump_instance_ttl(&env);
        grace::set_grace_period_bounds(&env, min_seconds, max_seconds);
    }

    /// Returns the configured `(min_seconds, max_seconds)` merchant grace
    /// period bounds, defaulting to `(0, u64::MAX / 2)`.
    pub fn get_grace_period_bounds(env: Env) -> (u64, u64) {
        grace::get_grace_period_bounds(&env)
    }

    /// Merchant-authenticated: sets or clears a per-merchant grace period
    /// override. `Some(seconds)` must be within the configured bounds; `None`
    /// clears the override so charges fall back to the contract-wide value.
    pub fn set_merchant_grace_period(env: Env, merchant: Address, seconds: Option<u64>) {
        ensure_contract_not_paused(&env);
        grace::set_merchant_grace_period(&env, &merchant, seconds);
    }

    /// Returns the merchant's stored grace period override, or `None` when the
    /// merchant inherits the contract-wide grace period.
    pub fn get_merchant_grace_period(env: Env, merchant: Address) -> Option<u64> {
        grace::get_merchant_grace_period(&env, &merchant)
    }

    /// Returns the grace period applied to charges for `merchant`: its override
    /// when set, otherwise the contract-wide `get_grace_period()` value.
    pub fn get_effective_grace_period(env: Env, merchant: Address) -> u64 {
        grace::get_effective_grace_period(&env, &merchant)
    }

    /// Updates the recurring charge amount for `user`'s subscription.
    //
    // # Parameters
    //
    // - `user`: Subscriber whose subscription amount should be adjusted.
    // - `new_amount`: Replacement amount for future charges. Must be positive
    //   and must not exceed `MAX_SUBSCRIPTION_AMOUNT`.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics if the contract is paused, no subscription exists for `user`,
    // or `new_amount` fails amount validation.
    //
    // # Side Effects
    //
    // Overwrites the subscription's `amount` field in persistent storage,
    // refreshes its TTL, and emits `sub_amount_updated`.
    pub fn set_subscription_amount(env: Env, user: Address, new_amount: i128) {
        ensure_contract_not_paused(&env);
        admin::require_admin(&env);

        validation::require_valid_amount(&env, new_amount);

        let key = storage::subscription_key(&env, &user);

        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        let old_amount = sub.amount;
        sub.amount = new_amount;

        env.storage().persistent().set(&key, &sub);
        extend_subscription_ttl(&env, &user);

        events::publish_subscription_amount_updated(&env, &user, old_amount, new_amount);
    }

    /// Updates the billing interval for `user`'s subscription.
    //
    // # Parameters
    //
    // - `user`: Subscriber whose subscription interval should be adjusted.
    // - `new_interval`: Replacement interval in seconds. Must be strictly
    //   greater than zero.
    //
    // # Returns
    //
    // Returns nothing.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics if the contract is paused, no subscription exists for `user`,
    // or `new_interval` is zero (`ContractError::IntervalTooShort`).
    //
    // # Side Effects
    //
    // Overwrites the subscription's `interval` field in persistent storage,
    // refreshes its TTL, and emits `sub_interval_updated`. The change takes
    // effect immediately: `next_charge_at` will return
    // `last_charged + new_interval` after this call.
    pub fn set_subscription_interval(env: Env, user: Address, new_interval: u64) {
        ensure_contract_not_paused(&env);
        admin::require_admin(&env);

        let key = storage::subscription_key(&env, &user);

        let mut sub: Subscription = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        validation::require_valid_interval(&env, new_interval);

        let old_interval = sub.interval;
        sub.interval = new_interval;

        env.storage().persistent().set(&key, &sub);
        extend_subscription_ttl(&env, &user);

        events::publish_subscription_interval_updated(&env, &user, old_interval, new_interval);
    }

    /// Updates the recurring charge amount for one subscription ID.
    //
    // # Parameters
    //
    // - `user`: Subscriber whose subscription amount should be adjusted.
    // - `id`: Subscription ID to adjust. `0` targets the legacy slot; other
    //   IDs target `subscribe_additional` records.
    // - `new_amount`: Replacement amount for future charges. Must be positive
    //   and must not exceed `MAX_SUBSCRIPTION_AMOUNT`.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics if the contract is paused, no subscription exists for `(user, id)`,
    // or `new_amount` fails amount validation.
    //
    // # Side Effects
    //
    // Overwrites the subscription's `amount` field, refreshes its TTL, and
    // emits `sub_id_amount_updated` carrying the subscription `id`.
    pub fn set_subscription_amount_by_id(env: Env, user: Address, id: u64, new_amount: i128) {
        if id == 0 {
            Self::set_subscription_amount(env, user, new_amount);
        } else {
            ensure_contract_not_paused(&env);
            admin::require_admin(&env);
            multi_subscription::set_amount(&env, &user, id, new_amount);
        }
    }

    /// Updates the billing interval for one subscription ID.
    //
    // # Parameters
    //
    // - `user`: Subscriber whose subscription interval should be adjusted.
    // - `id`: Subscription ID to adjust. `0` targets the legacy slot; other
    //   IDs target `subscribe_additional` records.
    // - `new_interval`: Replacement interval in seconds. Must be strictly
    //   greater than zero.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics if the contract is paused, no subscription exists for `(user, id)`,
    // or `new_interval` is zero (`ContractError::IntervalTooShort`).
    //
    // # Side Effects
    //
    // Overwrites the subscription's `interval` field, refreshes its TTL, and
    // emits `sub_id_interval_updated` carrying the subscription `id`.
    pub fn set_subscription_interval_by_id(env: Env, user: Address, id: u64, new_interval: u64) {
        if id == 0 {
            Self::set_subscription_interval(env, user, new_interval);
        } else {
            ensure_contract_not_paused(&env);
            admin::require_admin(&env);
            multi_subscription::set_interval(&env, &user, id, new_interval);
        }
    }

    /// Sets the minimum allowed subscription interval in seconds.
    /// Only the contract admin can call this.
    //
    // # Errors
    //
    // Panics with `ContractError::IntervalMustBePositive` (code 3) when
    // `seconds` is zero, and with `ContractError::NotInitialized` (code 7)
    // when no admin has been stored yet. The zero case is validated before
    // the admin guard so an unconfigured contract still reports the invalid
    // input rather than the missing admin.
    pub fn set_min_interval(env: Env, seconds: u64) {
        validation::require_positive_interval(&env, seconds);
        admin::require_admin(&env);
        min_interval::set_min_interval(&env, seconds);
    }

    /// Returns the minimum allowed subscription interval in seconds.
    /// Defaults to 3600 (1 hour) when unset.
    pub fn get_min_interval(env: Env) -> u64 {
        min_interval::get_min_interval(&env)
    }

    /// Adds a merchant to the whitelist.
    pub fn add_merchant(env: Env, merchant: Address) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::add_merchant(&env, &merchant);
    }

    /// Removes a merchant from the whitelist.
    pub fn remove_merchant(env: Env, merchant: Address) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::remove_merchant(&env, &merchant);
    }

    /// Adds multiple merchants to the whitelist in a single call.
    /// Admin-only. Duplicates are idempotent.
    /// Returns the number of merchants **actually added**.
    //
    // Re-adding an already-whitelisted merchant is a no-op: no storage is
    // rewritten, no `merchant_added` event is emitted, and the entry does
    // not count toward the returned value (same event-suppression rule as
    // `freeze` / `unfreeze`, Issue #820). A batch of all-duplicates
    // therefore returns `0`.
    //
    // Capped at the configurable whitelist batch limit
    // (`get_max_whitelist_batch_size`, default 50); panics with
    // `BatchTooLarge` above it.
    pub fn whitelist_batch_add(env: Env, merchants: Vec<Address>) -> u32 {
        admin::require_admin(&env);

        whitelist::require_batch_within_limit(&env, merchants.len());

        let mut added: u32 = 0;
        for merchant in merchants.iter() {
            if whitelist::add_merchant(&env, &merchant) {
                added += 1;
            }
        }

        added
    }

    /// Removes multiple merchants from the whitelist in a single call.
    /// Admin-only. Removing a non-whitelisted merchant is a no-op.
    /// Returns the number of merchants **actually removed**.
    //
    // Removing a merchant that is not currently whitelisted changes no
    // storage, emits no `merchant_removed` event, and does not count toward
    // the returned value (same event-suppression rule as `freeze` /
    // `unfreeze`, Issue #820). A batch of all non-whitelisted entries
    // therefore returns `0`.
    //
    // Capped at the configurable whitelist batch limit
    // (`get_max_whitelist_batch_size`, default 50); panics with
    // `BatchTooLarge` above it.
    pub fn whitelist_batch_remove(env: Env, merchants: Vec<Address>) -> u32 {
        admin::require_admin(&env);

        whitelist::require_batch_within_limit(&env, merchants.len());

        let mut removed: u32 = 0;
        for merchant in merchants.iter() {
            if whitelist::remove_merchant(&env, &merchant) {
                removed += 1;
            }
        }

        removed
    }

    /// Enables or disables the merchant whitelist.
    pub fn set_whitelist_enabled(env: Env, enabled: bool) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::set_whitelist_enabled(&env, enabled);
        events::publish_whitelist_enabled(&env, enabled);
    }

    /// Returns whether the merchant whitelist is currently enabled. Defaults to true.
    pub fn get_whitelist_enabled(env: Env) -> bool {
        whitelist::is_whitelist_enabled(&env)
    }

    /// Returns whether the merchant whitelist is currently enabled.
    pub fn is_whitelist_enabled(env: Env) -> bool {
        Self::get_whitelist_enabled(env)
    }

    /// Returns whether a merchant is whitelisted.
    pub fn is_merchant_whitelisted(env: Env, merchant: Address) -> bool {
        whitelist::is_whitelisted(&env, &merchant)
    }

    /// Returns a paginated vector of whitelisted merchants.
    pub fn get_whitelist_page(env: Env, offset: u32, limit: u32) -> Vec<Address> {
        whitelist::get_whitelist_page(&env, offset, limit)
    }

    /// Returns the total count of whitelisted merchants.
    pub fn get_whitelist_size(env: Env) -> u32 {
        whitelist::get_whitelist_size(&env)
    }

    /// Returns a page of merchants from the full merchant index, including
    /// merchants with no active subscribers. The slot scan is capped at 50.
    pub fn get_merchant_page(env: Env, offset: u32, limit: u32) -> Vec<Address> {
        merchant_stats::get_merchant_page(&env, offset, limit)
    }

    /// Returns the whitelist and freeze status for a batch of merchant addresses.
    /// Capped at the configurable whitelist batch limit
    /// (`get_max_whitelist_batch_size`, default 50) so the read path and the
    /// admin write paths share one number.
    pub fn get_merchant_statuses(env: Env, merchants: Vec<Address>) -> Vec<(Address, bool, bool)> {
        whitelist::require_batch_within_limit(&env, merchants.len());
        let mut result = Vec::new(&env);
        for merchant in merchants.iter() {
            let whitelisted = whitelist::is_whitelisted(&env, &merchant);
            let frozen = whitelist::is_frozen(&env, &merchant);
            result.push_back((merchant, whitelisted, frozen));
        }
        result
    }

    /// Returns top N merchants ranked by subscriber count in descending order.
    /// `limit` is capped at 20; panics with `ContractError::BatchTooLarge` if exceeded.
    pub fn get_top_merchants_by_subs(env: Env, limit: u32) -> Vec<(Address, u32)> {
        merchant_stats::get_top_merchants_by_subs(&env, limit)
    }

    /// Sets a custom fee recipient for a merchant. The caller must be the merchant.
    /// The recipient cannot be the contract address and contract must not be paused.
    pub fn set_merchant_fee_recipient(env: Env, merchant: Address, recipient: Address) {
        ensure_contract_not_paused(&env);
        fee::set_merchant_fee_recipient(&env, &merchant, &recipient);
    }

    /// Admin sets or clears a merchant-specific protocol fee override.
    pub fn set_merchant_fee_bps(env: Env, merchant: Address, bps: Option<u32>) {
        admin::require_admin(&env);
        fee::set_merchant_fee_bps(&env, &merchant, bps);
    }

    pub fn get_merchant_fee_bps(env: Env, merchant: Address) -> Option<u32> {
        fee::get_merchant_fee_bps(&env, &merchant)
    }

    pub fn get_effective_fee_bps(env: Env, merchant: Address) -> u32 {
        fee::effective_fee_bps(&env, &merchant)
    }

    /// Returns the configured merchant fee recipient, or None when unset.
    pub fn get_merchant_fee_recipient(env: Env, merchant: Address) -> Option<Address> {
        fee::get_merchant_fee_recipient(&env, &merchant)
    }

    /// Sets a per-call maximum `pay_per_use`/`pay_per_use_to` amount for a
    /// merchant. The caller must be the merchant. Enforced alongside the
    /// existing global `MAX_AMOUNT` cap, not in place of it.
    pub fn set_merchant_max_per_use(env: Env, merchant: Address, max_amount: i128) {
        ensure_contract_not_paused(&env);
        charge_exec::set_merchant_max_per_use(&env, &merchant, max_amount);
    }

    /// Returns the configured merchant per-call maximum, or None when unset.
    pub fn get_merchant_max_per_use(env: Env, merchant: Address) -> Option<i128> {
        charge_exec::get_merchant_max_per_use(&env, &merchant)
    }

    /// Freezes a merchant, blocking new subscriptions while leaving existing
    /// subscribers' charge and pay_per_use calls unaffected. Independent of
    /// whitelist status — idempotent.
    pub fn freeze_merchant(env: Env, merchant: Address, reason: Option<String>) {
        admin::require_admin(&env);
        whitelist::freeze(&env, &merchant, reason);
    }

    /// Unfreezes a merchant, allowing new subscriptions again. Idempotent.
    pub fn unfreeze_merchant(env: Env, merchant: Address) {
        admin::require_admin(&env);
        whitelist::unfreeze(&env, &merchant);
    }

    /// Returns the reason a merchant was frozen, if any.
    pub fn freeze_merchant_as(env: Env, actor: Address, merchant: Address, reason: Option<String>) {
        admin::require_operator_or_admin(&env, &actor);
        whitelist::freeze(&env, &merchant, reason);
    }

    pub fn unfreeze_merchant_as(env: Env, actor: Address, merchant: Address) {
        if !admin::require_operator_or_admin(&env, &actor) {
            env.panic_with_error(crate::errors::ContractErrorExt::Unauthorized);
        }
        whitelist::unfreeze(&env, &merchant);
    }

    pub fn get_merchant_freeze_reason(env: Env, merchant: Address) -> Option<String> {
        whitelist::get_freeze_reason(&env, &merchant)
    }

    /// Sets or replaces the optional on-chain profile for `merchant`.
    ///
    /// `name` is a display name (max 64 bytes). `metadata_hash` is a pointer
    /// to off-chain metadata, for example a URL hash (max 128 bytes).
    ///
    /// # Auth
    ///
    /// Requires authorization from `merchant`. Only the merchant can set its
    /// own profile.
    ///
    /// # Errors
    ///
    /// Panics with `MerchantNameTooLong` or `MerchantMetadataHashTooLong`
    /// when a field exceeds its length cap.
    ///
    /// # Side Effects
    ///
    /// Stores the profile, refreshes its TTL, and emits `merchant_profile_set`.
    pub fn set_merchant_profile(env: Env, merchant: Address, name: String, metadata_hash: String) {
        bump_instance_ttl(&env);
        merchant.require_auth();
        whitelist::set_merchant_profile(&env, &merchant, name, metadata_hash);
    }

    /// Returns the on-chain profile for `merchant`, or `None` if not set.
    pub fn get_merchant_profile(env: Env, merchant: Address) -> Option<MerchantProfile> {
        whitelist::get_merchant_profile(&env, &merchant)
    }

    /// Extends the TTL of a specific merchant daily revenue bucket.
    pub fn bump_merchant_revenue_day(env: Env, merchant: Address, day: u64) {
        merchant_stats::bump_merchant_revenue_day(&env, &merchant, day);
    }

    /// Prunes missing or expired daily revenue buckets safely. Admin only.
    /// Panics with `BatchTooLarge` when `days` exceeds `MAX_PRUNE_REVENUE_DAYS`.
    pub fn prune_merchant_revenue_days(env: Env, merchant: Address, days: Vec<u64>) {
        let removed = days.len();
        merchant_stats::prune_merchant_revenue_days(&env, &merchant, days);
        events::publish_merchant_revenue_pruned(&env, &merchant, removed);
    }

    /// Retrieves a specific daily revenue bucket. Returns 0 if missing.
    pub fn get_merchant_revenue_day(env: Env, merchant: Address, day: u64) -> i128 {
        merchant_stats::get_merchant_revenue_day(&env, &merchant, day)
    }

    /// Returns paginated per-day revenue pairs for a merchant.
    /// Limit is capped at 30. Returns an empty Vec if no history or out of bounds.
    pub fn get_merchant_revenue_day_page(
        env: Env,
        merchant: Address,
        offset: u32,
        limit: u32,
    ) -> Vec<(u64, i128)> {
        merchant_stats::get_merchant_revenue_day_page(&env, &merchant, offset, limit)
    }

    /// Returns whether a merchant is currently frozen.
    pub fn is_merchant_frozen(env: Env, merchant: Address) -> bool {
        whitelist::is_frozen(&env, &merchant)
    }

    /// Returns the current protocol fee settings, or `None` if unset.
    pub fn get_fee(env: Env) -> Option<(Address, u32)> {
        fee::get_fee_collector(&env).map(|collector| (collector, fee::get_fee_bps(&env)))
    }

    /// Proposes new protocol fee collection settings (step 1 of two-step commit).
    /// Stores the proposed `(collector, bps)` in temporary storage and emits
    /// `fee_proposed`. Must be followed by `commit_fee()` to take effect.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    //
    // # Errors
    //
    // Panics if `bps > 10000` (`InvalidFeeBps`) or if `collector` is the
    // contract's own address (`InvalidFeeCollector`).
    pub fn propose_fee(env: Env, collector: Address, bps: u32) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        fee::propose_fee(&env, collector, bps);
    }

    /// Commits a pending fee proposal (step 2 of two-step commit).
    /// Reads the pending `(collector, bps)` from temporary storage, applies it
    /// to instance storage, removes the pending entry, and emits `fee_committed`.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    //
    // # Errors
    //
    // Panics with `NoPendingProposal` if no pending fee exists.
    pub fn commit_fee(env: Env) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        fee::commit_fee(&env);
    }

    // ─────────────────────────────────────────────────────────────
    // Batch charge
    // ─────────────────────────────────────────────────────────────

    /// Charges multiple subscribers in a single transaction.
    //
    // Each user is processed independently — individual failures (inactive,
    // paused, interval not elapsed, etc.) are recorded as a `ChargeResult`
    // variant and do **not** abort the batch.
    pub fn batch_charge(env: Env, users: Vec<Address>) -> Vec<ChargeResult> {
        bump_instance_ttl(&env);
        ensure_contract_not_paused(&env);
        batch::batch_charge(&env, users)
    }

    /// Charges a batch of (subscriber, subscription ID) pairs in one transaction.
    pub fn batch_charge_subscriptions(
        env: Env,
        keeper: Address,
        items: Vec<(Address, u64)>,
    ) -> Vec<ChargeResult> {
        bump_instance_ttl(&env);
        ensure_contract_not_paused(&env);
        keeper.require_auth();
        batch::batch_charge_subscriptions(&env, &keeper, items)
    }

    // ─────────────────────────────────────────────────────────────
    // Subscription count
    // ─────────────────────────────────────────────────────────────

    /// Returns the current number of active subscriptions.
    pub fn get_active_count(env: Env) -> u64 {
        subscription_count::get_active_count(&env)
    }

    // ─────────────────────────────────────────────────────────────
    // Subscriber index
    // ─────────────────────────────────────────────────────────────

    /// Returns the total number of unique subscribers ever recorded (append-only count).
    pub fn get_subscriber_count(env: Env) -> u64 {
        subscription_count::get_subscriber_index_size(&env)
    }

    /// Returns the subscriber address at the given index slot, or `None` if
    /// out of range or the slot has been pruned (cancelled subscriber).
    pub fn get_subscriber_at(env: Env, index: u64) -> Option<Address> {
        if subscription_count::is_subscriber_index_removed(&env, index) {
            return None;
        }
        env.storage()
            .persistent()
            .get(&DataKey::SubscriberIndex(index))
    }

    /// Returns a page of subscriber addresses starting at `offset`, capped at 50 per call.
    /// Pruned (cancelled) slots are skipped. Returns an empty Vec when
    /// `offset >= count` or `limit == 0`.
    pub fn get_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address> {
        views::get_subscriber_page(&env, offset, limit)
    }

    /// Returns a list of subscriber addresses that are currently due for charging.
    /// Reads from the `SubscriberIndex` starting from `offset` up to `offset + limit`.
    /// Capped at 50 per call. Optionally filters out grace-lapsed subscriptions when
    /// `exclude_lapsed` is `Some(true)` or `None`.
    pub fn get_next_charge_batch(
        env: Env,
        offset: u64,
        limit: u32,
        exclude_lapsed: Option<bool>,
    ) -> Vec<Address> {
        if limit > SUBSCRIBER_PAGE_SIZE {
            env.panic_with_error(ContractError::BatchTooLarge);
        }
        if limit == 0 {
            return Vec::new(&env);
        }
        let exclude = exclude_lapsed.unwrap_or(true);
        // Delegate bounds, index reads, and tombstone skipping to the shared helper,
        // then apply the charge-due filter at this call site.
        let candidates = subscriber_scan::scan_subscriber_slots(&env, offset, limit as u64);
        let mut result = Vec::new(&env);
        for addr in candidates.iter() {
            if let Some(sub) = storage::get_subscription(&env, &addr) {
                // sub.active required here: paused subscriptions must not be charged/acted upon —
                // this builds a batch of addresses ready for charge(); cancelled and paused
                // subscriptions must be excluded so keepers never attempt to charge them.
                if sub.active {
                    if let Some(next) = charge_exec::compute_next_charge_at(&sub) {
                        let now = env.ledger().timestamp();
                        if now >= next {
                            let grace = grace::get_effective_grace_period(&env, &sub.merchant);
                            let lapsed = grace > 0 && now > next.saturating_add(grace);
                            if !exclude || !lapsed {
                                result.push_back(addr);
                            }
                        }
                    }
                }
            }
        }
        result
    }

    /// Returns due (subscriber, subscription ID) pairs for additional subscriptions.
    pub fn get_next_charge_batch_by_id(
        env: Env,
        offset: u64,
        limit: u32,
        exclude_lapsed: Option<bool>,
    ) -> Vec<(Address, u64)> {
        batch::get_next_charge_batch_by_id(&env, offset, limit, exclude_lapsed)
    }

    /// Returns the subscribers whose next charge falls inside the window
    /// `[from, to]` (inclusive), paired with that due timestamp.
    //
    // Keepers use this to plan work ahead of time: instead of only asking what
    // is due *now* (`get_next_charge_batch`), a keeper can ask what is due in
    // the next N seconds and sleep until the earliest returned timestamp.
    //
    // # Bounded scan
    //
    // Like `get_next_charge_batch`, each call reads at most `limit` index slots
    // and `limit` must be ≤ 50 (`BatchTooLarge` otherwise). The window is applied
    // after the slot read, so a page may return fewer rows than `limit`, or none,
    // while later slots still match. Walk the whole index by advancing `offset`
    // by `limit` until `offset >= get_subscriber_count()`.
    //
    // # Filtering
    //
    // Only subscriptions that `compute_next_charge_at` considers chargeable are
    // returned (active and not paused). Tombstoned (cancelled) slots are skipped.
    // Grace-lapsed subscriptions are *not* filtered out here; a window that starts
    // in the past still reports them and the caller decides what to do.
    //
    // Returns an empty Vec when `limit == 0` or `from > to`.
    pub fn get_charges_due_between(
        env: Env,
        from: u64,
        to: u64,
        offset: u64,
        limit: u32,
    ) -> Vec<(Address, u64)> {
        if limit > SUBSCRIBER_PAGE_SIZE {
            env.panic_with_error(ContractError::BatchTooLarge);
        }
        let mut result = Vec::new(&env);
        if limit == 0 || from > to {
            return result;
        }
        let candidates = subscriber_scan::scan_subscriber_slots(&env, offset, limit as u64);
        for addr in candidates.iter() {
            if let Some(sub) = storage::get_subscription(&env, &addr) {
                if let Some(next) = charge_exec::compute_next_charge_at(&sub) {
                    if next >= from && next <= to {
                        result.push_back((addr, next));
                    }
                }
            }
        }
        result
    }

    /// Extends the TTL of all subscriber index entries to prevent archival.
    //
    // Iterates `SubscriberIndex(0..size)` and calls `extend_ttl` on each,
    // along with `SubscriberIndexSize`, `SubscriberIndexSlot`, and
    // `SubscriberIndexRemoved` entries. Bumps TTL to `SUBSCRIPTION_TTL_LEDGERS`.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Side Effects
    //
    // Extends the TTL of every persistent subscriber index entry and emits
    // a `subscriber_index_ttl_extended` event with the total count.
    pub fn extend_subscriber_index_ttl(env: Env) {
        admin::require_admin(&env);

        let size = subscription_count::get_subscriber_index_size(&env);

        if size == 0 {
            return;
        }

        // Extend the size counter itself
        env.storage().persistent().extend_ttl(
            &DataKey::SubscriberIndexSize,
            SUBSCRIPTION_TTL_LEDGERS,
            SUBSCRIPTION_TTL_LEDGERS,
        );

        let mut count: u64 = 0;
        let mut i: u64 = 0;
        while i < size {
            let key = DataKey::SubscriberIndex(i);
            env.storage().persistent().extend_ttl(
                &key,
                SUBSCRIPTION_TTL_LEDGERS,
                SUBSCRIPTION_TTL_LEDGERS,
            );
            count += 1;
            i += 1;
        }

        events::publish_subscriber_index_ttl_extended(&env, count);
    }

    /// Extends the TTL of whitelist, freeze, and merchant-index/revenue state
    /// so a long-idle deployment does not silently lose those keys to archival.
    //
    // Bumps the whitelist index, the merchant index, and the per-merchant
    // state discovered through them (whitelist flag, freeze marker/reason,
    // revenue total, subscriber count, known marker, and revenue day buckets
    // plus history) to [`MERCHANT_STATE_TTL_LEDGERS`] (~90 days at 5s
    // ledgers). This is the whitelist/freeze/merchant-index counterpart of
    // `extend_subscriber_index_ttl`; it does not change the TTL value itself.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Side Effects
    //
    // Extends TTL for each key group and emits a `merchant_state_ttl_extended`
    // event with the number of merchants whose state was extended, consistent
    // with `subscriber_index_ttl_extended`.
    pub fn extend_merchant_state_ttl(env: Env) {
        admin::require_admin(&env);

        let mut merchants_extended: u64 = 0;

        // Whitelist group: index container, slots, flags, reverse slots.
        bump_merchant_state_ttl(&env, &DataKey::WhitelistIndexSize);
        let wl_size = whitelist::get_whitelist_size(&env);
        let mut i: u32 = 0;
        while i < wl_size {
            let key = DataKey::WhitelistIndex(i);
            if let Some(merchant) = env.storage().persistent().get::<_, Address>(&key) {
                bump_merchant_state_ttl(&env, &key);
                bump_merchant_state_ttl(&env, &DataKey::MerchantWhitelist(merchant.clone()));
                let slot = DataKey::WhitelistIndexSlot(merchant.clone());
                if env.storage().persistent().has(&slot) {
                    bump_merchant_state_ttl(&env, &slot);
                }
                merchants_extended += 1;
            }
            i += 1;
        }

        // Merchant index + freeze/revenue group.
        bump_merchant_state_ttl(&env, &DataKey::MerchantIndexSize);
        let mi_size = merchant_stats::get_merchant_index_size(&env);
        let mut j: u32 = 0;
        while j < mi_size {
            let key = DataKey::MerchantIndex(j);
            if let Some(merchant) = env.storage().persistent().get::<_, Address>(&key) {
                bump_merchant_state_ttl(&env, &key);
                bump_merchant_state_ttl(&env, &DataKey::MerchantKnown(merchant.clone()));
                bump_merchant_state_ttl(&env, &DataKey::MerchantRevenue(merchant.clone()));
                bump_merchant_state_ttl(&env, &DataKey::MerchantSubCount(merchant.clone()));
                // Index entries/slots are refreshed per subscriber in
                // `storage::extend_subscription_ttl`; only the size lives here.
                bump_merchant_state_ttl(&env, &DataKey::MerchantSubIndexSize(merchant.clone()));
                if env
                    .storage()
                    .persistent()
                    .has(&DataKey::MerchantFrozen(merchant.clone()))
                {
                    bump_merchant_state_ttl(&env, &DataKey::MerchantFrozen(merchant.clone()));
                    bump_merchant_state_ttl(&env, &DataKey::MerchantFreezeReason(merchant.clone()));
                }
                let day_index_key = DataKey::MerchantRevenueDayIndex(merchant.clone());
                if let Some(days) = env
                    .storage()
                    .persistent()
                    .get::<_, Vec<u64>>(&day_index_key)
                {
                    bump_merchant_state_ttl(&env, &day_index_key);
                    for day in days.iter() {
                        bump_merchant_state_ttl(
                            &env,
                            &DataKey::MerchantRevenueDay(merchant.clone(), day),
                        );
                    }
                }
                bump_merchant_state_ttl(&env, &DataKey::MerchantRevenueHistory(merchant.clone()));
                merchants_extended += 1;
            }
            j += 1;
        }

        events::publish_merchant_state_ttl_extended(&env, merchants_extended);
    }

    /// Admin-only repair: tombstones a single stale subscriber index slot.
    //
    // Looks up the occupant of `index`, refuses if that subscriber currently
    // has an active subscription, then marks the slot removed so keepers skip
    // it. This does **not** garbage-collect the rest of the index.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics with `NoSubscriptionFound` if `index` is out of range, empty, or
    // already tombstoned. Panics with `CannotClearActiveSubscriber` if the
    // occupant still has an active subscription.
    //
    // # Side Effects
    //
    // Writes `SubscriberIndexRemoved(index)`, drops the reverse slot lookup
    // when it points at this index, and emits `subscriber_index_cleared`.
    pub fn clear_subscriber_index_entry(env: Env, index: u64) {
        admin::require_admin(&env);
        let user = subscription_count::clear_subscriber_index_entry(&env, index);
        events::publish_subscriber_index_cleared(&env, &user, index);
    }

    // ─────────────────────────────────────────────────────────────
    // Merchant revenue
    // ─────────────────────────────────────────────────────────────

    /// Returns the total amount charged to a merchant's subscribers
    /// (sum of all successful `charge()` and `pay_per_use()` calls).
    pub fn get_merchant_revenue(env: Env, merchant: Address) -> i128 {
        merchant_stats::get_merchant_revenue(&env, &merchant)
    }

    /// Withdraws the accumulated revenue for a merchant and transfers it to them.
    /// Requires merchant auth. Panics if the balance is zero.
    pub fn withdraw_merchant_revenue(env: Env, merchant: Address) {
        ensure_contract_not_paused(&env);
        merchant.require_auth();

        let token_addr = storage::get_token(&env)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NotInitialized));

        let amount = merchant_stats::get_merchant_revenue(&env, &merchant);
        if amount <= 0 {
            env.panic_with_error(ContractError::ZeroBalanceAvailable);
        }

        // Checks-effects-interactions (issue #1434): the revenue reset and the
        // event are committed before the contract -> merchant transfer, so a
        // hostile token can never observe a stale (withdrawable) balance.
        merchant_stats::reset_merchant_revenue(&env, &merchant);
        events::publish_merchant_withdrawal(&env, &merchant, amount);

        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);
    }

    /// Returns per-charge revenue entries for the merchant (up to `days` most recent,
    /// from a history capped at `MAX_REVENUE_HISTORY` entries). Oldest -> newest.
    /// Returns an empty Vec when no history has been recorded or after clearing.
    pub fn get_merchant_revenue_history(env: Env, merchant: Address, days: u32) -> Vec<i128> {
        merchant_stats::get_merchant_revenue_history(&env, &merchant, days)
    }

    /// Returns aggregate revenue statistics for a merchant: (total, count, min_charge, max_charge).
    /// `total` is all-time; `count`/`min_charge`/`max_charge` cover the retained history
    /// window (at most `MAX_REVENUE_HISTORY` most recent charges).
    pub fn get_merchant_revenue_summary(env: Env, merchant: Address) -> (i128, i128, i128, i128) {
        merchant_stats::get_merchant_revenue_summary(&env, &merchant)
    }

    /// Returns a composite health report for a user's subscription.
    pub fn get_subscription_health(env: Env, user: Address) -> SubscriptionHealth {
        views::get_subscription_health(&env, &user)
    }

    /// Returns a composite health report for a specific subscription ID.
    pub fn get_subscription_health_by_id(env: Env, user: Address, id: u64) -> SubscriptionHealth {
        views::get_subscription_health_by_id(&env, &user, id)
    }

    /// Clears the merchant's revenue history Vec from persistent storage.
    /// Only the contract admin can call this. Idempotent — safe to call when no history exists.
    /// Does not affect the cumulative revenue total.
    pub fn clear_merchant_revenue_history(env: Env, merchant: Address) {
        admin::require_admin(&env);
        merchant_stats::clear_revenue_history(&env, &merchant);
        events::publish_merchant_history_cleared(&env, &merchant);
    }

    /// Returns the number of active subscribers for a given merchant.
    pub fn get_merchant_subscriber_count(env: Env, merchant: Address) -> u64 {
        merchant_stats::get_merchant_subscriber_count(&env, &merchant)
    }

    /// Returns the number of active subscribers for a given merchant (as u32).
    pub fn get_merchant_sub_count(env: Env, merchant: Address) -> u64 {
        Self::get_merchant_subscriber_count(env, merchant)
    }

    /// Returns active subscriber counts for multiple merchants in a single call.
    /// Capped at 50 merchants; panics with `BatchTooLarge` above that.
    /// Returns `(addr, 0)` for merchants with no recorded count.
    /// No auth required.
    pub fn get_merchant_sub_counts(env: Env, merchants: Vec<Address>) -> Vec<(Address, u64)> {
        merchant_stats::get_merchant_sub_counts(&env, &merchants)
    }

    /// Returns a paginated list of subscriber addresses for `merchant` (issue #1399).
    //
    // `offset` is a slot index (not a count). `limit` is capped at 50 (`SUBSCRIBER_PAGE_SIZE`).
    // The result count will match `get_merchant_subscriber_count` when no concurrent
    // subscribes or cancels happen between calls.
    //
    // No auth required.
    pub fn get_merchant_subscribers(
        env: Env,
        merchant: Address,
        offset: u64,
        limit: u32,
    ) -> Vec<Address> {
        merchant_stats::get_merchant_subscribers(&env, &merchant, offset, limit)
    }

    /// Fully clears a merchant's revenue accounting. Only the contract admin can
    /// call this.
    //
    // This is a *full* reset (Issue #1215): it zeroes the cumulative counter,
    // removes every per-day bucket, empties the day-index, and drops the
    // consolidated revenue history, so `get_merchant_revenue`,
    // `get_merchant_revenue_summary`, `get_merchant_revenue_day`,
    // `get_merchant_revenue_day_page`, and `get_merchant_revenue_history` all
    // agree on a cleared post-reset state. See
    // `merchant_stats::reset_merchant_revenue` for the full semantics and how
    // they relate to `prune_merchant_revenue_days`.
    //
    // Note on Merchant Revenue:
    // Merchant revenue in PayFlow is non-custodial. Charges and pay-per-use payments
    // transfer tokens directly from subscriber to merchant via SAC `transfer_from`.
    // The contract never holds merchant revenue funds; `get_merchant_revenue` maintains
    // an on-chain cumulative metric for merchant stats and analytics.
    pub fn reset_merchant_revenue(env: Env, merchant: Address) {
        admin::require_admin(&env);
        merchant_stats::reset_merchant_revenue(&env, &merchant);
        events::publish_merchant_revenue_reset(&env, &merchant);
    }

    // ─────────────────────────────────────────────────────────────
    // Daily spending limits
    // ─────────────────────────────────────────────────────────────

    /// Sets a daily spending cap for `pay_per_use()` for the calling user.
    /// Stored in temporary storage; resets automatically after ~1 day.
    pub fn set_daily_limit(env: Env, user: Address, limit: i128) {
        user.require_auth();
        spending_limit::set_daily_limit(&env, &user, limit);
        events::publish_daily_limit_set(&env, &user, limit);
    }

    /// Removes the caller's daily spending cap for `pay_per_use()`.
    //
    // Clears `DailyLimit`, `DailySpent`, and `DayStart` together, so
    // re-setting a limit afterwards starts a fresh window with the spend
    // counter reset to zero. This is the supported way to reset daily
    // tracking early.
    pub fn remove_daily_limit(env: Env, user: Address) {
        user.require_auth();
        spending_limit::remove_daily_limit(&env, &user);
        events::publish_daily_limit_removed(&env, &user);
    }

    /// Returns the current daily spending limit for the caller, or `None` if unset.
    pub fn get_daily_limit(env: Env, user: Address) -> Option<i128> {
        spending_limit::get_daily_limit(&env, &user)
    }

    // ─────────────────────────────────────────────────────────────
    /// Returns the amount spent so far today via `pay_per_use()` for the caller.
    pub fn get_daily_spent(env: Env, user: Address) -> i128 {
        spending_limit::get_daily_spent(&env, &user)
    }

    /// Returns a consistent snapshot of a user's daily spending window.
    /// `remaining` is `None` when no limit is configured and is clamped to
    /// zero when spending has reached or exceeded the configured limit.
    pub fn get_daily_limit_status(env: Env, user: Address) -> DailyLimitStatus {
        views::get_daily_limit_status(&env, &user)
    }

    // ─────────────────────────────────────────────
    // Referral tracking
    // ─────────────────────────────────────────────────────────────

    /// Returns the referrer address for a given subscriber, or `None`.
    pub fn get_referral(env: Env, user: Address) -> Option<Address> {
        Self::get_referrer(env, user)
    }

    /// Returns the referrer address for a given subscriber, or `None`.
    pub fn get_referrer(env: Env, user: Address) -> Option<Address> {
        referral::get_referrer(&env, &user)
    }

    /// Admin policy: share of protocol fee paid as referral credit and eligible charge count.
    pub fn set_referral_reward_policy(env: Env, bps: u32, max_charges: u32) {
        admin::require_admin(&env);
        if bps > referral::MAX_REFERRAL_REWARD_BPS || max_charges == 0 {
            env.panic_with_error(crate::errors::ContractErrorExt::InvalidMerchantFeeBps);
        }
        env.storage()
            .instance()
            .set(&DataKey::ReferralRewardBps, &bps);
        env.storage()
            .instance()
            .set(&DataKey::ReferralRewardMaxCharges, &max_charges);
        events::publish_referral_reward_policy(&env, bps, max_charges);
    }

    pub fn get_referral_reward_balance(env: Env, token: Address, referrer: Address) -> i128 {
        referral::get_reward_balance(&env, &token, &referrer)
    }

    /// Withdraws accrued referral rewards for the supplied SAC token.
    pub fn withdraw_referral_rewards(env: Env, token: Address, referrer: Address) -> i128 {
        referral::withdraw_reward(&env, &token, &referrer)
    }

    // ─────────────────────────────────────────────────────────────
    // State migration
    // ─────────────────────────────────────────────────────────────

    /// Migrates the listed accounts toward the latest schema version. Admin only.
    //
    // Batch-safe and idempotent per account: an account already processed by an
    // earlier call is skipped. This does **not** advance `SchemaVersion`. Call
    // `finalize_migration` once every account is done. See `migration::migrate`.
    pub fn migrate(env: Env, users: Vec<Address>) {
        migration::migrate(&env, users);
    }

    /// Completes the schema migration. Admin only.
    //
    // Advances `SchemaVersion` to the current version, which unblocks new
    // subscriptions, but only once at least `expected_total` accounts have been
    // processed by `migrate`. Idempotent after completion.
    //
    // # Errors
    //
    // `MigrationIncomplete` (53) when `migrated_accounts < expected_total`.
    // `MigrationIncomplete` (52) when `migrated_accounts < expected_total`.
    pub fn finalize_migration(env: Env, expected_total: u64) {
        migration::finalize(&env, expected_total);
    }

    /// Returns the migration progress: stored schema version, target version,
    /// accounts processed so far, and whether the migration is complete.
    /// Read-only, no auth required.
    pub fn get_migration_progress(env: Env) -> migration::MigrationProgress {
        migration::get_migration_progress(&env)
    }

    /// Returns the current storage schema version.
    pub fn get_schema_version(env: Env) -> u32 {
        migration::get_schema_version(&env)
    }

    /// Returns the release version of the running WASM (the `version` in
    /// `contract/Cargo.toml`, embedded at build time). Unlike
    /// `get_schema_version`, which tracks the storage layout, this ties a
    /// deployed contract to a release. Read-only, no auth required.
    pub fn get_version(env: Env) -> String {
        String::from_str(&env, CONTRACT_VERSION)
    }

    // ─────────────────────────────────────────────────────────────
    // Subscription metadata
    // ─────────────────────────────────────────────────────────────

    /// Attaches a short label (e.g. plan name) to the caller's subscription.
    pub fn set_metadata(env: Env, user: Address, label: String) {
        user.require_auth();
        if let Err(err) = subscription_metadata::set_metadata(&env, &user, label) {
            env.panic_with_error(err);
        }
    }

    /// Returns the metadata label for a subscriber, or `None` if not set.
    pub fn get_metadata(env: Env, user: Address) -> Option<String> {
        subscription_metadata::get_metadata(&env, &user)
    }

    /// Alias for `get_metadata` — returns the metadata label for a subscriber, or `None` if not set.
    pub fn get_subscription_label(env: Env, user: Address) -> Option<String> {
        Self::get_metadata(env, user)
    }

    /// Clears the metadata label for the caller's subscription.
    pub fn clear_metadata(env: Env, user: Address) {
        user.require_auth();
        subscription_metadata::clear_metadata(&env, &user);
    }

    // ─────────────────────────────────────────────────────────────
    // Charge history
    // ─────────────────────────────────────────────────────────────

    /// Returns the last (up to 12) charge timestamps for a subscriber,
    /// ordered oldest → newest.
    pub fn get_charge_history(env: Env, user: Address) -> Vec<u64> {
        subscription_history::get_charge_history(&env, &user)
    }

    /// Returns the count of stored charge timestamps for a subscriber.
    pub fn get_charge_history_count(env: Env, user: Address) -> u32 {
        subscription_history::get_charge_history_count(&env, &user)
    }

    /// Returns the last (up to 12) charge records for a subscriber, ordered
    /// oldest -> newest. Each record carries `timestamp`, gross `amount`, and
    /// protocol `fee`. Legacy entries migrated from the timestamp-only schema
    /// read back with `amount = 0, fee = 0`.
    pub fn get_charge_history_detailed(env: Env, user: Address) -> Vec<ChargeRecord> {
        subscription_history::get_charge_history_detailed(&env, &user)
    }

    // ─────────────────────────────────────────────────────────────
    // Protocol stats
    // ─────────────────────────────────────────────────────────────

    /// Returns a snapshot of all protocol-level state in a single call.
    pub fn get_protocol_stats(env: Env) -> ProtocolStats {
        views::get_protocol_stats(&env)
    }

    // ─────────────────────────────────────────────────────────────
    // Contract pause
    // ─────────────────────────────────────────────────────────────

    /// Use [`Self::pause_contract_with_reason`] to record why the pause happened.
    ///
    /// Pauses the contract. Only the admin can call this.
    pub fn pause_contract(env: Env) {
        admin::require_admin(&env);
        pause_contract_inner(&env, storage::get_admin(&env), None);
    }

    /// Pauses the contract with an optional reason, capped at
    /// `MAX_PAUSE_REASON_BYTES` bytes. The reason is recorded with the acting
    /// admin and ledger timestamp, returned by `get_pause_reason`, and included
    /// in the `contract_paused` event payload.
    pub fn pause_contract_with_reason(env: Env, reason: Option<String>) {
        admin::require_admin(&env);
        pause_contract_inner(&env, storage::get_admin(&env), reason);
    }

    /// Clears the pause reason, actor, and timestamp recorded by the last pause.
    ///
    /// Unpauses the contract. Only the admin can call this.
    pub fn unpause_contract(env: Env) {
        admin::require_admin(&env);
        unpause_contract_inner(&env);
    }

    /// Use [`Self::set_paused_as_with_reason`] to record a reason when pausing.
    ///
    /// Pauses or unpauses as the named operator/admin.
    pub fn set_contract_paused_as(env: Env, actor: Address, paused: bool) {
        let is_admin = admin::require_operator_or_admin(&env, &actor);
        if !paused && !is_admin {
            env.panic_with_error(crate::errors::ContractErrorExt::Unauthorized);
        }
        if paused {
            pause_contract_inner(&env, actor, None);
        } else {
            unpause_contract_inner(&env);
        }
    }

    /// Pauses or unpauses as the named operator/admin, with an optional reason
    /// used only when `paused` is `true`.
    pub fn set_paused_as_with_reason(
        env: Env,
        actor: Address,
        paused: bool,
        reason: Option<String>,
    ) {
        admin::require_operator_or_admin(&env, &actor);
        if paused {
            pause_contract_inner(&env, actor, reason);
        } else {
            unpause_contract_inner(&env);
        }
    }

    /// No auth required — pause provenance is public operational state.
    ///
    /// Returns the reason supplied for the current contract pause, or `None`
    /// when the contract is unpaused or the pause had no reason.
    pub fn get_pause_reason(env: Env) -> Option<String> {
        storage::get_pause_reason(&env)
    }

    /// Admin assigns or clears the emergency operator role.
    pub fn set_operator(env: Env, operator: Option<Address>) {
        admin::require_admin(&env);
        if operator
            .as_ref()
            .is_some_and(|a| a == &env.current_contract_address())
        {
            env.panic_with_error(crate::errors::ContractErrorExt::InvalidOperatorAddress);
        }
        if let Some(ref address) = operator {
            env.storage().instance().set(&DataKey::Operator, address);
        } else {
            env.storage().instance().remove(&DataKey::Operator);
        }
        events::publish_operator_changed(&env, &operator);
    }

    pub fn get_operator(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::Operator)
    }

    // Admin setup
    // ─────────────────────────────────────────────────────────────

    /// Bootstrap-only entrypoint that writes the contract admin when no admin
    /// is configured. This is a narrower alternative to [`Self::initialize`]:
    //
    // - **`initialize(token, admin)`** atomically sets the default token *and*
    //   the admin together. Use this for standard deployments via
    //   `scripts/deploy-pipeline.ts` — it is the canonical full-init path.
    // - **`set_initial_admin(admin)`** sets only the admin slot. It is
    //   intended for partial-recovery or segmented-deploy scenarios where the
    //   token is written separately (or not at all), and admin-only governance
    //   is needed before full initialization.
    //
    // In both cases the proposed admin must sign the call via
    // `require_auth()`, and a second call on an already-configured contract
    // fails with a typed `ContractError::AdminAlreadySet` (code 42) so
    // deploy scripts can detect the condition without string-parsing panics.
    pub fn set_initial_admin(env: Env, admin: Address) {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            env.panic_with_error(ContractError::AdminAlreadySet);
        }
        storage::set_admin(&env, &admin);
    }

    // ─────────────────────────────────────────────────────────────
    // Health check
    // ─────────────────────────────────────────────────────────────

    /// Returns a snapshot of contract health. Safe to call at any time — no auth required, no storage writes.
    pub fn contract_health_check(env: Env) -> HealthReport {
        views::contract_health_check(&env)
    }

    /// Clears the charge history for a subscriber.
    /// Only the contract admin can call this.
    pub fn clear_charge_history(env: Env, user: Address) {
        admin::require_admin(&env);
        subscription_history::clear_charge_history(&env, &user);
    }

    /// Admin-only: removes the ChargeHistory entry for `user` entirely.
    pub fn prune_charge_history(env: Env, user: Address) {
        Self::clear_charge_history(env, user);
    }

    /// Returns ChargeHistory TTL in ledgers in test/testutils builds.
    /// On-chain always returns `0` because `get_ttl()` is unavailable; `0`
    /// also means the entry is absent in test builds. Not a live production TTL.
    pub fn get_charge_history_ttl(env: Env, user: Address) -> u32 {
        subscription_history::get_charge_history_ttl(&env, &user)
    }

    /// Returns a paginated slice of charge timestamps for a subscriber.
    /// limit is capped at 12. If `ascending` is false, records are returned in descending order (newest first).
    pub fn get_charge_history_page(
        env: Env,
        user: Address,
        offset: u32,
        limit: u32,
        ascending: bool,
    ) -> Vec<u64> {
        subscription_history::get_charge_history_page(&env, &user, offset, limit, ascending)
    }

    /// Transfers subscription ownership from `user` to `new_user`.
    //
    // # Auth
    //
    // Requires authorization from `user`.
    //
    // # Errors
    //
    // Panics if the contract is paused, no active subscription exists for
    // `user`, or `new_user` already holds an active subscription.
    //
    // # Side Effects
    //
    // Moves the subscription struct to `new_user`, removes it from `user`,
    // refreshes TTL, and emits both transfer events:
    // - `sub_transferred` (compact/legacy: topics `[sub_transferred, old_user]`,
    //   data = new_user) via `publish_subscription_transferred`
    // - `subscription_transferred` (detailed: topics
    //   `[subscription_transferred, from, to]`, data =
    //   `(merchant, amount, interval, token)`) via
    //   `publish_subscription_transferred_detailed`
    // Prefer `subscription_transferred` for new indexers; keep listening to
    // `sub_transferred` for existing compact consumers. Topics and payloads
    // are unchanged.
    pub fn transfer_subscription(env: Env, user: Address, new_user: Address) {
        ensure_contract_not_paused(&env);
        validation::require_valid_transfer_targets(&env, &user, &new_user);
        user.require_auth();
        new_user.require_auth();

        let old_key = storage::subscription_key(&env, &user);
        let new_key = storage::subscription_key(&env, &new_user);

        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&old_key)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));

        if !sub.active {
            // sub.active required here: paused subscriptions must not be charged/acted upon —
            // only active (non-cancelled) subscriptions may be transferred.
            env.panic_with_error(ContractError::NoSubscriptionFound);
        }

        if let Some(existing) = env
            .storage()
            .persistent()
            .get::<DataKey, Subscription>(&new_key)
        {
            if existing.active {
                // sub.active required here: paused subscriptions must not be charged/acted upon —
                // the target slot must not already hold a live subscription.
                env.panic_with_error(ContractError::SubscriptionAlreadyActive);
            }
        }

        env.storage().persistent().set(&new_key, &sub);
        env.storage().persistent().remove(&old_key);

        // Fixed-term end conditions follow the subscription. Any terms left on
        // the target by an earlier, inactive subscription are replaced or cleared.
        match storage::get_subscription_terms(&env, &user) {
            Some(terms) => {
                storage::set_subscription_terms(&env, &new_user, &terms);
                storage::remove_subscription_terms(&env, &user);
            }
            None => storage::remove_subscription_terms(&env, &new_user),
        }

        // The plan binding follows the subscription the same way.
        match plans::get_binding(&env, &user) {
            Some(binding) => {
                plans::set_binding(&env, &new_user, &binding);
                plans::clear_binding(&env, &user);
            }
            None => plans::clear_binding(&env, &new_user),
        }

        subscription_count::transfer_subscriber_index(&env, &user, &new_user);
        extend_subscription_ttl(&env, &new_user);

        // Transfer per-user side tables to the new address
        subscription_metadata::transfer_metadata(&env, &user, &new_user);
        subscription_history::transfer_charge_history(&env, &user, &new_user);
        referral::transfer_referral(&env, &user, &new_user);
        // Update the per-merchant subscriber index: remove old user, add new user (#1399)
        merchant_stats::merchant_sub_index_remove(&env, &sub.merchant, &user);
        merchant_stats::merchant_sub_index_add(&env, &sub.merchant, &new_user);

        events::publish_subscription_transferred(&env, &user, &new_user);
        events::publish_subscription_transferred_detailed(&env, &user, &new_user, &sub);
    }

    // ─────────────────────────────────────────────────────────────
    // Configurable global hourly volume cap
    // ─────────────────────────────────────────────────────────────

    /// Returns the currently effective global hourly volume cap (stroops).
    /// Falls back to the compile-time `GLOBAL_MAX_VOLUME_PER_HOUR` default
    /// when no operator override has been configured.
    pub fn get_global_volume_cap(env: Env) -> i128 {
        effective_global_volume_cap(&env)
    }

    /// Returns the current global volume window as `(accumulated_volume, window_start_timestamp)`.
    /// Returns `(0, 0)` if no window has been started yet.
    /// No auth required.
    pub fn get_global_volume_window(env: Env) -> (i128, u64) {
        let window: Option<GlobalVolumeWindow> =
            env.storage().instance().get(&DataKey::GlobalVolumeWindow);
        match window {
            Some(w) => (w.accumulated_volume, w.current_window_start),
            None => (0, 0),
        }
    }

    /// Admin-only: overrides the global hourly volume cap without requiring
    /// a contract upgrade. `new_cap` must be strictly positive.
    pub fn set_global_volume_cap(env: Env, new_cap: i128) {
        admin::require_admin(&env);
        if new_cap <= 0 {
            env.panic_with_error(ContractError::InvalidVolumeCap);
        }
        let old_cap: i128 = effective_global_volume_cap(&env);
        env.storage()
            .instance()
            .set(&DataKey::GlobalVolumeCapOverride, &new_cap);
        events::publish_global_volume_cap_set(&env, old_cap, new_cap);
    }

    // ─────────────────────────────────────────────────────────────
    // Configurable maximum pause duration (issue #1401)
    // ─────────────────────────────────────────────────────────────

    /// Returns the admin-configured maximum pause duration in seconds.
    /// Returns `0` when no limit has been set, which preserves backward-
    /// compatible behavior (indefinite pauses are allowed).
    pub fn get_max_pause_seconds(env: Env) -> u64 {
        get_max_pause_seconds(&env)
    }

    /// Admin-only: sets the maximum permitted pause duration in seconds.
    //
    // When `max_seconds` is `0`, the cap is removed and indefinite pauses
    // are allowed again (backward-compatible default). A positive value
    // causes `pause` to cap its expiry at `now + max_seconds` and
    // `pause_until` to reject calls where `expiry - now > max_seconds`.
    //
    // This setting does not retroactively shorten existing pauses.
    pub fn set_max_pause_seconds(env: Env, max_seconds: u64) {
        admin::require_admin(&env);
        let old = get_max_pause_seconds(&env);
        env.storage()
            .instance()
            .set(&DataKey::MaxPauseSeconds, &max_seconds);
        events::publish_max_pause_seconds_set(&env, old, max_seconds);
    }

    // ─────────────────────────────────────────────────────────────
    // Configurable fee bounds (governance guardrails)
    // ─────────────────────────────────────────────────────────────

    /// Admin-only: configures the allowed [min_bps, max_bps] range for
    /// future fee proposals, guarding against accidental fee misconfiguration
    /// (e.g. an operator typo setting bps close to 10000).
    pub fn set_fee_bounds(env: Env, min_bps: u32, max_bps: u32) {
        admin::require_admin(&env);
        if min_bps > max_bps || max_bps > 10_000 {
            env.panic_with_error(ContractError::InvalidFeeBounds);
        }
        env.storage().instance().set(&DataKey::MinFeeBps, &min_bps);
        env.storage().instance().set(&DataKey::MaxFeeBps, &max_bps);
        events::publish_fee_bounds_set(&env, min_bps, max_bps);
    }

    /// Returns the configured (min_bps, max_bps) fee bounds, defaulting to
    /// (0, 10000) when governance has not configured explicit bounds.
    pub fn get_fee_bounds(env: Env) -> (u32, u32) {
        let min_bps = env
            .storage()
            .instance()
            .get(&DataKey::MinFeeBps)
            .unwrap_or(0u32);
        let max_bps = env
            .storage()
            .instance()
            .get(&DataKey::MaxFeeBps)
            .unwrap_or(10_000u32);
        (min_bps, max_bps)
    }

    // ─────────────────────────────────────────────────────────────
    // Lightweight subscription reads
    // ─────────────────────────────────────────────────────────────

    /// Returns the token address for a user's subscription without decoding
    /// the full `Subscription` struct.
    //
    // Returns `Some(token)` when any subscription record exists for `user`
    // (including inactive/cancelled ones), and `None` when the user has never
    // subscribed.
    //
    // No auth required (view-only).
    pub fn get_subscription_token(env: Env, user: Address) -> Option<Address> {
        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&storage::subscription_key(&env, &user))?;
        Some(sub.token)
    }

    /// Returns just the merchant address for a user's subscription, without
    /// decoding the full `Subscription` struct. Lighter-weight than
    /// `get_subscription` for callers that only need to know which merchant
    /// a user subscribes to.
    pub fn get_subscriber_merchant(env: Env, user: Address) -> Option<Address> {
        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&storage::subscription_key(&env, &user))?;
        Some(sub.merchant)
    }

    /// Returns a page of subscriber addresses starting at `offset`, capped
    /// at 50 per call, filtered to only those whose subscription is
    /// currently active. Avoids forcing callers to over-fetch via
    /// `get_subscriber_page` and filter client-side.
    //
    // # Pagination semantics (Issue #823)
    //
    // `offset` is a **slot index** in the append-only subscriber index, not
    // a result count. The function scans slots `[offset, offset+cap)` (where
    // `cap = min(limit, 50)`), skipping tombstoned and inactive entries.
    // Callers **must** advance `offset` by `cap` on each call to avoid
    // overlap or gaps:
    //
    // ```text
    //   page = get_active_subscriber_page(offset, limit)
    //   process(page)
    //   offset += cap   // cap = min(limit, 50)
    // ```
    //
    // A page may return fewer than `cap` results when slots are tombstoned
    // or contain inactive subscriptions. An empty page signals the end of
    // the index. The scan is bounded: at most `cap` slots are examined per
    // call, preventing unbounded iteration even on sparse indexes.
    pub fn get_active_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address> {
        views::get_active_subscriber_page(&env, offset, limit)
    }
}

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
