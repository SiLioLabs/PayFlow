---
verified_against: 0.1.0
---

# Contract API Reference

This document tracks the current public contract surface in [contract/src/lib.rs](../contract/src/lib.rs). For error codes, see [ERROR-CODES.md](./ERROR-CODES.md), which contains the CONTRACT-34 table. For events, see [EVENTS.md](./EVENTS.md). For the propose/commit and propose/accept pattern shared by `transfer_admin`/`accept_admin`, `propose_fee`/`commit_fee`, `propose_grace_period`/`commit_grace_period`, and `propose_upgrade`/`commit_upgrade`, see [architecture/TWO-STEP-AUTH.md](./architecture/TWO-STEP-AUTH.md). **For the batch-size and page-size limits enforced by the batch and pagination entrypoints, see [LIMITS.md](./LIMITS.md), which tabulates every cap from a single source of truth in [contract/src/caps.rs](../contract/src/caps.rs).**

**Documentation convention.** This file is the single source of truth for published long-form API documentation. `///` comments on `#[contractimpl]` functions stay short (they are compiled into the on-chain spec and consume WASM bytes); plain `//` comments in the source are local implementation notes, not published docs. Each function section below starts with `> Summary: ...`, which must match the first `///` paragraph in source. `node scripts/check-contract-api.mjs` fails when a documented entrypoint is missing from this file or that summary drifts. Entry points listed only in the [Supplemental entrypoints](#supplemental-entrypoints) inventory table have no prose section, so only their presence is checked.

---

## Table of Contents

- [Bounded API delta (Issue 110)](#bounded-api-delta-issue-110)
- [Data Types](#data-types)
  - [Subscription](#subscription)
  - [ChargeResult](#chargeresult)
  - [ChargeSimResult](#chargesimresult)
  - [PayPerUseSimResult](#payperusesimresult)
  - [ProtocolStats](#protocolstats)
  - [HealthReport](#healthreport)
  - [DataKey](#datakey)
- [Functions](#functions)
  - [initialize](#initialize)
  - [bump_instance_ttl](#bump_instance_ttl)
  - [subscribe](#subscribe)
  - [subscribe\_with\_metadata](#subscribe_with_metadata)
  - [charge](#charge)
  - [simulate\_charge](#simulate_charge)
  - [simulate\_pay\_per\_use](#simulate_pay_per_use)
  - [extend\_subscription\_ttl](#extend_subscription_ttl)
  - [pay\_per\_use](#pay_per_use)
  - [cancel](#cancel)
  - [refund_last_charge](#refund_last_charge)
  - [skip_next_charge](#skip_next_charge)
  - [get_storage_footprint](#get_storage_footprint)
  - [pause](#pause)
  - [pause\_until](#pause_until)
  - [resume](#resume)
  - [transfer\_admin](#transfer_admin)
  - [accept\_admin](#accept_admin)
  - [is\_contract\_paused](#is_contract_paused)
  - [pause\_contract](#pause_contract)
  - [unpause\_contract](#unpause_contract)
  - [get\_pause\_reason](#get_pause_reason)
  - [get\_admin](#get_admin)
  - [get\_token](#get_token)
  - [propose_upgrade](#propose_upgrade)
  - [cancel_pending_upgrade](#cancel_pending_upgrade)
  - [commit_upgrade](#commit_upgrade)
  - [get_pending_upgrade](#get_pending_upgrade)
  - [get\_subscription](#get_subscription)
  - [next\_charge\_at](#next_charge_at)
  - [is\_charge\_due](#is_charge_due)
  - [get\_trial\_end](#get_trial_end)
  - [propose\_grace\_period](#propose_grace_period)
  - [commit\_grace\_period](#commit_grace_period)
  - [get\_grace\_period](#get_grace_period)
  - [set\_grace\_period\_bounds](#set_grace_period_bounds)
  - [get\_grace\_period\_bounds](#get_grace_period_bounds)
  - [set\_merchant\_grace\_period](#set_merchant_grace_period)
  - [get\_merchant\_grace\_period](#get_merchant_grace_period)
  - [get\_effective\_grace\_period](#get_effective_grace_period)
  - [set\_subscription\_amount](#set_subscription_amount)
  - [set\_subscription\_interval](#set_subscription_interval)
  - [set\_min\_interval](#set_min_interval)
  - [get\_min\_interval](#get_min_interval)
  - [set\_min\_amount](#set_min_amount)
  - [get\_min\_amount](#get_min_amount)
  - [add\_merchant](#add_merchant)
  - [remove\_merchant](#remove_merchant)
  - [set\_whitelist\_enabled](#set_whitelist_enabled)
  - [is\_whitelist\_enabled](#is_whitelist_enabled)
  - [is\_merchant\_whitelisted](#is_merchant_whitelisted)
  - [freeze\_merchant](#freeze_merchant)
  - [unfreeze\_merchant](#unfreeze_merchant)
  - [bump\_merchant\_revenue\_day](#bump_merchant_revenue_day)
  - [prune\_merchant\_revenue\_days](#prune_merchant_revenue_days)
  - [get\_merchant\_revenue\_day](#get_merchant_revenue_day)
  - [is\_merchant\_frozen](#is_merchant_frozen)
  - [get\_fee](#get_fee)
  - [propose\_fee](#propose_fee)
  - [commit\_fee](#commit_fee)
  - [set\_fee\_bounds](#set_fee_bounds)
  - [get\_fee\_bounds](#get_fee_bounds)
  - [batch\_charge](#batch_charge)
  - [get\_batch\_charge\_estimate](#get_batch_charge_estimate)
  - [get\_active\_count](#get_active_count)
  - [get\_subscriber\_count](#get_subscriber_count)
  - [get\_subscriber\_at](#get_subscriber_at)
  - [get\_subscriber\_page](#get_subscriber_page)
  - [get\_active\_subscriber\_page](#get_active_subscriber_page)
  - [clear\_subscriber\_index\_entry](#clear_subscriber_index_entry)
  - [get\_merchant\_revenue](#get_merchant_revenue)
  - [withdraw\_merchant\_revenue](#withdraw_merchant_revenue)
  - [get\_merchant\_revenue\_history](#get_merchant_revenue_history)
  - [clear\_merchant\_revenue\_history](#clear_merchant_revenue_history)
  - [get\_merchant\_subscriber\_count](#get_merchant_subscriber_count)
  - [get\_merchant\_sub\_count](#get_merchant_sub_count)
  - [reset\_merchant\_revenue](#reset_merchant_revenue)
  - [set\_daily\_limit](#set_daily_limit)
  - [remove\_daily\_limit](#remove_daily_limit)
  - [get\_daily\_limit](#get_daily_limit)
  - [get\_daily\_spent](#get_daily_spent)
  - [get\_day\_start](#get_day_start)
  - [get\_daily\_limit\_status](#get_daily_limit_status)
  - [get\_referral](#get_referrer)
  - [get\_referrer](#get_referrer)
  - [migrate](#migrate)
  - [get\_schema\_version](#get_schema_version)
  - [set\_metadata](#set_metadata)
  - [get\_metadata](#get_metadata)
  - [get\_subscription\_label](#get_subscription_label)
  - [clear\_metadata](#clear_metadata)
  - [get\_charge\_history](#get_charge_history)
  - [get\_charge\_history\_detailed](#get_charge_history_detailed)
  - [get\_protocol\_stats](#get_protocol_stats)
  - [pause\_contract](#pause_contract)
  - [unpause\_contract](#unpause_contract)
  - [set\_initial\_admin](#set_initial_admin)
  - [contract\_health\_check](#contract_health_check)
  - [clear\_charge\_history](#clear_charge_history)
  - [prune\_charge\_history](#clear_charge_history)
  - [get\_charge\_history\_ttl](#get_charge_history_ttl)
  - [get\_charge\_history\_page](#get_charge_history_page)
  - [transfer\_subscription](#transfer_subscription)
  - [validate\_subscription](#validate_subscription)
  - [repair\_subscription](#repair_subscription)
  - [Supplemental entrypoints](#supplemental-entrypoints)
- [Units & Conversions](#units--conversions)
- [Events Reference](#events-reference)
- [Error Codes](#error-codes)

---

## Bounded API delta (Issue 110)

**NOTE:** This document now provides complete coverage of all 130 public contract entrypoints exposed by `#[contractimpl]`. The previous scoping note referenced below has been superseded by this comprehensive revision.

Previous partial coverage tracked these symbols from Issue 110:

- [x] `contract_health_check`
- [x] `HealthReport`
- [x] `simulate_charge`
- [x] `get_batch_charge_estimate`
- [x] `ChargeResult` (including `AllowanceInsufficient`; not `ChargeSimResult::InsufficientAllowance`)
- [x] `ChargeSimResult`
- [x] `set_fee_bounds`
- [x] `get_fee_bounds`
- [x] `pause_until`
- [x] pause-expiry getter — **not exposed** (internal `storage::get_pause_expiry` only; no public contract method)
- [x] `get_active_subscriber_page`

Related ops: [`EVENTS.md`](./EVENTS.md) (`paused`, `subscription_auto_resumed`, `charged`, `batch_charge_skips`), [`KEEPER.md`](./KEEPER.md) (`batch_charge`), [`MAINNET-DEPLOYMENT.md`](./MAINNET-DEPLOYMENT.md) (fee bounds / health gates).

## Data Types

### `Subscription`

```rust
pub struct Subscription {
  pub merchant: Address,
  pub amount: i128,
  pub interval: u64,
  pub last_charged: u64,
  pub active: bool,
  pub paused: bool,              // true if paused, false otherwise
  pub token: Address,            // SAC token used for this subscription
  pub referrer: Option<Address>, // optional referral address
  pub label: Symbol,             // user-assigned label for this subscription
  pub trial_duration: u64,       // optional trial duration in seconds
  pub created_at: u64,           // timestamp of subscription creation
}
```

### `ChargeResult`

Returned by live `batch_charge` and by `get_batch_charge_estimate`. Defined in `contract/src/batch.rs` (re-exported from `lib.rs`).

```rust
pub enum ChargeResult {
  Charged,                 // live: funds transferred; estimate: would charge (no transfer)
  Skipped,                 // interval has not elapsed
  NoSubscription,          // no subscription record
  Inactive,                // cancelled / inactive
  Paused,                  // still paused
  GracePeriodElapsed,      // past the grace window
  AllowanceInsufficient,   // SAC allowance < gross `sub.amount`; appended (discriminant 6)
  Charged,
  Skipped,
  NoSubscription,
  Inactive,
  Paused,
  GracePeriodElapsed,
  AllowanceInsufficient,
}
```

| Variant              | Meaning on `batch_charge` | Meaning on `get_batch_charge_estimate`                          |
| -------------------- | ------------------------- | --------------------------------------------------------------- |
| `Charged`            | Transfer succeeded        | Precheck passed (or auto-resume short-circuit; **no transfer**) |
| `Skipped`            | Interval not elapsed      | Same (via `precheck_charge`)                                    |
| `NoSubscription`     | No record                 | Same                                                            |
| `Inactive`           | Cancelled / inactive      | Same                                                            |
| `Paused`             | Still paused              | Same                                                            |
| `GracePeriodElapsed` | Past grace window         | Same                                                            |
New variants must be **appended** so off-chain parsers keep decoding 0–6. Do not confuse `AllowanceInsufficient` with [`ChargeSimResult::InsufficientAllowance`](#chargesimresult) or `ContractError::InsufficientAllowance` (8) — those are different symbols.

| Variant | Meaning on `batch_charge` | Meaning on `get_batch_charge_estimate` |
| --- | --- | --- |
| `Charged` | Transfer succeeded | Precheck + allowance passed (**no transfer**) |
| `Skipped` | Interval not elapsed | Same (via `precheck_charge`) |
| `NoSubscription` | No record | Same |
| `Inactive` | Cancelled / inactive | Same |
| `Paused` | Still paused | Same |
| `GracePeriodElapsed` | Past grace window | Same |
| `AllowanceInsufficient` | Gross allowance too low; rest of batch continues | Same check; **no transfer** |
| `AllowanceInsufficient` | Allowance below gross amount; no transfer | Same precheck path as live charge |

This type is **not** the dry-run enum. Single-user simulation uses [`ChargeSimResult`](#chargesimresult).

### `ChargeSimResult`

Returned only by `simulate_charge`. Defined in `contract/src/charge_exec.rs`.

```rust
pub enum ChargeSimResult {
  WouldSucceed,
  NotDue,
  Inactive,
  InsufficientAllowance,
  GracePeriodElapsed,
  ContractPaused,
  SubscriptionPaused,
}
```

| Variant                 | Meaning                                                             |
| ----------------------- | ------------------------------------------------------------------- |
| `WouldSucceed`          | Prechecks including SAC allowance would pass                        |
| `NotDue`                | Ledger time is before next charge                                   |
| `Inactive`              | Missing subscription **or** inactive (no separate `NoSubscription`) |
| `InsufficientAllowance` | `allowance(user, contract) < amount`                                |
| `GracePeriodElapsed`    | Past grace window                                                   |
| `ContractPaused`        | Protocol paused (`storage::is_contract_paused`)                     |
| `SubscriptionPaused`    | User pause, including unexpired `pause_until`                       |

`simulate_charge` never panics with a `ContractError` for these outcomes; they are return values.

### `PayPerUseSimResult`

Returned only by `simulate_pay_per_use` / `simulate_pay_per_use_to`. Defined in `contract/src/charge_exec.rs`.

```rust
pub enum PayPerUseSimResult {
  WouldSucceed,
  Inactive,
  InsufficientAllowance,
  ContractPaused,
  SubscriptionPaused,
  AmountMustBePositive,
  AmountExceedsMaximum,
  AmountBelowMinimum,
  DailyLimitExceeded,
  InvalidRecipient,
  MerchantNotWhitelisted,
}
```

| Variant | Meaning |
| --- | --- |
| `WouldSucceed` | Eligible: active, unpaused, within daily limit, allowance sufficient |
| `Inactive` | Missing subscription **or** inactive (no separate `NoSubscription`) |
| `InsufficientAllowance` | `allowance(user, contract) < amount` |
| `ContractPaused` | Protocol paused (`storage::is_contract_paused`) |
| `SubscriptionPaused` | Subscription is paused |
| `AmountMustBePositive` | `amount <= 0` |
| `AmountExceedsMaximum` | `amount > MAX_AMOUNT` (per-call cap) |
| `AmountBelowMinimum` | `amount < get_min_amount()` |
| `DailyLimitExceeded` | `daily_spent + amount > daily_limit` |
| `InvalidRecipient` | `pay_per_use_to` recipient is the contract's own address |
| `MerchantNotWhitelisted` | Whitelist enabled and `pay_per_use_to` recipient not whitelisted |

`simulate_pay_per_use` never panics with a `ContractError` for these outcomes; they are return values.

### `ProtocolStats`

```rust
pub struct ProtocolStats {
  pub active_count: u64,
  pub fee_bps: u32,
  pub fee_collector: Option<Address>,
  pub grace_period: u64,
  pub whitelist_enabled: bool,
  pub schema_version: u32,
  pub contract_paused: bool,
}
```

### `HealthReport`

Returned by [`contract_health_check`](#contract_health_check). There is no separate health-status enum: interpret `is_healthy` plus the component flags.

```rust
pub struct HealthReport {
  pub is_healthy: bool,
  pub contract_paused: bool,
  pub token_configured: bool,
  pub admin_configured: bool,
  pub instance_bump_age_ledgers: Option<u32>,
  pub active_subscription_count: u64,
  pub schema_version: u32,
  pub fee_collector_set: bool,
  pub global_volume_utilization_pct: u32,
  pub pending_merchant_rev_count: u32,
}
```

| Field                           | Type   | Meaning                                                                                                                                                                                 |
| ------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `is_healthy`                    | `bool` | `!contract_paused && token_configured && admin_configured`. Does **not** include instance TTL.                                                                                          |
| `contract_paused`               | `bool` | Protocol pause flag                                                                                                                                                                     |
| `token_configured`              | `bool` | Instance token is set                                                                                                                                                                   |
| `admin_configured`              | `bool` | Admin is set                                                                                                                                                                            |
| `instance_bump_age_ledgers` | `Option<u32>` | Elapsed ledgers since the last committed TTL maintenance request. Void until recorded. The host can satisfy a maintenance request without extending expiration. |
| `active_subscription_count`     | `u64`  | Active subscription counter                                                                                                                                                             |
| `schema_version`                | `u32`  | Migration schema version                                                                                                                                                                |
| `fee_collector_set`             | `bool` | Protocol fee collector is set                                                                                                                                                           |
| `global_volume_utilization_pct` | `u32`  | `(accumulated * 100) / cap`, clamped to ≤ 100; `0` if cap is 0. Cap is `GlobalVolumeCapOverride` or `GLOBAL_MAX_VOLUME_PER_HOUR`.                                                       |
| `pending_merchant_rev_count`    | `u32`  | Merchants in `MerchantIndex` with accumulated revenue (`MerchantRevenue`) `> 0`. This is a **tracking metric**, not a custodial balance — revenue settles directly into merchant wallets on every charge via SAC `transfer_from`. See [`MERCHANT-INTEGRATION.md` § 5](./MERCHANT-INTEGRATION.md#5-non-custodial-settlement--revenue-tracking). |

**How to interpret:** treat `is_healthy == false` as “do not send production traffic” until pause, token, or admin flags are understood. `instance_bump_age_ledgers`, `fee_collector_set`, and volume utilization are informational and do **not** enter the `is_healthy` formula. `global_volume_utilization_pct` uses `effective_global_volume_cap` (override when set, compile-time constant otherwise) — the same value charge enforcement uses (see [`LIMITS.md` — Global Hourly Volume Cap](./LIMITS.md#global-hourly-volume-cap)).

### `DataKey`

```rust
pub enum DataKey {
  Subscription(Address),
  Token,
  Admin,
  GracePeriod,
  MerchantWhitelist(Address),
  WhitelistEnabled,
  MerchantFrozen(Address),
  FeeCollector,
  FeeBps,
  PendingFee,
  PendingAdmin,
  ActiveCount,
  MerchantRevenue(Address),
  MerchantRevenueDay(Address, u64),
  DailyLimit(Address),
  DailySpent(Address),
  Referral(Address),
  SchemaVersion,
  SubscriptionMeta(Address),
  ChargeHistory(Address),
  ChargeHistoryV2(Address),
  MerchantProfile(Address),
  GlobalVolumeWindow,
  ContractPaused,
  MinInterval,
  MerchantRevenueHistory(Address),
  MerchantRevenueAggregate(Address),
  SubscriberIndex(u64),
  SubscriberIndexSize,
  MerchantSubCount(Address),
  PendingGracePeriod,
  MerchantGracePeriod(Address),
  MinMerchantGracePeriod,
  MaxMerchantGracePeriod,
}
```

### `SubscriptionHealth`

Returned by [`get_subscription_health`](#get_subscription_health). Provides composite health checks in one call for frontend UIs.

```rust
pub struct SubscriptionHealth {
  pub active: bool,
  pub charge_due: bool,
  pub within_grace: bool,
  pub has_sufficient_allowance: bool,
  pub is_paused: bool,
  pub trial_active: bool,
  pub daily_limit_set: bool,
}
```

| Field                       | Type   | Meaning                                                                |
| --------------------------- | ------ | ---------------------------------------------------------------------- |
| `active`                    | `bool` | Subscription is active (not cancelled)                                 |
| `charge_due`                | `bool` | Current time ≥ next charge time (eligible for charging now)            |
| `within_grace`              | `bool` | If overdue, still within grace period window                           |
| `has_sufficient_allowance`  | `bool` | Token allowance covers subscription amount                             |
| `is_paused`                 | `bool` | Subscription is paused (user or admin pause)                           |
| `trial_active`              | `bool` | Currently in trial period (first charge not yet due)                   |
| `daily_limit_set`           | `bool` | User has configured a daily spending limit                             |

Returns default/zero values when no subscription exists (all fields `false`). See [`SUBSCRIBER-LIFECYCLE.md`](./SUBSCRIBER-LIFECYCLE.md) and [`docs/frontend/COMPONENTS.md`](./frontend/COMPONENTS.md) for UI integration patterns.

### `DailyLimitStatus`

Returned by [`get_daily_limit_status`](#get_daily_limit_status). Provides consistent snapshot of daily spending window from one storage read.

```rust
pub struct DailyLimitStatus {
  pub limit: Option<i128>,
  pub spent: i128,
  pub day_start: Option<u64>,
  pub remaining: Option<i128>,
}
```

| Field        | Type            | Meaning                                                                 |
| ------------ | --------------- | ----------------------------------------------------------------------- |
| `limit`      | `Option<i128>`  | Configured daily limit in stroops, or `None` if no limit set            |
| `spent`      | `i128`          | Amount spent in current 24h window (0 if no spending yet)               |
| `day_start`  | `Option<u64>`   | Unix timestamp of current window start, or `None` if no spending yet    |
| `remaining`  | `Option<i128>`  | `limit - spent` (clamped ≥ 0), or `None` if no limit set                |

See [`DAILY-LIMITS.md`](./DAILY-LIMITS.md) for spending-limit mechanics and TTL behavior.

### `ContractConfig`

Returned by [`get_contract_config`](#get_contract_config). Snapshot of contract-wide configuration settings.

```rust
pub struct ContractConfig {
  pub fee_bps: u32,
  pub fee_collector: Option<Address>,
  pub grace_period: u64,
  pub min_interval: u64,
  pub min_amount: i128,
  pub max_batch_size: u32,
  pub global_volume_cap: i128,
  pub whitelist_enabled: bool,
  pub paused: bool,
  pub schema_version: u32,
  pub version: String,
}
```

| Field                | Type              | Meaning                                                           |
| -------------------- | ----------------- | ----------------------------------------------------------------- |
| `fee_bps`            | `u32`             | Protocol fee in basis points (0-10000); 100 bps = 1%              |
| `fee_collector`      | `Option<Address>` | Address receiving protocol fees, or `None` if fee not configured  |
| `grace_period`       | `u64`             | Seconds after due time before subscription lapses                 |
| `min_interval`       | `u64`             | Minimum allowed subscription interval (seconds)                   |
| `min_amount`         | `i128`            | Minimum recurring and pay-per-use amount (token base units; default 1) |
| `max_batch_size`     | `u32`             | Configured batch charge cap (default 50, ceiling 200)             |
| `global_volume_cap`  | `i128`            | Effective hourly volume cap (override or default 50T stroops)     |
| `whitelist_enabled`  | `bool`            | Whether merchant whitelist enforcement is active                  |
| `paused`             | `bool`            | Contract-wide pause flag (admin circuit breaker)                  |
| `schema_version`     | `u32`             | Migration schema version                                          |
| `version`            | `String`          | Release semver of the running WASM (same as `get_version`)        |

Useful for frontend config caching and keeper initialization.

### `CancelResult`

Returned by [`batch_cancel`](#batch_cancel). Encodes the outcome for each address in the batch.

```rust
pub enum CancelResult {
  Cancelled,
  NoSubscription,
  AlreadyCancelled,
  PausedCancelled,
  MerchantFrozen,
}
```

| Variant            | Meaning                                                              |
| ------------------ | -------------------------------------------------------------------- |
| `Cancelled`        | Subscription was active and cancelled successfully                   |
| `NoSubscription`   | No subscription found for this address                               |
| `AlreadyCancelled` | Subscription already inactive (previously cancelled)                 |
| `PausedCancelled`  | Subscription was paused; cancel succeeded but state was unusual      |
| `MerchantFrozen`   | Subscription's merchant was frozen; cancel succeeded but unusual state |

Wire encoding: discriminant `u32` (0=Cancelled, 1=NoSubscription, 2=AlreadyCancelled, 3=PausedCancelled, 4=MerchantFrozen). **Append-only invariant:** new variants must be appended to preserve off-chain parser compatibility. See [`docs/CANCEL-RESULTS.md`](./CANCEL-RESULTS.md).

---

## Functions

### `initialize`

> Summary: One-time deploy entrypoint: persists the default SAC token and the contract admin. Admin must authorize this invoke.

```
initialize(env: Env, token: Address, admin: Address)
```

| Name    | Type      | Description                               |
| ------- | --------- | ----------------------------------------- |
| `token` | `Address` | SAC token used for subscription payments. |
| `admin` | `Address` | Initial contract admin.                   |

Auth: none.

Returns: `()`.

Errors: `ContractError::AlreadyInitialized`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source deployer --network testnet -- initialize --token <TOKEN_ADDRESS> --admin <ADMIN_ADDRESS>
```

### `bump_instance_ttl`

> Summary: Permissionlessly refreshes the shared instance storage TTL.

```
bump_instance_ttl(env: Env)
```

Permissionlessly refreshes the shared instance storage TTL. Keeper liveness probes may call it during read- or simulation-heavy periods. It does not inspect pause state, transfer funds, or mutate protocol state.

Auth: none.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- bump_instance_ttl
```

### `subscribe`

> Summary: Creates or replaces a recurring subscription for `user`.

```
subscribe(env: Env, user: Address, merchant: Address, amount: i128, interval: u64, token: Address, trial_period: Option<u64>, referrer: Option<Address>)
```

| Name           | Type              | Description                                |
| -------------- | ----------------- | ------------------------------------------ |
| `user`         | `Address`         | Subscriber and transaction signer.         |
| `merchant`     | `Address`         | Merchant receiving funds.                  |
| `amount`       | `i128`            | Recurring amount in stroops.               |
| `interval`     | `u64`             | Billing interval in seconds.               |
| `token`        | `Address`         | Token contract used for this subscription. |
| `trial_period` | `Option<u64>`     | Optional delay before the first charge.    |
| `referrer`     | `Option<Address>` | Optional referrer address.                 |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::IntervalMustBePositive`, `ContractError::MerchantNotWhitelisted`, `ContractError::ContractPausedError`, `ContractError::InvalidTokenAddress`, `ContractError::IntervalTooShort`, `ContractError::InsufficientAllowance`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS> --amount 50000000 --interval 2592000 --token <TOKEN_ADDRESS>
```

### `subscribe_with_metadata`

```
subscribe_with_metadata(env: Env, user: Address, merchant: Address, amount: i128, interval: u64, token: Address, trial_period: Option<u64>, referrer: Option<Address>, label: String)
```

| Name           | Type              | Description                                |
| -------------- | ----------------- | ------------------------------------------ |
| `user`         | `Address`         | Subscriber and transaction signer.         |
| `merchant`     | `Address`         | Merchant receiving funds.                  |
| `amount`       | `i128`            | Recurring amount in stroops.               |
| `interval`     | `u64`             | Billing interval in seconds.               |
| `token`        | `Address`         | Token contract used for this subscription. |
| `trial_period` | `Option<u64>`     | Optional delay before the first charge.    |
| `referrer`     | `Option<Address>` | Optional referrer address.                 |
| `label`        | `String`          | Subscription label, max 64 bytes.          |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: same as `subscribe()`, plus `ContractError::MetadataLabelTooLong`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe_with_metadata --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS> --amount 50000000 --interval 2592000 --token <TOKEN_ADDRESS> --label pro
```

### `subscribe_with_end_conditions`

> Summary: Creates a fixed-term subscription with optional `max_cycles` and/or `end_at` end conditions (issue #1400).

Same as [`subscribe`](#subscribe), plus optional end conditions for a fixed-term subscription (issue #1400).

```
subscribe_with_end_conditions(env: Env, user: Address, merchant: Address, amount: i128, interval: u64,
    token: Address, trial_period: Option<u64>, referrer: Option<Address>,
    max_cycles: Option<u32>, end_at: Option<u64>)
```

| Name         | Type          | Description |
| ------------ | ------------- | ----------- |
| `max_cycles` | `Option<u32>` | Number of scheduled charges to collect. The charge that reaches it deactivates the subscription. `None` = no limit. |
| `end_at`     | `Option<u64>` | Unix timestamp. Charges after it are rejected; a charge at or after it deactivates the subscription. `None` = no end date. |

All other parameters match `subscribe`.

**Auth:** `user.require_auth()`.

**Behavior:**

- The conditions are stored as `SubscriptionTerms` under their own key, not on `Subscription`, so records written by earlier versions decode unchanged. Read them with [`get_subscription_terms`](#get_subscription_terms).
- Every subscribe replaces the terms. A plain `subscribe` clears them, so the subscription is open-ended again.
- On completion the subscription goes `active = false`, the active/merchant counters and subscriber indexes are updated exactly as on `cancel`, and `sub_completed(user) -> total_charges` is emitted.
- Once an end condition is reached, `charge`/`charge_with_tip` fail with `SubscriptionInactive` (5); `batch_charge`, `get_batch_charge_estimate` and `simulate_charge` report `Inactive`.
- `get_subscription_health(user).remaining_cycles` reports `max_cycles - charges_made` (or `None` without a cycle limit).

**Errors:** everything `subscribe` returns, plus `InvalidEndCondition` (61) when `max_cycles == Some(0)` or `end_at <= now`.

### `create_plan`

Publishes a merchant-defined subscription plan (issue #1600). See [PLAN-SUBSCRIPTIONS.md](architecture/PLAN-SUBSCRIPTIONS.md).

```
create_plan(env: Env, merchant: Address, plan_id: u64, amount: i128, interval: u64, token: Address) -> SubscriptionPlan
```

`SubscriptionPlan` has `merchant`, `plan_id`, `amount`, `interval`, `token`, `version` (1 at creation), `deprecated`, `created_at`, and `updated_at`.

**Auth:** `merchant.require_auth()`.

**Errors:** `PlanAlreadyExists` (63) if `(merchant, plan_id)` exists; otherwise the same term checks as `subscribe` (`AmountMustBePositive`, `AmountExceedsMaximum`, `IntervalMustBePositive`, `IntervalTooShort`, `IntervalExceedsMaximum`, `InvalidTokenAddress`, `MerchantNotWhitelisted`, `MerchantFrozen`, `ContractPaused`, `InvalidRecipient`). Emits `plan_created`.

### `update_plan`

```
update_plan(env: Env, merchant: Address, plan_id: u64, amount: i128, interval: u64, token: Address) -> SubscriptionPlan
```

Replaces the plan's terms and increments `version`. Existing subscribers keep the terms and version they subscribed under. Deprecated plans cannot be updated.

**Auth:** `merchant.require_auth()`. **Errors:** `PlanNotFound` (62), `PlanDeprecated` (64), and the same term checks as `create_plan`. Emits `plan_updated`.

### `deprecate_plan`

```
deprecate_plan(env: Env, merchant: Address, plan_id: u64)
```

Blocks new subscribers and further updates. Existing subscriptions stay active and chargeable. Terminal and idempotent; emits `plan_deprecated` only on the first call.

**Auth:** `merchant.require_auth()`. **Errors:** `PlanNotFound` (62).

### `subscribe_to_plan`

```
subscribe_to_plan(env: Env, user: Address, merchant: Address, plan_id: u64)
```

Subscribes `user` using the plan's current `amount`, `interval`, and `token` from storage. The subscriber cannot pass different terms. Validations and side effects match `subscribe`, and the contract stores a `PlanBinding { merchant, plan_id, version }` readable with `get_subscription_plan`. Later plan updates do not change this subscription.

**Auth:** `user.require_auth()`. **Errors:** `PlanNotFound` (62), `PlanDeprecated` (64), plus the `subscribe` validation and allowance errors. Emits `subscribed` and `plan_subscribed`.

### `get_plan`

```
get_plan(env: Env, merchant: Address, plan_id: u64) -> Option<SubscriptionPlan>
```

Read-only lookup. No auth.

### `get_subscription_plan`

```
get_subscription_plan(env: Env, user: Address) -> Option<PlanBinding>
```

Returns the plan version bound to `user`'s primary subscription, or `None` for a subscription created by `subscribe` or a user with no plan binding. No auth.
### `subscribe_with_params`

> Summary: This is the canonical subscription entrypoint. The legacy `subscribe`, `subscribe_with_metadata`, and `subscribe_with_end_conditions` methods remain available as wrappers.

The canonical subscription entrypoint accepts a `SubscribeParams` contract
type, combining the base subscription fields with optional trial, referral,
fixed-term, and metadata settings. Existing `subscribe`,
`subscribe_with_metadata`, and `subscribe_with_end_conditions` entrypoints
remain available and delegate through this path.

```text
subscribe_with_params(env: Env, user: Address, params: SubscribeParams)
```

| `SubscribeParams` field | Type | Description |
| ----------------------- | ---- | ----------- |
| `merchant` | `Address` | Merchant receiving recurring and pay-per-use transfers. |
| `amount` | `i128` | Amount transferred per billing period, in stroops. |
| `interval` | `u64` | Billing cadence in seconds. |
| `token` | `Address` | Stellar Asset Contract used for this subscription. |
| `trial_period` | `Option<u64>` | Optional delay before the first charge. |
| `referrer` | `Option<Address>` | Optional referrer stored for the subscriber. |
| `max_cycles` | `Option<u32>` | Optional maximum number of scheduled charges. |
| `end_at` | `Option<u64>` | Optional hard end timestamp in Unix seconds. |
| `label` | `Option<String>` | Optional metadata label, limited to 64 bytes. |

Auth: `user.require_auth()`. Errors and side effects match the corresponding
legacy entrypoints; an invalid end condition or metadata label returns the
same contract error as its legacy counterpart.

### `get_subscription_terms`

> Summary: Returns the fixed-term end conditions (`max_cycles`, `end_at`) and the number of charges collected under them, or `None` for an open-ended subscription.

```
get_subscription_terms(env: Env, user: Address) -> Option<SubscriptionTerms>
```

Returns `{ max_cycles, end_at, charges_made }` for a fixed-term subscription, or `None` for an open-ended one. No auth.

### `charge`

> Summary: Charges the next due recurring payment for `user`.

```
charge(env: Env, user: Address)
```

| Name   | Type      | Description           |
| ------ | --------- | --------------------- |
| `user` | `Address` | Subscriber to charge. |

Auth: none. This is permissionless for keeper use.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`, `ContractError::SubscriptionPaused`, `ContractError::IntervalNotElapsed`, `ContractError::GracePeriodElapsed`, `ContractError::NotInitialized`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- charge --user <USER_ADDRESS>
```

### `charge_with_tip`

> Summary: Same as `charge`, but pays `keeper` a tip out of the protocol fee.

```
charge_with_tip(env: Env, user: Address, keeper: Address)
```

Same as `charge`, but pays `keeper` a tip out of the protocol fee: `fee * keeper_tip_bps / 10000`,
taken from the subscriber's allowance. The fee collector receives the rest of the fee.
The merchant's net and the gross charge are unchanged. The tip is zero when
`keeper_tip_bps` is 0 or no protocol fee applies.

Auth: `keeper.require_auth()`. The subscriber's auth is not needed, as with `charge`.

Returns: `()`.

Side effects: everything `charge` does, plus a [`keeper_tip`](./EVENTS.md#keeper_tip) event when a tip is paid.

Errors: the same as `charge`. A missing keeper signature fails the invocation.

Operator guidance: [`KEEPER.md`](./KEEPER.md#keeper-tip-charge_with_tip).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- charge_with_tip --user <USER_ADDRESS> --keeper <KEEPER_ADDRESS>
```

### `set_keeper_tip_bps` / `get_keeper_tip_bps`

> Summary: Admin-only: sets the keeper tip as basis points of the protocol fee.

```
set_keeper_tip_bps(env: Env, bps: u32)
get_keeper_tip_bps(env: Env) -> u32
```

`set_keeper_tip_bps` is admin-only. It sets the keeper tip in basis points of the protocol
fee. The maximum is 5000 bps (half the fee), and the default is 0 (off). Values above the
maximum fail with `InvalidKeeperTipBps` (53), and a rejected value is not stored. It emits
[`keeper_tip_bps_set`](./EVENTS.md#keeper_tip_bps_set).

`get_keeper_tip_bps` is read-only.

### `simulate_charge`

> Summary: Dry-run simulation of a charge call. Returns ChargeSimResult variant indicating whether charge would succeed or the reason it would fail.

Dry-run of a single `charge()` for `user`. **No storage writes** and **no token transfer**. Outcomes are [`ChargeSimResult`](#chargesimresult) variants, not panics.

```
simulate_charge(env: Env, user: Address) -> ChargeSimResult
```

| Name   | Type      | Description             |
| ------ | --------- | ----------------------- |
| `user` | `Address` | Subscriber to simulate. |

**Auth:** none.

**Returns:** `ChargeSimResult`.

**Success behavior:** evaluates contract pause, subscription presence, `pause_until` expiry (in memory only — does not persist auto-resume), due time, grace window, then SAC `allowance(user, contract)` vs `amount`. Returns `WouldSucceed` if all pass.

**Error conditions:** none as `ContractError` panics. Failure reasons are enum variants (`ContractPaused`, `Inactive`, `SubscriptionPaused`, `NotDue`, `GracePeriodElapsed`, `InsufficientAllowance`).

**Distinguish from live charge and batch estimate:**

|                | `charge` / `batch_charge`    | `simulate_charge`               | `get_batch_charge_estimate`        |
| -------------- | ---------------------------- | ------------------------------- | ---------------------------------- |
| Transfers      | Yes                          | No                              | No                                 |
| Storage writes | Yes on success / auto-resume | No (auto-resume is memory-only) | **Yes** if `try_auto_resume` fires |
| Contract pause | Enforced (panic / skip)      | `ContractPaused`                | **Ignored**                        |
| Allowance      | Required for success         | Checked                         | **Not checked**                    |
| Return         | void / `ChargeResult`        | `ChargeSimResult`               | `Vec<ChargeResult>`                |
| Contract pause | `charge` and `batch_charge` panic `ContractPaused` (18) | `ContractPaused` | **Ignored** |
| Allowance | `charge` panics `InsufficientAllowance` (8); `batch_charge` returns `AllowanceInsufficient` | `InsufficientAllowance` | `ChargeResult::AllowanceInsufficient` |
| Return | void / `Vec<ChargeResult>` | `ChargeSimResult` | `Vec<ChargeResult>` |

Keeper ops still use live `batch_charge`; see [`KEEPER.md`](./KEEPER.md). Events for a real charge are in [`EVENTS.md`](./EVENTS.md).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- simulate_charge --user <USER_ADDRESS>
```

### `simulate_pay_per_use`

> Summary: Dry-run simulation of a `pay_per_use` call. Returns a PayPerUseSimResult variant indicating whether the pay-per-use would succeed or the reason it would fail (contract paused, amount limits, invalid/inactive/paused subscription, daily limit exceeded, or insufficient allowance). Performs no state writes.

Dry-run of a single `pay_per_use()` for `user` and `amount`. **No storage writes** and **no token transfer**. Outcomes are [`PayPerUseSimResult`](#payperusesimresult) variants, not panics.

```
simulate_pay_per_use(env: Env, user: Address, amount: i128) -> PayPerUseSimResult
```

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | Subscriber to simulate. |
| `amount` | `i128` | One-time amount to simulate. |

**Auth:** none.

**Returns:** `PayPerUseSimResult`.

**Success behavior:** evaluates contract pause, `amount` bounds, subscription presence, paused/inactive state, the daily spending limit (`get_daily_limit` / `get_daily_spent`), then SAC `allowance(user, contract)` vs `amount`. Returns `WouldSucceed` if all pass. Never writes spend tracking or other storage.

### `simulate_pay_per_use_to`

> Summary: Dry-run simulation of a `pay_per_use_to` call. Mirrors `simulate_pay_per_use` but also validates the `recipient` (contract-address self-reference and merchant whitelist). Performs no state writes.

Dry-run of a single `pay_per_use_to()` for `user`, `amount`, and an explicit `recipient`. Same checks as `simulate_pay_per_use`, plus recipient validation (`InvalidRecipient` if `recipient` is the contract's own address; `MerchantNotWhitelisted` if the whitelist is enabled and `recipient` is not whitelisted). **No storage writes.**

```
simulate_pay_per_use_to(env: Env, user: Address, amount: i128, recipient: Address) -> PayPerUseSimResult
```

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | Subscriber to simulate. |
| `amount` | `i128` | One-time amount to simulate. |
| `recipient` | `Address` | Recipient that would receive the net payment. |

**Auth:** none.

**Returns:** `PayPerUseSimResult`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- simulate_pay_per_use --user <USER_ADDRESS> --amount 1000000
```

### `extend_subscription_ttl`

```
extend_subscription_ttl(env: Env, user: Address)
```

| Name   | Type      | Description                               |
| ------ | --------- | ----------------------------------------- |
| `user` | `Address` | Subscriber whose TTL should be refreshed. |

Auth: none.

Returns: `()`.

Errors: none beyond storage access.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- extend_subscription_ttl --user <USER_ADDRESS>
```

### `pay_per_use`

> Summary: Executes an immediate pay-per-use charge for an active subscription.

```
pay_per_use(env: Env, user: Address, amount: i128)
```

| Name     | Type      | Description                         |
| -------- | --------- | ----------------------------------- |
| `user`   | `Address` | Subscriber and signer.              |
| `amount` | `i128`    | One-time payment amount in stroops. |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::AmountExceedsMaximum`, `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`, `ContractError::SubscriptionPaused`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use --user <USER_ADDRESS> --amount 1000000
```

### `pay_per_use_to`

> Summary: Executes an immediate pay-per-use charge for an active subscription, routing payment to `recipient` instead of the subscription's merchant.

Immediate pay-per-use charge that routes payment to an explicit `recipient` instead of the subscription's merchant. Shares the user's daily spending limit and allowance budget with `pay_per_use`.

```
pay_per_use_to(env: Env, user: Address, amount: i128, recipient: Address)
```

| Name        | Type      | Description                                                      |
| ----------- | --------- | ---------------------------------------------------------------- |
| `user`      | `Address` | Subscriber and transaction signer.                               |
| `amount`    | `i128`    | One-time payment amount in stroops.                              |
| `recipient` | `Address` | Address receiving the net payment (after protocol fee if configured). |

**Auth:** `user.require_auth()`.

**Returns:** `()`.

**Errors:**

| Condition                                                           | Code | Symbol                   |
| ------------------------------------------------------------------- | ---- | ------------------------ |
| `amount <= 0`                                                       | 2    | `AmountMustBePositive`   |
| `amount > MAX_AMOUNT`                                               | 15   | `AmountExceedsMaximum`   |
| No subscription for `user`                                          | 4    | `NoSubscriptionFound`    |
| Subscription is cancelled                                           | 5    | `SubscriptionInactive`   |
| Subscription is paused                                              | 17   | `SubscriptionPaused`     |
| Contract paused                                                     | 18   | `ContractPaused`         |
| Allowance insufficient                                              | 8    | `InsufficientAllowance`  |
| Daily limit exceeded                                                | 25   | `DailyLimitExceeded`     |
| `recipient` is the contract's own address                           | 32   | `InvalidRecipient`       |
| Whitelist enabled and `recipient` not whitelisted                   | 10   | `MerchantNotWhitelisted` |

**Side Effects:**

- Transfers `amount` from `user` to `recipient` (after protocol fee split if configured).
- Updates `recipient`'s merchant revenue tracking (not the subscription's merchant).
- Increments user's daily spend counter.
- Emits `pay_per_use` event with `recipient` in place of `sub.merchant`.

**Use cases:**  
Multi-merchant marketplaces, tipping, service routing. See [MERCHANT-INTEGRATION.md § 4](./MERCHANT-INTEGRATION.md#4-handling-events), [INTEGRATION-GUIDE.md § pay_per_use_to](./INTEGRATION-GUIDE.md), and [MULTI-TOKEN.md](./MULTI-TOKEN.md).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use_to --user <USER_ADDRESS> --amount 1000000 --recipient <RECIPIENT_ADDRESS>
```

### `cancel`

> Summary: Cancels `user`'s active subscription.

```
cancel(env: Env, user: Address)
```

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- cancel --user <USER_ADDRESS>
```

### `refund_last_charge`

> Summary: Merchant-initiated refund of the subscriber's most recent scheduled charge, **without** cancelling the subscription.

Merchant-initiated refund of the subscriber's most recent **scheduled** charge. Unlike `cancel_and_refund_prorated`, this does **not** cancel the subscription: the subscriber keeps the plan and the next cycle charges normally.

```
refund_last_charge(env: Env, user: Address, merchant: Address)
```

| Name       | Type      | Description                                            |
| ---------- | --------- | ------------------------------------------------------ |
| `user`     | `Address` | Subscriber receiving the refund.                       |
| `merchant` | `Address` | Subscription's merchant; must sign and fund the refund. |

**Auth:** `merchant.require_auth()`. Only the subscription's own merchant may refund (`RefundMerchantMismatch`, #38).

**Returns:** `()`.

**Behavior:** transfers the recorded gross charge (`LastChargeRecord.amount`) from the merchant to the subscriber, reverses the merchant revenue by the booked net, reverses `TotalProtocolFees` by the booked fee (`fee + net == amount`), clears the `LastCharge` record, and emits `refunded`. Because the record is cleared, a second refund fails with `NoLastChargeToRefund` (#50); a later `charge` or `batch_charge` records a new snapshot.

**Errors:** `NoSubscriptionFound` (#4), `RefundMerchantMismatch` (#38), `InsufficientMerchantBalance` (#40), `NoLastChargeToRefund` (#50).

**CLI example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- refund_last_charge --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS>
```

### `skip_next_charge`

> Summary: Skips exactly one upcoming billing cycle for `user` without pausing or cancelling the subscription.

Skips exactly one upcoming billing cycle without pausing or cancelling. Advances `last_charged` by one `interval`, so `next_charge_at` moves one full interval later.

```
skip_next_charge(env: Env, user: Address)
```

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

**Auth:** `user.require_auth()`.

**Returns:** `()`.

**Abuse limit:** at most one skip per billing interval. The previous skip timestamp is stored in `LastSkipAt(user)`; a second call before `last_skip + interval` fails with `SkipCooldownActive` (#54).

**Errors:** `NoSubscriptionFound` (#4), `SubscriptionInactive` (#5), `SubscriptionPaused` (#17), `SkipCooldownActive` (#54), `ArithmeticOverflow` (#36).

**Side effects:** overwrites `last_charged`, stores `LastSkipAt(user)`, refreshes the subscription TTL, and emits `charge_skipped`.

**CLI example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- skip_next_charge --user <USER_ADDRESS>
```

### `get_storage_footprint`

> Summary: Returns the per-subscriber storage footprint for rent estimation.

Returns every per-subscriber storage key the contract can create, with presence flags and (test builds only) remaining TTLs, for rent estimation.

```
get_storage_footprint(env: Env, user: Address) -> StorageFootprint
```

Each entry is `{ key: Symbol, present: bool, ttl_ledgers: u32 }`. Keys reported: `subscription`, `referral`, `metadata`, `charge_history`, `index_slot`, `pause_expiry`, `last_charge`, `last_skip`, `daily_limit`, `daily_spent`, `day_start`. The full key/TTL mapping lives in [architecture/STORAGE-AND-TTL.md](./architecture/STORAGE-AND-TTL.md).

**Auth:** none. `ttl_ledgers` is `0` in production (Soroban does not expose `get_ttl()` on-chain); `0` must not be interpreted as expired. Tests report real TTLs.

### `pause`

> Summary: Pauses `user`'s subscription without cancelling it.

```
pause(env: Env, user: Address)
```

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`.

When the admin has set a pause cap ([`set_max_pause_seconds`](#set_max_pause_seconds--get_max_pause_seconds)), `pause` stores an expiry of `now + max_pause_seconds`, and the subscription auto-resumes on the first charge at or after it. With no cap (the default) the pause is indefinite.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pause --user <USER_ADDRESS>
```

### `pause_until`

> Summary: Pauses `user`'s subscription until a specific expiry timestamp.

Bounded user pause. The subscription auto-resumes on a later `charge` or `batch_charge` when ledger time `>= expiry`. Like indefinite [`pause`](#pause), this sets `paused = true` and leaves `active = true` — pausing never deactivates a subscription (issue #1009; `active = false` is reserved for cancellation). The call also TTL-extends both the `Subscription` and `PauseExpiry` entries so they archive together.

```
pause_until(env: Env, user: Address, expiry: u64)
```

| Name     | Type      | Description                                                                   |
| -------- | --------- | ----------------------------------------------------------------------------- |
| `user`   | `Address` | Subscriber and signer.                                                        |
| `expiry` | `u64`     | Unix ledger timestamp; must be **strictly greater than** current ledger time. |

**Auth:** `user.require_auth()`.

**Returns:** `()`.

**Success behavior:** writes the subscription, stores pause expiry internally, emits `paused` (`("paused", user)`). See [`EVENTS.md`](./EVENTS.md).

**Errors:**

| Condition       | Code | Symbol                  |
| --------------- | ---- | ----------------------- |
| `expiry <= now` | 27   | `InvalidPauseExpiry`    |
| `expiry - now > max_pause_seconds` (cap set) | 60 | `PauseExceedsMaxDuration` |
| No subscription | 4    | `NoSubscriptionFound`   |
| `!sub.active`   | 16   | `SubscriptionNotActive` |

**Pause-expiry read API:** there is **no** public `get_pause_expiry`, `get_pause`, or `paused_until` contract method. Expiry is stored via internal `storage::set_pause_expiry` / `storage::get_pause_expiry` only.

For the full pause state model, auto-resume semantics, TTL considerations, and keeper/indexer guidance see [architecture/PAUSE-LIFECYCLE.md](./architecture/PAUSE-LIFECYCLE.md).

### `set_max_pause_seconds` / `get_max_pause_seconds`

> Summary: Admin-only: sets the maximum permitted pause duration in seconds.

```
set_max_pause_seconds(env: Env, max_seconds: u64)
get_max_pause_seconds(env: Env) -> u64
```

Admin-configurable cap on pause length (issue #1401). `0` (the default) means no cap. With a cap set, `pause` expires after `max_seconds` and `pause_until` rejects an expiry more than `max_seconds` away with `PauseExceedsMaxDuration` (60). Existing pauses are not shortened. The value is also reported as `get_contract_config().max_pause_seconds`.

**Auth:** `set_max_pause_seconds` requires the admin. The getter needs no auth.

**Events:** `max_pause_set -> (old, new)`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pause_until --user <USER_ADDRESS> --expiry <UNIX_TIMESTAMP>
```

### `resume`

> Summary: Resumes `user`'s paused subscription.

```
resume(env: Env, user: Address)
```

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- resume --user <USER_ADDRESS>
```

### `transfer_admin`

> Summary: Proposes a new admin (step 1 of two-step transfer). The proposed address must call `accept_admin()` to complete the transfer.

```
transfer_admin(env: Env, new_admin: Address)
```

| Name        | Type      | Description             |
| ----------- | --------- | ----------------------- |
| `new_admin` | `Address` | Proposed admin address. |

Auth: current admin only.

Returns: `()`.

Errors: none beyond auth.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- transfer_admin --new_admin <NEW_ADMIN_ADDRESS>
```

### `accept_admin`

> Summary: Accepts a pending admin transfer (step 2 of two-step transfer). Emits `admin_transferred` and replaces the active admin.

```
accept_admin(env: Env)
```

Auth: proposed admin only.

Returns: `()`.

Errors: `expect("no pending admin")` if no proposal exists.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <NEW_ADMIN_KEY> --network testnet -- accept_admin
```

### `is_contract_paused`

> Summary: Returns whether the contract is currently paused.

```
is_contract_paused(env: Env) -> bool
```

Auth: none.

Returns: `bool`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_contract_paused
```

### `get_admin`

> Summary: Returns the current admin address, or `None` if no admin has been set.

```
get_admin(env: Env) -> Option<Address>
```

Auth: none.

Returns: `Option<Address>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_admin
```

### `get_token`

> Summary: Returns the default token address set during `initialize()`, or `None` if not initialized.

```
get_token(env: Env) -> Option<Address>
```

Auth: none.

Returns: `Option<Address>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_token
```

### `propose_upgrade`

```
propose_upgrade(env: Env, new_wasm_hash: BytesN<32>)
```

Queues a WASM hash for the two-step upgrade flow. Auth: admin. The pending
proposal is stored temporarily and refreshed to a 17,280-ledger TTL.

### `cancel_pending_upgrade`

```
cancel_pending_upgrade(env: Env)
```

Clears the pending upgrade proposal. Auth: admin.

### `commit_upgrade`

```
commit_upgrade(env: Env)
```

Commits the pending WASM hash and clears the proposal. Auth: admin. Panics
with `NoPendingProposal` when the proposal was cancelled or expired.

### `get_pending_upgrade`

> Summary: Returns the pending WASM hash queued for the two-step upgrade flow, or `None` if no upgrade has been proposed.

```
get_pending_upgrade(env: Env) -> Option<BytesN<32>>
```

Returns the pending upgrade hash, or `None` when no proposal exists. Auth: none.

### `get_subscription`

```
get_subscription(env: Env, user: Address) -> Option<Subscription>
```

| Name   | Type      | Description                    |
| ------ | --------- | ------------------------------ |
| `user` | `Address` | Subscriber address to look up. |

Auth: none.

Returns: `Option<Subscription>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription --user <USER_ADDRESS>
```

### `next_charge_at`

> Summary: Returns the Unix timestamp of the next scheduled charge for a user.

Read-only view. Returns the Unix timestamp of the next scheduled charge for a user.

```
next_charge_at(env: Env, user: Address) -> Option<u64>
```

**Parameters**

| Name   | Type      | Description                      |
| ------ | --------- | -------------------------------- |
| `user` | `Address` | The subscriber address to query. |

**Auth:** None.

**Returns:** `Option<u64>` — `Some(last_charged + interval)` if the subscription is active and not paused. Returns `None` when:

- No subscription exists for `user`
- The subscription is inactive (cancelled, `active == false`)
- The subscription is paused (`paused == true`)

The returned timestamp does not change between charges; it reflects the scheduled billing time regardless of whether the charge has been triggered yet.

**Storage read:** `DataKey::Subscription(user)` in persistent storage.

**See also:** [`is_charge_due`](#is_charge_due) to test whether the charge window is open right now; [`get_subscription`](#get_subscription) to inspect the full record.

**CLI example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- next_charge_at \
  --user <USER_ADDRESS>
```

---

### `is_charge_due`

> Summary: Returns `true` when `user` has a charge due right now.

Read-only predicate. Returns `true` when a subscriber has a charge due at the current ledger timestamp — that is, when calling `charge(user)` right now would succeed rather than panic.

```
is_charge_due(env: Env, user: Address) -> bool
```

**Parameters**

| Name   | Type      | Description                     |
| ------ | --------- | ------------------------------- |
| `user` | `Address` | The subscriber address to test. |

**Auth:** None.

**Returns:** `bool` — `true` when all of the following conditions hold simultaneously:

- A subscription exists for `user`
- The subscription is active (`active == true`) and not paused (`paused == false`)
- `now >= next_charge_at` — the billing interval has elapsed
- `now <= next_charge_at + grace_period` — the charge is still within the grace window (this condition is skipped when `grace_period == 0`)

Returns `false` for any absent subscription, inactive or paused subscription, interval not yet elapsed, or expired grace window.

**Storage read:** `DataKey::Subscription(user)` in persistent storage; `DataKey::GracePeriod` in instance storage.

**Usage for keepers:** Poll `is_charge_due` for each subscriber before deciding whether to submit a `charge()` transaction, saving gas on calls that would revert.

**See also:** [`next_charge_at`](#next_charge_at) for the exact scheduled timestamp; [`get_grace_period`](#get_grace_period) for the contract-wide grace window; [`charge`](#charge) for the write operation.

**CLI example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- is_charge_due \
  --user <USER_ADDRESS>
```

---

### `get_trial_end`

> Summary: Returns the trial end timestamp if the user is in a trial period.

Read-only view. Returns the Unix timestamp when a subscriber's trial period ends, or `None` if the subscriber is not currently in a trial or has no subscription.

```
get_trial_end(env: Env, user: Address) -> Option<u64>
```

**Parameters**

| Name   | Type      | Description                      |
| ------ | --------- | -------------------------------- |
| `user` | `Address` | The subscriber address to query. |

**Auth:** None.

**Returns:** `Option<u64>` — Unix timestamp (seconds) of trial expiry when `last_charged > now`, otherwise `None`.

**How trials work:** When `subscribe()` is called with a `trial_period` of `N` seconds, the contract sets `last_charged = now + N` instead of `now`. This pushes the first eligible charge forward by the trial duration. `get_trial_end` returns `Some(last_charged)` while that timestamp is still in the future, indicating the subscriber is actively in a trial. Once the trial expires — that is, once `last_charged <= now` — this function returns `None` because the first charge window has opened. No separate storage key is used; the trial end is encoded directly in `last_charged`.

Returns `None` if no subscription exists for `user`.

**Storage read:** `DataKey::Subscription(user)` in persistent storage (reads `last_charged` field).

**Bounded extensions:** `extend_trial(user, additional_seconds)` adds at most `MAX_TRIAL_EXTENSION` (90 days) per call, and the resulting trial end may not exceed `now + MAX_TOTAL_TRIAL` (365 days). Extensions beyond either bound fail with `TrialExtensionExceedsMaximum` (#48), preventing an effectively unlimited free subscription.

**See also:** [`subscribe`](#subscribe) for the `trial_period` parameter; [`next_charge_at`](#next_charge_at) which returns `Some(last_charged + interval)` once the trial ends.

**CLI example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_trial_end \
  --user <USER_ADDRESS>
```

---

### `propose_grace_period`

> Summary: Proposes a new contract-wide grace period for charges. Only the contract admin can call this.

```
propose_grace_period(env: Env, seconds: u64)
```

| Name      | Type  | Description                       |
| --------- | ----- | --------------------------------- |
| `seconds` | `u64` | Proposed grace period in seconds. |

Auth: admin only.

Returns: `()`.

Errors: `ContractError::NoPendingProposal` is not used here; `seconds` is validated in the helper.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- propose_grace_period --seconds 86400
```

### `commit_grace_period`

> Summary: Commits a pending contract-wide grace period proposal. Only the contract admin can call this.

```
commit_grace_period(env: Env)
```

Auth: admin only.

Returns: `()`.

Errors: `ContractError::NoPendingProposal`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- commit_grace_period
```

### `get_grace_period`

> Summary: Returns the current grace period in seconds. Returns 0 if not set.

Read-only view. Returns the current contract-wide grace period in seconds.

```
get_grace_period(env: Env) -> u64
```

**Auth:** None.

**Returns:** `u64` — grace period in seconds. Returns `0` when no grace period has been configured, which means charges must arrive exactly at or after `next_charge_at` with no tolerance window.

**What the grace period means:** After a billing interval elapses, keepers have a window of `grace_period` seconds in which to submit `charge()`. Concretely, `charge()` accepts a call only while `now` falls within `[next_charge_at, next_charge_at + grace_period]`. Calls that arrive after this window panic with `"grace period elapsed"`. In `batch_charge`, users whose grace window has closed are returned as `ChargeResult::GracePeriodElapsed` without aborting the batch. This getter returns the **contract-wide fallback**; a merchant can set a per-merchant override with [`set_merchant_grace_period`](#set_merchant_grace_period), and charge paths apply [`get_effective_grace_period`](#get_effective_grace_period).

**Storage read:** `DataKey::GracePeriod` in instance storage. Defaults to `0` when the key is absent.

**See also:** [`propose_grace_period`](#propose_grace_period) and [`commit_grace_period`](#commit_grace_period) to change this value (admin, two-step); [`get_effective_grace_period`](#get_effective_grace_period) for the value applied to a specific merchant's subscriptions; [`is_charge_due`](#is_charge_due) which incorporates the grace window into its result.

**CLI example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_grace_period
```

### `set_grace_period_bounds`

> Summary: Admin-only: sets the allowed `[min_seconds, max_seconds]` range for per-merchant grace period overrides.

Admin-only: sets the allowed inclusive range for per-merchant grace period overrides. Stored on instance as `DataKey::MinMerchantGracePeriod` / `DataKey::MaxMerchantGracePeriod`.

```
set_grace_period_bounds(env: Env, min_seconds: u64, max_seconds: u64)
```

| Name          | Type  | Description                                            |
| ------------- | ----- | ------------------------------------------------------ |
| `min_seconds` | `u64` | Inclusive minimum grace period a merchant may set.    |
| `max_seconds` | `u64` | Inclusive maximum; must be `<= u64::MAX / 2`.          |

**Auth:** admin only.

**Returns:** `()`.

**Errors:** `ContractErrorExt::InvalidGracePeriodBounds` (64) if `min_seconds > max_seconds` or `max_seconds > u64::MAX / 2`. Defaults are `(0, u64::MAX / 2)`. Existing merchant overrides are not modified when bounds change; merchants must update or clear them to fall inside the new range. Emits `grace_period_bounds_set`.

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_grace_period_bounds --min_seconds 0 --max_seconds 86400
```

### `get_grace_period_bounds`

> Summary: Returns the configured `(min_seconds, max_seconds)` merchant grace period bounds, defaulting to `(0, u64::MAX / 2)`.

Read-only view. Returns the configured `(min_seconds, max_seconds)` bounds, defaulting to `(0, u64::MAX / 2)`.

```
get_grace_period_bounds(env: Env) -> (u64, u64)
```

**Auth:** none.

**Storage read:** `DataKey::MinMerchantGracePeriod` and `DataKey::MaxMerchantGracePeriod` in instance storage.

### `set_merchant_grace_period`

> Summary: Merchant-authenticated: sets or clears a per-merchant grace period override. `Some(seconds)` must be within the configured bounds; `None` clears the override so charges fall back to the contract-wide value.

Merchant-authenticated: sets or clears a per-merchant grace period override. `Some(seconds)` must be within the admin-configured bounds; `None` removes the override so charges fall back to the contract-wide grace period.

```
set_merchant_grace_period(env: Env, merchant: Address, seconds: Option<u64>)
```

| Name       | Type             | Description                                                        |
| ---------- | ---------------- | ------------------------------------------------------------------ |
| `merchant` | `Address`        | Merchant whose subscriptions use the override. Must authorize.     |
| `seconds`  | `Option<u64>`    | Override in seconds, or `None` to clear and inherit the global value. |

**Auth:** `merchant.require_auth()`.

**Returns:** `()`.

**Errors:** `ContractError::ContractPaused` (18) while the contract is paused; `ContractErrorExt::MerchantGracePeriodOutOfBounds` (65) when `Some(seconds)` is outside [`get_grace_period_bounds`](#get_grace_period_bounds). Emits `merchant_grace_period_set` with the merchant and the new `Option<u64>` value. Stored in persistent storage under `DataKey::MerchantGracePeriod(merchant)`.

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- set_merchant_grace_period --merchant <MERCHANT_ADDRESS> --seconds 3600
```

### `get_merchant_grace_period`

> Summary: Returns the merchant's stored grace period override, or `None` when the merchant inherits the contract-wide grace period.

Read-only view. Returns the merchant's stored override, or `None` when the merchant inherits the contract-wide grace period.

```
get_merchant_grace_period(env: Env, merchant: Address) -> Option<u64>
```

**Auth:** none.

### `get_effective_grace_period`

> Summary: Returns the grace period applied to charges for `merchant`: its override when set, otherwise the contract-wide `get_grace_period()` value.

Read-only view. Returns the grace period applied to charges for `merchant`: its override when set, otherwise the contract-wide `get_grace_period()` value. Single charges, batch charges, dry-run estimates/simulations, `is_charge_due`, health checks, keeper batch selection, and resume lapse checks all use this value per subscription merchant.

```
get_effective_grace_period(env: Env, merchant: Address) -> u64
```

**Auth:** none.

**See also:** [`get_grace_period`](#get_grace_period), [`get_merchant_grace_period`](#get_merchant_grace_period), [`set_merchant_grace_period`](#set_merchant_grace_period).

---

### `set_subscription_amount`

> Summary: Updates the recurring charge amount for `user`'s subscription.

```
set_subscription_amount(env: Env, user: Address, new_amount: i128)
```

Auth: admin only.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`, `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::AmountExceedsMaximum`, `ContractError::ContractPausedError`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_subscription_amount --user <USER_ADDRESS> --new_amount 50000000
```

### `set_subscription_interval`

> Summary: Updates the billing interval for `user`'s subscription.

```
set_subscription_interval(env: Env, user: Address, new_interval: u64)
```

Auth: admin only.

Returns: `()`.

Errors: `ContractError::NoSubscriptionFound`, `ContractError::IntervalTooShort`, `ContractError::ContractPausedError`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_subscription_interval --user <USER_ADDRESS> --new_interval 604800
```

### `set_min_interval`

> Summary: Sets the minimum allowed subscription interval in seconds. Only the contract admin can call this.

```
set_min_interval(env: Env, seconds: u64)
```

Auth: admin only.

Returns: `()`.

Errors: aborts with the typed `ContractError::IntervalMustBePositive` (code `3`) if `seconds == 0`, and with `ContractError::NotInitialized` (code `7`) if no admin has been stored yet. `seconds` is validated before the admin guard, so an unconfigured contract still reports the invalid input.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_min_interval --seconds 3600
```

### `get_min_interval`

> Summary: Returns the minimum allowed subscription interval in seconds. Defaults to 3600 (1 hour) when unset.

Read-only view. Returns the minimum allowed subscription interval in seconds.

```
get_min_interval(env: Env) -> u64
```

**Auth:** None.

**Returns:** `u64` — minimum interval in seconds. **Default: `3600` (1 hour)** when `set_min_interval` has never been called.

**What this controls:** When `subscribe()` or `set_subscription_interval()` is called, the requested `interval` is validated against this floor. Any attempt to create or update a subscription with `interval < get_min_interval()` will panic with `ContractError::IntervalTooShort`. The floor prevents subscriptions from being charged too frequently (e.g. every second), protecting both users and the network from spam.

**Storage read:** `DataKey::MinInterval` in instance storage. Falls back to the compile-time constant `DEFAULT_MIN_INTERVAL = 3600` when the key is absent.

**See also:** [`set_min_interval`](#set_min_interval) to change this value (admin only); [`subscribe`](#subscribe) and [`set_subscription_interval`](#set_subscription_interval) which enforce it.

**CLI example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_min_interval
```

### `set_min_amount`

> Summary: Sets the minimum recurring and pay-per-use amount, in token base units. The floor must be positive and no greater than the pay-per-use maximum.

Admin-only. Sets the contract-wide minimum recurring and pay-per-use amount in
token base units. The configured value must be positive and no greater than
`MAX_AMOUNT`, the pay-per-use ceiling. This one floor applies uniformly across
tokens; token-specific decimals and minimums are not inferred.

```
set_min_amount(env: Env, amount: i128)
```

New or admin-updated recurring amounts and every pay-per-use amount below the
floor fail with `AmountBelowMinimum` (#62). Existing subscriptions remain
chargeable at their stored amount when the floor is raised; update or replace
those subscriptions if they should comply with the new floor.

### `get_min_amount`

> Summary: Returns the configured minimum payment amount, in token base units. Defaults to 1 when unset.

Read-only view. Returns the current minimum amount in token base units.
Defaults to `1` when unset.

```
get_min_amount(env: Env) -> i128
```

**Auth:** None.

---

### `add_merchant`

> Summary: Adds a merchant to the whitelist.

```
add_merchant(env: Env, merchant: Address)
```

Auth: admin only.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- add_merchant --merchant <MERCHANT_ADDRESS>
```

_See also: [Merchant Integration Cookbook — Getting Started](./MERCHANT-INTEGRATION.md#1-getting-started) for whitelist request flow._

### `remove_merchant`

> Summary: Removes a merchant from the whitelist.

```
remove_merchant(env: Env, merchant: Address)
```

Auth: admin only.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- remove_merchant --merchant <MERCHANT_ADDRESS>
```

### `set_whitelist_enabled`

> Summary: Enables or disables the merchant whitelist.

```
set_whitelist_enabled(env: Env, enabled: bool)
```

Auth: admin only.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_whitelist_enabled --enabled true
```

### `get_whitelist_enabled`

> Summary: Returns whether the merchant whitelist is currently enabled. Defaults to true.

```
get_whitelist_enabled(env: Env) -> bool
```

Auth: none.

Returns: `bool` (`true` by default if not set).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_whitelist_enabled
```

### `is_whitelist_enabled`

> Summary: Returns whether the merchant whitelist is currently enabled.

```
is_whitelist_enabled(env: Env) -> bool
```

Auth: none.

Returns: `bool` (`true` by default if not set).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_whitelist_enabled
```

### `is_merchant_whitelisted`

> Summary: Returns whether a merchant is whitelisted.

```
is_merchant_whitelisted(env: Env, merchant: Address) -> bool
```

Auth: none.

Returns: `bool`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_merchant_whitelisted --merchant <MERCHANT_ADDRESS>
```

### `get_top_merchants_by_subs`

> Summary: Returns top N merchants ranked by subscriber count in descending order. `limit` is capped at 20; panics with `ContractError::BatchTooLarge` if exceeded.

```
get_top_merchants_by_subs(env: Env, limit: u32) -> Vec<(Address, u32)>
```

Auth: none.

Returns: `Vec<(Address, u32)>` (top N merchants ranked by active subscriber count in descending order).

Panics: `ContractError::BatchTooLarge` if `limit > 20`. The 20 is `caps::TOP_MERCHANTS_PAGE_SIZE`; see [LIMITS.md](./LIMITS.md#pagination).

The query scans at most 100 merchant-index entries per call. If the index is
larger, the returned top-N list is ranked only within the first 100 indexed
merchants. Use `get_merchant_page(offset, limit)` to read the full index in
bounded pages and `get_merchant_sub_counts(merchants)` to retrieve counts for
each page when computing a global ranking off-chain.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_top_merchants_by_subs --limit 10
```

### `freeze_merchant`

> Summary: Freezes a merchant, blocking new subscriptions while leaving existing subscribers' charge and pay_per_use calls unaffected. Independent of whitelist status — idempotent.

```
freeze_merchant(env: Env, merchant: Address)
```

Auth: admin, or the configured operator when one is set.

When an operator is configured with `set_operator`, it may only stop activity through `freeze_merchant_as` and `set_contract_paused_as(..., true)`. Unfreezing and unpausing remain admin-only.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- freeze_merchant --merchant <MERCHANT_ADDRESS>
```

### `unfreeze_merchant`

> Summary: Unfreezes a merchant, allowing new subscriptions again. Idempotent.

```
unfreeze_merchant(env: Env, merchant: Address)
```

Auth: admin, or the configured operator when one is set.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- unfreeze_merchant --merchant <MERCHANT_ADDRESS>
```

### `bump_merchant_revenue_day`

> Summary: Extends the TTL of a specific merchant daily revenue bucket.

```
bump_merchant_revenue_day(env: Env, merchant: Address, day: u64)
```

Auth: none.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- bump_merchant_revenue_day --merchant <MERCHANT_ADDRESS> --day 20000
```

### `prune_merchant_revenue_days`

> Summary: Prunes missing or expired daily revenue buckets safely. Admin only. Panics with `BatchTooLarge` when `days` exceeds `MAX_PRUNE_REVENUE_DAYS`.

```
prune_merchant_revenue_days(env: Env, merchant: Address, days: Vec<u64>)
```

Auth: none in the wrapper.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- prune_merchant_revenue_days --merchant <MERCHANT_ADDRESS> --days '[20000,20001]'
```

### `get_merchant_revenue_day`

> Summary: Retrieves a specific daily revenue bucket. Returns 0 if missing.

```
get_merchant_revenue_day(env: Env, merchant: Address, day: u64) -> i128
```

Auth: none.

Returns: `i128`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_day --merchant <MERCHANT_ADDRESS> --day 20000
```

### `is_merchant_frozen`

> Summary: Returns whether a merchant is currently frozen.

```
is_merchant_frozen(env: Env, merchant: Address) -> bool
```

Auth: none.

Returns: `bool`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_merchant_frozen --merchant <MERCHANT_ADDRESS>
```

### `get_fee`

> Summary: Returns the current protocol fee settings, or `None` if unset.

```
get_fee(env: Env) -> Option<(Address, u32)>
```

Auth: none.

Returns: `Option<(Address, u32)>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_fee
```

### `propose_fee`

> Summary: Proposes new protocol fee collection settings (step 1 of two-step commit). Stores the proposed `(collector, bps)` in temporary storage and emits `fee_proposed`. Must be followed by `commit_fee()` to take effect.

```
propose_fee(env: Env, collector: Address, bps: u32)
```

Auth: admin only.

Returns: `()`.

Errors: `ContractError::InvalidFeeBps`. The proposal lives in temporary storage for `PENDING_PROPOSAL_TTL_LEDGERS` = 17,280 ledgers (~24 h); `propose_fee` also records an instance expiry marker so `commit_fee` can tell an expired proposal from a missing one.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- propose_fee --collector <COLLECTOR_ADDRESS> --bps 100
```

### `commit_fee`

> Summary: Commits a pending fee proposal (step 2 of two-step commit). Reads the pending `(collector, bps)` from temporary storage, applies it to instance storage, removes the pending entry, and emits `fee_committed`.

```
commit_fee(env: Env)
```

Auth: admin only.

Returns: `()`.

Errors: `ContractError::NoPendingProposal` (23) when no proposal was staged, `PendingProposalExpired` (63) when the proposal's ~24-hour TTL has elapsed, and `ContractError::FeeOutOfBoundsAtCommit` (35) if pending bps is outside [`get_fee_bounds`](#get_fee_bounds).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- commit_fee
```

### `set_fee_bounds`

> Summary: Admin-only: configures the allowed [min_bps, max_bps] range for future fee proposals, guarding against accidental fee misconfiguration (e.g. an operator typo setting bps close to 10000).

Admin-only guardrails for **future** fee commits. Stored on instance as `DataKey::MinFeeBps` / `DataKey::MaxFeeBps`.

```
set_fee_bounds(env: Env, min_bps: u32, max_bps: u32)
```

| Name      | Type  | Description                                        |
| --------- | ----- | -------------------------------------------------- |
| `min_bps` | `u32` | Inclusive minimum bps for a pending fee at commit. |
| `max_bps` | `u32` | Inclusive maximum bps; must be `<= 10_000`.        |

**Auth:** admin (`admin::require_admin`).

**Returns:** `()`.

**Bounds semantics:** `propose_fee` does **not** apply these bounds (it only rejects `bps > 10_000` and an invalid collector). `commit_fee` rejects pending bps outside `[min_bps, max_bps]` with `FeeOutOfBoundsAtCommit` (35). The admin dashboard's Protocol Fee panel reads these bounds and blocks an out-of-range proposal or commit before signing with the contract's error wording.

**Errors:** `ContractError::InvalidFeeBounds` (34) if `min_bps > max_bps` or `max_bps > 10_000`. Unauthorized callers fail admin auth.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_fee_bounds --min_bps 0 --max_bps 500
```

### `get_fee_bounds`

> Summary: Returns the configured (min_bps, max_bps) fee bounds, defaulting to (0, 10000) when governance has not configured explicit bounds.

```
get_fee_bounds(env: Env) -> (u32, u32)
```

**Auth:** none.

**Returns:** `(min_bps, max_bps)`. Defaults to `(0, 10000)` when governance has not set explicit bounds.

**Errors:** none.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_fee_bounds
```

Operational gate: [`MAINNET-DEPLOYMENT.md`](./MAINNET-DEPLOYMENT.md#1-fee-bounds).

### `batch_charge`

> Summary: Charges multiple subscribers in a single transaction.

```
batch_charge(env: Env, users: Vec<Address>) -> Vec<ChargeResult>
```

Auth: none.

Returns: `Vec<ChargeResult>` — one entry per input address, in order.

A non-`Charged` result for one user never aborts the rest of the batch. Insufficient SAC allowance is `ChargeResult::AllowanceInsufficient` (not a transaction panic). When the batch includes at least one *interesting* non-success (`NoSubscription`, `Inactive`, `Paused`, `GracePeriodElapsed`, `AllowanceInsufficient`), the contract emits [`batch_charge_skips`](./EVENTS.md#batch_charge_skips). All-charged or all-not-due (`Skipped`) batches emit no summary.

The public wrapper calls `ensure_contract_not_paused` first: a paused protocol panics `ContractPaused` (18) for the whole invoke (not a per-user result).

Errors: `ContractError::BatchTooLarge` (20) if `users.len()` exceeds `get_max_batch_size` (default 50, ceiling 200). `get_max_batch_size` is sourced from a single implementation in [contract/src/caps.rs](../contract/src/caps.rs) (the same key and default used by `contract/src/batch.rs`). Ordinary per-user outcomes are enum values. Full cap table: [LIMITS.md](./LIMITS.md#batch-operations).

Keeper ops: [`KEEPER.md`](./KEEPER.md).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- batch_charge --users '["<USER_A>","<USER_B>"]'
```

### `get_charges_due_between`

> Summary: Returns the subscribers whose next charge falls inside the window `[from, to]` (inclusive), paired with that due timestamp.

```
get_charges_due_between(env: Env, from: u64, to: u64, offset: u64, limit: u32) -> Vec<(Address, u64)>
```

Auth: none (read-only).

Returns the subscribers whose next charge falls in `[from, to]` (inclusive), each paired with
that due timestamp. The timestamp equals `next_charge_at` for that subscriber. Only active,
unpaused subscriptions are returned, and cancelled (tombstoned) slots are skipped.
Grace-lapsed subscriptions are not filtered out.

Bounded scan: each call reads at most `limit` index slots, starting at `offset`. `limit` is capped
at 50 (`BatchTooLarge` otherwise), the same cap as `get_next_charge_batch`. The window is applied
after the slot read, so a page can return fewer rows than `limit`, or none. To cover the whole index,
advance `offset` by `limit` until `offset >= get_subscriber_count()`. An inverted window
(`from > to`) or `limit == 0` returns an empty list.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charges_due_between --from 1700000000 --to 1700086400 --offset 0 --limit 50
```

### `get_batch_charge_estimate`

Batch **estimate** (not a transfer). Returns `Vec<ChargeResult>` — the live batch enum — **not** [`ChargeSimResult`](#chargesimresult).

```
get_batch_charge_estimate(env: Env, users: Vec<Address>) -> Vec<ChargeResult>
```

| Name    | Type           | Description            |
| ------- | -------------- | ---------------------- |
| `users` | `Vec<Address>` | Addresses to estimate. |

**Auth:** none.

**Returns:** one `ChargeResult` per input address, in order.

**Success behavior:** for each user, missing sub → `NoSubscription`. If paused, `try_auto_resume` may persist an auto-resume. Then `precheck_charge` runs. If that returns `Ok`, the estimate reads SAC `allowance(user, contract)` against gross `sub.amount` and returns `Charged` or `AllowanceInsufficient`.

**Errors:** `ContractError::BatchTooLarge` (20) when `users.len()` exceeds either the configured live cap (`get_max_batch_size()`, default 50) or the shared 200-address ceiling. Ordinary per-user outcomes are enum values, not panics. See [LIMITS.md](./LIMITS.md#batch-operations).

**Operational caveats (from `lib.rs`):**

1. Calls real `try_auto_resume`, which **writes** the subscription, clears pause expiry, and emits `subscription_auto_resumed` — **not a pure view**.
2. Does **not** check protocol pause (`is_contract_paused`). `simulate_charge` returns `ContractPaused` instead.
3. Allowance **is** checked (same gross-amount test as live `batch_charge`). A keeper file-header comment that says otherwise is stale.
4. Enforces the same batch cap as live (`get_max_batch_size()`, plus the 200-address ceiling).
5. A repeated address is reported as `Charged` at every position, while live charges the first occurrence and returns `Skipped` for later ones. De-duplicate batches.
6. Transfer-time failures (subscriber balance, hourly global volume cap, SAC errors) abort live `batch_charge` but are not modelled; preflight them before acting on an estimate.

Fees do not change outcomes: allowance is checked against gross and `fee + net == gross`, so only balances differ. The complete list of tolerated differences, and the randomized property test that enforces it, is in [`architecture/BATCH-ESTIMATE-VS-LIVE.md`](./architecture/BATCH-ESTIMATE-VS-LIVE.md).

Use `simulate_charge` when you need a no-write, pause-aware single-user dry-run. Keepers that charge should still call `batch_charge` ([`KEEPER.md`](./KEEPER.md)). Auto-resume event: [`EVENTS.md`](./EVENTS.md).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_batch_charge_estimate --users '["<USER_A>","<USER_B>"]'
```

For a full comparison of estimate vs live semantics (transfers, auto-resume side-effects, protocol-pause handling, repeated addresses, execution-time failures, and result-enum mapping) see [architecture/BATCH-ESTIMATE-VS-LIVE.md](./architecture/BATCH-ESTIMATE-VS-LIVE.md).

### `get_active_count`

> Summary: Returns the current number of active subscriptions.

```
get_active_count(env: Env) -> u64
```

Auth: none.

Returns: `u64`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_active_count
```

### `get_subscriber_count`

> Summary: Returns the total number of unique subscribers ever recorded (append-only count).

```
get_subscriber_count(env: Env) -> u64
```

Auth: none.

Returns: `u64`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_count
```

### `get_subscriber_at`

> Summary: Returns the subscriber address at the given index slot, or `None` if out of range or the slot has been pruned (cancelled subscriber).

```
get_subscriber_at(env: Env, index: u64) -> Option<Address>
```

Auth: none.

Returns: `Option<Address>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_at --index 0
```

### `get_subscriber_page`

> Summary: Returns a page of subscriber addresses starting at `offset`, capped at 50 per call. Pruned (cancelled) slots are skipped. Returns an empty Vec when `offset >= count` or `limit == 0`.

```
get_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address>
```

Auth: none.

Returns: `Vec<Address>`.

**Shared scan implementation:** `get_subscriber_page`, `get_active_subscriber_page`, and `get_next_charge_batch` all delegate their index-bounds lookup, `SubscriberIndex` slot reads, and tombstone skipping to a common internal helper (`scan_subscriber_slots` in `subscriber_scan.rs`). Each caller then applies its own per-address filter on the returned list. This means all three functions share identical tombstone-skip and out-of-bounds behavior.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_page --offset 0 --limit 10
```

### `get_active_subscriber_page`

> Summary: Returns a page of subscriber addresses starting at `offset`, capped at 50 per call, filtered to only those whose subscription is currently active. Avoids forcing callers to over-fetch via `get_subscriber_page` and filter client-side.

View of **active** subscriber addresses from the append-only `SubscriberIndex`. Sibling [`get_subscriber_page`](#get_subscriber_page) does not filter on `sub.active`.

```
get_active_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address>
```

| Name     | Type  | Description                                                                |
| -------- | ----- | -------------------------------------------------------------------------- |
| `offset` | `u64` | **Index-slot** cursor into `SubscriberIndex`, not “Nth active subscriber”. |
| `limit`  | `u32` | Requested page size. Silently clamped to **50**. `0` returns empty.        |

**Auth:** none.

**Returns:** `Vec<Address>`. Empty when `offset >= index_size` or `cap == 0`. Length may be **less than** `limit` when many slots are missing or inactive; the scan continues until `result.len() == cap` or the index ends.

**Pagination:** increment `offset` by the number of **index slots consumed**, not by `result.len()`, if you need to walk the whole index. The implementation walks `i` from `offset` upward and pushes only addresses whose `Subscription` exists and `sub.active` is true.

**Errors:** none.

**Related:** `ChargeResult` / keeper paging still typically use `batch_charge` with an operator-supplied address list ([`KEEPER.md`](./KEEPER.md)).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_active_subscriber_page --offset 0 --limit 50
```

### `clear_subscriber_index_entry`

> Summary: Admin-only repair: tombstones a single stale subscriber index slot.

Admin repair for a **single** stale subscriber-index slot. Looks up the occupant of `index`, refuses if that subscriber currently has an active subscription, then tombstones the slot so keepers skip it. Does **not** garbage-collect the rest of the index.

```
clear_subscriber_index_entry(env: Env, index: u64)
```

| Name | Type | Description |
| --- | --- | --- |
| `index` | `u64` | Slot in the append-only `SubscriberIndex`. |

**Auth:** Contract admin only (`require_admin`).

**Errors:** `ContractError::NoSubscriptionFound` if `index` is out of range, empty, or already tombstoned. `ContractError::CannotClearActiveSubscriber` if the occupant still has an active subscription.

**Event emitted**

| Event name | Topic | Data |
| --- | --- | --- |
| `subscriber_index_cleared` | `("subscriber_index_cleared", user_address)` | `index: u64` |

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet --source-account <ADMIN> -- clear_subscriber_index_entry --index 0
```

### `get_merchant_revenue`

> Summary: Returns the total amount charged to a merchant's subscribers (sum of all successful `charge()` and `pay_per_use()` calls).

```
get_merchant_revenue(env: Env, merchant: Address) -> i128
```

Auth: none.

Returns: `i128`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `withdraw_merchant_revenue`

> Summary: Withdraws the accumulated revenue for a merchant and transfers it to them. Requires merchant auth. Panics if the balance is zero.

```
withdraw_merchant_revenue(env: Env, merchant: Address)
```

Auth: `merchant.require_auth()`.

Returns: `()`. Transfers the accumulated revenue balance from contract storage to the merchant's wallet and resets the stored balance to zero.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- withdraw_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_revenue_history`

> Summary: Returns per-charge revenue entries for the merchant (up to `days` most recent, from a history capped at `MAX_REVENUE_HISTORY` entries). Oldest -> newest. Returns an empty Vec when no history has been recorded or after clearing.

```
get_merchant_revenue_history(env: Env, merchant: Address, days: u32) -> Vec<i128>
```

Auth: none.

Returns: `Vec<i128>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_history --merchant <MERCHANT_ADDRESS> --days 7
```

### `clear_merchant_revenue_history`

> Summary: Clears the merchant's revenue history Vec from persistent storage. Only the contract admin can call this. Idempotent — safe to call when no history exists. Does not affect the cumulative revenue total.

```
clear_merchant_revenue_history(env: Env, merchant: Address)
```

Auth: admin only.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- clear_merchant_revenue_history --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_subscriber_count`

> Summary: Returns the number of active subscribers for a given merchant.

```
get_merchant_subscriber_count(env: Env, merchant: Address) -> u64
```

Auth: none.

Returns: `u64`.

**Alias:** this is the canonical reader for `DataKey::MerchantSubCount`; it delegates to the single implementation in `contract/src/merchant_stats.rs`. [`get_merchant_sub_count`](#get_merchant_sub_count) is a thin alias over the same body.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_subscriber_count --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_subscribers`

> Summary: Returns a paginated list of subscriber addresses for `merchant` (issue #1399).

```
get_merchant_subscribers(env: Env, merchant: Address, offset: u64, limit: u32) -> Vec<Address>
```

Pages through the merchant's active subscribers (issue #1399). `offset` is a slot index; `limit` is capped at `SUBSCRIBER_PAGE_SIZE` (50), and `limit = 0` returns an empty page. Auth: none.

The index is updated on the same edges as `get_merchant_subscriber_count` (subscribe, cancel, merchant switch, fixed-term completion), so a full walk returns that many addresses when nothing changes between pages. Removal swaps the last entry into the vacated slot, so order is not stable across cancels. Each entry's TTL is refreshed with its subscription's TTL.

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_subscribers --merchant <MERCHANT_ADDRESS> --offset 0 --limit 50
```

### `get_merchant_sub_count`

> Summary: Returns the number of active subscribers for a given merchant (as u32).

```
get_merchant_sub_count(env: Env, merchant: Address) -> u32
```

Auth: none.

Returns: `u32` — active subscriber count for `merchant` (same `MerchantSubCount` storage as `get_merchant_subscriber_count`, narrowed to `u32`).

**Alias:** thin delegation to [`get_merchant_subscriber_count`](#get_merchant_subscriber_count); both read `DataKey::MerchantSubCount` through the same `merchant_stats` implementation, so the two can never disagree.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_sub_count --merchant <MERCHANT_ADDRESS>
```

_See also: [Merchant Integration Cookbook — Monitoring Subscribers](./MERCHANT-INTEGRATION.md#3-monitoring-subscribers)._

### `reset_merchant_revenue`

> Summary: Fully clears a merchant's revenue accounting. Only the contract admin can call this.

```
reset_merchant_revenue(env: Env, merchant: Address)
```

Auth: admin only.

Returns: `()`.

> **Note on Non-Custodial Revenue:**
> Merchant revenue in PayFlow is non-custodial. Charges and pay-per-use operations transfer tokens directly from subscriber to merchant via SAC `transfer_from`. The contract never holds merchant revenue funds; `get_merchant_revenue` maintains an on-chain cumulative metric for merchant metrics and analytics.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- reset_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `set_daily_limit`

> Summary: Sets a daily spending cap for `pay_per_use()` for the calling user. Stored in temporary storage; resets automatically after ~1 day.

```
set_daily_limit(env: Env, user: Address, limit: i128)
```

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::AmountMustBePositive`.

CLI example:
_See also: [Daily Spending Limits Guide](./DAILY-LIMITS.md) for a conceptual overview of the `pay_per_use` spending cap._
For a complete list of all error codes returned by the contract, see [ERROR-CODES.md](./ERROR-CODES.md).

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- set_daily_limit --user <USER_ADDRESS> --limit 50000000
```

### `remove_daily_limit`

> Summary: Removes the caller's daily spending cap for `pay_per_use()`.

```
remove_daily_limit(env: Env, user: Address)
```

Auth: `user.require_auth()`.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- remove_daily_limit --user <USER_ADDRESS>
```

### `get_daily_limit`

> Summary: Returns the current daily spending limit for the caller, or `None` if unset.

```
get_daily_limit(env: Env, user: Address) -> Option<i128>
```

Auth: none.

Returns: `Option<i128>` — the configured positive daily spending limit, or `None` if the user has not set one. The limit is stored in temporary storage and expires after approximately one day.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_daily_limit --user <USER_ADDRESS>
```

### `get_daily_spent`

> Summary: Returns the amount spent so far today via `pay_per_use()` for the caller.

See the [full reference entry below](#get_daily_spent).

### `get_day_start`

```
get_day_start(env: Env, user: Address) -> Option<u64>
```

Auth: none.

Returns: `Option<u64>` — `Some(timestamp)` while the current ~24h spend window is active, where `timestamp` is the ledger timestamp of the window's first `pay_per_use` / `pay_per_use_to`; `None` if no window has started or `DataKey::DayStart(user)` has expired. The window ends when that temporary entry's TTL expires, not at a fixed `timestamp + 86400`.

CLI example:
_See also: [Daily Spending Limits Deep-Dive](./DAILY-LIMITS.md)._

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_day_start --user <USER_ADDRESS>
```

### `get_daily_limit_status`

> Summary: Returns a consistent snapshot of a user's daily spending window. `remaining` is `None` when no limit is configured and is clamped to zero when spending has reached or exceeded the configured limit.

```
get_daily_limit_status(env: Env, user: Address) -> DailyLimitStatus
```

Auth: none.

Returns: `DailyLimitStatus { limit: Option<i128>, spent: i128, day_start: Option<u64>, remaining: Option<i128> }` — the values of `get_daily_limit`, `get_daily_spent` and `get_day_start` read together, plus `remaining`, which is `None` when no limit is set and `max(limit - spent, 0)` otherwise.

_See also: [Daily Spending Limits Deep-Dive](./DAILY-LIMITS.md#state-inspection)._

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_daily_limit_status --user <USER_ADDRESS>
```

### `get_referrer`

> Summary: Returns the referrer address for a given subscriber, or `None`.

```
get_referrer(env: Env, user: Address) -> Option<Address>
```

Auth: none.

Returns: `Option<Address>`.

**Alias:** `get_referral` and `get_referrer` are byte-identical readers of `DataKey::Referral(user)`; `get_referrer` is the canonical implementation and `get_referral` is a thin delegation to it. Both names remain exported.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_referrer --user <USER_ADDRESS>
```

### `migrate`

> Summary: Migrates the listed accounts toward the latest schema version. Admin only.

```
migrate(env: Env, users: Vec<Address>)
```

Auth: admin (`require_auth` on the stored admin).

Returns: `()`.

Migrates the listed accounts in batches. It is idempotent per account: an account
that an earlier batch already processed is skipped, so re-sending a batch is safe.
Each processed account counts once toward `get_migration_progress().migrated_accounts`.

**`migrate` does not advance the schema version.** It stays at its pre-upgrade value
until `finalize_migration` succeeds, so `SchemaMigrationRequired` (42) keeps blocking
new subscriptions during the run.

Errors: `NotInitialized` (7) when no admin is set; admin auth failures panic.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- migrate --users '["<USER_ADDRESS>"]'
```

### `finalize_migration`

> Summary: Completes the schema migration. Admin only.

```
finalize_migration(env: Env, expected_total: u64)
```

Auth: admin.

Returns: `()`.

Advances the schema version to the current version, which unblocks new subscriptions.
It succeeds only when `migrated_accounts >= expected_total`, where `expected_total` is
the number of accounts the operator believes need migrating. Once complete, repeated
calls do nothing and emit nothing. On success it emits
[`migration_completed`](./EVENTS.md#migration_completed).

Errors: `MigrationIncomplete` (52) when fewer than `expected_total` accounts have been
processed.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- finalize_migration --expected_total 1200
```

### `get_migration_progress`

> Summary: Returns the migration progress: stored schema version, target version, accounts processed so far, and whether the migration is complete. Read-only, no auth required.

```
get_migration_progress(env: Env) -> MigrationProgress
```

Auth: none (read-only).

Returns a struct with `schema_version`, `target_version`, `migrated_accounts` (u64) and
`complete` (bool). Use `migrated_accounts` as the resume position when feeding the
operator's account list to `migrate`. [`scripts/migrate-contract.ts`](../scripts/migrate-contract.ts)
does this.

### `get_schema_version`

> Summary: Returns the current storage schema version.

See the [full reference entry below](#get_schema_version).

### `get_version`

> Summary: Returns the release version of the running WASM (the `version` in `contract/Cargo.toml`, embedded at build time). Unlike `get_schema_version`, which tracks the storage layout, this ties a deployed contract to a release. Read-only, no auth required.

```
get_version(env: Env) -> String
```

Auth: none (read-only).

Returns the release semver of the running WASM, embedded at build time from `contract/Cargo.toml` (`env!("CARGO_PKG_VERSION")`). The same value is returned as `version` in [`get_contract_config`](#get_contract_config). `get_schema_version` tracks the storage layout; `get_version` ties a deployed contract to a release. `scripts/deploy-pipeline.ts` reads it and records it in `deployments/manifest.json` as `contractVersion`.

**Errors:** none defined.

### `set_metadata`

> Summary: Attaches a short label (e.g. plan name) to the caller's subscription.

```
set_metadata(env: Env, user: Address, label: String)
```

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::MetadataLabelTooLong`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- set_metadata --user <USER_ADDRESS> --label pro
```

### `get_metadata`

> Summary: Returns the metadata label for a subscriber, or `None` if not set.

```
get_metadata(env: Env, user: Address) -> Option<String>
```

Auth: none.

Returns: `Option<String>`.

**Alias:** `get_metadata` and [`get_subscription_label`](#get_subscription_label) are byte-identical readers of `DataKey::SubscriptionMeta(user)`; `get_metadata` is the canonical implementation and `get_subscription_label` is a thin delegation to it. Both names remain exported.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_metadata --user <USER_ADDRESS>
```

### `get_subscription_label`

> Summary: Alias for `get_metadata` — returns the metadata label for a subscriber, or `None` if not set.

```
get_subscription_label(env: Env, user: Address) -> Option<String>
```

Auth: none.

Returns: `Option<String>`.

**Alias:** thin delegation to [`get_metadata`](#get_metadata); both read `DataKey::SubscriptionMeta(user)` through the same implementation.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_label --user <USER_ADDRESS>
```

### `clear_metadata`

> Summary: Clears the metadata label for the caller's subscription.

```
clear_metadata(env: Env, user: Address)
```

Auth: `user.require_auth()`.

Returns: `()`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- clear_metadata --user <USER_ADDRESS>
```

### `get_charge_history`

> Summary: Returns the last (up to 12) charge timestamps for a subscriber, ordered oldest → newest.

```
get_charge_history(env: Env, user: Address) -> Vec<u64>
```

Auth: none.

Returns: `Vec<u64>`, the subscriber's most recent charge timestamps (at most 12, oldest first). See [ADR 0002](adr/0002-CHARGE-HISTORY-RING-BUFFER.md) for why the history is capped.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history --user <USER_ADDRESS>
```

### `get_charge_history_detailed`

```
get_charge_history_detailed(env: Env, user: Address) -> Vec<ChargeRecord>
```

Auth: none.

Returns: `Vec<ChargeRecord>`, the subscriber's most recent charges (at most 12, oldest first). Each `ChargeRecord` is `{ timestamp: u64, amount: i128, fee: i128 }`: the ledger timestamp, the gross amount charged, and the protocol fee booked for that charge.

For subscribers still on the legacy timestamp-only schema, or for entries converted by the v4 → v5 migration, `amount` and `fee` are `0` because those values were never stored. `get_charge_history` and `get_charge_history_page` continue to return timestamps only.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history_detailed --user <USER_ADDRESS>
```

### `get_protocol_stats`

> Summary: Returns a snapshot of all protocol-level state in a single call.

```
get_protocol_stats(env: Env) -> ProtocolStats
```

Auth: none.

Returns: `ProtocolStats`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_protocol_stats
```

### `pause_contract`

> Summary: Pauses the contract. Only the admin can call this.

```
pause_contract(env: Env)
```

Auth: admin only. Returns: `()`.

Pauses without recording a reason. Use `pause_contract_with_reason` when an explanation is available.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- pause_contract
```

### `pause_contract_with_reason`

> Summary: Pauses the contract with an optional reason, capped at `MAX_PAUSE_REASON_BYTES` bytes. The reason is recorded with the acting admin and ledger timestamp, returned by `get_pause_reason`, and included in the `contract_paused` event payload.

```
pause_contract_with_reason(env: Env, reason: Option<String>)
```

Auth: admin only. Returns: `()`.

`reason` is optional (`null` to omit) and must be at most 128 bytes; longer values fail with `PauseReasonTooLong` (64). On success the reason, acting admin, and ledger timestamp are stored as instance state, returned by [`get_pause_reason`](#get_pause_reason), and included in the `contract_paused` event payload.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- \
  pause_contract_with_reason --reason "suspected exploit in charge path"
```

### `unpause_contract`

> Summary: Unpauses the contract. Only the admin can call this.

```
unpause_contract(env: Env)
```

Auth: admin only.

Returns: `()`. Clears the pause reason, actor, and timestamp recorded by the last pause.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- unpause_contract
```

### `get_pause_reason`

> Summary: Returns the reason supplied for the current contract pause, or `None` when the contract is unpaused or the pause had no reason.

```
get_pause_reason(env: Env) -> Option<String>
```

Returns the optional reason recorded for the **current** pause, or `null` when the contract is unpaused or no reason was supplied. No auth required; the actor and timestamp are available in the `contract_paused` event payload.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_pause_reason
```

### `set_initial_admin`

> Summary: Bootstrap-only entrypoint that writes the contract admin when no admin is configured. This is a narrower alternative to [`Self::initialize`]:

```
set_initial_admin(env: Env, admin: Address)
```

Auth: none.

Returns: `()`.

Errors: panics if the admin is already set.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- set_initial_admin --admin <ADMIN_ADDRESS>
```

### `contract_health_check`

> Summary: Returns a snapshot of contract health. Safe to call at any time — no auth required, no storage writes.

Read-only snapshot of protocol health. Safe at any time: **no auth, no storage writes**. There is no `health_check` or `get_health` export.

```
contract_health_check(env: Env) -> HealthReport
```

**Auth:** none.

**Returns:** [`HealthReport`](#healthreport).

**Success behavior:** builds the struct; does not panic on the normal path. `is_healthy` is true only when the contract is not paused and token and admin are set. Instance TTL is not part of that decision.

**Errors:** none defined.

**Operational notes.** The deep monitor alerts when maintenance age is missing or exceeds 17,280 ledgers. Shallow monitoring probes the schema version and active count. See [deployment health checks](./MAINNET-DEPLOYMENT.md#3-health).

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- contract_health_check
```

### `get_subscription_health`

> Summary: Returns a composite health report for a user's subscription.

```
get_subscription_health(env: Env, user: Address) -> SubscriptionHealth
```

Auth: none.

Returns: [`SubscriptionHealth`](#subscriptionhealth) — a composite snapshot of the subscription's current state for frontend display.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_health --user <USER_ADDRESS>
```

### `get_contract_config`

```
get_contract_config(env: Env) -> ContractConfig
```

Auth: none.

Returns: [`ContractConfig`](#contractconfig) — a snapshot of contract-wide configuration settings, including the minimum payment amount, fee, grace period, interval floor, whitelist mode, pause flag, and schema version.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_contract_config
```

### `batch_cancel`

```
batch_cancel(env: Env, users: Vec<Address>) -> Vec<CancelResult>
```

Auth: each `user.require_auth()` in the batch.

Returns: `Vec<`[`CancelResult`](#cancelresult)`>` — one entry per address indicating whether the cancellation succeeded or why it was skipped.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- batch_cancel --users '["<USER1>","<USER2>"]'
```

### `clear_charge_history`

> Summary: Clears the charge history for a subscriber. Only the contract admin can call this.

```
clear_charge_history(env: Env, user: Address)
```

Auth: `user.require_auth()`.

Returns: `()`.

**Alias:** `clear_charge_history` and `prune_charge_history` are byte-identical; `clear_charge_history` is the canonical implementation and `prune_charge_history` is a thin delegation to it. Both names remain exported.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- clear_charge_history --user <USER_ADDRESS>
```

### `get_charge_history_ttl`

> Summary: Returns ChargeHistory TTL in ledgers in test/testutils builds. On-chain always returns `0` because `get_ttl()` is unavailable; `0` also means the entry is absent in test builds. Not a live production TTL.

```
get_charge_history_ttl(env: Env, user: Address) -> u32
```

**Auth:** none.

**Returns:** In **test/testutils** builds, the persistent TTL of `ChargeHistory(user)`, or `0` if the key is absent. **On-chain / production always returns `0`** because Soroban does not expose `get_ttl()` outside tests. Do not treat the production value as a live remaining-TTL measurement, and do not treat `0` as “history expired”.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history_ttl --user <USER_ADDRESS>
```

### `get_charge_history_page`

> Summary: Returns a paginated slice of charge timestamps for a subscriber. limit is capped at 12. If `ascending` is false, records are returned in descending order (newest first).

```
get_charge_history_page(env: Env, user: Address, offset: u32, limit: u32, ascending: bool) -> Vec<u64>
```

Auth: none.

Returns: `Vec<u64>`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history_page --user <USER_ADDRESS> --offset 0 --limit 12 --ascending false
```

#### Pagination Guide

Schema v5 stores charge history under `ChargeHistoryV2(user)` as a `Vec<ChargeRecord>` of up to 12 entries, stored **oldest → newest**. Every successful `charge()` appends `{ timestamp, amount, fee }`; once the vector holds 12 entries, the next append drops entry `0` (the oldest) before pushing the new one. Legacy `ChargeHistory(user)` (`Vec<u64>` timestamps) is still read for unmigrated subscribers, mapped to records with `amount = 0, fee = 0`, and is removed by the v4 → v5 migration or the next charge. `get_charge_history` / `get_charge_history_page` project these records to timestamps; `get_charge_history_detailed` returns the records. In other words, storage itself is the ring buffer — paging slices whatever is currently in it (in ascending or descending order). There is no separate "total charge count" stored anywhere; the longest history you can ever page through is 12 entries, because older charges are physically gone.

**Slicing algorithm (from [`subscription_history.rs`](../contract/src/subscription_history.rs)):**

```rust
ordered_history = if ascending { history } else { history.reversed() }
effective_limit = min(limit, 12)
if offset >= ordered_history.len() { return [] }   // empty, not an error
end = min(offset + effective_limit, ordered_history.len())
return ordered_history[offset..end]
```

`limit` is silently capped at 12 — passing `limit: 100` is safe and simply returns everything available. This 12 is a retention length (`MAX_HISTORY`), not a batch or page cap; see [LIMITS.md](./LIMITS.md#pagination). `offset` is never validated against the history length beyond the empty-result check above; there is no `IndexOutOfBounds`-style error anywhere in this path.

> **`ascending` parameter.** Passing `ascending = true` returns records in oldest-to-newest order. Passing `ascending = false` returns records in newest-to-oldest order (most recent first).

**Ring buffer diagram** — a subscriber with 14 total lifetime charges (`c1`..`c14`). Only the last 12 survive:

```
 lifetime charges:  c1  c2  c3 [c4  c5  c6  c7  c8  c9  c10 c11 c12 c13 c14]
                     ↑   ↑   ↑   └──────────────── retained (12 slots) ────────────────┘
                  evicted (FIFO, oldest dropped first as new charges arrive)

 ChargeHistory(user) in storage (index 0 = oldest):

   index:   0    1    2    3    4    5    6    7    8    9    10   11
   value:  [c4,  c5,  c6,  c7,  c8,  c9, c10, c11, c12, c13, c14]  (len = 11 here, one slot short of the cap)

 get_charge_history_page(user, offset=8, limit=3)
                                    │
                     slices index [8..11) ─┐
                                            ▼
                                        [c12, c13, c14]
```

##### Worked examples

_Example 1 — fetch everything (`offset=0, limit=12`):_

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- \
  get_charge_history_page --user <USER_ADDRESS> --offset 0 --limit 12
```

With a history of `[c4..c14]` (11 entries), this returns all 11 entries, oldest to newest. If the subscriber has fewer than 12 charges total, one call is always enough — you never need a second page.

_Example 2 — most recent 5 records (no `ascending` param, so compute the offset):_

```typescript
const all = await getChargeHistoryPage(user, 0, 12); // at most 12 entries ever exist
const mostRecent5 = all.slice(-5); // last 5 = newest 5, since storage is oldest → newest
```

Equivalently, on-chain: `offset = max(0, total - 5)`, `limit = 5`. If `total = 11`, call `get_charge_history_page(user, 6, 5)` to get entries `[6..11)`.

_Example 3 — offset beyond the record count (returns empty, not an error):_

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- \
  get_charge_history_page --user <USER_ADDRESS> --offset 5 --limit 2
```

For a subscriber with only 1 recorded charge, `offset=5 >= len(1)` so this returns `[]`. This mirrors the covering test [`test_get_charge_history_page_offset_beyond_length`](../contract/src/test.rs).

**Offset / limit reference table** (history has 11 entries, `c4`..`c14`, oldest → newest):

| `offset` | `limit` | Result                      | Notes                                           |
| -------- | ------- | --------------------------- | ----------------------------------------------- |
| `0`      | `12`    | `[c4..c14]` (11 items)      | `limit` capped at 12, but history only has 11   |
| `0`      | `5`     | `[c4, c5, c6, c7, c8]`      | oldest 5                                        |
| `6`      | `5`     | `[c10, c11, c12, c13, c14]` | newest 5 (see Example 2)                        |
| `11`     | `5`     | `[]`                        | `offset == len`, empty result                   |
| `20`     | `5`     | `[]`                        | `offset > len`, empty result, no error          |
| `9`      | `100`   | `[c13, c14]`                | `limit` capped then clamped to remaining length |

##### "Load all history" with a pagination loop (TypeScript)

Because storage never holds more than 12 entries, a single call with `limit: 12` already returns everything. The loop below is still useful as the general-purpose pattern for infinite-scroll style UIs, and keeps working unmodified if the on-chain cap is ever raised. It calls the contract the same way [`getSubscription`](../frontend/src/stellar.ts) does — build, simulate, decode:

```typescript
import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  Address,
  xdr,
} from "@stellar/stellar-sdk";
import { server, CONTRACT_ID, NETWORK_PASSPHRASE } from "./stellar";
import { ScValDecoder } from "./services/scval";

function addressVal(addr: string): xdr.ScVal {
  return nativeToScVal(Address.fromString(addr), { type: "address" });
}

/** Fetches one page of charge timestamps via get_charge_history_page. */
async function getChargeHistoryPage(
  user: string,
  offset: number,
  limit: number,
): Promise<number[]> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(user);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_charge_history_page",
        addressVal(user),
        nativeToScVal(offset, { type: "u32" }),
        nativeToScVal(limit, { type: "u32" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];

  return retval.vec()?.map((v) => Number(ScValDecoder.decodeU64(v))) ?? [];
}

/**
 * Loads the subscriber's full charge history by paging until an empty
 * (or short) page comes back. Safe to call even though today's 12-record
 * cap means it will always resolve after a single request.
 */
async function loadAllChargeHistory(user: string): Promise<number[]> {
  const PAGE_SIZE = 12; // matches the contract's MAX_HISTORY cap
  const all: number[] = [];
  let offset = 0;

  while (true) {
    const page = await getChargeHistoryPage(user, offset, PAGE_SIZE);
    all.push(...page);

    if (page.length < PAGE_SIZE) break; // short page = no more records
    offset += page.length;
  }

  return all;
}
```

See [INTEGRATION-GUIDE.md § 9 — Paginating Charge History](./INTEGRATION-GUIDE.md#9-paginating-charge-history) for the same pattern in a full integration walkthrough.

### `transfer_subscription`

> Summary: Transfers subscription ownership from `user` to `new_user`.

```
transfer_subscription(env: Env, user: Address, new_user: Address)
```

Auth: `user.require_auth()`.

Returns: `()`.

Errors: `ContractError::ContractPausedError`, `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionAlreadyActive`.

CLI example:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- transfer_subscription --user <USER_ADDRESS> --new_user <NEW_USER_ADDRESS>
```

---

## Subscription Integrity Diagnostics

Administrative utilities for detecting and repairing corrupted subscription records after migrations or contract upgrades.

### `validate_subscription`

Read-only integrity check for a subscriber address.

```
validate_subscription(env: Env, user: Address) -> SubscriptionValidationReport
```

**Returns `SubscriptionValidationReport`**

| Field                       | Type          | Description                                         |
| --------------------------- | ------------- | --------------------------------------------------- |
| `is_valid`                  | `bool`        | `true` when no inconsistencies are detected         |
| `violations`                | `Vec<String>` | General integrity violations                        |
| `missing_records`           | `Vec<String>` | Missing auxiliary records (history, metadata, etc.) |
| `invalid_state_transitions` | `Vec<String>` | Illegal active/paused/cancelled state combinations  |
| `corrupted_references`      | `Vec<String>` | Broken merchant/token/referrer references           |

**Auth:** None (read-only simulation).

**Frontend:** Exposed in the Admin Dashboard → Subscription Repair panel.

---

### `repair_subscription`

Repairs detected subscription inconsistencies for a user.

```
repair_subscription(env: Env, user: Address) -> u32
```

**Auth:** Contract admin only (`require_admin`).

**Returns:** Count of fixed inconsistencies (also emitted in the `subscription_repaired` event).

**Event emitted**

| Event name              | Topic                                     | Data                         |
| ----------------------- | ----------------------------------------- | ---------------------------- |
| `subscription_repaired` | `("subscription_repaired", user_address)` | `fixed_inconsistencies: u32` |

**Frontend authorization:** The repair button is enabled only when the connected Freighter wallet matches the on-chain admin returned by `get_admin`.

---

### Supplemental entrypoints

The following contract methods are smaller configuration, lookup, maintenance, or compatibility entrypoints. They are listed here explicitly so every public entrypoint is represented in the reference.

| Function | Authorization | Purpose |
| --- | --- | --- |
| `get_max_batch_size` | None | Reads the configured/default maximum batch size. |
| `set_merchant_profile` | Merchant | Sets or replaces the merchant's optional on-chain profile. |
| `get_merchant_profile` | None | Returns the merchant's on-chain profile, or `None` if not set. |
| `set_max_batch_size` | Admin | Sets the batch-size override, subject to the protocol ceiling. |
| `get_max_whitelist_batch_size` | None | Reads the whitelist batch-size limit. |
| `set_max_whitelist_batch_size` | Admin | Sets the whitelist batch-size override, subject to its ceiling. |
| `get_contract_config` | None | Returns the contract's configuration snapshot. |
| `bump_subscription` | None | Extends the storage TTL for one subscription. |
| `batch_extend_subscription_ttl` | None | Extends storage TTLs for the supplied subscriptions. |
| `pay_per_use_to` | User | Makes a pay-per-use payment to the specified recipient. |
| `get_subscription_age` | None | Returns the subscription's age in seconds, or `None` if absent. |
| `extend_trial` | User | Extends the caller's trial by the requested number of seconds. |
| `cancel_and_refund_prorated` | User and merchant | Cancels a subscription and transfers the prorated refund. |
| `batch_pause_subscriptions` | Admin | Pauses the supplied subscriptions, subject to the batch cap. |
| `batch_cancel` | Admin | Cancels the supplied subscriptions and returns per-user results. |
| `get_pending_admin` | None | Returns the proposed admin awaiting acceptance. |
| `clear_fee` | Admin | Removes the configured protocol fee collector and rate. |
| `get_fee_collector` | None | Returns the protocol fee collector, if configured. |
| `get_total_protocol_fees` | None | Returns cumulative protocol fees collected. |
| `whitelist_batch_add` | Admin | Adds merchants to the whitelist in a bounded batch. |
| `whitelist_batch_remove` | Admin | Removes merchants from the whitelist in a bounded batch. |
| `get_whitelist_page` | None | Returns a bounded page of whitelisted merchants. |
| `get_whitelist_size` | None | Returns the number of indexed whitelist entries. |
| `get_merchant_page` | None | Returns a bounded page of indexed merchants. |
| `get_merchant_statuses` | None | Returns whitelist/frozen status for the supplied merchants. |
| `set_merchant_fee_recipient` | Merchant | Sets the merchant's custom protocol-fee recipient. |
| `get_merchant_fee_recipient` | None | Reads a merchant's custom protocol-fee recipient, if set. |
| `get_merchant_freeze_reason` | None | Returns a merchant's recorded freeze reason, if any. |
| `set_merchant_profile` | Merchant | Sets or replaces the merchant's optional on-chain profile. |
| `get_merchant_profile` | None | Returns the merchant's on-chain profile, if set. |
| `get_merchant_revenue_day_page` | None | Returns a bounded page of daily merchant revenue. |
| `get_next_charge_batch` | None | Returns the next page of charge-eligible subscribers for a keeper. |
| `extend_subscriber_index_ttl` | Admin | Extends storage TTLs for the subscriber index. |
| `extend_merchant_state_ttl` | Admin | Extends storage TTLs for indexed merchant state. |
| `withdraw_merchant_revenue` | Merchant | Transfers the merchant's available revenue to its account. |
| `get_merchant_revenue_summary` | None | Returns the merchant's running aggregate revenue summary in O(1) time. Legacy merchants without an aggregate are lazily backfilled on the first read. |
| `get_subscription_health` | None | Returns health indicators for a subscriber's subscription. |
| `get_merchant_sub_counts` | None | Returns subscriber counts for multiple merchants. |
| `get_referral` | None | Compatibility alias for `get_referrer`. |
| `get_charge_history_count` | None | Returns the number of retained charge entries. |
| `get_charge_history_detailed` | None | Returns retained charge records with timestamp, gross amount and protocol fee. |
| `prune_charge_history` | Admin | Clears a subscriber's charge history. |
| `get_global_volume_cap` | None | Returns the effective global hourly volume cap. |
| `get_global_volume_window` | None | Returns accumulated volume and the current window start. |
| `set_global_volume_cap` | Admin | Sets or removes the global hourly volume-cap override. |
| `get_subscription_token` | None | Returns the token used by a subscriber's subscription. |
| `get_subscriber_merchant` | None | Returns only the merchant address for a subscriber. |

---

### Additional entry points

Signatures below mirror the public functions in [`contract/src/lib.rs`](../contract/src/lib.rs); this file is the source of truth for their published descriptions. Keep the source `///` summaries short and the `> Summary:` lines here in sync.

### `subscribe_additional`

> Summary: Creates an independent subscription. ID zero addresses the legacy slot.

```
subscribe_additional(env: Env, user: Address, merchant: Address, amount: i128, interval: u64, token: Address, trial_period: Option<u64>) -> u64
```

Creates an independent subscription. ID zero addresses the legacy slot.

### `get_subscription_by_id`

```
get_subscription_by_id(env: Env, user: Address, id: u64) -> Option<Subscription>
```

See the contract source for behavior.

### `get_subscription_ids`

> Summary: Returns up to 50 allocated IDs from the inclusive cursor, including cancelled records.

```
get_subscription_ids(env: Env, user: Address, from: u64, limit: u32) -> Vec<u64>
```

Returns up to 50 allocated IDs from the inclusive cursor, including cancelled records.

### `charge_subscription`

```
charge_subscription(env: Env, user: Address, id: u64)
```

See the contract source for behavior.

### `pay_per_use_subscription`

```
pay_per_use_subscription(env: Env, user: Address, id: u64, amount: i128)
```

See the contract source for behavior.

### `cancel_subscription`

```
cancel_subscription(env: Env, user: Address, id: u64)
```

See the contract source for behavior.

### `next_charge_at_by_id`

```
next_charge_at_by_id(env: Env, user: Address, id: u64) -> Option<u64>
```

See the contract source for behavior.

### `bump_subscription_by_id`

```
bump_subscription_by_id(env: Env, user: Address, id: u64)
```

See the contract source for behavior.

### `get_settled_token_revenue`

```
get_settled_token_revenue(env: Env, merchant: Address, token: Address) -> i128
```

See the contract source for behavior.

### `set_keeper_tip_bps`

```
set_keeper_tip_bps(env: Env, bps: u32)
```

Admin-only: sets the keeper tip as basis points of the protocol fee.

Must be at most `MAX_KEEPER_TIP_BPS` (5_000, i.e. at most half of the
protocol fee). 0 disables tips; that is the default.

# Errors

- `InvalidKeeperTipBps` (53) when `bps > MAX_KEEPER_TIP_BPS`.
- `NotInitialized` (7) when no admin is set.

### `get_keeper_tip_bps`

> Summary: Returns the keeper tip in bps of the protocol fee. Defaults to 0 (disabled).

```
get_keeper_tip_bps(env: Env) -> u32
```

Returns the keeper tip in bps of the protocol fee. Defaults to 0 (disabled).

### `pay_per_use_with_nonce`

> Summary: Idempotent variant of `pay_per_use`: a client retry after a timeout can safely resend the same `(user, nonce)` without double-charging.

```
pay_per_use_with_nonce(env: Env, user: Address, amount: i128, nonce: u64)
```

Idempotent variant of `pay_per_use`: a client retry after a timeout
can safely resend the same `(user, nonce)` without double-charging.

# Parameters

- `user`: Subscriber address. Must authorize the call.
- `amount`: One-time amount to transfer. Must be greater than zero.
- `nonce`: Caller-chosen request identity. Replaying an already-seen
`(user, nonce)` pair panics with `NonceAlreadyUsed` instead of
charging again.

# Errors

Panics with `NonceAlreadyUsed` if `(user, nonce)` was already recorded
(within its ~1-day TTL); otherwise the same errors as `pay_per_use`.

# Side Effects

Same as `pay_per_use`, plus records `(user, nonce)` in temporary
storage (bounded TTL) once the charge succeeds.

### `get_required_allowance`

> Summary: Returns the gross SAC allowance required for `cycles` billing cycles of `user`'s subscription.

```
get_required_allowance(env: Env, user: Address, cycles: u32) -> i128
```

Returns the gross SAC allowance required for `cycles` billing cycles of `user`'s subscription.

Matches the exact validation logic in `charge` and `validation::has_sufficient_allowance`:
allowance must cover the gross subscription amount per cycle.

### `get_subscriptions`

> Summary: Returns subscriptions for multiple users in a single call, preserving input order (`result[i]` corresponds to `users[i]`; `None` where no subscription exists, mirroring `get_subscription`).

```
get_subscriptions(env: Env, users: Vec<Address>) -> Vec<Option<Subscription>>
```

Returns subscriptions for multiple users in a single call, preserving
input order (`result[i]` corresponds to `users[i]`; `None` where no
subscription exists, mirroring `get_subscription`).

Capped at `MAX_SUBSCRIPTIONS_BATCH` (50); panics with `BatchTooLarge`
above that.

### `set_merchant_fee_bps`

> Summary: Admin sets or clears a merchant-specific protocol fee override.

```
set_merchant_fee_bps(env: Env, merchant: Address, bps: Option<u32>)
```

Admin sets or clears a merchant-specific protocol fee override.

### `get_merchant_fee_bps`

```
get_merchant_fee_bps(env: Env, merchant: Address) -> Option<u32>
```

See the contract source for behavior.

### `get_effective_fee_bps`

```
get_effective_fee_bps(env: Env, merchant: Address) -> u32
```

See the contract source for behavior.

### `set_merchant_max_per_use`

> Summary: Sets a per-call maximum `pay_per_use`/`pay_per_use_to` amount for a merchant. The caller must be the merchant. Enforced alongside the existing global `MAX_AMOUNT` cap, not in place of it.

```
set_merchant_max_per_use(env: Env, merchant: Address, max_amount: i128)
```

Sets a per-call maximum `pay_per_use`/`pay_per_use_to` amount for a
merchant. The caller must be the merchant. Enforced alongside the
existing global `MAX_AMOUNT` cap, not in place of it.

### `get_merchant_max_per_use`

> Summary: Returns the configured merchant per-call maximum, or None when unset.

```
get_merchant_max_per_use(env: Env, merchant: Address) -> Option<i128>
```

Returns the configured merchant per-call maximum, or None when unset.

### `freeze_merchant_as`

> Summary: Returns the reason a merchant was frozen, if any.

```
freeze_merchant_as(env: Env, actor: Address, merchant: Address, reason: Option<String>)
```

Allows the admin or designated emergency operator to freeze a merchant.
Freezing blocks new subscriptions but leaves existing charges unaffected.

### `unfreeze_merchant_as`

```
unfreeze_merchant_as(env: Env, actor: Address, merchant: Address)
```

Admin only. The emergency operator cannot unfreeze merchants; use this
admin-only entrypoint to restore subscription access.

### `set_referral_reward_policy`

> Summary: Admin policy: share of protocol fee paid as referral credit and eligible charge count.

```
set_referral_reward_policy(env: Env, bps: u32, max_charges: u32)
```

Admin policy: share of protocol fee paid as referral credit and eligible charge count.

### `get_referral_reward_balance`

```
get_referral_reward_balance(env: Env, token: Address, referrer: Address) -> i128
```

See the contract source for behavior.

### `withdraw_referral_rewards`

> Summary: Withdraws accrued referral rewards for the supplied SAC token.

```
withdraw_referral_rewards(env: Env, token: Address, referrer: Address) -> i128
```

Withdraws accrued referral rewards for the supplied SAC token.

### `set_contract_paused_as`

> Summary: Pauses or unpauses as the named operator/admin.

```
set_contract_paused_as(env: Env, actor: Address, paused: bool)
```

The admin or designated emergency operator may set `paused = true` to stop
contract payments. Only the admin may set `paused = false`; use the
admin-only `unpause_contract` entrypoint to resume the contract.
Pauses or unpauses as the named operator/admin without recording a reason. Unauthorized actors fail with `Unauthorized` (57).

### `set_paused_as_with_reason`

> Summary: Pauses or unpauses as the named operator/admin, with an optional reason used only when `paused` is `true`.

```
set_paused_as_with_reason(env: Env, actor: Address, paused: bool, reason: Option<String>)
```

Pauses or unpauses as the named operator/admin. When `paused` is `true`, `reason` follows the same 128-byte cap and provenance rules as [`pause_contract_with_reason`](#pause_contract_with_reason); when `paused` is `false`, any supplied reason is ignored and existing provenance is cleared.

### `set_operator`

> Summary: Admin assigns or clears the emergency operator role.

```
set_operator(env: Env, operator: Option<Address>)
```

Admin assigns or clears the emergency operator role.

### `get_operator`

```
get_operator(env: Env) -> Option<Address>
```

See the contract source for behavior.

### `get_max_pause_seconds`

> Summary: Returns the admin-configured maximum pause duration in seconds. Returns `0` when no limit has been set, which preserves backward- compatible behavior (indefinite pauses are allowed).

```
get_max_pause_seconds(env: Env) -> u64
```

Returns the admin-configured maximum pause duration in seconds.
Returns `0` when no limit has been set, which preserves backward-
compatible behavior (indefinite pauses are allowed).

### `set_max_pause_seconds`

```
set_max_pause_seconds(env: Env, max_seconds: u64)
```

Admin-only: sets the maximum permitted pause duration in seconds.

When `max_seconds` is `0`, the cap is removed and indefinite pauses
are allowed again (backward-compatible default). A positive value
causes `pause` to cap its expiry at `now + max_seconds` and
`pause_until` to reject calls where `expiry - now > max_seconds`.

This setting does not retroactively shorten existing pauses.

## Units & Conversions

All amounts are in **stroops** — the smallest unit of a Stellar token.

| Amount        | Stroops    |
| ------------- | ---------- |
| 1 XLM         | 10,000,000 |
| 0.5 XLM       | 5,000,000  |
| 0.0000001 XLM | 1          |

All intervals are in **seconds**.

| Interval | Seconds   |
| -------- | --------- |
| 1 day    | 86,400    |
| 1 week   | 604,800   |
| 30 days  | 2,592,000 |

---

## Events Reference

All events can be indexed by listening to the Stellar RPC event stream for the FlowPay contract ID.

For a complete reference of all events with detailed schemas and examples, see [EVENTS.md](./EVENTS.md). For consumption patterns (polling, deduplication, reaction, reliability), see [EVENT-DRIVEN-GUIDE.md](./EVENT-DRIVEN-GUIDE.md).

| Event name                 | Topic                                                    | Data                                  |
| -------------------------- | -------------------------------------------------------- | ------------------------------------- |
| `subscribed`               | `("subscribed", user_address)`                           | `(merchant, amount, interval)`        |
| `charged`                  | `("charged", user_address)`                              | `(merchant, amount, timestamp)`       |
| `pay_per_use`              | `("pay_per_use", user_address)`                          | `(merchant, amount)`                  |
| `cancelled`                | `("cancelled", user_address)`                            | `()`                                  |
| `paused`                   | `("paused", user_address)`                               | `()`                                  |
| `resumed`                  | `("resumed", user_address)`                              | `()`                                  |
| `referred`                 | `("referred", user_address)`                             | `referrer_address`                    |
| `subscription_transferred` | `("subscription_transferred", from_address, to_address)` | `(merchant, amount, interval, token)` |
| `subscription_repaired`    | `("subscription_repaired", user_address)`                | `fixed_inconsistencies: u32`          |
| `subscriber_index_cleared` | `("subscriber_index_cleared", user_address)` | `index: u64` |

---

## Error Codes

All error conditions are returned as `ContractError` values. Client SDKs can decode these programmatically. Each variant is identified by its `u32` discriminant.

For the complete error codes reference with detailed recovery steps and prevention guidance, see [ERROR-CODES.md](./ERROR-CODES.md).

## Merchant fee overrides and emergency operator

`set_merchant_fee_bps(env, merchant, bps: Option<u32>)` is admin-only. The configured rate must be within the current `MinFeeBps` / `MaxFeeBps`; pass `None` to clear the override and inherit the global rate. `get_merchant_fee_bps` returns the override and `get_effective_fee_bps` returns the applied rate. Successful `charged` event payloads include `fee_bps`.

`set_operator(env, operator: Option<Address>)` is admin-only and emits `operator_changed`. The designated operator is stop-only: via the `_as` entrypoints, it may pause the contract and freeze merchants, but cannot unpause or unfreeze. Those reversal actions, all parameter changes, fee setters, and upgrade methods remain admin-only.

## Referral reward withdrawals

The default referral policy reserves 10% of each protocol fee for the first 12 successful recurring charges. Admins configure it with `set_referral_reward_policy(bps, max_charges)`; `bps` is capped at 5,000. `get_referral_reward_balance(token, referrer)` reports the token-specific claim. `withdraw_referral_rewards(token, referrer)` requires referrer authorization and transfers the accrued balance from the contract reserve.
