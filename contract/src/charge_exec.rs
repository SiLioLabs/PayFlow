use soroban_sdk::{contracttype, Address, Env};

use crate::batch::ChargeResult;
use crate::events;
use crate::fee;
use crate::grace;
use crate::merchant_stats;
use crate::spending_limit;
use crate::storage;
use crate::subscription_count;
use crate::subscription_history;
use crate::validation;
use crate::whitelist;
use crate::{
    extend_subscription_ttl, DataKey, LastChargeRecord, Subscription, SubscriptionTerms,
    MAX_AMOUNT, SUBSCRIPTION_TTL_LEDGERS,
};

/// Sets `merchant`'s per-call maximum `pay_per_use` amount. Enforced
/// alongside the global `MAX_AMOUNT` cap (`AmountExceedsMaximum`), not in
/// place of it. The caller must authorize as `merchant`.
pub fn set_merchant_max_per_use(env: &Env, merchant: &Address, max_amount: i128) {
    merchant.require_auth();
    validation::require_valid_amount(env, max_amount);
    let key = DataKey::MerchantMaxPerUse(merchant.clone());
    env.storage().persistent().set(&key, &max_amount);
    env.storage().persistent().extend_ttl(
        &key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
    events::publish_merchant_max_per_use_set(env, merchant, max_amount);
}

/// Returns `merchant`'s configured per-call `pay_per_use` maximum, or `None`
/// if unset (only the global `MAX_AMOUNT` cap applies).
pub fn get_merchant_max_per_use(env: &Env, merchant: &Address) -> Option<i128> {
    env.storage()
        .persistent()
        .get(&DataKey::MerchantMaxPerUse(merchant.clone()))
}

/// Panics with `AmountExceedsMaximum` if `merchant` has configured a
/// per-call maximum and `amount` exceeds it. No-op if unset.
pub fn enforce_merchant_max_per_use(env: &Env, merchant: &Address, amount: i128) {
    if let Some(max_amount) = get_merchant_max_per_use(env, merchant) {
        if amount > max_amount {
            env.panic_with_error(crate::errors::ContractError::AmountExceedsMaximum);
        }
    }
}

/// ─────────────────────────────────────────────────────────────
/// Shared dry-run precheck helper (Issue #801 — Issue 005)
///
/// Full comparison of estimate vs live differences:
/// docs/architecture/BATCH-ESTIMATE-VS-LIVE.md
///
/// Randomized parity property (every chargeable/skip state, boundary
/// allowances, fees, repeated addresses):
/// `scenario::scenario_property_estimate_matches_live_batch_outcomes`.
/// ─────────────────────────────────────────────────────────────
///
/// Both `simulate_charge` and `get_batch_charge_estimate` are
/// keeper dry-run surfaces.  Historically they duplicated the
/// skip/pause/grace/not-due logic and could disagree on:
///   - pause auto-resume timing
///   - grace-period-elapsed timing
///   - not-due timing
///
/// They now share a single precheck: `dry_run_skip_precheck`.
///
/// Intentional remaining differences between the two callers:
///   * Return enums differ (ChargeSimResult vs ChargeResult)
///     because ChargeResult has a stable discriminant layout
///     consumed by off-chain keepers/indexers and cannot be
///     changed.  `into_batch_result` maps the shared precheck
///     outcomes to `ChargeResult` for the batch path, while
///     `into_sim_result` maps them to `ChargeSimResult` for the
///     simulate path.  `charge_result_from_precheck` resolves the
///     `ProceedToAllowance` case into a `ChargeResult` (performing
///     the allowance gate) which `ChargeResult::into_sim_result`
///     then maps onto `ChargeSimResult`.
///   * Allowance / InsufficientAllowance handling is NOT part
///     of the shared precheck.  It belongs to Issue 001 and is
///     performed separately by each caller after this helper
///     returns `ProceedToAllowance`.  Do NOT move allowance
///     logic into this helper — that would overlap with Issue
///     001's scope.
///   * `get_batch_charge_estimate` returns `ChargeResult::Charged`
///     to indicate "would charge" while `simulate_charge`
///     returns `ChargeSimResult::WouldSucceed`.  Neither
///     performs a transfer.
///   * `simulate_charge` collapses missing subscriptions into
///     `ChargeSimResult::Inactive` (existing API semantics),
///     while the batch path distinguishes `NoSubscription`
///     from `Inactive` — the mapping is explicit in the
///     conversion helpers below.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum DryRunSkipOutcome {
    NoSubscription,
    ContractPaused,
    SubscriptionPaused,
    Inactive,
    NotDue,
    GracePeriodElapsed,
    ProceedToAllowance,
}

impl DryRunSkipOutcome {
    pub(crate) fn into_sim_result(self) -> ChargeSimResult {
        match self {
            DryRunSkipOutcome::NoSubscription => ChargeSimResult::Inactive,
            DryRunSkipOutcome::ContractPaused => ChargeSimResult::ContractPaused,
            DryRunSkipOutcome::SubscriptionPaused => ChargeSimResult::SubscriptionPaused,
            DryRunSkipOutcome::Inactive => ChargeSimResult::Inactive,
            DryRunSkipOutcome::NotDue => ChargeSimResult::NotDue,
            DryRunSkipOutcome::GracePeriodElapsed => ChargeSimResult::GracePeriodElapsed,
            DryRunSkipOutcome::ProceedToAllowance => ChargeSimResult::WouldSucceed,
        }
    }
}

/// Resolves the `ProceedToAllowance` outcome of `dry_run_skip_precheck` into
/// the final `ChargeResult`, performing the allowance gate.
///
/// This is the single place where the simulate path constructs its
/// `ChargeResult`, and the presence-invariant check is co-located here: the
/// precheck only returns `ProceedToAllowance` when a subscription is present,
/// so a `None` subscription alongside that outcome means the invariant is
/// broken. That case now surfaces a typed `ChargeResult::NoSubscription`
/// instead of aborting the whole call via `expect` — a broken invariant
/// degrades to a per-subscription outcome, which matters most inside batches
/// where one user's abort would sink every other user's charge.
pub(crate) fn charge_result_from_precheck(
    env: &Env,
    user: &Address,
    sub_after_precheck: Option<Subscription>,
) -> ChargeResult {
    let sub = match sub_after_precheck {
        Some(sub) => sub,
        None => return ChargeResult::NoSubscription,
    };
    if !validation::has_sufficient_allowance(env, user, &sub.token, sub.amount) {
        return ChargeResult::AllowanceInsufficient;
    }
    ChargeResult::Charged
}

/// Shared precheck covering the existing skip/pause/grace/inactive/
/// not-due matrix.  Returns a unified `DryRunSkipOutcome` that the
/// caller maps to its specific result enum.
///
/// The helper performs a **virtual** auto-resume: if the subscription
/// is paused with a `PauseExpiry` at or before `now`, the local copy
/// of `sub` is updated to reflect the post-auto-resume state (matching
/// what `try_auto_resume` would do on the live path) but NO storage
/// writes occur — this is a pure dry-run.
///
/// `check_contract_paused` controls whether the top-level contract
/// pause gate is applied.  Both dry-run surfaces (simulate_charge,
/// get_batch_charge_estimate) set it to `true` so they agree on the
/// contract-paused case.  The live `batch_charge` path panics on
/// contract pause via `ensure_contract_not_paused` before reaching
/// the per-user loop.
pub(crate) fn dry_run_skip_precheck(
    env: &Env,
    user: &Address,
    sub_opt: Option<Subscription>,
    terms: Option<&SubscriptionTerms>,
    check_contract_paused: bool,
) -> (DryRunSkipOutcome, Option<Subscription>) {
    if check_contract_paused && storage::is_contract_paused(env) {
        return (DryRunSkipOutcome::ContractPaused, None);
    }

    let mut sub = match sub_opt {
        None => return (DryRunSkipOutcome::NoSubscription, None),
        Some(s) => s,
    };

    let now = env.ledger().timestamp();

    if sub.paused {
        let mut auto_resumed = false;
        if let Some(expiry_ts) = storage::get_pause_expiry(env, user) {
            if now >= expiry_ts {
                sub.paused = false;
                sub.active = true;
                auto_resumed = true;
            }
        }
        if !auto_resumed {
            return (DryRunSkipOutcome::SubscriptionPaused, None);
        }
    }

    if !sub.active {
        // sub.active required here: paused subscriptions must not be charged/acted upon
        return (DryRunSkipOutcome::Inactive, None);
    }

    let next = match compute_next_charge_at(&sub) {
        Some(n) => n,
        None => return (DryRunSkipOutcome::SubscriptionPaused, None),
    };

    if now < next {
        return (DryRunSkipOutcome::NotDue, None);
    }

    let grace_period = grace::get_effective_grace_period(env, &sub.merchant);
    if grace_period > 0 && now > next.saturating_add(grace_period) {
        return (DryRunSkipOutcome::GracePeriodElapsed, None);
    }

    if end_condition_reached(terms, now) {
        return (DryRunSkipOutcome::Inactive, None);
    }

    (DryRunSkipOutcome::ProceedToAllowance, Some(sub))
}

/// Outcome of dry-running/simulating a charge() call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ChargeSimResult {
    WouldSucceed,
    NotDue,
    Inactive,
    InsufficientAllowance,
    GracePeriodElapsed,
    ContractPaused,
    SubscriptionPaused,
}

/// Simulates a charge for a subscription without making state modifications.
///
/// Uses the shared `dry_run_skip_precheck` helper so skip/pause/grace/
/// not-due outcomes agree exactly with `get_batch_charge_estimate`.
///
/// Intentional differences vs `get_batch_charge_estimate` (see
/// design comment block at `DryRunSkipOutcome`):
///   * Returns `ChargeSimResult` (keeper-friendly enum).
///   * Missing subscriptions map to `ChargeSimResult::Inactive`.
///   * Allowance check performed locally after the shared precheck
///     returns `ProceedToAllowance` (Issue 001 scope — do not move);
///     a broken presence invariant yields `ChargeResult::NoSubscription`
///     (mapped to `Inactive`) rather than an abort.
pub fn simulate_charge(env: &Env, user: Address) -> ChargeSimResult {
    simulate_charge_for_id(env, &user, 0)
}

/// Simulates a charge for a subscription addressed by ID. ID `0` is the legacy
/// slot (and keeps its fixed-term terms); other IDs address
/// `subscribe_additional` records. Uses the same `dry_run_skip_precheck` helper
/// as `simulate_charge`.
pub fn simulate_charge_for_id(env: &Env, user: &Address, id: u64) -> ChargeSimResult {
    let key = crate::multi_subscription::key(env, user, id);
    let sub_opt: Option<Subscription> = env.storage().persistent().get(&key);
    // Fixed-term terms are stored per user and only apply to the legacy slot.
    let terms = if id == 0 {
        storage::get_subscription_terms(env, user)
    } else {
        None
    };

    let (outcome, sub_after_precheck) =
        dry_run_skip_precheck(env, user, sub_opt, terms.as_ref(), true);

    match outcome {
        DryRunSkipOutcome::ProceedToAllowance => {
            charge_result_from_precheck(env, user, sub_after_precheck).into_sim_result()
        }
        other => other.into_sim_result(),
    }
}

/// Outcome of dry-running/simulating a `pay_per_use` / `pay_per_use_to` call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PayPerUseSimResult {
    WouldSucceed,
    Inactive,
    InsufficientAllowance,
    ContractPaused,
    SubscriptionPaused,
    /// `amount` is not positive (`AmountMustBePositive`).
    AmountMustBePositive,
    /// `amount` exceeds the per-call cap (`MAX_AMOUNT`, `AmountExceedsMaximum`).
    AmountExceedsMaximum,
    /// The daily spending limit would be exceeded (`DailyLimitExceeded`).
    DailyLimitExceeded,
    /// `pay_per_use_to` recipient is the contract's own address (`InvalidRecipient`).
    InvalidRecipient,
    /// The whitelist is enabled and `pay_per_use_to` recipient is not whitelisted.
    MerchantNotWhitelisted,
    /// `amount` is below the configured contract-wide minimum.
    AmountBelowMinimum,
}

/// Simulates a `pay_per_use` / `pay_per_use_to` call without making any state
/// modifications. `recipient == None` mirrors `pay_per_use` (payment routed to
/// the subscription merchant, no re-validation of the merchant whitelist);
/// `Some(recipient)` mirrors `pay_per_use_to`.
pub fn simulate_pay_per_use(
    env: &Env,
    user: Address,
    amount: i128,
    recipient: Option<Address>,
) -> PayPerUseSimResult {
    if storage::is_contract_paused(env) {
        return PayPerUseSimResult::ContractPaused;
    }
    if amount <= 0 {
        return PayPerUseSimResult::AmountMustBePositive;
    }
    if amount > MAX_AMOUNT {
        return PayPerUseSimResult::AmountExceedsMaximum;
    }
    if amount < crate::min_amount::get_min_amount(env) {
        return PayPerUseSimResult::AmountBelowMinimum;
    }

    let key = storage::subscription_key(env, &user);
    let sub: Option<Subscription> = env.storage().persistent().get(&key);
    let sub = match sub {
        None => return PayPerUseSimResult::Inactive,
        Some(s) => s,
    };

    if sub.paused {
        return PayPerUseSimResult::SubscriptionPaused;
    }
    if !sub.active {
        // sub.active required here: paused subscriptions must not be charged/acted upon
        return PayPerUseSimResult::Inactive;
    }

    let is_pay_per_use_to = recipient.is_some();
    let recipient = recipient.unwrap_or_else(|| sub.merchant.clone());

    if is_pay_per_use_to {
        if recipient == env.current_contract_address() {
            return PayPerUseSimResult::InvalidRecipient;
        }
        if whitelist::is_whitelist_enabled(env) && !whitelist::is_whitelisted(env, &recipient) {
            return PayPerUseSimResult::MerchantNotWhitelisted;
        }
    }

    if let Some(max_amount) = get_merchant_max_per_use(env, &recipient) {
        if amount > max_amount {
            return PayPerUseSimResult::AmountExceedsMaximum;
        }
    }

    if let Some(limit) = spending_limit::get_daily_limit(env, &user) {
        let spent = spending_limit::get_daily_spent(env, &user);
        let exceeds = match spent.checked_add(amount) {
            Some(new_spent) => new_spent > limit,
            None => true,
        };
        if exceeds {
            return PayPerUseSimResult::DailyLimitExceeded;
        }
    }

    if !validation::has_sufficient_allowance(env, &user, &sub.token, amount) {
        return PayPerUseSimResult::InsufficientAllowance;
    }

    PayPerUseSimResult::WouldSucceed
}

/// Returns the next charge timestamp for a subscription, or `None` if not chargeable.
/// Handles the trial case: when `last_charged` is in the future, it is the trial end time.
pub fn compute_next_charge_at(sub: &Subscription) -> Option<u64> {
    // sub.active required here: paused subscriptions must not be charged/acted upon
    if !sub.active || sub.paused {
        return None;
    }
    sub.last_charged.checked_add(sub.interval)
}

/// Attempts to auto-resume a paused subscription if the pause expiry has passed.
/// Returns `true` if the subscription was auto-resumed (and caller should proceed with charge),
/// or `false` if the subscription remains paused.
///
/// The pause expiry is read per subscription ID (`(user, id)`), so bounded
/// auto-resume behaves identically for the legacy slot and additional IDs.
pub fn try_auto_resume(
    env: &Env,
    user: &Address,
    id: u64,
    sub: &mut Subscription,
    now: u64,
) -> bool {
    if sub.paused {
        let expiry = storage::get_pause_expiry_by_id(env, user, id);
        if let Some(expiry_ts) = expiry {
            if now >= expiry_ts {
                sub.paused = false;
                sub.active = true;
                env.storage()
                    .persistent()
                    .set(&crate::multi_subscription::key(env, user, id), sub);
                storage::clear_pause_expiry_by_id(env, user, id);
                if id == 0 {
                    events::publish_subscription_auto_resumed(env, user);
                } else {
                    crate::multi_subscription::AdditionalSubscriptionAutoResumed {
                        user: user.clone(),
                        id,
                    }
                    .publish(env);
                }
                return true;
            }
        }
    }
    false
}

/// Batch pre-check: returns `Ok(())` when a charge may proceed, or the skip result.
///
/// `terms` are the subscriber's fixed-term end conditions, if any (see
/// [`end_condition_reached`]).
pub fn precheck_charge(
    sub: &Subscription,
    terms: Option<&SubscriptionTerms>,
    now: u64,
    grace_period: u64,
) -> Result<(), ChargeResult> {
    let next = compute_next_charge_at(sub).ok_or({
        if sub.paused {
            ChargeResult::Paused
        } else {
            ChargeResult::Inactive
        }
    })?;
    if now < next {
        return Err(ChargeResult::Skipped);
    }
    if grace_period > 0 && now > next.saturating_add(grace_period) {
        return Err(ChargeResult::GracePeriodElapsed);
    }
    if end_condition_reached(terms, now) {
        return Err(ChargeResult::Inactive);
    }
    Ok(())
}

/// Returns `true` when a fixed-term subscription may not be charged any more:
/// its `end_at` is in the past or it has already collected `max_cycles`
/// charges. Open-ended subscriptions (`terms == None`) never reach an end.
///
/// Every charge path (`charge`, `charge_with_tip`, `batch_charge`) and every
/// dry run (`simulate_charge`, `get_batch_charge_estimate`) consults this, so
/// they agree on when a subscription has run its course.
pub fn end_condition_reached(terms: Option<&SubscriptionTerms>, now: u64) -> bool {
    let Some(terms) = terms else {
        return false;
    };
    terms.end_at.is_some_and(|end| now > end)
        || terms
            .max_cycles
            .is_some_and(|max| terms.charges_made >= max)
}

/// Fee-aware transfer, bookkeeping, and persistence shared by `charge()`,
/// `charge_with_tip()` and `batch_charge()`.
///
/// `keeper` is `Some` only for `charge_with_tip`; it names the address that receives
/// the keeper tip out of the protocol fee (see `fee::transfer_subscription_charge`).
/// Returns the protocol fee deducted from the subscription amount, tip included.
pub fn execute_charge(
    env: &Env,
    user: &Address,
    key: &DataKey,
    sub: &mut Subscription,
    now: u64,
    keeper: Option<&Address>,
) -> i128 {
    // Checks: allowance preflight plus the fee split.
    //
    // Checks-effects-interactions (issue #1434): `plan_subscription_charge`
    // only computes amounts and books fee-side state (protocol-fee accrual,
    // referral accrual). Every remaining effect below is written before the
    // token interaction, which is deferred to `settle_subscription_charge` at
    // the end of this function. No state is written after the transfers.
    let plan = fee::plan_subscription_charge(env, user, sub, keeper, true);

    crate::check_and_update_global_volume(env, sub.amount);
    merchant_stats::increment_revenue_with_daily(env, &sub.merchant, plan.net);
    storage::set_last_charge(
        env,
        user,
        &LastChargeRecord {
            merchant: sub.merchant.clone(),
            token: sub.token.clone(),
            amount: sub.amount,
            fee: plan.fee_amount,
            net: plan.net,
            charged_at: now,
        },
    );

    sub.last_charged = now;

    // Fixed-term subscriptions count this charge and complete once it uses up
    // `max_cycles` or lands at/after `end_at` (issue #1400).
    let mut completed_after: Option<u32> = None;
    if let Some(mut terms) = storage::get_subscription_terms(env, user) {
        terms.charges_made = terms.charges_made.saturating_add(1);
        let cycles_done = terms
            .max_cycles
            .is_some_and(|max| terms.charges_made >= max);
        let past_end = terms.end_at.is_some_and(|end| now >= end);
        if cycles_done || past_end {
            sub.active = false;
            completed_after = Some(terms.charges_made);
        }
        storage::set_subscription_terms(env, user, &terms);
    }

    env.storage().persistent().set(key, sub);
    extend_subscription_ttl(env, user);
    subscription_history::record_charge(env, user, now, sub.amount, plan.fee_amount);
    events::publish_charged(
        env,
        user,
        sub,
        plan.fee_amount,
        plan.net,
        now,
        plan.paid_to.clone(),
        fee::effective_fee_bps(env, &sub.merchant),
    );

    if let Some(total_charges) = completed_after {
        // Same counter bookkeeping as `cancel_inner` on the active -> inactive edge.
        subscription_count::decrement(env);
        subscription_count::remove_subscriber_index(env, user);
        merchant_stats::decrement_subscriber_count_with_user(env, &sub.merchant, user);
        crate::referral::remove_referral(env, user);
        events::publish_subscription_completed(env, user, total_charges);
    }

    if plan.tip > 0 {
        if let Some(keeper_addr) = keeper {
            events::publish_keeper_tip(env, keeper_addr, user, plan.tip);
        }
    }

    // Interaction: transfers last.
    fee::settle_subscription_charge(env, user, sub, &plan);

    plan.fee_amount
}
