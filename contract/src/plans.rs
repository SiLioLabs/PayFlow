//! Merchant-defined subscription plans (issue #1600).
//!
//! A plan is a fixed `(amount, interval, token)` triple published by a
//! merchant under `DataKey::Plan(merchant, plan_id)`. `subscribe_to_plan`
//! copies those terms into a normal `Subscription` record, so the charge,
//! fee, pause, cancel, and refund paths need no changes.
//!
//! Plan updates only change the stored plan and increment its `version`.
//! Subscribers keep the terms and version they subscribed under. Deprecation
//! blocks new subscribers but leaves existing subscriptions chargeable.
//!
//! Full design note: `docs/architecture/PLAN-SUBSCRIPTIONS.md`.

use soroban_sdk::{contractevent, Address, Env};

use crate::errors::{ContractError, ContractErrorExt};
use crate::{
    migration, storage, validation, whitelist, DataKey, PlanBinding, SubscriptionPlan,
    SUBSCRIPTION_TTL_LEDGERS,
};

#[contractevent(topics = ["plan_created"])]
pub struct PlanCreated {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub amount: i128,
    pub interval: u64,
    pub token: Address,
    pub version: u32,
}

#[contractevent(topics = ["plan_updated"])]
pub struct PlanUpdated {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub amount: i128,
    pub interval: u64,
    pub token: Address,
    pub version: u32,
}

#[contractevent(topics = ["plan_deprecated"])]
pub struct PlanDeprecated {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
}

#[contractevent(topics = ["plan_subscribed"])]
pub struct PlanSubscribed {
    #[topic]
    pub user: Address,
    pub merchant: Address,
    pub plan_id: u64,
    pub version: u32,
}

fn plan_key(merchant: &Address, plan_id: u64) -> DataKey {
    DataKey::Plan(merchant.clone(), plan_id)
}

fn binding_key(user: &Address) -> DataKey {
    DataKey::SubscriptionPlanRef(user.clone())
}

fn extend_plan_ttl(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(
        key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
}

fn require_valid_plan_terms(
    env: &Env,
    merchant: &Address,
    amount: i128,
    interval: u64,
    token: &Address,
) {
    if merchant == &env.current_contract_address() {
        env.panic_with_error(ContractError::InvalidRecipient);
    }
    if whitelist::is_whitelist_enabled(env) && !whitelist::is_whitelisted(env, merchant) {
        env.panic_with_error(ContractError::MerchantNotWhitelisted);
    }
    if whitelist::is_frozen(env, merchant) {
        env.panic_with_error(ContractError::MerchantFrozen);
    }
    if storage::is_contract_paused(env) {
        env.panic_with_error(ContractError::ContractPaused);
    }
    validation::require_valid_amount(env, amount);
    validation::validate_interval(env, interval);
    if !validation::is_contract_address(token) {
        env.panic_with_error(ContractError::InvalidTokenAddress);
    }
}

fn get_plan_internal(env: &Env, merchant: &Address, plan_id: u64) -> Option<SubscriptionPlan> {
    env.storage()
        .persistent()
        .get(&plan_key(merchant, plan_id))
}

/// Reads a plan without changing state or TTL.
pub fn get_plan(env: &Env, merchant: &Address, plan_id: u64) -> Option<SubscriptionPlan> {
    get_plan_internal(env, merchant, plan_id)
}

/// Reads a plan and refreshes its TTL. Used by `subscribe_to_plan`.
pub fn get_plan_for_subscribe(
    env: &Env,
    merchant: &Address,
    plan_id: u64,
) -> SubscriptionPlan {
    let key = plan_key(merchant, plan_id);
    let plan: SubscriptionPlan = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractErrorExt::PlanNotFound));
    extend_plan_ttl(env, &key);
    plan
}

/// Publishes a new plan for `merchant` under `plan_id`.
///
/// Requires authorization from `merchant`. Terms are validated with the same
/// rules as `subscribe`, so every plan is directly subscribable.
pub fn create_plan(
    env: &Env,
    merchant: Address,
    plan_id: u64,
    amount: i128,
    interval: u64,
    token: Address,
) -> SubscriptionPlan {
    crate::bump_instance_ttl(env);
    migration::require_current_version(env);
    merchant.require_auth();

    let key = plan_key(&merchant, plan_id);
    if env.storage().persistent().has(&key) {
        env.panic_with_error(ContractErrorExt::PlanAlreadyExists);
    }
    require_valid_plan_terms(env, &merchant, amount, interval, &token);

    let now = env.ledger().timestamp();
    let plan = SubscriptionPlan {
        merchant: merchant.clone(),
        plan_id,
        amount,
        interval,
        token,
        version: 1,
        deprecated: false,
        created_at: now,
        updated_at: now,
    };
    env.storage().persistent().set(&key, &plan);
    extend_plan_ttl(env, &key);

    PlanCreated {
        merchant,
        plan_id,
        amount,
        interval,
        token: plan.token.clone(),
        version: plan.version,
    }
    .publish(env);

    plan
}

/// Replaces the terms of an active plan and increments its version.
///
/// Existing subscribers keep the terms and version they subscribed under.
/// Deprecated plans cannot be updated.
pub fn update_plan(
    env: &Env,
    merchant: Address,
    plan_id: u64,
    amount: i128,
    interval: u64,
    token: Address,
) -> SubscriptionPlan {
    crate::bump_instance_ttl(env);
    migration::require_current_version(env);
    merchant.require_auth();

    let key = plan_key(&merchant, plan_id);
    let mut plan: SubscriptionPlan = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractErrorExt::PlanNotFound));
    if plan.deprecated {
        env.panic_with_error(ContractErrorExt::PlanDeprecated);
    }
    require_valid_plan_terms(env, &merchant, amount, interval, &token);

    plan.amount = amount;
    plan.interval = interval;
    plan.token = token;
    plan.version = plan
        .version
        .checked_add(1)
        .unwrap_or_else(|| env.panic_with_error(ContractError::ArithmeticOverflow));
    plan.updated_at = env.ledger().timestamp();

    env.storage().persistent().set(&key, &plan);
    extend_plan_ttl(env, &key);

    PlanUpdated {
        merchant,
        plan_id,
        amount,
        interval,
        token: plan.token.clone(),
        version: plan.version,
    }
    .publish(env);

    plan
}

/// Marks a plan deprecated. New subscribers are rejected; existing
/// subscriptions stay active and chargeable. Deprecation is terminal and
/// idempotent (a second call is a no-op and emits no event).
pub fn deprecate_plan(env: &Env, merchant: Address, plan_id: u64) {
    crate::bump_instance_ttl(env);
    merchant.require_auth();

    let key = plan_key(&merchant, plan_id);
    let mut plan: SubscriptionPlan = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| env.panic_with_error(ContractErrorExt::PlanNotFound));
    if plan.deprecated {
        return;
    }
    plan.deprecated = true;
    plan.updated_at = env.ledger().timestamp();
    env.storage().persistent().set(&key, &plan);
    extend_plan_ttl(env, &key);

    PlanDeprecated { merchant, plan_id }.publish(env);
}

pub fn publish_plan_subscribed(env: &Env, user: &Address, plan: &SubscriptionPlan) {
    PlanSubscribed {
        user: user.clone(),
        merchant: plan.merchant.clone(),
        plan_id: plan.plan_id,
        version: plan.version,
    }
    .publish(env);
}

/// Returns the plan binding for `user`'s primary subscription, if any.
pub fn get_binding(env: &Env, user: &Address) -> Option<PlanBinding> {
    env.storage().persistent().get(&binding_key(user))
}

/// Stores `binding` for `user` and extends its TTL.
pub fn set_binding(env: &Env, user: &Address, binding: &PlanBinding) {
    let key = binding_key(user);
    env.storage().persistent().set(&key, binding);
    env.storage().persistent().extend_ttl(
        &key,
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
}

/// Removes any plan binding for `user`. No-op when absent.
pub fn clear_binding(env: &Env, user: &Address) {
    env.storage().persistent().remove(&binding_key(user));
}
