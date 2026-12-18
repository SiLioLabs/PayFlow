# Changelog

All notable changes to FlowPay are documented here.

This project follows [Semantic Versioning](https://semver.org/). Contract
versions track the storage schema version — a bump means `migrate()` must be
called after deploying the new WASM.

**Upgrading?** See [docs/UPGRADING.md](docs/UPGRADING.md) for per-version
breaking changes, deprecated names, ABI changes, and required migration steps.

---

## Versioning Policy

| Bump | Meaning |
| --- | --- |
| **Major** | Breaking ABI change — existing clients must update before the new WASM goes live. |
| **Minor** | New functions or storage keys; existing integrations continue to work without changes. |
| **Patch** | Bug fixes and documentation updates; no ABI or schema change. |

A new **schema version** (tracked by `DataKey::SchemaVersion` and read via
`get_schema_version()`) is introduced whenever persistent or instance storage
layout changes. Always call `migrate()` after deploying a WASM that increments
the schema version.

---

## [Unreleased]

### Added
- `docs/UPGRADING.md` — per-version integrator upgrade guide.
- `docs/SUBSCRIBER-LIFECYCLE.md` — task-oriented subscriber journey guide.
- `docs/MERCHANT-INTEGRATION.md` — merchant onboarding and integration guide.
- `docs/KEEPER.md` — keeper deployment and operations guide.
- `scripts/` directory with keeper, indexer, report, ops, and deployment scripts.
- `docs/scripts/` per-tool documentation pages.
- `CODE_OF_CONDUCT.md` and `SUPPORT.md` community files.

---

## [2.0.0] — 2024-Q4

### Breaking changes
- Error codes ≥ 51 moved to a new `FlowPayAdminError` enum. See
  [docs/UPGRADING.md — Version 2](docs/UPGRADING.md#version-2--current-release).
- Long function doc comments removed from the contract spec (now in
  [docs/API.md](docs/API.md) only).
- Deprecated aliases (`sub()`, `chg()`, `ppu()`, `get_sub()`) now emit a
  deprecation event. Will be removed in v3.

### Added
- `subscribe_additional` — append a concurrent subscription without overwriting.
- `pay_per_use_with_nonce` — idempotent pay-per-use with caller-supplied nonce.
- `skip_next_charge` — advance `last_charged` by one interval to skip a cycle.
- `refund_last_charge` — merchant-initiated full refund of the last charge.
- `set_merchant_max_per_use` — per-transaction spending cap set by the merchant.
- `get_charges_due_between` — query subscribers due within a time window.
- `get_merchant_revenue_history` — daily revenue breakdown for the last N days.
- `get_referrer` — retrieve the referrer recorded at subscribe time.
- `migrate` / `get_schema_version` — storage schema versioning.
- `set_metadata` / `get_metadata` — attach a plan label to a subscription.
- `get_charge_history` — last 12 charge timestamps per subscriber.
- `extend_subscription_ttl` — extend persistent storage TTL for a subscriber.
- `get_trial_end` — read the trial period end timestamp.
- `set_grace_period` — admin-configurable charge window after interval elapses.
- `add_merchant` / `remove_merchant` / `set_whitelist_enabled` — whitelist management.
- `set_fee` — configure protocol fee collector and basis-point rate.
- `batch_charge` — charge multiple subscribers in a single transaction.
- `next_charge_at` — read-only next charge timestamp for a subscriber.
- `pause` / `resume` — temporarily halt and re-enable charges.
- Storage keys: `Referral`, `SubscriptionMeta`, `ChargeHistory`, `SchemaVersion`,
  `MerchantMaxPerUse`, `UsedNonce`, `MerchantRevenueDay`, `GracePeriod`,
  `MerchantWhitelist`, `WhitelistEnabled`, `FeeCollector`, `FeeBps`.

### Migration required
Run `./scripts/migrate.sh` after deploying the v2 WASM.

---

## [1.0.0] — 2024-Q2

Initial release on Testnet.

### Added
- `initialize(token)` — one-time contract setup.
- `subscribe(user, merchant, amount, interval, token, trial_period, referrer)`.
- `charge(user)` — permissionless recurring charge trigger.
- `pay_per_use(user, amount)` — instant microtransaction.
- `cancel(user)` — deactivate a subscription.
- `get_subscription(user)` — read-only view.
- `get_active_count()` — running total of active subscriptions.
- `get_merchant_revenue(merchant)` — cumulative revenue per merchant.
- `set_daily_limit` / `get_daily_limit` / `get_daily_spent` — daily spending cap.
- React + TypeScript frontend with Freighter wallet integration.
- Soroban test suite with 50+ unit tests.
