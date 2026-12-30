//! Read-only view functions for the FlowPay contract (issue #1398).
//!
//! Pure getter logic that was previously inlined in the `#[contractimpl]` block
//! of `lib.rs` lives here as free functions. The public entrypoints in `lib.rs`
//! remain thin wrappers that delegate here, keeping the ABI unchanged.
//!
//! All functions in this module are side-effect-free; they do not write to
//! storage, emit events, or require auth.

use soroban_sdk::{Address, Env, String, Vec};

use crate::batch;
use crate::caps;
use crate::charge_exec;
use crate::fee;
use crate::grace;
use crate::merchant_stats;
use crate::migration;
use crate::min_amount;
use crate::min_interval;
use crate::spending_limit;
use crate::storage;
use crate::subscriber_scan;
use crate::subscription_count;
use crate::trial;
use crate::validation;
use crate::whitelist;
use crate::{
    effective_global_volume_cap, get_max_pause_seconds, is_contract_paused, ContractConfig,
    DailyLimitStatus, DataKey, GlobalVolumeWindow, HealthReport, ProtocolStats, Subscription,
    SubscriptionHealth, SubscriptionTerms, SUBSCRIBER_PAGE_SIZE,
};

/// Returns the full configuration snapshot for the contract.
pub fn get_contract_config(env: &Env) -> ContractConfig {
    ContractConfig {
        fee_bps: fee::get_fee_bps(env),
        fee_collector: fee::get_fee_collector(env),
        grace_period: grace::get_grace_period(env),
        min_interval: min_interval::get_min_interval(env),
        min_amount: min_amount::get_min_amount(env),
        max_batch_size: batch::get_max_batch_size(env),
        global_volume_cap: effective_global_volume_cap(env),
        whitelist_enabled: whitelist::is_whitelist_enabled(env),
        paused: is_contract_paused(env),
        schema_version: env
            .storage()
            .instance()
            .get(&DataKey::SchemaVersion)
            .unwrap_or(1),
        max_pause_seconds: get_max_pause_seconds(env),
        max_additional_subscriptions: caps::MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER,
        version: String::from_str(env, crate::CONTRACT_VERSION),
    }
}

/// Returns a composite health report for a user's legacy subscription.
pub fn get_subscription_health(env: &Env, user: &Address) -> SubscriptionHealth {
    get_subscription_health_for(
        env,
        user,
        storage::get_subscription(env, user),
        storage::get_subscription_terms(env, user),
    )
}

/// Returns a composite health report for one subscription addressed by ID.
/// ID `0` is the legacy slot; other IDs address `subscribe_additional` records.
pub fn get_subscription_health_by_id(env: &Env, user: &Address, id: u64) -> SubscriptionHealth {
    let key = crate::multi_subscription::key(env, user, id);
    let terms = if id == 0 {
        storage::get_subscription_terms(env, user)
    } else {
        None
    };
    get_subscription_health_for(
        env,
        user,
        storage::get_subscription_by_key(env, &key),
        terms,
    )
}

fn get_subscription_health_for(
    env: &Env,
    user: &Address,
    sub: Option<Subscription>,
    terms: Option<SubscriptionTerms>,
) -> SubscriptionHealth {
    let sub = match sub {
        Some(s) => s,
        None => {
            return SubscriptionHealth {
                active: false,
                charge_due: false,
                within_grace: false,
                has_sufficient_allowance: false,
                is_paused: false,
                trial_active: false,
                daily_limit_set: false,
                remaining_cycles: None,
            }
        }
    };

    let active = sub.active;
    let is_paused = sub.paused;
    let charge_due = charge_due_for(env, Some(&sub));

    let next_charge = charge_exec::compute_next_charge_at(&sub);
    let now = env.ledger().timestamp();
    let grace = grace::get_effective_grace_period(env, &sub.merchant);

    let within_grace = if let Some(next) = next_charge {
        // Mirror is_charge_due semantics exactly:
        // - when grace == 0 the charge is simply due (no grace window), so
        //   within_grace is true whenever a charge is due.
        // - when grace > 0 the subscriber is within the grace window when
        //   now is between next and next + grace_period (inclusive).
        now >= next && (grace == 0 || now <= next.saturating_add(grace))
    } else {
        false
    };

    let has_sufficient_allowance =
        validation::has_sufficient_allowance(env, user, &sub.token, sub.amount);

    let trial_active = trial::get_trial_end(env.clone(), user.clone()).is_some();
    let daily_limit_set = spending_limit::get_daily_limit(env, user).is_some();

    // Remaining cycles for fixed-term subscriptions (issue #1400).
    let remaining_cycles = terms.and_then(|terms| {
        terms
            .max_cycles
            .map(|max| max.saturating_sub(terms.charges_made))
    });

    SubscriptionHealth {
        active,
        charge_due,
        within_grace,
        has_sufficient_allowance,
        is_paused,
        trial_active,
        daily_limit_set,
        remaining_cycles,
    }
}

/// Returns the gross SAC allowance required for `cycles` billing cycles of `user`'s legacy subscription.
pub fn get_required_allowance(env: &Env, user: &Address, cycles: u32) -> i128 {
    get_required_allowance_for_sub(storage::get_subscription(env, user).as_ref(), cycles)
}

/// Returns the gross SAC allowance required for `cycles` billing cycles of a
/// subscription addressed by ID. ID `0` is the legacy slot.
pub fn get_required_allowance_by_id(env: &Env, user: &Address, id: u64, cycles: u32) -> i128 {
    let key = crate::multi_subscription::key(env, user, id);
    get_required_allowance_for_sub(storage::get_subscription_by_key(env, &key).as_ref(), cycles)
}

fn get_required_allowance_for_sub(sub: Option<&Subscription>, cycles: u32) -> i128 {
    match sub {
        Some(s) => s.amount.saturating_mul(cycles as i128),
        None => 0,
    }
}

/// Returns a health report covering the contract's configuration and state.
pub fn contract_health_check(env: &Env) -> HealthReport {
    let contract_paused = storage::is_contract_paused(env);
    let token_configured = storage::get_token(env).is_some();
    let admin_configured = storage::get_admin_optional(env).is_some();
    let fee_collector_set = fee::get_fee_collector(env).is_some();

    let instance_bump_age_ledgers = env
        .storage()
        .instance()
        .get::<_, u32>(&DataKey::LastInstanceBumpLedger)
        .map(|ledger| env.ledger().sequence().saturating_sub(ledger));

    let active_subscription_count = subscription_count::get_active_count(env);
    let schema_version = migration::get_schema_version(env);

    let window: Option<GlobalVolumeWindow> =
        env.storage().instance().get(&DataKey::GlobalVolumeWindow);
    let accumulated_volume = window.map(|w| w.accumulated_volume).unwrap_or(0);
    let cap = effective_global_volume_cap(env);

    let global_volume_utilization_pct = if cap > 0 {
        (accumulated_volume.saturating_mul(100) / cap).clamp(0, 100) as u32
    } else {
        0
    };

    let pending_merchant_rev_count = merchant_stats::get_pending_merchant_rev_count(env);

    // Healthy when not paused and fully configured. Instance TTL maintenance age
    // is reported separately and is not part of this decision.
    let is_healthy = !contract_paused && token_configured && admin_configured;

    HealthReport {
        is_healthy,
        contract_paused,
        token_configured,
        admin_configured,
        instance_bump_age_ledgers,
        active_subscription_count,
        schema_version,
        fee_collector_set,
        global_volume_utilization_pct,
        pending_merchant_rev_count,
    }
}

/// Returns protocol-wide statistics.
pub fn get_protocol_stats(env: &Env) -> ProtocolStats {
    ProtocolStats {
        active_count: subscription_count::get_active_count(env),
        fee_bps: fee::get_fee_bps(env),
        fee_collector: fee::get_fee_collector(env),
        grace_period: grace::get_grace_period(env),
        whitelist_enabled: whitelist::is_whitelist_enabled(env),
        schema_version: migration::get_schema_version(env),
        contract_paused: env
            .storage()
            .instance()
            .get(&DataKey::ContractPaused)
            .unwrap_or(false),
    }
}

/// Returns the user's daily pay-per-use limit, today's spend, and what remains.
pub fn get_daily_limit_status(env: &Env, user: &Address) -> DailyLimitStatus {
    spending_limit::get_daily_limit_status(env, user)
}

/// Returns `true` when a charge is due now and still inside the grace window.
pub fn is_charge_due(env: &Env, user: &Address) -> bool {
    charge_due_for(env, storage::get_subscription(env, user).as_ref())
}

fn charge_due_for(env: &Env, sub: Option<&Subscription>) -> bool {
    let sub = match sub {
        Some(s) => s,
        None => return false,
    };
    let next = match charge_exec::compute_next_charge_at(sub) {
        Some(n) => n,
        None => return false,
    };
    let now = env.ledger().timestamp();
    if now < next {
        return false;
    }
    let grace = grace::get_effective_grace_period(env, &sub.merchant);
    grace == 0 || now <= next.saturating_add(grace)
}

/// Returns a page of subscribers whose subscription is currently active.
pub fn get_active_subscriber_page(env: &Env, offset: u64, limit: u32) -> Vec<Address> {
    let cap: u32 = caps::effective_page_size(Some(limit), SUBSCRIBER_PAGE_SIZE);
    // Delegate bounds, index reads, and tombstone skipping to the shared helper,
    // then apply the active-only filter at this call site.
    let candidates = subscriber_scan::scan_subscriber_slots(env, offset, cap as u64);
    let mut result = Vec::new(env);
    for addr in candidates.iter() {
        if let Some(sub) = storage::get_subscription(env, &addr) {
            // sub.active used intentionally: legacy `paused && !active` rows
            // must remain excluded from this page per the design in storage.rs
            // (`get_active_subscriber_page` lists current active subscriptions,
            // not all non-cancelled rows). See `storage::is_cancelled` for the
            // full semantics and `scenario_legacy_paused_inactive_row_reader_semantics`
            // for the regression that locks this invariant.
            if sub.active {
                result.push_back(addr);
            }
        }
    }
    result
}

/// Returns a page of all non-tombstoned subscriber index entries.
pub fn get_subscriber_page(env: &Env, offset: u64, limit: u32) -> Vec<Address> {
    let cap: u32 = caps::effective_page_size(Some(limit), SUBSCRIBER_PAGE_SIZE);
    // Delegate bounds, index reads, and tombstone skipping to the shared helper.
    // No per-address filter: this reader returns all non-tombstoned addresses.
    subscriber_scan::scan_subscriber_slots(env, offset, cap as u64)
}

use crate::*;
use soroban_sdk::contractimpl;

#[contractimpl]
impl FlowPay {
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

    pub fn get_subscription_by_id(env: Env, user: Address, id: u64) -> Option<Subscription> {
        env.storage()
            .persistent()
            .get(&multi_subscription::key(&env, &user, id))
    }

    /// Returns up to 50 allocated IDs from the inclusive cursor, including cancelled records.
    pub fn get_subscription_ids(env: Env, user: Address, from: u64, limit: u32) -> Vec<u64> {
        multi_subscription::ids(&env, &user, from, limit)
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

    pub fn get_day_start(env: Env, user: Address) -> Option<u64> {
        spending_limit::get_day_start(&env, &user)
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

    /// Returns a composite health report for a user's subscription.
    pub fn get_subscription_health(env: Env, user: Address) -> SubscriptionHealth {
        views::get_subscription_health(&env, &user)
    }

    /// Returns a composite health report for a specific subscription ID.
    pub fn get_subscription_health_by_id(env: Env, user: Address, id: u64) -> SubscriptionHealth {
        views::get_subscription_health_by_id(&env, &user, id)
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

    /// Returns the metadata label for a subscriber, or `None` if not set.
    pub fn get_metadata(env: Env, user: Address) -> Option<String> {
        subscription_metadata::get_metadata(&env, &user)
    }

    /// Alias for `get_metadata` — returns the metadata label for a subscriber, or `None` if not set.
    pub fn get_subscription_label(env: Env, user: Address) -> Option<String> {
        Self::get_metadata(env, user)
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

    /// Returns ChargeHistory TTL in ledgers. Test and testutils builds only: it is
    /// not part of the deployed contract interface because `get_ttl()` is
    /// unavailable on-chain.
    #[cfg(any(test, feature = "testutils"))]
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
