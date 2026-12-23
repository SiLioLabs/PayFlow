use soroban_sdk::{contractevent, token, Address, Env, Vec};

use crate::{
    check_and_update_global_volume,
    errors::{ContractError, ContractErrorExt},
    fee, maintain_instance_ttl, prepare_subscription, ByIdLastChargeRecord, DataKey,
    LastChargeRecord, SubscribeParams, Subscription, SubscriptionTerms, SUBSCRIPTION_TTL_LEDGERS,
};

#[contractevent(topics = ["sub_id_created"])]
pub struct AdditionalSubscriptionCreated {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub merchant: Address,
    pub token: Address,
}

#[contractevent(topics = ["sub_id_cancelled"])]
pub struct AdditionalSubscriptionCancelled {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
}

#[contractevent(topics = ["sub_id_paid"])]
pub struct AdditionalSubscriptionPaid {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub merchant: Address,
    pub token: Address,
    pub amount: i128,
    pub fee: i128,
    pub pay_per_use: bool,
}

#[contractevent(topics = ["sub_id_completed"])]
pub struct AdditionalSubscriptionCompleted {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub charges_made: u32,
}

#[contractevent(topics = ["sub_id_refunded"])]
pub struct AdditionalSubscriptionRefunded {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub fee: i128,
    pub net: i128,
    pub charged_at: u64,
}

#[contractevent(topics = ["sub_id_cancelled_refund"])]
pub struct AdditionalSubscriptionCancelledWithRefund {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["sub_id_amount_updated"])]
pub struct AdditionalSubscriptionAmountUpdated {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub old_amount: i128,
    pub new_amount: i128,
}

#[contractevent(topics = ["sub_id_interval_updated"])]
pub struct AdditionalSubscriptionIntervalUpdated {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub old_interval: u64,
    pub new_interval: u64,
}

#[contractevent(topics = ["sub_id_paused"])]
pub struct AdditionalSubscriptionPaused {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
}

#[contractevent(topics = ["sub_id_pause_until"])]
pub struct AdditionalSubscriptionPauseUntil {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
    pub expiry: u64,
}

#[contractevent(topics = ["sub_id_resumed"])]
pub struct AdditionalSubscriptionResumed {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
}

#[contractevent(topics = ["sub_id_auto_resumed"])]
pub struct AdditionalSubscriptionAutoResumed {
    #[topic]
    pub user: Address,
    #[topic]
    pub id: u64,
}

pub(super) fn key(env: &Env, user: &Address, id: u64) -> DataKey {
    if id == 0 {
        crate::storage::subscription_key(env, user)
    } else {
        DataKey::SubscriptionById(user.clone(), id)
    }
}

fn extend(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(
        key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
}

pub(super) fn create(
    env: &Env,
    user: Address,
    merchant: Address,
    amount: i128,
    interval: u64,
    token: Address,
    trial_period: Option<u64>,
) -> u64 {
    create_with_params(
        env,
        user,
        SubscribeParams {
            merchant,
            amount,
            interval,
            token,
            trial_period,
            referrer: None,
            max_cycles: None,
            end_at: None,
            label: None,
        },
    )
}

pub(super) fn create_with_params(env: &Env, user: Address, params: SubscribeParams) -> u64 {
    if params.label.as_ref().is_some_and(|label| label.len() > 64) {
        env.panic_with_error(ContractError::MetadataLabelTooLong);
    }
    let now = env.ledger().timestamp();
    if params.max_cycles == Some(0) || params.end_at.is_some_and(|end| end <= now) {
        env.panic_with_error(crate::errors::ContractErrorExt::InvalidEndCondition);
    }
    if params.referrer.as_ref() == Some(&user) {
        env.panic_with_error(ContractError::SelfReferral);
    }
    let sub = prepare_subscription(env, &user, &params);
    if params.trial_period.unwrap_or(0) > 0 {
        crate::trial::require_trial_unused(env, &user, &params.merchant);
        crate::trial::mark_trial_used(env, &user, &params.merchant);
    }
    let persistent = env.storage().persistent();
    let counter = DataKey::NextSubscriptionId(user.clone());
    let id = persistent.get(&counter).unwrap_or(1u64);
    // `id` is the next allocator value; IDs start at 1, so `id - 1` records
    // have been allocated. Cancelled records keep their slot and still count
    // against the per-user cap so storage stays bounded.
    if id.saturating_sub(1) >= u64::from(crate::caps::MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER) {
        env.panic_with_error(ContractErrorExt::AdditionalSubscriptionLimitReached);
    }
    let next = id
        .checked_add(1)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));
    let slot = key(env, &user, id);
    if id == 0 || persistent.has(&slot) {
        env.panic_with_error(crate::errors::ContractErrorExt::SubscriptionIdAlreadyExists);
    }

    persistent.set(&slot, &sub);
    persistent.set(&counter, &next);
    if params.max_cycles.is_some() || params.end_at.is_some() {
        persistent.set(
            &DataKey::SubscriptionTermsById(user.clone(), id),
            &SubscriptionTerms {
                max_cycles: params.max_cycles,
                end_at: params.end_at,
                charges_made: 0,
            },
        );
    }
    if let Some(label) = params.label {
        let metadata_key = DataKey::SubscriptionMetaById(user.clone(), id);
        persistent.set(&metadata_key, &label);
        extend(env, &metadata_key);
    }
    bump(env, &user, id);
    if !persistent.has(&DataKey::SubscriberIndexSlot(user.clone())) {
        crate::subscription_count::append_subscriber_index(env, &user);
    }
    AdditionalSubscriptionCreated {
        user,
        id,
        merchant: sub.merchant,
        token: sub.token,
    }
    .publish(env);
    id
}

pub(super) fn ids(env: &Env, user: &Address, from: u64, limit: u32) -> Vec<u64> {
    let persistent = env.storage().persistent();
    let mut page = Vec::new(env);
    let limit = limit.min(crate::caps::SUBSCRIBER_PAGE_SIZE);
    if limit == 0 {
        return page;
    }
    if from == 0 && persistent.has(&key(env, user, 0)) {
        page.push_back(0);
    }
    let start = from.max(1);
    let next: u64 = persistent
        .get(&DataKey::NextSubscriptionId(user.clone()))
        .unwrap_or(1);
    let end = next.min(start.saturating_add(u64::from(limit - page.len())));
    for id in start..end {
        page.push_back(id);
    }
    page
}

pub(super) fn bump(env: &Env, user: &Address, id: u64) {
    let slot = key(env, user, id);
    if env.storage().persistent().has(&slot) {
        // Refresh the allocator before the record so it stays live at least as long.
        env.storage().persistent().extend_ttl(
            &DataKey::NextSubscriptionId(user.clone()),
            SUBSCRIPTION_TTL_LEDGERS,
            SUBSCRIPTION_TTL_LEDGERS,
        );
        extend(env, &slot);
        for related in [
            DataKey::SubscriptionTermsById(user.clone(), id),
            DataKey::SubscriptionMetaById(user.clone(), id),
            DataKey::LastChargeById(user.clone(), id),
            DataKey::ReferralRewardChargeCountById(user.clone(), id),
            DataKey::PauseExpiryById(user.clone(), id),
        ] {
            if env.storage().persistent().has(&related) {
                extend(env, &related);
            }
        }
        maintain_instance_ttl(env, SUBSCRIPTION_TTL_LEDGERS);
    }
}

pub(super) fn cancel(env: &Env, user: &Address, id: u64) {
    user.require_auth();
    let slot = key(env, user, id);
    let persistent = env.storage().persistent();
    let mut sub: Subscription = persistent
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if sub.active {
        sub.active = false;
        persistent.set(&slot, &sub);
        bump(env, user, id);
        AdditionalSubscriptionCancelled {
            user: user.clone(),
            id,
        }
        .publish(env);
    }
}

/// ID-aware amount setter mirroring `set_subscription_amount` for any ID.
///
/// Applies the same amount validation as the legacy slot and aborts with
/// `NoSubscriptionFound` when the ID has no record.
pub(super) fn set_amount(env: &Env, user: &Address, id: u64, new_amount: i128) {
    crate::validation::require_valid_amount(env, new_amount);
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    let old_amount = sub.amount;
    sub.amount = new_amount;
    env.storage().persistent().set(&slot, &sub);
    bump(env, user, id);
    AdditionalSubscriptionAmountUpdated {
        user: user.clone(),
        id,
        old_amount,
        new_amount,
    }
    .publish(env);
}

/// ID-aware interval setter mirroring `set_subscription_interval` for any ID.
///
/// Aborts with `NoSubscriptionFound` when the ID has no record, then applies
/// the same interval validation as the legacy slot.
pub(super) fn set_interval(env: &Env, user: &Address, id: u64, new_interval: u64) {
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    crate::validation::require_valid_interval(env, new_interval);
    let old_interval = sub.interval;
    sub.interval = new_interval;
    env.storage().persistent().set(&slot, &sub);
    bump(env, user, id);
    AdditionalSubscriptionIntervalUpdated {
        user: user.clone(),
        id,
        old_interval,
        new_interval,
    }
    .publish(env);
}

/// Pauses one subscription ID indefinitely, mirroring `pause` for the legacy
/// slot including the `max_pause_seconds` cap.
pub(super) fn pause(env: &Env, user: &Address, id: u64) {
    crate::bump_instance_ttl(env);
    user.require_auth();
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if !sub.active {
        env.panic_with_error(ContractError::SubscriptionInactive);
    }
    sub.paused = true;
    env.storage().persistent().set(&slot, &sub);
    let now = env.ledger().timestamp();
    let max = crate::get_max_pause_seconds(env);
    let expiry = if max == 0 {
        u64::MAX
    } else {
        now.saturating_add(max)
    };
    crate::storage::set_pause_expiry_by_id(env, user, id, expiry);
    bump(env, user, id);
    AdditionalSubscriptionPaused {
        user: user.clone(),
        id,
    }
    .publish(env);
}

/// Pauses one subscription ID until `expiry`, mirroring `pause_until`.
pub(super) fn pause_until(env: &Env, user: &Address, id: u64, expiry: u64) {
    crate::bump_instance_ttl(env);
    user.require_auth();
    let now = env.ledger().timestamp();
    if expiry <= now {
        env.panic_with_error(ContractError::InvalidPauseExpiry);
    }
    crate::enforce_max_pause(env, now, expiry);
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if !sub.active {
        env.panic_with_error(ContractError::SubscriptionNotActive);
    }
    sub.paused = true;
    env.storage().persistent().set(&slot, &sub);
    crate::storage::set_pause_expiry_by_id(env, user, id, expiry);
    bump(env, user, id);
    AdditionalSubscriptionPauseUntil {
        user: user.clone(),
        id,
        expiry,
    }
    .publish(env);
}

/// Resumes one paused subscription ID, mirroring `resume`.
pub(super) fn resume(env: &Env, user: &Address, id: u64) {
    crate::bump_instance_ttl(env);
    user.require_auth();
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if crate::storage::is_cancelled(&sub) {
        env.panic_with_error(ContractError::SubscriptionInactive);
    }
    if crate::grace::is_grace_lapsed(env, &sub) {
        env.panic_with_error(ContractError::ResumeGraceLapsed);
    }
    sub.paused = false;
    sub.active = true;
    env.storage().persistent().set(&slot, &sub);
    crate::storage::clear_pause_expiry_by_id(env, user, id);
    bump(env, user, id);
    AdditionalSubscriptionResumed {
        user: user.clone(),
        id,
    }
    .publish(env);
}

pub(super) fn settled_revenue(env: &Env, merchant: &Address, token: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::SettledRevenueByToken(
            merchant.clone(),
            token.clone(),
        ))
        .unwrap_or(0)
}

pub(super) fn record_revenue(env: &Env, merchant: &Address, token: &Address, amount: i128) {
    let revenue = settled_revenue(env, merchant, token)
        .checked_add(amount)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));
    let key = DataKey::SettledRevenueByToken(merchant.clone(), token.clone());
    env.storage().persistent().set(&key, &revenue);
    extend(env, &key);
}

pub(super) fn reverse_revenue(env: &Env, merchant: &Address, token: &Address, amount: i128) {
    if amount <= 0 {
        return;
    }
    let key = DataKey::SettledRevenueByToken(merchant.clone(), token.clone());
    let current: i128 = env.storage().persistent().get(&key).unwrap_or(0);
    env.storage()
        .persistent()
        .set(&key, &current.saturating_sub(amount));
    extend(env, &key);
}

pub(super) fn last_charge(env: &Env, user: &Address, id: u64) -> Option<ByIdLastChargeRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::LastChargeById(user.clone(), id))
}

pub(super) fn clear_last_charge(env: &Env, user: &Address, id: u64) {
    env.storage()
        .persistent()
        .remove(&DataKey::LastChargeById(user.clone(), id));
}

pub(super) fn metadata(env: &Env, user: &Address, id: u64) -> Option<soroban_sdk::String> {
    if id == 0 {
        return crate::subscription_metadata::get_metadata(env, user);
    }
    let metadata_key = DataKey::SubscriptionMetaById(user.clone(), id);
    let label = env.storage().persistent().get(&metadata_key);
    if label.is_some() {
        extend(env, &metadata_key);
    }
    label
}

pub(super) fn refund_last_charge(env: &Env, user: &Address, merchant: &Address, id: u64) {
    crate::bump_instance_ttl(env);
    merchant.require_auth();
    let sub: Subscription = env
        .storage()
        .persistent()
        .get(&key(env, user, id))
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if &sub.merchant != merchant {
        env.panic_with_error(ContractError::RefundMerchantMismatch);
    }
    let snapshot = last_charge(env, user, id)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoLastChargeToRefund));
    if &snapshot.charge.merchant != merchant || snapshot.charge.amount <= 0 {
        env.panic_with_error(ContractError::NoLastChargeToRefund);
    }
    let token_client = token::Client::new(env, &snapshot.charge.token);
    if token_client.balance(merchant) < snapshot.charge.amount {
        env.panic_with_error(ContractError::InsufficientMerchantBalance);
    }
    if !crate::referral::reverse_charge_reward_by_id(
        env,
        &snapshot.charge.token,
        snapshot.referrer.as_ref(),
        snapshot.referral_reward,
        user,
        id,
    ) {
        env.panic_with_error(crate::errors::ContractErrorExt::ReferralRewardAlreadyWithdrawn);
    }

    reverse_revenue(env, merchant, &snapshot.charge.token, snapshot.charge.net);
    fee::decrement_protocol_fees(env, snapshot.charge.fee);
    clear_last_charge(env, user, id);
    bump(env, user, id);
    AdditionalSubscriptionRefunded {
        user: user.clone(),
        id,
        amount: snapshot.charge.amount,
        fee: snapshot.charge.fee,
        net: snapshot.charge.net,
        charged_at: snapshot.charge.charged_at,
    }
    .publish(env);
    token_client.transfer(merchant, user, &snapshot.charge.amount);
}

pub(super) fn cancel_and_refund_prorated(env: &Env, user: &Address, merchant: &Address, id: u64) {
    crate::bump_instance_ttl(env);
    user.require_auth();
    merchant.require_auth();
    let slot = key(env, user, id);
    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&slot)
        .unwrap_or_else(|| env.panic_with_error(ContractError::NoSubscriptionFound));
    if !sub.active {
        env.panic_with_error(ContractError::SubscriptionInactive);
    }
    if sub.paused {
        env.panic_with_error(ContractError::SubscriptionPaused);
    }
    if &sub.merchant != merchant {
        env.panic_with_error(ContractError::RefundMerchantMismatch);
    }
    if sub.interval == 0 {
        env.panic_with_error(ContractError::IntervalMustBePositive);
    }
    let elapsed = env.ledger().timestamp().saturating_sub(sub.last_charged);
    let remaining = sub.interval.saturating_sub(elapsed);
    let refund = sub.amount * i128::from(remaining) / i128::from(sub.interval);
    if refund <= 0 {
        env.panic_with_error(ContractError::RefundAmountMustBePositive);
    }
    let token_client = token::Client::new(env, &sub.token);
    if token_client.balance(merchant) < refund {
        env.panic_with_error(ContractError::InsufficientMerchantBalance);
    }

    if id == 0 {
        crate::cancel_inner(env, user);
        crate::events::publish_cancelled_with_refund(env, user, refund);
    } else {
        sub.active = false;
        env.storage().persistent().set(&slot, &sub);
        bump(env, user, id);
        AdditionalSubscriptionCancelledWithRefund {
            user: user.clone(),
            id,
            amount: refund,
        }
        .publish(env);
    }
    token_client.transfer(merchant, user, &refund);
}

pub(super) fn settle(
    env: &Env,
    user: &Address,
    id: u64,
    sub: &mut Subscription,
    now: u64,
    keeper: Option<&Address>,
) {
    // Checks-effects-interactions (issue #1434): plan the fee split, commit
    // every state write, then transfer last.
    let mut plan = fee::plan_subscription_charge(env, user, sub, keeper, false);
    let referral_reward = sub.referrer.as_ref().map_or(0, |referrer| {
        crate::referral::accrue_charge_reward_for_referrer(
            env,
            user,
            referrer,
            &sub.token,
            plan.fee_amount,
            DataKey::ReferralRewardChargeCountById(user.clone(), id),
        )
    });
    plan.reward = referral_reward;
    check_and_update_global_volume(env, sub.amount);
    record_revenue(env, &sub.merchant, &sub.token, plan.net);
    env.storage().persistent().set(
        &DataKey::LastChargeById(user.clone(), id),
        &ByIdLastChargeRecord {
            charge: LastChargeRecord {
                merchant: sub.merchant.clone(),
                token: sub.token.clone(),
                amount: sub.amount,
                fee: plan.fee_amount,
                net: plan.net,
                charged_at: now,
            },
            referrer: sub.referrer.clone(),
            referral_reward,
        },
    );

    let mut completed_after = None;
    if let Some(mut terms) = crate::storage::get_subscription_terms_by_id(env, user, id) {
        terms.charges_made = terms.charges_made.saturating_add(1);
        if terms
            .max_cycles
            .is_some_and(|max| terms.charges_made >= max)
            || terms.end_at.is_some_and(|end| now >= end)
        {
            sub.active = false;
            completed_after = Some(terms.charges_made);
        }
        crate::storage::set_subscription_terms_by_id(env, user, id, &terms);
    }
    sub.last_charged = now;
    env.storage().persistent().set(&key(env, user, id), sub);
    bump(env, user, id);
    if let Some(charges_made) = completed_after {
        AdditionalSubscriptionCompleted {
            user: user.clone(),
            id,
            charges_made,
        }
        .publish(env);
    }
    publish_payment(env, user, id, sub, sub.amount, plan.fee_amount, false);
    if plan.tip > 0 {
        if let Some(keeper_addr) = keeper {
            crate::events::publish_keeper_tip(env, keeper_addr, user, plan.tip);
        }
    }

    // Interaction: transfers last.
    fee::settle_subscription_charge(env, user, sub, &plan);
}

pub(super) fn publish_payment(
    env: &Env,
    user: &Address,
    id: u64,
    sub: &Subscription,
    amount: i128,
    fee: i128,
    pay_per_use: bool,
) {
    AdditionalSubscriptionPaid {
        user: user.clone(),
        id,
        merchant: sub.merchant.clone(),
        token: sub.token.clone(),
        amount,
        fee,
        pay_per_use,
    }
    .publish(env);
}
