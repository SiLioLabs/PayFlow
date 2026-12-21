# Contract test layout

All standalone contract tests and benchmarks live in this directory. The test
module names in `lib.rs` remain unchanged so libtest names and snapshot paths
stay stable.

## Test harness

- `mod.rs` is the `test` module root. It includes the grouped unit-test files
  below so their test names remain `test::<name>`.
- `common.rs` contains shared environment, token, and setup helpers.
- `admin.rs` covers admin authorization and administration entrypoints.
- `batch.rs` covers batch charge, cancel, and related batch behavior.
- `charge.rs` covers scheduled charging and charge outcomes.
- `config.rs` covers contract configuration and merchant indexing.
- `daily_limit.rs` covers per-user daily spending limits.
- `fees.rs` covers protocol and merchant fee behavior.
- `health.rs` covers health, status, and storage-footprint views.
- `history.rs` covers subscription metadata and charge history.
- `indexes.rs` covers subscriber, merchant, and revenue indexes.
- `lifecycle.rs` covers subscribe, cancel, pause, and resume flows.
- `multi_subscription.rs` covers independent subscriptions per user.
- `reentrancy.rs` covers interaction and reentrancy protections.
- `subscribe.rs` covers subscription validation and setup behavior.
- `upgrade.rs` covers contract upgrade authorization and state.
- `whitelist.rs` covers merchant whitelist behavior.

## Separate test modules

- `scenario.rs` contains end-to-end subscription lifecycle scenarios.
- `test_keeper.rs` covers keeper-facing charge and due-window entrypoints.
- `test_migration.rs` covers schema migration and migration idempotency.
- `test_pause_matrix.rs` covers entrypoint behavior while paused.
- `test_subscription_limits.rs` covers fixed-term subscriptions and merchant
  subscriber listing.
- `bench.rs` contains Soroban instruction and memory benchmarks. It is enabled
  by the `bench` feature and remains a test-only module.
