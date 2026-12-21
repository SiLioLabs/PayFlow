//! Issue #1602: which entrypoints work for a frozen merchant's existing
//! subscribers and merchant account.
//!
//! The matrix is documented in `docs/architecture/MERCHANT-FREEZE.md` and
//! cross-linked from the pause matrix in `docs/spec/LIFECYCLE-SPEC.md`. These
//! tests enforce it:
//!
//! - Blocked: new subscriptions (`subscribe`, `subscribe_with_metadata`,
//!   `subscribe_with_end_conditions`, `subscribe_additional`) return
//!   `MerchantFrozen` (22).
//! - Allowed: existing subscribers keep charging, paying per use, pausing,
//!   cancelling, and refunding; the merchant can still withdraw and configure
//!   its own settings. Freeze only stops new subscriptions.
//! - Every failure message names the matrix row's function.
#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String, Vec,
};

const AMOUNT: i128 = 1_0000000;
const INTERVAL: u64 = 3_600;
/// `ContractError::MerchantFrozen`.
const MERCHANT_FROZEN: u32 = ContractError::MerchantFrozen as u32;

struct Fixture {
    env: Env,
    contract_id: Address,
    token_addr: Address,
    user: Address,
    merchant: Address,
    newcomer: Address,
}

fn fund_and_approve(env: &Env, token_addr: &Address, contract_id: &Address, who: &Address) {
    StellarAssetClient::new(env, token_addr).mint(who, &10_000_0000000i128);
    TokenClient::new(env, token_addr).approve(
        who,
        contract_id,
        &10_000_0000000i128,
        &200_000u32,
    );
}

/// Initialised contract with one funded, live primary subscription and one
/// live additional subscription to `merchant`, one recorded charge, then the
/// merchant frozen. The primary's next charge is due at `2 * INTERVAL + 1`;
/// the additional record (ID 1) is already due at the fixture timestamp
/// (`INTERVAL + 1`).
fn frozen_fixture() -> Fixture {
    // Each row gets a clean environment. Only one row per test writes a
    // snapshot, so the matrix does not commit 40+ near-identical files.
    let mut env = Env::default();
    env.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    frozen_fixture_in(env)
}

fn frozen_fixture_with_snapshot() -> Fixture {
    frozen_fixture_in(Env::default())
}

fn frozen_fixture_in(env: Env) -> Fixture {
    env.mock_all_auths();

    let token_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin);
    let token_addr = token_id.address();
    let contract_id = env.register(FlowPay, ());
    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    let merchant = Address::generate(&env);
    let newcomer = Address::generate(&env);

    let client = FlowPayClient::new(&env, &contract_id);
    client.initialize(&token_addr, &admin);
    env.as_contract(&contract_id, || {
        whitelist::set_whitelist_enabled(&env, false);
    });

    fund_and_approve(&env, &token_addr, &contract_id, &user);
    fund_and_approve(&env, &token_addr, &contract_id, &newcomer);
    // Contract funds support `withdraw_merchant_revenue`; merchant funds
    // support `refund_last_charge` and `cancel_and_refund_prorated`.
    StellarAssetClient::new(&env, &token_addr).mint(&contract_id, &10_000_0000000i128);
    StellarAssetClient::new(&env, &token_addr).mint(&merchant, &10_000_0000000i128);

    client.subscribe(
        &user,
        &merchant,
        &AMOUNT,
        &INTERVAL,
        &token_addr,
        &None,
        &None,
    );
    client.subscribe_additional(
        &user,
        &merchant,
        &AMOUNT,
        &INTERVAL,
        &token_addr,
        &None,
    );

    // One successful charge before freezing: creates the last-charge record,
    // merchant revenue, and makes both subscriptions due for later rows.
    env.ledger().with_mut(|l| l.timestamp = INTERVAL + 1);
    client.charge(&user);

    client.freeze_merchant(&merchant, &None);
    assert!(
        client.is_merchant_frozen(&merchant),
        "fixture: merchant must be frozen"
    );

    Fixture {
        env,
        contract_id,
        token_addr,
        user,
        merchant,
        newcomer,
    }
}

#[derive(Clone, Copy, Debug)]
enum Expected {
    Allowed,
    Blocked(u32),
}

#[derive(Debug, PartialEq)]
enum Observed {
    ContractError(u32),
    HostError,
    UnexpectedValue,
}

type RowResult = Result<(), Observed>;

fn observed<T, E>(
    res: Result<
        Result<T, E>,
        Result<soroban_sdk::Error, soroban_sdk::InvokeError>,
    >,
) -> Result<T, Observed> {
    match res {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) => Err(Observed::HostError),
        Err(Ok(err)) => Err(Observed::ContractError(err.get_code())),
        Err(Err(_)) => Err(Observed::HostError),
    }
}

fn expect_ok<T, E>(
    res: Result<
        Result<T, E>,
        Result<soroban_sdk::Error, soroban_sdk::InvokeError>,
    >,
) -> RowResult {
    observed(res).map(|_| ())
}

fn due_timestamp(f: &Fixture) {
    f.env.ledger().with_mut(|l| l.timestamp = 2 * INTERVAL + 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Blocked rows: new subscriptions (MerchantFrozen, #22)
// ─────────────────────────────────────────────────────────────────────────────

fn run_subscribe(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_subscribe(
        &f.newcomer,
        &f.merchant,
        &AMOUNT,
        &INTERVAL,
        &f.token_addr,
        &None,
        &None,
    ))
}

fn run_subscribe_with_metadata(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_subscribe_with_metadata(
        &f.newcomer,
        &f.merchant,
        &AMOUNT,
        &INTERVAL,
        &f.token_addr,
        &None,
        &None,
        &String::from_str(&f.env, "premium"),
    ))
}

fn run_subscribe_with_end_conditions(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_subscribe_with_end_conditions(
        &f.newcomer,
        &f.merchant,
        &AMOUNT,
        &INTERVAL,
        &f.token_addr,
        &None,
        &None,
        &None,
        &None,
    ))
}

fn run_subscribe_additional(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_subscribe_additional(
        &f.newcomer,
        &f.merchant,
        &AMOUNT,
        &INTERVAL,
        &f.token_addr,
        &None,
    ))
}

// ─────────────────────────────────────────────────────────────────────────────
// Allowed rows: existing subscribers and the merchant keep operating
// ─────────────────────────────────────────────────────────────────────────────

fn run_charge(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_charge(&f.user))
}

fn run_charge_with_tip(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let keeper = Address::generate(&f.env);
    expect_ok(client.try_charge_with_tip(&f.user, &keeper))
}

fn run_charge_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_charge_subscription(&f.user, &1u64))
}

fn run_batch_charge(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let users = Vec::from_array(&f.env, [f.user.clone()]);
    let results = observed(client.try_batch_charge(&users))?;
    if results.get(0) == Some(ChargeResult::Charged) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_pay_per_use(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_pay_per_use(&f.user, &100_000i128))
}

fn run_pay_per_use_to(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_pay_per_use_to(&f.user, &100_000i128, &f.merchant))
}

fn run_pay_per_use_with_nonce(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_pay_per_use_with_nonce(&f.user, &100_000i128, &1u64))
}

fn run_pay_per_use_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_pay_per_use_subscription(&f.user, &1u64, &100_000i128))
}

fn run_cancel(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_cancel(&f.user))
}

fn run_cancel_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_cancel_subscription(&f.user, &1u64))
}

fn run_batch_cancel(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let users = Vec::from_array(&f.env, [f.user.clone()]);
    let results = observed(client.try_batch_cancel(&users))?;
    if results.get(0) == Some(CancelResult::MerchantFrozen) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_pause(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_pause(&f.user))
}

fn run_pause_until(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let expiry = f.env.ledger().timestamp() + 3_600;
    expect_ok(client.try_pause_until(&f.user, &expiry))
}

fn run_resume(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    observed(client.try_pause(&f.user))?;
    expect_ok(client.try_resume(&f.user))
}

fn run_batch_pause_subscriptions(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let users = Vec::from_array(&f.env, [f.user.clone()]);
    expect_ok(client.try_batch_pause_subscriptions(&users))
}

fn run_extend_trial(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_extend_trial(&f.user, &60u64))
}

fn run_skip_next_charge(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_skip_next_charge(&f.user))
}

fn run_refund_last_charge(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_refund_last_charge(&f.user, &f.merchant))
}

fn run_cancel_and_refund_prorated(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_cancel_and_refund_prorated(&f.user, &f.merchant))
}

fn run_set_subscription_amount(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_set_subscription_amount(&f.user, &2_000_000i128))
}

fn run_set_subscription_interval(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_set_subscription_interval(&f.user, &7_200u64))
}

fn run_transfer_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_transfer_subscription(&f.user, &f.newcomer))
}

fn run_set_metadata(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_set_metadata(&f.user, &String::from_str(&f.env, "frozen")))
}

fn run_withdraw_merchant_revenue(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_withdraw_merchant_revenue(&f.merchant))
}

fn run_set_merchant_fee_recipient(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let recipient = Address::generate(&f.env);
    expect_ok(client.try_set_merchant_fee_recipient(&f.merchant, &recipient))
}

fn run_set_merchant_max_per_use(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_set_merchant_max_per_use(&f.merchant, &500_000i128))
}

fn run_extend_subscription_ttl(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_extend_subscription_ttl(&f.user))
}

fn run_bump_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_bump_subscription(&f.user))
}

fn run_batch_extend_subscription_ttl(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let users = Vec::from_array(&f.env, [f.user.clone()]);
    expect_ok(client.try_batch_extend_subscription_ttl(&users))
}

fn run_freeze_merchant(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_freeze_merchant(&f.merchant, &None))
}

fn run_unfreeze_merchant(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    expect_ok(client.try_unfreeze_merchant(&f.merchant))
}

// ─────────────────────────────────────────────────────────────────────────────
// Read-only and preflight rows (never blocked by merchant freeze)
// ─────────────────────────────────────────────────────────────────────────────

fn run_simulate_charge(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    if client.simulate_charge(&f.user) == ChargeSimResult::WouldSucceed {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_batch_charge_estimate(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let users = Vec::from_array(&f.env, [f.user.clone()]);
    let results = client.get_batch_charge_estimate(&users);
    if results.get(0) == Some(ChargeResult::Charged) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_subscription_health(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let health = client.get_subscription_health(&f.user);
    if health.active && !health.is_paused && health.has_sufficient_allowance {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_merchant_statuses(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let merchants = Vec::from_array(&f.env, [f.merchant.clone()]);
    let statuses = client.get_merchant_statuses(&merchants);
    if statuses.get(0) == Some((f.merchant.clone(), false, true)) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_next_charge_batch(f: &Fixture) -> RowResult {
    due_timestamp(f);
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    let page = client.get_next_charge_batch(&0u64, &50u32, &None);
    if page.get(0) == Some(f.user.clone()) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_merchant_revenue(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    if client.get_merchant_revenue(&f.merchant) == AMOUNT {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_subscription(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    if client.get_subscription(&f.user).is_some() {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_get_subscription_by_id(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    if client.get_subscription_by_id(&f.user, &1u64).is_some() {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

fn run_is_merchant_frozen(f: &Fixture) -> RowResult {
    let client = FlowPayClient::new(&f.env, &f.contract_id);
    if client.is_merchant_frozen(&f.merchant) {
        Ok(())
    } else {
        Err(Observed::UnexpectedValue)
    }
}

struct Row {
    function: &'static str,
    expected: Expected,
    run: fn(&Fixture) -> RowResult,
}

const MATRIX: &[Row] = &[
    // New subscriptions are the only blocked paths.
    Row {
        function: "subscribe",
        expected: Expected::Blocked(MERCHANT_FROZEN),
        run: run_subscribe,
    },
    Row {
        function: "subscribe_with_metadata",
        expected: Expected::Blocked(MERCHANT_FROZEN),
        run: run_subscribe_with_metadata,
    },
    Row {
        function: "subscribe_with_end_conditions",
        expected: Expected::Blocked(MERCHANT_FROZEN),
        run: run_subscribe_with_end_conditions,
    },
    Row {
        function: "subscribe_additional",
        expected: Expected::Blocked(MERCHANT_FROZEN),
        run: run_subscribe_additional,
    },
    // Existing subscribers keep charging and paying per use.
    Row {
        function: "charge",
        expected: Expected::Allowed,
        run: run_charge,
    },
    Row {
        function: "charge_with_tip",
        expected: Expected::Allowed,
        run: run_charge_with_tip,
    },
    Row {
        function: "charge_subscription",
        expected: Expected::Allowed,
        run: run_charge_subscription,
    },
    Row {
        function: "batch_charge",
        expected: Expected::Allowed,
        run: run_batch_charge,
    },
    Row {
        function: "pay_per_use",
        expected: Expected::Allowed,
        run: run_pay_per_use,
    },
    Row {
        function: "pay_per_use_to",
        expected: Expected::Allowed,
        run: run_pay_per_use_to,
    },
    Row {
        function: "pay_per_use_with_nonce",
        expected: Expected::Allowed,
        run: run_pay_per_use_with_nonce,
    },
    Row {
        function: "pay_per_use_subscription",
        expected: Expected::Allowed,
        run: run_pay_per_use_subscription,
    },
    // Exit paths and subscription controls stay available.
    Row {
        function: "cancel",
        expected: Expected::Allowed,
        run: run_cancel,
    },
    Row {
        function: "cancel_subscription",
        expected: Expected::Allowed,
        run: run_cancel_subscription,
    },
    Row {
        function: "batch_cancel",
        expected: Expected::Allowed,
        run: run_batch_cancel,
    },
    Row {
        function: "pause",
        expected: Expected::Allowed,
        run: run_pause,
    },
    Row {
        function: "pause_until",
        expected: Expected::Allowed,
        run: run_pause_until,
    },
    Row {
        function: "resume",
        expected: Expected::Allowed,
        run: run_resume,
    },
    Row {
        function: "batch_pause_subscriptions",
        expected: Expected::Allowed,
        run: run_batch_pause_subscriptions,
    },
    Row {
        function: "extend_trial",
        expected: Expected::Allowed,
        run: run_extend_trial,
    },
    Row {
        function: "skip_next_charge",
        expected: Expected::Allowed,
        run: run_skip_next_charge,
    },
    Row {
        function: "refund_last_charge",
        expected: Expected::Allowed,
        run: run_refund_last_charge,
    },
    Row {
        function: "cancel_and_refund_prorated",
        expected: Expected::Allowed,
        run: run_cancel_and_refund_prorated,
    },
    Row {
        function: "set_subscription_amount",
        expected: Expected::Allowed,
        run: run_set_subscription_amount,
    },
    Row {
        function: "set_subscription_interval",
        expected: Expected::Allowed,
        run: run_set_subscription_interval,
    },
    Row {
        function: "transfer_subscription",
        expected: Expected::Allowed,
        run: run_transfer_subscription,
    },
    Row {
        function: "set_metadata",
        expected: Expected::Allowed,
        run: run_set_metadata,
    },
    // Merchant-facing operations keep working.
    Row {
        function: "withdraw_merchant_revenue",
        expected: Expected::Allowed,
        run: run_withdraw_merchant_revenue,
    },
    Row {
        function: "set_merchant_fee_recipient",
        expected: Expected::Allowed,
        run: run_set_merchant_fee_recipient,
    },
    Row {
        function: "set_merchant_max_per_use",
        expected: Expected::Allowed,
        run: run_set_merchant_max_per_use,
    },
    // Maintenance and freeze controls.
    Row {
        function: "extend_subscription_ttl",
        expected: Expected::Allowed,
        run: run_extend_subscription_ttl,
    },
    Row {
        function: "bump_subscription",
        expected: Expected::Allowed,
        run: run_bump_subscription,
    },
    Row {
        function: "batch_extend_subscription_ttl",
        expected: Expected::Allowed,
        run: run_batch_extend_subscription_ttl,
    },
    Row {
        function: "freeze_merchant",
        expected: Expected::Allowed,
        run: run_freeze_merchant,
    },
    Row {
        function: "unfreeze_merchant",
        expected: Expected::Allowed,
        run: run_unfreeze_merchant,
    },
    // Reads and dry runs.
    Row {
        function: "simulate_charge",
        expected: Expected::Allowed,
        run: run_simulate_charge,
    },
    Row {
        function: "get_batch_charge_estimate",
        expected: Expected::Allowed,
        run: run_get_batch_charge_estimate,
    },
    Row {
        function: "get_subscription_health",
        expected: Expected::Allowed,
        run: run_get_subscription_health,
    },
    Row {
        function: "get_merchant_statuses",
        expected: Expected::Allowed,
        run: run_get_merchant_statuses,
    },
    Row {
        function: "get_next_charge_batch",
        expected: Expected::Allowed,
        run: run_get_next_charge_batch,
    },
    Row {
        function: "get_merchant_revenue",
        expected: Expected::Allowed,
        run: run_get_merchant_revenue,
    },
    Row {
        function: "get_subscription",
        expected: Expected::Allowed,
        run: run_get_subscription,
    },
    Row {
        function: "get_subscription_by_id",
        expected: Expected::Allowed,
        run: run_get_subscription_by_id,
    },
    Row {
        function: "is_merchant_frozen",
        expected: Expected::Allowed,
        run: run_is_merchant_frozen,
    },
];

#[test]
fn test_frozen_merchant_behaviour_matrix() {
    for (index, row) in MATRIX.iter().enumerate() {
        let fixture = if index == 0 {
            frozen_fixture_with_snapshot()
        } else {
            frozen_fixture()
        };
        let actual = (row.run)(&fixture);
        let passed = match row.expected {
            Expected::Allowed => actual.is_ok(),
            Expected::Blocked(code) => actual == Err(Observed::ContractError(code)),
        };
        assert!(
            passed,
            "freeze matrix row `{}` failed: expected {:?}, got {:?}",
            row.function, row.expected, actual
        );
    }
}

#[test]
fn test_unfreeze_restores_subscribe() {
    let fixture = frozen_fixture_with_snapshot();
    let client = FlowPayClient::new(&fixture.env, &fixture.contract_id);

    client.unfreeze_merchant(&fixture.merchant);
    client.subscribe(
        &fixture.newcomer,
        &fixture.merchant,
        &AMOUNT,
        &INTERVAL,
        &fixture.token_addr,
        &None,
        &None,
    );

    assert!(client.get_subscription(&fixture.newcomer).is_some());
}
