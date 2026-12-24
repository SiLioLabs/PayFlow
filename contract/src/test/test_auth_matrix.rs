//! Issue #1601: authorisation matrix for every state-changing entrypoint.
//!
//! Each row in [`matrix`] names a contract entrypoint, its expected signer,
//! the fixture it needs, its arguments and the call to make. The test harness
//! runs each row in three ways:
//!
//! - with only a wrong signer (a stranger) authorised: the call must fail at
//!   the host authorisation check;
//! - with any single required signer missing: the call must also fail;
//! - with all expected signers authorised: the call must succeed.
//!
//! Permissionless rows (`Signer::None`) are checked to succeed with no auth
//! and with an unrelated signer's auth present.
//!
//! `test_auth_matrix_matches_contract_spec` reads `contract/src/lib.rs` and
//! fails when the contract exposes a public function that is not listed in
//! [`matrix`] or [`READ_ONLY`]. A new state-changing entrypoint therefore
//! forces a matrix row update.
//!
//! The table is documented in `docs/architecture/AUTH-MATRIX.md`.
#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, String, Val, Vec,
};

const AMOUNT: i128 = 1_0000000;
const INTERVAL: u64 = 86_400;
const FUND: i128 = 10_000_0000000;
const PAY_PER_USE_AMOUNT: i128 = 100_000;

struct World {
    env: Env,
    contract_id: Address,
    token_addr: Address,
    admin: Address,
    operator: Address,
    user: Address,
    new_user: Address,
    merchant: Address,
    stranger: Address,
    keeper: Address,
    referrer: Address,
    pending_admin: Address,
    collector: Address,
    recipient: Address,
    wasm_hash: BytesN<32>,
}

#[derive(Clone, Copy)]
enum FixtureKind {
    /// Registered token and contract, no admin or token stored yet.
    Fresh,
    /// Initialised contract with live subscriptions, recorded charge,
    /// pending proposals and funded balances.
    Ready,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Signer {
    /// Permissionless: no authorisation required.
    None,
    Admin,
    User,
    Merchant,
    Keeper,
    Referrer,
    PendingAdmin,
    /// `actor` argument of an operator-or-admin entrypoint; filled with the
    /// configured operator for these rows (the admin is also accepted).
    Actor,
    UserAndMerchant,
    UserAndNewUser,
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Ok,
    HostAbort,
    ContractError(u32),
    ConversionOrOther,
}

trait OuterFailure {
    fn into_outcome(self) -> Outcome;
}

impl OuterFailure for soroban_sdk::Error {
    fn into_outcome(self) -> Outcome {
        if self.is_type(soroban_sdk::xdr::ScErrorType::Contract) {
            Outcome::ContractError(self.get_code())
        } else {
            // Auth failures and other host errors are not contract errors.
            Outcome::HostAbort
        }
    }
}

impl OuterFailure for ContractError {
    fn into_outcome(self) -> Outcome {
        Outcome::ContractError(self as u32)
    }
}

fn classify<T, E, O>(res: Result<Result<T, E>, Result<O, soroban_sdk::InvokeError>>) -> Outcome
where
    O: OuterFailure,
{
    match res {
        Ok(Ok(_)) => Outcome::Ok,
        Ok(Err(_)) => Outcome::ConversionOrOther,
        Err(Ok(err)) => err.into_outcome(),
        Err(Err(soroban_sdk::InvokeError::Abort)) => Outcome::HostAbort,
        Err(Err(soroban_sdk::InvokeError::Contract(code))) => Outcome::ContractError(code),
    }
}

type SubInvokeSpec = (Address, &'static str, Vec<Val>);

struct Row {
    function: &'static str,
    signer: Signer,
    fixture: FixtureKind,
    prepare: fn(&World),
    args: fn(&World) -> Vec<Val>,
    call: fn(&World) -> Outcome,
    sub_invokes: fn(&World) -> std::vec::Vec<SubInvokeSpec>,
}

fn no_prepare(_w: &World) {}

fn prepare_due(w: &World) {
    w.env.ledger().with_mut(|l| l.timestamp = 2 * INTERVAL + 1);
}

fn prepare_paused(w: &World) {
    let client = FlowPayClient::new(&w.env, &w.contract_id);
    client.pause(&w.user);
}

/// Marks the primary subscription inactive but leaves its append-only
/// subscriber index slot in place, as required for admin index repair.
fn prepare_stale_subscriber(w: &World) {
    w.env.as_contract(&w.contract_id, || {
        let key = storage::subscription_key(&w.env, &w.user);
        let mut sub: Subscription = w.env.storage().persistent().get(&key).unwrap();
        sub.active = false;
        w.env.storage().persistent().set(&key, &sub);
    });
}

/// Publishes plan ID 1 for the merchant so plan-mutating rows have a target.
fn prepare_plan(w: &World) {
    let client = FlowPayClient::new(&w.env, &w.contract_id);
    client.create_plan(&w.merchant, &1u64, &AMOUNT, &INTERVAL, &w.token_addr);
}

/// Runs the ID-1 subscription's first due charge so the refund rows have a
/// last-charge record and the merchant a balance to refund from.
fn prepare_charged_id1(w: &World) {
    let client = FlowPayClient::new(&w.env, &w.contract_id);
    client.charge_subscription(&w.user, &1u64);
}

/// Pauses the ID-1 subscription so the resume row has something to resume.
fn prepare_paused_id1(w: &World) {
    let client = FlowPayClient::new(&w.env, &w.contract_id);
    client.pause_subscription(&w.user, &1u64);
}

fn no_subinvokes(_w: &World) -> std::vec::Vec<SubInvokeSpec> {
    std::vec::Vec::new()
}

/// Token transfer sub-invocation required because the merchant's own
/// `require_auth` is checked again inside the SAC `transfer` call.
fn merchant_refund_subinvokes(w: &World) -> std::vec::Vec<SubInvokeSpec> {
    std::vec![(
        w.token_addr.clone(),
        "transfer",
        (w.merchant.clone(), w.user.clone(), AMOUNT).into_val(&w.env),
    )]
}

fn build_world(kind: FixtureKind, capture_snapshot: bool) -> World {
    let mut env = Env::default();
    if !capture_snapshot {
        env.set_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
    }
    // Fixture setup uses mock_all_auths. The tested invocation switches to
    // explicit mock_auths, which replaces the recording mode with enforcing.
    env.mock_all_auths();

    let token_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin);
    let token_addr = token_id.address();
    let contract_id = env.register(FlowPay, ());

    let w = World {
        admin: Address::generate(&env),
        operator: Address::generate(&env),
        user: Address::generate(&env),
        new_user: Address::generate(&env),
        merchant: Address::generate(&env),
        stranger: Address::generate(&env),
        keeper: Address::generate(&env),
        referrer: Address::generate(&env),
        pending_admin: Address::generate(&env),
        collector: Address::generate(&env),
        recipient: Address::generate(&env),
        wasm_hash: BytesN::from_array(&env, &[7u8; 32]),
        env,
        contract_id,
        token_addr,
    };

    if matches!(kind, FixtureKind::Ready) {
        setup_ready(&w);
    }
    w
}

fn setup_ready(w: &World) {
    let client = FlowPayClient::new(&w.env, &w.contract_id);
    client.initialize(&w.token_addr, &w.admin);
    w.env.as_contract(&w.contract_id, || {
        whitelist::set_whitelist_enabled(&w.env, false);
    });

    let sac = StellarAssetClient::new(&w.env, &w.token_addr);
    sac.mint(&w.user, &FUND);
    let token = TokenClient::new(&w.env, &w.token_addr);
    token.approve(&w.user, &w.contract_id, &FUND, &200_000u32);
    sac.mint(&w.contract_id, &FUND);
    sac.mint(&w.merchant, &FUND);

    client.subscribe(
        &w.user,
        &w.merchant,
        &AMOUNT,
        &INTERVAL,
        &w.token_addr,
        &None,
        &None,
    );
    client.subscribe_additional(
        &w.user,
        &w.merchant,
        &AMOUNT,
        &INTERVAL,
        &w.token_addr,
        &None,
    );

    // One charge before the tested invocation creates a last-charge record,
    // merchant revenue, and leaves primary last_charged = INTERVAL + 1.
    w.env.ledger().with_mut(|l| l.timestamp = INTERVAL + 1);
    client.charge(&w.user);

    client.set_operator(&Some(w.operator.clone()));
    client.propose_fee(&w.collector, &100u32);
    client.propose_grace_period(&3600u64);
    client.propose_upgrade(&w.wasm_hash);
    client.transfer_admin(&w.pending_admin);

    w.env.as_contract(&w.contract_id, || {
        w.env.storage().persistent().set(
            &DataKey::ReferralReward(w.token_addr.clone(), w.referrer.clone()),
            &1_000_000i128,
        );
    });
}

fn prepared_world(row: &Row, capture_snapshot: bool) -> World {
    let w = build_world(row.fixture, capture_snapshot);
    (row.prepare)(&w);
    w
}

fn expected_addresses<'a>(w: &'a World, signer: Signer) -> std::vec::Vec<&'a Address> {
    match signer {
        Signer::None => std::vec::Vec::new(),
        Signer::Admin => std::vec![&w.admin],
        Signer::User => std::vec![&w.user],
        Signer::Merchant => std::vec![&w.merchant],
        Signer::Keeper => std::vec![&w.keeper],
        Signer::Referrer => std::vec![&w.referrer],
        Signer::PendingAdmin => std::vec![&w.pending_admin],
        Signer::Actor => std::vec![&w.operator],
        Signer::UserAndMerchant => std::vec![&w.user, &w.merchant],
        Signer::UserAndNewUser => std::vec![&w.user, &w.new_user],
    }
}

fn run_row(w: &World, row: &Row, signers: &[&Address]) -> Outcome {
    let args = (row.args)(w);
    if signers.is_empty() {
        w.env.mock_auths(&[]);
    } else {
        let sub_data = (row.sub_invokes)(w);
        let inner_invokes: std::vec::Vec<MockAuthInvoke> = sub_data
            .iter()
            .map(|(contract, fn_name, sub_args)| MockAuthInvoke {
                contract,
                fn_name,
                args: sub_args.clone(),
                sub_invokes: &[],
            })
            .collect();
        let outer_invokes: std::vec::Vec<MockAuthInvoke> = signers
            .iter()
            .map(|_| MockAuthInvoke {
                contract: &w.contract_id,
                fn_name: row.function,
                args: args.clone(),
                sub_invokes: &inner_invokes,
            })
            .collect();
        let auths: std::vec::Vec<MockAuth> = signers
            .iter()
            .zip(outer_invokes.iter())
            .map(|(address, invoke)| MockAuth { address, invoke })
            .collect();
        w.env.mock_auths(&auths);
    }
    (row.call)(w)
}

fn user_list(w: &World) -> Vec<Address> {
    Vec::from_array(&w.env, [w.user.clone()])
}

fn merchant_list(w: &World) -> Vec<Address> {
    Vec::from_array(&w.env, [w.merchant.clone()])
}

macro_rules! row {
    ($name:literal, $signer:expr, $fixture:expr, $prepare:expr, $args:expr, $call:expr) => {
        Row {
            function: $name,
            signer: $signer,
            fixture: $fixture,
            prepare: $prepare,
            args: $args,
            call: $call,
            sub_invokes: no_subinvokes,
        }
    };
}

fn matrix() -> std::vec::Vec<Row> {
    let r = FixtureKind::Ready;
    let f = FixtureKind::Fresh;
    std::vec![
        row!(
            "initialize",
            Signer::Admin,
            f,
            no_prepare,
            |w| (w.token_addr.clone(), w.admin.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_initialize(&w.token_addr, &w.admin)
            )
        ),
        row!(
            "bump_instance_ttl",
            Signer::None,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_bump_instance_ttl())
        ),
        row!(
            "set_max_batch_size",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u32,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_max_batch_size(&100u32)
            )
        ),
        row!(
            "set_max_whitelist_batch_size",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u32,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_max_whitelist_batch_size(&100u32)
            )
        ),
        row!(
            "get_batch_charge_estimate",
            Signer::None,
            r,
            no_prepare,
            |w| (user_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_get_batch_charge_estimate(&user_list(w))
            )
        ),
        row!(
            "subscribe",
            Signer::User,
            r,
            no_prepare,
            |w| (
                w.user.clone(),
                w.merchant.clone(),
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
                None::<u64>,
                None::<Address>,
            )
                .into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_subscribe(
                &w.user,
                &w.merchant,
                &AMOUNT,
                &INTERVAL,
                &w.token_addr,
                &None,
                &None,
            ))
        ),
        row!(
            "subscribe_with_metadata",
            Signer::User,
            r,
            no_prepare,
            |w| (
                w.user.clone(),
                w.merchant.clone(),
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
                None::<u64>,
                None::<Address>,
                String::from_str(&w.env, "label"),
            )
                .into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_subscribe_with_metadata(
                    &w.user,
                    &w.merchant,
                    &AMOUNT,
                    &INTERVAL,
                    &w.token_addr,
                    &None,
                    &None,
                    &String::from_str(&w.env, "label"),
                )
            )
        ),
        row!(
            "subscribe_with_end_conditions",
            Signer::User,
            r,
            no_prepare,
            |w| (
                w.user.clone(),
                w.merchant.clone(),
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
                None::<u64>,
                None::<Address>,
                None::<u32>,
                None::<u64>,
            )
                .into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_subscribe_with_end_conditions(
                    &w.user,
                    &w.merchant,
                    &AMOUNT,
                    &INTERVAL,
                    &w.token_addr,
                    &None,
                    &None,
                    &None,
                    &None,
                )
            )
        ),
        row!(
            "charge",
            Signer::None,
            r,
            prepare_due,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_charge(&w.user))
        ),
        row!(
            "subscribe_additional",
            Signer::User,
            r,
            no_prepare,
            |w| (
                w.user.clone(),
                w.merchant.clone(),
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
                None::<u64>,
            )
                .into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_subscribe_additional(
                    &w.user,
                    &w.merchant,
                    &AMOUNT,
                    &INTERVAL,
                    &w.token_addr,
                    &None,
                )
            )
        ),
        row!(
            "charge_subscription",
            Signer::None,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_charge_subscription(&w.user, &1u64)
            )
        ),
        row!(
            "pay_per_use_subscription",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64, PAY_PER_USE_AMOUNT).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_pay_per_use_subscription(
                    &w.user,
                    &1u64,
                    &PAY_PER_USE_AMOUNT
                )
            )
        ),
        row!(
            "cancel_subscription",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_cancel_subscription(&w.user, &1u64)
            )
        ),
        row!(
            "bump_subscription_by_id",
            Signer::None,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_bump_subscription_by_id(&w.user, &1u64)
            )
        ),
        row!(
            "charge_with_tip",
            Signer::Keeper,
            r,
            prepare_due,
            |w| (w.user.clone(), w.keeper.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_charge_with_tip(&w.user, &w.keeper)
            )
        ),
        row!(
            "set_keeper_tip_bps",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u32,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_keeper_tip_bps(&100u32)
            )
        ),
        row!(
            "extend_subscription_ttl",
            Signer::None,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_extend_subscription_ttl(&w.user)
            )
        ),
        row!(
            "bump_subscription",
            Signer::None,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_bump_subscription(&w.user))
        ),
        row!(
            "batch_extend_subscription_ttl",
            Signer::None,
            r,
            no_prepare,
            |w| (user_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_batch_extend_subscription_ttl(&user_list(w))
            )
        ),
        row!(
            "pay_per_use",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), PAY_PER_USE_AMOUNT).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_pay_per_use(&w.user, &PAY_PER_USE_AMOUNT)
            )
        ),
        row!(
            "pay_per_use_to",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), PAY_PER_USE_AMOUNT, w.recipient.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_pay_per_use_to(
                    &w.user,
                    &PAY_PER_USE_AMOUNT,
                    &w.recipient,
                )
            )
        ),
        row!(
            "pay_per_use_with_nonce",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), PAY_PER_USE_AMOUNT, 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_pay_per_use_with_nonce(
                    &w.user,
                    &PAY_PER_USE_AMOUNT,
                    &1u64,
                )
            )
        ),
        row!(
            "cancel",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_cancel(&w.user))
        ),
        row!(
            "extend_trial",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 60u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_extend_trial(&w.user, &60u64)
            )
        ),
        Row {
            function: "cancel_and_refund_prorated",
            signer: Signer::UserAndMerchant,
            fixture: r,
            prepare: no_prepare,
            args: |w| (w.user.clone(), w.merchant.clone()).into_val(&w.env),
            call: |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_cancel_and_refund_prorated(&w.user, &w.merchant)
            ),
            sub_invokes: merchant_refund_subinvokes,
        },
        Row {
            function: "refund_last_charge",
            signer: Signer::Merchant,
            fixture: r,
            prepare: no_prepare,
            args: |w| (w.user.clone(), w.merchant.clone()).into_val(&w.env),
            call: |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_refund_last_charge(&w.user, &w.merchant)
            ),
            sub_invokes: merchant_refund_subinvokes,
        },
        row!(
            "skip_next_charge",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_skip_next_charge(&w.user))
        ),
        row!(
            "pause",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_pause(&w.user))
        ),
        row!(
            "pause_until",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), w.env.ledger().timestamp() + 3_600,).into_val(&w.env),
            |w| {
                let expiry = w.env.ledger().timestamp() + 3_600;
                classify(
                    FlowPayClient::new(&w.env, &w.contract_id).try_pause_until(&w.user, &expiry),
                )
            }
        ),
        row!(
            "resume",
            Signer::User,
            r,
            prepare_paused,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_resume(&w.user))
        ),
        row!(
            "batch_pause_subscriptions",
            Signer::Admin,
            r,
            no_prepare,
            |w| (user_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_batch_pause_subscriptions(&user_list(w))
            )
        ),
        row!(
            "batch_cancel",
            Signer::Admin,
            r,
            no_prepare,
            |w| (user_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_batch_cancel(&user_list(w))
            )
        ),
        row!(
            "transfer_admin",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.new_user.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_transfer_admin(&w.new_user)
            )
        ),
        row!(
            "accept_admin",
            Signer::PendingAdmin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_accept_admin())
        ),
        row!(
            "propose_upgrade",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.wasm_hash.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_propose_upgrade(&w.wasm_hash)
            )
        ),
        row!(
            "cancel_pending_upgrade",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_cancel_pending_upgrade())
        ),
        row!(
            "commit_upgrade",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_commit_upgrade())
        ),
        row!(
            "clear_fee",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_clear_fee())
        ),
        row!(
            "propose_grace_period",
            Signer::Admin,
            r,
            no_prepare,
            |w| (3600u64,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_propose_grace_period(&3600u64)
            )
        ),
        row!(
            "commit_grace_period",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_commit_grace_period())
        ),
        row!(
            "set_subscription_amount",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(), 2_000_000i128).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_subscription_amount(&w.user, &2_000_000i128)
            )
        ),
        row!(
            "set_subscription_interval",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(), 7_200u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_subscription_interval(&w.user, &7_200u64)
            )
        ),
        row!(
            "set_min_interval",
            Signer::Admin,
            r,
            no_prepare,
            |w| (7_200u64,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_min_interval(&7_200u64)
            )
        ),
        row!(
            "add_merchant",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_add_merchant(&w.merchant))
        ),
        row!(
            "remove_merchant",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_remove_merchant(&w.merchant)
            )
        ),
        row!(
            "whitelist_batch_add",
            Signer::Admin,
            r,
            no_prepare,
            |w| (merchant_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_whitelist_batch_add(&merchant_list(w))
            )
        ),
        row!(
            "whitelist_batch_remove",
            Signer::Admin,
            r,
            no_prepare,
            |w| (merchant_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_whitelist_batch_remove(&merchant_list(w))
            )
        ),
        row!(
            "set_whitelist_enabled",
            Signer::Admin,
            r,
            no_prepare,
            |w| (false,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_whitelist_enabled(&false)
            )
        ),
        row!(
            "set_merchant_fee_recipient",
            Signer::Merchant,
            r,
            no_prepare,
            |w| (w.merchant.clone(), w.recipient.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_merchant_fee_recipient(&w.merchant, &w.recipient)
            )
        ),
        row!(
            "set_merchant_fee_bps",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(), Some(100u32)).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_merchant_fee_bps(&w.merchant, &Some(100u32))
            )
        ),
        row!(
            "set_merchant_max_per_use",
            Signer::Merchant,
            r,
            no_prepare,
            |w| (w.merchant.clone(), 500_000i128).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_merchant_max_per_use(&w.merchant, &500_000i128)
            )
        ),
        row!(
            "freeze_merchant",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(), None::<String>).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_freeze_merchant(&w.merchant, &None)
            )
        ),
        row!(
            "unfreeze_merchant",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_unfreeze_merchant(&w.merchant)
            )
        ),
        row!(
            "freeze_merchant_as",
            Signer::Actor,
            r,
            no_prepare,
            |w| (w.operator.clone(), w.merchant.clone(), None::<String>,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_freeze_merchant_as(
                    &w.operator,
                    &w.merchant,
                    &None
                )
            )
        ),
        row!(
            "unfreeze_merchant_as",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.admin.clone(), w.merchant.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_unfreeze_merchant_as(&w.admin, &w.merchant)
            )
        ),
        row!(
            "bump_merchant_revenue_day",
            Signer::None,
            r,
            no_prepare,
            |w| (w.merchant.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_bump_merchant_revenue_day(&w.merchant, &1u64)
            )
        ),
        row!(
            "prune_merchant_revenue_days",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(), Vec::from_array(&w.env, [1u64]),).into_val(&w.env),
            |w| {
                classify(
                    FlowPayClient::new(&w.env, &w.contract_id).try_prune_merchant_revenue_days(
                        &w.merchant,
                        &Vec::from_array(&w.env, [1u64]),
                    ),
                )
            }
        ),
        row!(
            "propose_fee",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.collector.clone(), 100u32).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_propose_fee(&w.collector, &100u32)
            )
        ),
        row!(
            "commit_fee",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_commit_fee())
        ),
        row!(
            "batch_charge",
            Signer::None,
            r,
            prepare_due,
            |w| (user_list(w),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_batch_charge(&user_list(w))
            )
        ),
        row!(
            "extend_subscriber_index_ttl",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_extend_subscriber_index_ttl()
            )
        ),
        row!(
            "extend_merchant_state_ttl",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_extend_merchant_state_ttl()
            )
        ),
        row!(
            "clear_subscriber_index_entry",
            Signer::Admin,
            r,
            prepare_stale_subscriber,
            |w| (0u64,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_clear_subscriber_index_entry(&0u64)
            )
        ),
        row!(
            "withdraw_merchant_revenue",
            Signer::Merchant,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_withdraw_merchant_revenue(&w.merchant)
            )
        ),
        row!(
            "clear_merchant_revenue_history",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_clear_merchant_revenue_history(&w.merchant)
            )
        ),
        row!(
            "reset_merchant_revenue",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.merchant.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_reset_merchant_revenue(&w.merchant)
            )
        ),
        row!(
            "set_daily_limit",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 5_0000000i128).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_daily_limit(&w.user, &5_0000000i128)
            )
        ),
        row!(
            "remove_daily_limit",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_remove_daily_limit(&w.user)
            )
        ),
        row!(
            "set_referral_reward_policy",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u32, 5u32).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_referral_reward_policy(&100u32, &5u32)
            )
        ),
        row!(
            "withdraw_referral_rewards",
            Signer::Referrer,
            r,
            no_prepare,
            |w| (w.token_addr.clone(), w.referrer.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_withdraw_referral_rewards(&w.token_addr, &w.referrer)
            )
        ),
        row!(
            "migrate",
            Signer::Admin,
            r,
            no_prepare,
            |w| (Vec::<Address>::new(&w.env),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_migrate(&Vec::<Address>::new(&w.env))
            )
        ),
        row!(
            "finalize_migration",
            Signer::Admin,
            r,
            no_prepare,
            |w| (0u64,).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_finalize_migration(&0u64))
        ),
        row!(
            "set_metadata",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), String::from_str(&w.env, "label"),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_metadata(&w.user, &String::from_str(&w.env, "label"))
            )
        ),
        row!(
            "clear_metadata",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_clear_metadata(&w.user))
        ),
        row!(
            "pause_contract",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_pause_contract())
        ),
        row!(
            "unpause_contract",
            Signer::Admin,
            r,
            no_prepare,
            |w| Vec::new(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_unpause_contract())
        ),
        row!(
            "set_contract_paused_as",
            Signer::Actor,
            r,
            no_prepare,
            |w| (w.operator.clone(), true).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_contract_paused_as(&w.operator, &true)
            )
        ),
        row!(
            "set_operator",
            Signer::Admin,
            r,
            no_prepare,
            |w| (Some(w.operator.clone()),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_operator(&Some(w.operator.clone()))
            )
        ),
        row!(
            "set_initial_admin",
            Signer::Admin,
            f,
            no_prepare,
            |w| (w.admin.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_initial_admin(&w.admin)
            )
        ),
        row!(
            "clear_charge_history",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_clear_charge_history(&w.user)
            )
        ),
        row!(
            "prune_charge_history",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_prune_charge_history(&w.user)
            )
        ),
        row!(
            "transfer_subscription",
            Signer::UserAndNewUser,
            r,
            no_prepare,
            |w| (w.user.clone(), w.new_user.clone()).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_transfer_subscription(&w.user, &w.new_user)
            )
        ),
        row!(
            "set_global_volume_cap",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100_000_0000000i128,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_global_volume_cap(&100_000_0000000i128)
            )
        ),
        row!(
            "set_max_pause_seconds",
            Signer::Admin,
            r,
            no_prepare,
            |w| (1_000u64,).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_max_pause_seconds(&1_000u64)
            )
        ),
        row!(
            "set_fee_bounds",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u32, 500u32).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_fee_bounds(&100u32, &500u32)
            )
        ),
        row!(
            "subscribe_with_params",
            Signer::User,
            r,
            no_prepare,
            |w| {
                let params = SubscribeParams {
                    merchant: w.merchant.clone(),
                    amount: AMOUNT,
                    interval: INTERVAL,
                    token: w.token_addr.clone(),
                    trial_period: None,
                    referrer: None,
                    max_cycles: None,
                    end_at: None,
                    label: None,
                };
                (w.user.clone(), params).into_val(&w.env)
            },
            |w| {
                let params = SubscribeParams {
                    merchant: w.merchant.clone(),
                    amount: AMOUNT,
                    interval: INTERVAL,
                    token: w.token_addr.clone(),
                    trial_period: None,
                    referrer: None,
                    max_cycles: None,
                    end_at: None,
                    label: None,
                };
                classify(
                    FlowPayClient::new(&w.env, &w.contract_id)
                        .try_subscribe_with_params(&w.user, &params),
                )
            }
        ),
        row!(
            "set_min_amount",
            Signer::Admin,
            r,
            no_prepare,
            |w| (1i128,).into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_set_min_amount(&1i128))
        ),
        row!(
            "set_merchant_profile",
            Signer::Merchant,
            r,
            no_prepare,
            |w| {
                (
                    w.merchant.clone(),
                    String::from_str(&w.env, "Shop"),
                    String::from_str(&w.env, "metadata-hash"),
                )
                    .into_val(&w.env)
            },
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_merchant_profile(
                    &w.merchant,
                    &String::from_str(&w.env, "Shop"),
                    &String::from_str(&w.env, "metadata-hash"),
                )
            )
        ),
        row!(
            "pause_contract_with_reason",
            Signer::Admin,
            r,
            no_prepare,
            |w| (Some(String::from_str(&w.env, "maintenance")),).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_pause_contract_with_reason(&Some(String::from_str(&w.env, "maintenance")))
            )
        ),
        row!(
            "set_paused_as_with_reason",
            Signer::Actor,
            r,
            no_prepare,
            |w| {
                (
                    w.operator.clone(),
                    true,
                    Some(String::from_str(&w.env, "maintenance")),
                )
                    .into_val(&w.env)
            },
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_paused_as_with_reason(
                    &w.operator,
                    &true,
                    &Some(String::from_str(&w.env, "maintenance")),
                )
            )
        ),
        row!(
            "create_plan",
            Signer::Merchant,
            r,
            no_prepare,
            |w| (
                w.merchant.clone(),
                1u64,
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
            )
                .into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_create_plan(
                &w.merchant,
                &1u64,
                &AMOUNT,
                &INTERVAL,
                &w.token_addr
            ))
        ),
        row!(
            "update_plan",
            Signer::Merchant,
            r,
            prepare_plan,
            |w| (
                w.merchant.clone(),
                1u64,
                AMOUNT,
                INTERVAL,
                w.token_addr.clone(),
            )
                .into_val(&w.env),
            |w| classify(FlowPayClient::new(&w.env, &w.contract_id).try_update_plan(
                &w.merchant,
                &1u64,
                &AMOUNT,
                &INTERVAL,
                &w.token_addr
            ))
        ),
        row!(
            "deprecate_plan",
            Signer::Merchant,
            r,
            prepare_plan,
            |w| (w.merchant.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_deprecate_plan(&w.merchant, &1u64)
            )
        ),
        row!(
            "subscribe_to_plan",
            Signer::User,
            r,
            prepare_plan,
            |w| (w.user.clone(), w.merchant.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_subscribe_to_plan(
                    &w.user,
                    &w.merchant,
                    &1u64
                )
            )
        ),
        row!(
            "subscribe_additional_with_params",
            Signer::User,
            r,
            no_prepare,
            |w| {
                let params = SubscribeParams {
                    merchant: w.merchant.clone(),
                    amount: AMOUNT,
                    interval: INTERVAL,
                    token: w.token_addr.clone(),
                    trial_period: None,
                    referrer: None,
                    max_cycles: None,
                    end_at: None,
                    label: None,
                };
                (w.user.clone(), params).into_val(&w.env)
            },
            |w| {
                let params = SubscribeParams {
                    merchant: w.merchant.clone(),
                    amount: AMOUNT,
                    interval: INTERVAL,
                    token: w.token_addr.clone(),
                    trial_period: None,
                    referrer: None,
                    max_cycles: None,
                    end_at: None,
                    label: None,
                };
                classify(
                    FlowPayClient::new(&w.env, &w.contract_id)
                        .try_subscribe_additional_with_params(&w.user, &params),
                )
            }
        ),
        Row {
            function: "cancel_and_refund_prorated_by_id",
            signer: Signer::UserAndMerchant,
            fixture: r,
            prepare: prepare_charged_id1,
            args: |w| (w.user.clone(), w.merchant.clone(), 1u64).into_val(&w.env),
            call: |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_cancel_and_refund_prorated_by_id(
                    &w.user,
                    &w.merchant,
                    &1u64
                )
            ),
            sub_invokes: merchant_refund_subinvokes,
        },
        Row {
            function: "refund_last_charge_by_id",
            signer: Signer::Merchant,
            fixture: r,
            prepare: prepare_charged_id1,
            args: |w| (w.user.clone(), w.merchant.clone(), 1u64).into_val(&w.env),
            call: |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_refund_last_charge_by_id(
                    &w.user,
                    &w.merchant,
                    &1u64
                )
            ),
            sub_invokes: merchant_refund_subinvokes,
        },
        row!(
            "pause_subscription",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_pause_subscription(&w.user, &1u64)
            )
        ),
        row!(
            "pause_subscription_until",
            Signer::User,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64, w.env.ledger().timestamp() + 3_600,).into_val(&w.env),
            |w| {
                let expiry = w.env.ledger().timestamp() + 3_600;
                classify(
                    FlowPayClient::new(&w.env, &w.contract_id)
                        .try_pause_subscription_until(&w.user, &1u64, &expiry),
                )
            }
        ),
        row!(
            "resume_subscription",
            Signer::User,
            r,
            prepare_paused_id1,
            |w| (w.user.clone(), 1u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_resume_subscription(&w.user, &1u64)
            )
        ),
        row!(
            "set_grace_period_bounds",
            Signer::Admin,
            r,
            no_prepare,
            |w| (100u64, 1_000u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_grace_period_bounds(&100u64, &1_000u64)
            )
        ),
        row!(
            "set_merchant_grace_period",
            Signer::Merchant,
            r,
            no_prepare,
            |w| (w.merchant.clone(), Some(500u64)).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_merchant_grace_period(&w.merchant, &Some(500u64))
            )
        ),
        row!(
            "set_subscription_amount_by_id",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64, 2_000_000i128).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_set_subscription_amount_by_id(
                    &w.user,
                    &1u64,
                    &2_000_000i128
                )
            )
        ),
        row!(
            "set_subscription_interval_by_id",
            Signer::Admin,
            r,
            no_prepare,
            |w| (w.user.clone(), 1u64, 7_200u64).into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id)
                    .try_set_subscription_interval_by_id(&w.user, &1u64, &7_200u64)
            )
        ),
        row!(
            "batch_charge_subscriptions",
            Signer::Keeper,
            r,
            prepare_due,
            |w| (
                w.keeper.clone(),
                Vec::from_array(&w.env, [(w.user.clone(), 1u64)]),
            )
                .into_val(&w.env),
            |w| classify(
                FlowPayClient::new(&w.env, &w.contract_id).try_batch_charge_subscriptions(
                    &w.keeper,
                    &Vec::from_array(&w.env, [(w.user.clone(), 1u64)]),
                )
            )
        ),
    ]
}

/// Public entrypoints that do not change contract state and therefore are not
/// part of the authorisation matrix. Kept explicit so a new getter also forces
/// a deliberate classification.
const READ_ONLY: &[&str] = &[
    "get_max_batch_size",
    "get_max_whitelist_batch_size",
    "get_contract_config",
    "get_subscription_by_id",
    "get_subscription_ids",
    "next_charge_at_by_id",
    "get_settled_token_revenue",
    "get_keeper_tip_bps",
    "simulate_charge",
    "simulate_pay_per_use",
    "simulate_pay_per_use_to",
    "get_day_start",
    "get_storage_footprint",
    "get_pending_admin",
    "is_contract_paused",
    "get_admin",
    "get_token",
    "get_pending_upgrade",
    "get_fee_collector",
    "get_total_protocol_fees",
    "get_subscription_terms",
    "get_subscription",
    "get_required_allowance",
    "get_subscriptions",
    "get_subscription_age",
    "next_charge_at",
    "is_charge_due",
    "get_trial_end",
    "get_grace_period",
    "get_min_interval",
    "get_min_amount",
    "get_merchant_profile",
    "get_pause_reason",
    "get_whitelist_enabled",
    "is_whitelist_enabled",
    "is_merchant_whitelisted",
    "get_whitelist_page",
    "get_whitelist_size",
    "get_merchant_page",
    "get_merchant_statuses",
    "get_top_merchants_by_subs",
    "get_merchant_fee_bps",
    "get_effective_fee_bps",
    "get_merchant_fee_recipient",
    "get_merchant_max_per_use",
    "get_merchant_freeze_reason",
    "get_merchant_revenue_day",
    "get_merchant_revenue_day_page",
    "is_merchant_frozen",
    "get_fee",
    "get_active_count",
    "get_subscriber_count",
    "get_subscriber_at",
    "get_subscriber_page",
    "get_next_charge_batch",
    "get_charges_due_between",
    "get_merchant_revenue",
    "get_merchant_revenue_history",
    "get_merchant_revenue_summary",
    "get_subscription_health",
    "get_merchant_subscriber_count",
    "get_merchant_sub_count",
    "get_merchant_sub_counts",
    "get_merchant_subscribers",
    "get_daily_limit",
    "get_daily_spent",
    "get_daily_limit_status",
    "get_referral",
    "get_referrer",
    "get_referral_reward_balance",
    "get_migration_progress",
    "get_schema_version",
    "get_version",
    "get_metadata",
    "get_subscription_label",
    "get_charge_history",
    "get_charge_history_count",
    "get_protocol_stats",
    "get_operator",
    "contract_health_check",
    "get_charge_history_ttl",
    "get_charge_history_page",
    "get_global_volume_cap",
    "get_global_volume_window",
    "get_max_pause_seconds",
    "get_fee_bounds",
    "get_subscription_token",
    "get_subscriber_merchant",
    "get_active_subscriber_page",
    "get_plan",
    "get_subscription_plan",
    "get_subscription_terms_by_id",
    "get_subscription_metadata_by_id",
    "simulate_charge_by_id",
    "get_storage_footprint_by_id",
    "get_required_allowance_by_id",
    "get_grace_period_bounds",
    "get_merchant_grace_period",
    "get_effective_grace_period",
    "get_next_charge_batch_by_id",
    "get_subscription_health_by_id",
    "get_charge_history_detailed",
];

/// Extract the public contract entrypoints from every `#[contractimpl]` block.
fn contract_entrypoints() -> std::vec::Vec<&'static str> {
    let sources = [
        include_str!("../lib.rs"),
        include_str!("../admin_api.rs"),
        include_str!("../merchant_api.rs"),
        include_str!("../subscription_api.rs"),
        include_str!("../views.rs"),
        include_str!("../referral_api.rs"),
        include_str!("../migration_api.rs"),
    ];
    let mut names = std::vec::Vec::new();
    for source in sources {
        let Some(start) = source.find("#[contractimpl]") else {
            continue;
        };
        let mut rest = &source[start..];
        while let Some(idx) = rest.find("pub fn ") {
            let after = &rest[idx + "pub fn ".len()..];
            let end = after
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .expect("function name must end");
            names.push(&after[..end]);
            rest = &after[end..];
        }
    }
    names
}

#[test]
fn test_auth_matrix_matches_contract_spec() {
    let rows = matrix();
    let entrypoints = contract_entrypoints();
    let mut seen: std::vec::Vec<&str> = std::vec::Vec::new();

    for row in &rows {
        assert!(
            !seen.contains(&row.function),
            "duplicate auth matrix row for `{}`",
            row.function
        );
        seen.push(row.function);
    }
    for name in READ_ONLY {
        assert!(
            !seen.contains(name),
            "`{}` is listed as both state-changing and read-only",
            name
        );
        seen.push(name);
    }

    let missing: std::vec::Vec<&str> = entrypoints
        .iter()
        .copied()
        .filter(|name| !seen.contains(name))
        .collect();
    assert!(
        missing.is_empty(),
        "contract entrypoints missing from auth matrix or read-only list: {:?}",
        missing
    );

    let extra: std::vec::Vec<&str> = seen
        .iter()
        .copied()
        .filter(|name| !entrypoints.contains(name))
        .collect();
    assert!(
        extra.is_empty(),
        "auth matrix rows not found in contract spec: {:?}",
        extra
    );
}

#[test]
fn test_auth_matrix_wrong_and_right_signer() {
    let rows = matrix();

    for (index, row) in rows.iter().enumerate() {
        // Right signers: all expected signers authorised -> call succeeds.
        let w = prepared_world(row, index == 0);
        let expected = expected_addresses(&w, row.signer);
        let result = run_row(&w, row, &expected);
        assert_eq!(
            result,
            Outcome::Ok,
            "auth matrix row `{}`: right signers {:?} must succeed",
            row.function,
            row.signer
        );

        if row.signer == Signer::None {
            // Permissionless rows succeed with no auth and ignore an
            // unrelated signer's auth.
            let w = prepared_world(row, false);
            let result = run_row(&w, row, &[]);
            assert_eq!(
                result,
                Outcome::Ok,
                "auth matrix row `{}`: permissionless call must succeed with no auth",
                row.function
            );

            let w = prepared_world(row, false);
            let wrong = [&w.stranger];
            let result = run_row(&w, row, &wrong);
            assert_eq!(
                result,
                Outcome::Ok,
                "auth matrix row `{}`: permissionless call must ignore unrelated auth",
                row.function
            );
            continue;
        }

        // Multi-signer rows: all-wrong auth fails too.
        if expected.len() > 1 {
            let w = prepared_world(row, false);
            let wrong = [&w.stranger];
            let result = run_row(&w, row, &wrong);
            assert_eq!(
                result,
                Outcome::HostAbort,
                "auth matrix row `{}`: wrong signer must fail authorisation",
                row.function
            );
        }

        // Wrong signer for every required signer slot: stranger's auth is
        // present, one required signer is omitted. Every required signer must
        // be individually checked by the contract.
        for missing in 0..expected.len() {
            let w = prepared_world(row, false);
            let expected = expected_addresses(&w, row.signer);
            let mut signers: std::vec::Vec<&Address> = std::vec![&w.stranger];
            for (i, addr) in expected.iter().enumerate() {
                if i != missing {
                    signers.push(addr);
                }
            }
            let result = run_row(&w, row, &signers);
            assert_eq!(
                result,
                Outcome::HostAbort,
                "auth matrix row `{}`: missing required signer index {} (expected {:?}) must fail authorisation",
                row.function,
                missing,
                row.signer
            );
        }
    }
}

#[test]
fn test_operator_or_admin_actor_accepts_admin() {
    // The `*_as` entrypoints accept either the operator or the admin as actor.
    for row in matrix() {
        if row.signer != Signer::Actor {
            continue;
        }
        let w = prepared_world(&row, false);
        match row.function {
            "set_contract_paused_as" => {
                w.env.mock_auths(&[MockAuth {
                    address: &w.admin,
                    invoke: &MockAuthInvoke {
                        contract: &w.contract_id,
                        fn_name: row.function,
                        args: (w.admin.clone(), true).into_val(&w.env),
                        sub_invokes: &[],
                    },
                }]);
                let result = classify(
                    FlowPayClient::new(&w.env, &w.contract_id)
                        .try_set_contract_paused_as(&w.admin, &true),
                );
                assert_eq!(
                    result,
                    Outcome::Ok,
                    "{} as admin must succeed",
                    row.function
                );
            }
            "freeze_merchant_as" => {
                w.env.mock_auths(&[MockAuth {
                    address: &w.admin,
                    invoke: &MockAuthInvoke {
                        contract: &w.contract_id,
                        fn_name: row.function,
                        args: (w.admin.clone(), w.merchant.clone(), None::<String>)
                            .into_val(&w.env),
                        sub_invokes: &[],
                    },
                }]);
                let result = classify(
                    FlowPayClient::new(&w.env, &w.contract_id).try_freeze_merchant_as(
                        &w.admin,
                        &w.merchant,
                        &None,
                    ),
                );
                assert_eq!(
                    result,
                    Outcome::Ok,
                    "{} as admin must succeed",
                    row.function
                );
            }
            "set_paused_as_with_reason" => {
                let reason = Some(String::from_str(&w.env, "maintenance"));
                w.env.mock_auths(&[MockAuth {
                    address: &w.admin,
                    invoke: &MockAuthInvoke {
                        contract: &w.contract_id,
                        fn_name: row.function,
                        args: (w.admin.clone(), true, reason.clone()).into_val(&w.env),
                        sub_invokes: &[],
                    },
                }]);
                let result = classify(
                    FlowPayClient::new(&w.env, &w.contract_id)
                        .try_set_paused_as_with_reason(&w.admin, &true, &reason),
                );
                assert_eq!(
                    result,
                    Outcome::Ok,
                    "{} as admin must succeed",
                    row.function
                );
            }
            other => panic!("unexpected actor row `{other}`"),
        }
    }
}
