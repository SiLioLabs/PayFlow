//! Subscription, charging, and cancellation entrypoints for `FlowPay`.

// Contract entry points take one parameter per ABI argument, so their arity is
// part of the public interface and cannot be reduced without breaking callers.
#![allow(clippy::too_many_arguments)]

use crate::*;
use soroban_sdk::{contractimpl, token, Address, Env, String, Vec};

#[contractimpl]
impl FlowPay {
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

    pub fn bump_subscription_by_id(env: Env, user: Address, id: u64) {
        if id == 0 {
            extend_subscription_ttl(&env, &user);
        } else {
            multi_subscription::bump(&env, &user, id);
        }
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

    /// Clears the metadata label for the caller's subscription.
    pub fn clear_metadata(env: Env, user: Address) {
        user.require_auth();
        subscription_metadata::clear_metadata(&env, &user);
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
}
