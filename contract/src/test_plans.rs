//! Tests for merchant-defined subscription plans (issue #1600).
#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{storage::Persistent, Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env,
};

const START: u64 = 1_000_000;
const AMOUNT: i128 = 10_000_000;
const INTERVAL: u64 = 86_400;
const PLAN_ID: u64 = 7;

fn plan_setup() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let token_admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();

    let contract_id = env.register(FlowPay, ());
    let admin = Address::generate(&env);
    let merchant = Address::generate(&env);

    let client = FlowPayClient::new(&env, &contract_id);
    client.initialize(&token_addr, &admin);
    env.as_contract(&contract_id, || {
        whitelist::set_whitelist_enabled(&env, false)
    });
    env.ledger().with_mut(|l| l.timestamp = START);

    (env, contract_id, token_addr, admin, merchant)
}

fn funded_user(
    env: &Env,
    contract_id: &Address,
    token_addr: &Address,
    allowance: i128,
) -> Address {
    let user = Address::generate(env);
    StellarAssetClient::new(env, token_addr).mint(&user, &allowance);
    TokenClient::new(env, token_addr).approve(&user, contract_id, &allowance, &200_000u32);
    user
}

fn contract_err(code: u32) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(code)
}

fn advance_to(env: &Env, ts: u64) {
    env.ledger().with_mut(|l| l.timestamp = ts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Plan CRUD
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_create_plan_stores_terms_and_rejects_duplicates() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);

    let plan = client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    assert_eq!(plan.merchant, merchant);
    assert_eq!(plan.plan_id, PLAN_ID);
    assert_eq!(plan.amount, AMOUNT);
    assert_eq!(plan.interval, INTERVAL);
    assert_eq!(plan.token, token_addr);
    assert_eq!(plan.version, 1);
    assert!(!plan.deprecated);
    assert_eq!(plan.created_at, START);
    assert_eq!(plan.updated_at, START);

    assert_eq!(client.get_plan(&merchant, &PLAN_ID), Some(plan));
    assert_eq!(client.get_plan(&merchant, &(PLAN_ID + 1)), None);
    assert_eq!(client.get_plan(&Address::generate(&env), &PLAN_ID), None);

    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr),
        Err(Ok(contract_err(63)))
    );

    // Plan ID 0 is valid; uniqueness is scoped to the merchant.
    let other_merchant = Address::generate(&env);
    let plan_zero = client.create_plan(&other_merchant, &0, &AMOUNT, &INTERVAL, &token_addr);
    assert_eq!(plan_zero.plan_id, 0);
    assert_eq!(plan_zero.version, 1);
}

#[test]
fn test_create_plan_validates_terms_and_merchant() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);

    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &0, &INTERVAL, &token_addr),
        Err(Ok(contract_err(2)))
    );
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &0, &token_addr),
        Err(Ok(contract_err(3)))
    );
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &60, &token_addr),
        Err(Ok(contract_err(19)))
    );

    // A non-contract address is not a valid token.
    use soroban_sdk::xdr::{AccountId, PublicKey, ScAddress, Uint256};
    use soroban_sdk::TryFromVal;
    let account = Address::try_from_val(
        &env,
        &ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(Uint256([0; 32])))),
    )
    .unwrap();
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &account),
        Err(Ok(contract_err(12)))
    );

    // The contract itself cannot be a merchant.
    assert_eq!(
        client.try_create_plan(
            &contract_id,
            &PLAN_ID,
            &AMOUNT,
            &INTERVAL,
            &token_addr
        ),
        Err(Ok(contract_err(32)))
    );

    // Whitelist applies at plan creation time.
    env.as_contract(&contract_id, || {
        whitelist::set_whitelist_enabled(&env, true)
    });
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr),
        Err(Ok(contract_err(10)))
    );
    env.as_contract(&contract_id, || {
        whitelist::set_whitelist_enabled(&env, false)
    });

    // A frozen merchant cannot publish plans.
    env.as_contract(&contract_id, || {
        whitelist::freeze(&env, &merchant, None)
    });
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr),
        Err(Ok(contract_err(22)))
    );
}

#[test]
fn test_plan_mutations_require_merchant_auth() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);

    env.mock_auths(&[]);
    assert!(        client.try_create_plan(&merchant, &(PLAN_ID + 1), &AMOUNT, &INTERVAL, &token_addr)
        .is_err());
    assert!(client
        .try_update_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr)
        .is_err());
    assert!(client.try_deprecate_plan(&merchant, &PLAN_ID).is_err());
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscribing to a plan
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_subscribe_to_plan_copies_terms_and_charges() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    let other_merchant = Address::generate(&env);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);

    let sub = client.get_subscription(&user).unwrap();
    assert_eq!(sub.merchant, merchant);
    assert_eq!(sub.amount, AMOUNT);
    assert_eq!(sub.interval, INTERVAL);
    assert_eq!(sub.token, token_addr);
    assert!(sub.active);
    assert!(!sub.paused);

    assert_eq!(
        client.get_subscription_plan(&user),
        Some(PlanBinding {
            merchant: merchant.clone(),
            plan_id: PLAN_ID,
            version: 1,
        })
    );
    assert_eq!(client.get_active_count(), 1);
    assert_eq!(client.get_merchant_subscriber_count(&merchant), 1);
    assert_eq!(client.get_merchant_subscriber_count(&other_merchant), 0);

    let token = TokenClient::new(&env, &token_addr);
    advance_to(&env, START + INTERVAL);
    client.charge(&user);
    assert_eq!(token.balance(&merchant), AMOUNT);
    advance_to(&env, START + 2 * INTERVAL);
    client.charge(&user);
    assert_eq!(token.balance(&merchant), 2 * AMOUNT);

    client.cancel(&user);
    assert!(!client.get_subscription(&user).unwrap().active);
    assert_eq!(client.get_active_count(), 0);
}

#[test]
fn test_subscribe_to_plan_rejects_bad_plan_and_allowance() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let other_merchant = Address::generate(&env);
    let user = funded_user(&env, &contract_id, &token_addr, AMOUNT);

    // Unknown plan or wrong merchant.
    assert_eq!(
        client.try_subscribe_to_plan(&user, &merchant, &PLAN_ID),
        Err(Ok(contract_err(62)))
    );
    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    assert_eq!(
        client.try_subscribe_to_plan(&user, &other_merchant, &PLAN_ID),
        Err(Ok(contract_err(62)))
    );

    // Allowance must cover the full plan amount.
    let poor_user = Address::generate(&env);
    StellarAssetClient::new(&env, &token_addr).mint(&poor_user, &AMOUNT);
    TokenClient::new(&env, &token_addr).approve(&poor_user, &contract_id, &(AMOUNT - 1), &200_000u32);
    assert_eq!(
        client.try_subscribe_to_plan(&poor_user, &merchant, &PLAN_ID),
        Err(Ok(contract_err(8)))
    );
    assert!(client.get_subscription(&poor_user).is_none());

    // A merchant frozen after publishing still cannot take subscribers.
    env.as_contract(&contract_id, || {
        whitelist::freeze(&env, &merchant, None)
    });
    assert_eq!(
        client.try_subscribe_to_plan(&user, &merchant, &PLAN_ID),
        Err(Ok(contract_err(22)))
    );
    env.as_contract(&contract_id, || {
        whitelist::unfreeze(&env, &merchant)
    });

    // Contract pause blocks new plan subscriptions.
    env.as_contract(&contract_id, || {
        storage::set_contract_paused(&env, true)
    });
    assert_eq!(
        client.try_subscribe_to_plan(&user, &merchant, &PLAN_ID),
        Err(Ok(contract_err(18)))
    );
    env.as_contract(&contract_id, || {
        storage::set_contract_paused(&env, false)
    });

    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);
    assert_eq!(client.get_subscription(&user).unwrap().amount, AMOUNT);
}

// ─────────────────────────────────────────────────────────────────────────────
// Updates versus existing subscribers
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_update_plan_does_not_change_existing_subscriber() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let old_user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);

    let new_token_admin = Address::generate(&env);
    let new_token = env
        .register_stellar_asset_contract_v2(new_token_admin)
        .address();
    let new_user = funded_user(&env, &contract_id, &new_token, 1_000_000_000);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&old_user, &merchant, &PLAN_ID);

    let new_amount = AMOUNT * 3;
    let new_interval = INTERVAL * 2;
    advance_to(&env, START + 1);
    let updated = client.update_plan(
        &merchant,
        &PLAN_ID,
        &new_amount,
        &new_interval,
        &new_token,
    );
    assert_eq!(updated.version, 2);
    assert_eq!(updated.amount, new_amount);
    assert_eq!(updated.interval, new_interval);
    assert_eq!(updated.token, new_token);
    assert_eq!(updated.created_at, START);
    assert_eq!(updated.updated_at, START + 1);

    // Existing subscriber keeps the old terms and binding version.
    let old_sub = client.get_subscription(&old_user).unwrap();
    assert_eq!(old_sub.amount, AMOUNT);
    assert_eq!(old_sub.interval, INTERVAL);
    assert_eq!(old_sub.token, token_addr);
    assert_eq!(
        client.get_subscription_plan(&old_user),
        Some(PlanBinding {
            merchant: merchant.clone(),
            plan_id: PLAN_ID,
            version: 1,
        })
    );

    // Old subscriber is still charged the old amount in the old token.
    let old_token_client = TokenClient::new(&env, &token_addr);
    advance_to(&env, START + 1 + INTERVAL);
    client.charge(&old_user);
    assert_eq!(old_token_client.balance(&merchant), AMOUNT);

    // A new subscriber gets the updated terms and version 2.
    client.subscribe_to_plan(&new_user, &merchant, &PLAN_ID);
    let new_sub = client.get_subscription(&new_user).unwrap();
    assert_eq!(new_sub.amount, new_amount);
    assert_eq!(new_sub.interval, new_interval);
    assert_eq!(new_sub.token, new_token);
    assert_eq!(
        client.get_subscription_plan(&new_user),
        Some(PlanBinding {
            merchant: merchant.clone(),
            plan_id: PLAN_ID,
            version: 2,
        })
    );
}

#[test]
fn test_update_plan_requires_an_existing_active_plan() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);

    assert_eq!(
        client.try_update_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr),
        Err(Ok(contract_err(62)))
    );

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.deprecate_plan(&merchant, &PLAN_ID);
    assert_eq!(
        client.try_update_plan(&merchant, &PLAN_ID, &(AMOUNT * 2), &INTERVAL, &token_addr),
        Err(Ok(contract_err(64)))
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Deprecation
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_deprecate_plan_blocks_new_subscribers_but_keeps_existing_ones() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let existing = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    let newcomer = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&existing, &merchant, &PLAN_ID);

    advance_to(&env, START + 5);
    client.deprecate_plan(&merchant, &PLAN_ID);
    let plan = client.get_plan(&merchant, &PLAN_ID).unwrap();
    assert!(plan.deprecated);
    assert_eq!(plan.version, 1);
    assert_eq!(plan.updated_at, START + 5);

    assert_eq!(
        client.try_subscribe_to_plan(&newcomer, &merchant, &PLAN_ID),
        Err(Ok(contract_err(64)))
    );
    assert!(client.get_subscription(&newcomer).is_none());

    // The plan ID stays taken, so the merchant must allocate a new ID.
    assert_eq!(
        client.try_create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr),
        Err(Ok(contract_err(63)))
    );

    // Existing subscriber keeps charging normally.
    advance_to(&env, START + INTERVAL);
    client.charge(&existing);
    assert_eq!(TokenClient::new(&env, &token_addr).balance(&merchant), AMOUNT);

    // Deprecation is idempotent and does not touch updated_at again.
    advance_to(&env, START + INTERVAL + 10);
    client.deprecate_plan(&merchant, &PLAN_ID);
    assert_eq!(
        client.get_plan(&merchant, &PLAN_ID).unwrap().updated_at,
        START + 5
    );
}

#[test]
fn test_deprecate_unknown_plan_errors() {
    let (env, contract_id, _token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    assert_eq!(
        client.try_deprecate_plan(&merchant, &PLAN_ID),
        Err(Ok(contract_err(62)))
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Fees
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_plan_charge_uses_existing_protocol_fee_path() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let collector = Address::generate(&env);
    client.propose_fee(&collector, &1_000);
    client.commit_fee();

    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);

    advance_to(&env, START + INTERVAL);
    client.charge(&user);

    let token = TokenClient::new(&env, &token_addr);
    let merchant_received = token.balance(&merchant);
    let collector_received = token.balance(&collector);
    assert!(collector_received > 0);
    assert!(merchant_received > 0);
    assert_eq!(merchant_received + collector_received, AMOUNT);
    assert_eq!(client.get_total_protocol_fees(), collector_received);

    // The fee is computed from the plan amount copied into the subscription.
    let expected_fee = env.as_contract(&contract_id, || {
        fee::calculate_fee_amount(&env, AMOUNT, fee::get_fee_bps(&env))
    });
    assert_eq!(collector_received, expected_fee);
}

// ─────────────────────────────────────────────────────────────────────────────
// Backward compatibility with subscribe
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_direct_subscribe_replaces_plan_subscription_and_clears_binding() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    let other_merchant = Address::generate(&env);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);
    assert_eq!(client.get_merchant_subscriber_count(&merchant), 1);

    let direct_amount = AMOUNT / 2;
    client.subscribe(
        &user,
        &other_merchant,
        &direct_amount,
        &INTERVAL,
        &token_addr,
        &None,
        &None,
    );

    let sub = client.get_subscription(&user).unwrap();
    assert_eq!(sub.merchant, other_merchant);
    assert_eq!(sub.amount, direct_amount);
    assert_eq!(client.get_subscription_plan(&user), None);
    assert_eq!(client.get_active_count(), 1);
    assert_eq!(client.get_merchant_subscriber_count(&merchant), 0);
    assert_eq!(client.get_merchant_subscriber_count(&other_merchant), 1);
}

#[test]
fn test_plan_subscription_replaces_direct_subscription_and_updates_counts() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    let other_merchant = Address::generate(&env);

    client.subscribe(
        &user,
        &other_merchant,
        &AMOUNT,
        &INTERVAL,
        &token_addr,
        &None,
        &None,
    );
    client.create_plan(&merchant, &PLAN_ID, &(AMOUNT * 2), &INTERVAL, &token_addr);
    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);

    assert_eq!(client.get_active_count(), 1);
    assert_eq!(client.get_merchant_subscriber_count(&other_merchant), 0);
    assert_eq!(client.get_merchant_subscriber_count(&merchant), 1);
    assert_eq!(client.get_subscription(&user).unwrap().amount, AMOUNT * 2);
    assert_eq!(
        client.get_subscription_plan(&user),
        Some(PlanBinding {
            merchant,
            plan_id: PLAN_ID,
            version: 1,
        })
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// TTL, footprint, and transfer
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn test_plan_and_binding_ttls_are_extended_and_reported() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    let plan_key = DataKey::Plan(merchant.clone(), PLAN_ID);
    let binding_key = DataKey::SubscriptionPlanRef(user.clone());

    let plan_ttl = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&plan_key)
    });
    assert!(plan_ttl > 0);

    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);
    let binding_ttl = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&binding_key)
    });
    assert!(binding_ttl > 0);

    // Footprint reports the new per-user key.
    let footprint = client.get_storage_footprint(&user);
    assert_eq!(footprint.entries.len(), storage::PER_USER_STORAGE_KEY_COUNT);
    let binding_entry = footprint
        .entries
        .iter()
        .find(|e| e.key == Symbol::new(&env, "plan_binding"))
        .unwrap();
    assert!(binding_entry.present);
    assert!(binding_entry.ttl_ledgers > 0);

    // Charging keeps the binding alive alongside the subscription.
    advance_to(&env, START + INTERVAL);
    client.charge(&user);
    assert!(env.as_contract(&contract_id, || {
        env.storage().persistent().has(&binding_key)
    }));
}

#[test]
fn test_transfer_subscription_moves_plan_binding() {
    let (env, contract_id, token_addr, _admin, merchant) = plan_setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let user = funded_user(&env, &contract_id, &token_addr, 1_000_000_000);
    let new_user = Address::generate(&env);

    client.create_plan(&merchant, &PLAN_ID, &AMOUNT, &INTERVAL, &token_addr);
    client.subscribe_to_plan(&user, &merchant, &PLAN_ID);
    client.transfer_subscription(&user, &new_user);

    assert_eq!(client.get_subscription_plan(&user), None);
    assert_eq!(
        client.get_subscription_plan(&new_user),
        Some(PlanBinding {
            merchant: merchant.clone(),
            plan_id: PLAN_ID,
            version: 1,
        })
    );
    assert_eq!(client.get_subscription(&new_user).unwrap().amount, AMOUNT);
}
