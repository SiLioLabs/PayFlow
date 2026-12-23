#![cfg(test)]
#![allow(
    clippy::bool_assert_comparison,
    unused_variables,
    dead_code,
    clippy::inconsistent_digit_grouping
)]
// Test snapshots in `test_snapshots/test/` are GENERATED at test time: every
// `Env` dropped by a test below writes its ledger entries and events to
// `test_snapshots/test/<test-name>.<N>.json` (see `test_snapshots/README.md`).
// Regenerate with a full `cargo test` and commit the result together with the
// change that produced it; never hand-edit a snapshot, and delete the file when
// a test here is renamed or removed. `contract/scripts/snapshot-check.mjs` fails
// on orphaned, corrupt, gapped or stale snapshot files.

// Include feature files in this module to preserve libtest names and SDK snapshot paths.
include!("common.rs");
include!("admin.rs");
include!("batch.rs");
include!("charge.rs");
include!("config.rs");
include!("daily_limit.rs");
include!("fees.rs");
include!("health.rs");
include!("history.rs");
include!("indexes.rs");
include!("lifecycle.rs");
include!("subscribe.rs");
include!("upgrade.rs");
include!("whitelist.rs");
include!("multi_subscription.rs");
include!("reentrancy.rs");
include!("spec_dump.rs");
include!("merchant_revenue_aggregates.rs");

/// Proves that documented alias pairs return equal results. See `docs/API.md`
/// for the alias/deprecation policy and the removal version of each alias.
#[test]
fn alias_pairs_return_equal_results() {
    let env = Env::default();
    env.mock_all_auths();
    let client = setup_contract(&env);

    // get_whitelist_enabled / is_whitelist_enabled
    assert_eq!(
        client.get_whitelist_enabled(),
        client.is_whitelist_enabled()
    );

    // get_referral / get_referrer
    let subscriber = Address::generate(&env);
    assert_eq!(
        client.get_referral(&subscriber),
        client.get_referrer(&subscriber)
    );

    // get_metadata / get_subscription_label
    assert_eq!(
        client.get_metadata(&subscriber),
        client.get_subscription_label(&subscriber)
    );
}
