---
verified_against: 0.1.0
---

# Contract API Reference

This document tracks the public contract surface in [contract/src/lib.rs](../contract/src/lib.rs). For error codes, see [ERROR-CODES.md](./ERROR-CODES.md), which contains the CONTRACT-34 table. For events, see [EVENTS.md](./EVENTS.md). For the propose/commit and propose/accept pattern shared by `transfer_admin`/`accept_admin`, `propose_fee`/`commit_fee`, `propose_grace_period`/`commit_grace_period`, and `propose_upgrade`/`commit_upgrade`, see [architecture/TWO-STEP-AUTH.md](./architecture/TWO-STEP-AUTH.md). **For the batch-size and page-size limits enforced by the batch and pagination entrypoints, see [LIMITS.md](./LIMITS.md), which tabulates every cap from a single source of truth in [contract/src/caps.rs](../contract/src/caps.rs).**

**Documentation convention.** This file is the single source of truth for published long-form API documentation. `///` comments on `#[contractimpl]` functions stay short (they are compiled into the on-chain spec and consume WASM bytes); plain `//` comments in the source are local implementation notes, not published docs. Every public entry point has exactly one `###` section under [Functions](#functions), grouped by category. Each section starts with `> Summary: ...`, which must match the first `///` paragraph in source, and then follows the [entry template](#entry-template). `node scripts/check-contract-api.mjs` fails when a public entry point has no section here or when that summary drifts.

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
  - [SubscriptionHealth](#subscriptionhealth)
  - [DailyLimitStatus](#dailylimitstatus)
  - [ContractConfig](#contractconfig)
  - [CancelResult](#cancelresult)
- [Functions](#functions)
  - [Entry template](#entry-template)
  - [Initialization and Upgrades](#initialization-and-upgrades) — 11 entry points
    - [initialize](#initialize)
    - [set\_initial\_admin](#set_initial_admin)
    - [propose\_upgrade](#propose_upgrade)
    - [cancel\_pending\_upgrade](#cancel_pending_upgrade)
    - [commit\_upgrade](#commit_upgrade)
    - [get\_pending\_upgrade](#get_pending_upgrade)
    - [migrate](#migrate)
    - [finalize\_migration](#finalize_migration)
    - [get\_migration\_progress](#get_migration_progress)
    - [get\_schema\_version](#get_schema_version)
    - [get\_version](#get_version)
  - [Creating Subscriptions](#creating-subscriptions) — 5 entry points
    - [subscribe](#subscribe)
    - [subscribe\_with\_params](#subscribe_with_params)
    - [subscribe\_with\_metadata](#subscribe_with_metadata)
    - [subscribe\_with\_end\_conditions](#subscribe_with_end_conditions)
    - [subscribe\_additional](#subscribe_additional)
  - [Managing Subscriptions](#managing-subscriptions) — 16 entry points
    - [cancel](#cancel)
    - [cancel\_subscription](#cancel_subscription)
    - [cancel\_and\_refund\_prorated](#cancel_and_refund_prorated)
    - [pause](#pause)
    - [pause\_until](#pause_until)
    - [resume](#resume)
    - [extend\_trial](#extend_trial)
    - [skip\_next\_charge](#skip_next_charge)
    - [refund\_last\_charge](#refund_last_charge)
    - [transfer\_subscription](#transfer_subscription)
    - [set\_subscription\_amount](#set_subscription_amount)
    - [set\_subscription\_interval](#set_subscription_interval)
    - [batch\_pause\_subscriptions](#batch_pause_subscriptions)
    - [batch\_cancel](#batch_cancel)
    - [set\_metadata](#set_metadata)
    - [clear\_metadata](#clear_metadata)
  - [Charging](#charging) — 6 entry points
    - [charge](#charge)
    - [charge\_with\_tip](#charge_with_tip)
    - [charge\_subscription](#charge_subscription)
    - [batch\_charge](#batch_charge)
    - [set\_keeper\_tip\_bps](#set_keeper_tip_bps)
    - [get\_keeper\_tip\_bps](#get_keeper_tip_bps)
  - [Pay-Per-Use](#pay-per-use) — 4 entry points
    - [pay\_per\_use](#pay_per_use)
    - [pay\_per\_use\_to](#pay_per_use_to)
    - [pay\_per\_use\_with\_nonce](#pay_per_use_with_nonce)
    - [pay\_per\_use\_subscription](#pay_per_use_subscription)
  - [Simulation and Scheduling](#simulation-and-scheduling) — 10 entry points
    - [simulate\_charge](#simulate_charge)
    - [simulate\_pay\_per\_use](#simulate_pay_per_use)
    - [simulate\_pay\_per\_use\_to](#simulate_pay_per_use_to)
    - [get\_batch\_charge\_estimate](#get_batch_charge_estimate)
    - [get\_charges\_due\_between](#get_charges_due_between)
    - [get\_next\_charge\_batch](#get_next_charge_batch)
    - [is\_charge\_due](#is_charge_due)
    - [next\_charge\_at](#next_charge_at)
    - [next\_charge\_at\_by\_id](#next_charge_at_by_id)
    - [get\_required\_allowance](#get_required_allowance)
  - [Subscription Queries](#subscription-queries) — 13 entry points
    - [get\_subscription](#get_subscription)
    - [get\_subscriptions](#get_subscriptions)
    - [get\_subscription\_by\_id](#get_subscription_by_id)
    - [get\_subscription\_ids](#get_subscription_ids)
    - [get\_subscription\_age](#get_subscription_age)
    - [get\_subscription\_terms](#get_subscription_terms)
    - [get\_subscription\_token](#get_subscription_token)
    - [get\_subscriber\_merchant](#get_subscriber_merchant)
    - [get\_subscription\_health](#get_subscription_health)
    - [get\_trial\_end](#get_trial_end)
    - [get\_storage\_footprint](#get_storage_footprint)
    - [get\_metadata](#get_metadata)
    - [get\_subscription\_label](#get_subscription_label)
  - [Subscriber Index](#subscriber-index) — 7 entry points
    - [get\_active\_count](#get_active_count)
    - [get\_subscriber\_count](#get_subscriber_count)
    - [get\_subscriber\_at](#get_subscriber_at)
    - [get\_subscriber\_page](#get_subscriber_page)
    - [get\_active\_subscriber\_page](#get_active_subscriber_page)
    - [clear\_subscriber\_index\_entry](#clear_subscriber_index_entry)
    - [extend\_subscriber\_index\_ttl](#extend_subscriber_index_ttl)
  - [Storage TTL Maintenance](#storage-ttl-maintenance) — 6 entry points
    - [bump\_instance\_ttl](#bump_instance_ttl)
    - [extend\_subscription\_ttl](#extend_subscription_ttl)
    - [bump\_subscription](#bump_subscription)
    - [batch\_extend\_subscription\_ttl](#batch_extend_subscription_ttl)
    - [bump\_subscription\_by\_id](#bump_subscription_by_id)
    - [extend\_merchant\_state\_ttl](#extend_merchant_state_ttl)
  - [Merchant Whitelist](#merchant-whitelist) — 14 entry points
    - [add\_merchant](#add_merchant)
    - [remove\_merchant](#remove_merchant)
    - [whitelist\_batch\_add](#whitelist_batch_add)
    - [whitelist\_batch\_remove](#whitelist_batch_remove)
    - [set\_whitelist\_enabled](#set_whitelist_enabled)
    - [get\_whitelist\_enabled](#get_whitelist_enabled)
    - [is\_whitelist\_enabled](#is_whitelist_enabled)
    - [is\_merchant\_whitelisted](#is_merchant_whitelisted)
    - [get\_whitelist\_page](#get_whitelist_page)
    - [get\_whitelist\_size](#get_whitelist_size)
    - [get\_merchant\_page](#get_merchant_page)
    - [get\_merchant\_statuses](#get_merchant_statuses)
    - [get\_max\_whitelist\_batch\_size](#get_max_whitelist_batch_size)
    - [set\_max\_whitelist\_batch\_size](#set_max_whitelist_batch_size)
  - [Merchant Settings and Freezing](#merchant-settings-and-freezing) — 15 entry points
    - [set\_merchant\_fee\_recipient](#set_merchant_fee_recipient)
    - [get\_merchant\_fee\_recipient](#get_merchant_fee_recipient)
    - [set\_merchant\_fee\_bps](#set_merchant_fee_bps)
    - [get\_merchant\_fee\_bps](#get_merchant_fee_bps)
    - [get\_effective\_fee\_bps](#get_effective_fee_bps)
    - [set\_merchant\_max\_per\_use](#set_merchant_max_per_use)
    - [get\_merchant\_max\_per\_use](#get_merchant_max_per_use)
    - [set\_merchant\_profile](#set_merchant_profile)
    - [get\_merchant\_profile](#get_merchant_profile)
    - [freeze\_merchant](#freeze_merchant)
    - [unfreeze\_merchant](#unfreeze_merchant)
    - [freeze\_merchant\_as](#freeze_merchant_as)
    - [unfreeze\_merchant\_as](#unfreeze_merchant_as)
    - [get\_merchant\_freeze\_reason](#get_merchant_freeze_reason)
    - [is\_merchant\_frozen](#is_merchant_frozen)
  - [Merchant Revenue and Analytics](#merchant-revenue-and-analytics) — 16 entry points
    - [get\_merchant\_revenue](#get_merchant_revenue)
    - [withdraw\_merchant\_revenue](#withdraw_merchant_revenue)
    - [get\_merchant\_revenue\_history](#get_merchant_revenue_history)
    - [get\_merchant\_revenue\_summary](#get_merchant_revenue_summary)
    - [clear\_merchant\_revenue\_history](#clear_merchant_revenue_history)
    - [reset\_merchant\_revenue](#reset_merchant_revenue)
    - [bump\_merchant\_revenue\_day](#bump_merchant_revenue_day)
    - [prune\_merchant\_revenue\_days](#prune_merchant_revenue_days)
    - [get\_merchant\_revenue\_day](#get_merchant_revenue_day)
    - [get\_merchant\_revenue\_day\_page](#get_merchant_revenue_day_page)
    - [get\_settled\_token\_revenue](#get_settled_token_revenue)
    - [get\_merchant\_subscriber\_count](#get_merchant_subscriber_count)
    - [get\_merchant\_sub\_count](#get_merchant_sub_count)
    - [get\_merchant\_sub\_counts](#get_merchant_sub_counts)
    - [get\_merchant\_subscribers](#get_merchant_subscribers)
    - [get\_top\_merchants\_by\_subs](#get_top_merchants_by_subs)
  - [Protocol Fees](#protocol-fees) — 8 entry points
    - [get\_fee](#get_fee)
    - [propose\_fee](#propose_fee)
    - [commit\_fee](#commit_fee)
    - [clear\_fee](#clear_fee)
    - [get\_fee\_collector](#get_fee_collector)
    - [get\_total\_protocol\_fees](#get_total_protocol_fees)
    - [set\_fee\_bounds](#set_fee_bounds)
    - [get\_fee\_bounds](#get_fee_bounds)
  - [Referrals](#referrals) — 5 entry points
    - [get\_referral](#get_referral)
    - [get\_referrer](#get_referrer)
    - [set\_referral\_reward\_policy](#set_referral_reward_policy)
    - [get\_referral\_reward\_balance](#get_referral_reward_balance)
    - [withdraw\_referral\_rewards](#withdraw_referral_rewards)
  - [Spending Limits](#spending-limits) — 6 entry points
    - [set\_daily\_limit](#set_daily_limit)
    - [remove\_daily\_limit](#remove_daily_limit)
    - [get\_daily\_limit](#get_daily_limit)
    - [get\_daily\_spent](#get_daily_spent)
    - [get\_day\_start](#get_day_start)
    - [get\_daily\_limit\_status](#get_daily_limit_status)
  - [Administration and Configuration](#administration-and-configuration) — 22 entry points
    - [transfer\_admin](#transfer_admin)
    - [accept\_admin](#accept_admin)
    - [get\_pending\_admin](#get_pending_admin)
    - [get\_admin](#get_admin)
    - [set\_operator](#set_operator)
    - [get\_operator](#get_operator)
    - [get\_token](#get_token)
    - [get\_contract\_config](#get_contract_config)
    - [set\_min\_amount](#set_min_amount)
    - [get\_min\_amount](#get_min_amount)
    - [set\_min\_interval](#set_min_interval)
    - [get\_min\_interval](#get_min_interval)
    - [propose\_grace\_period](#propose_grace_period)
    - [commit\_grace\_period](#commit_grace_period)
    - [get\_grace\_period](#get_grace_period)
    - [set\_max\_batch\_size](#set_max_batch_size)
    - [get\_max\_batch\_size](#get_max_batch_size)
    - [set\_max\_pause\_seconds](#set_max_pause_seconds)
    - [get\_max\_pause\_seconds](#get_max_pause_seconds)
    - [set\_global\_volume\_cap](#set_global_volume_cap)
    - [get\_global\_volume\_cap](#get_global_volume_cap)
    - [get\_global\_volume\_window](#get_global_volume_window)
  - [Pause Control](#pause-control) — 7 entry points
    - [pause\_contract](#pause_contract)
    - [pause\_contract\_with\_reason](#pause_contract_with_reason)
    - [unpause\_contract](#unpause_contract)
    - [set\_contract\_paused\_as](#set_contract_paused_as)
    - [set\_paused\_as\_with\_reason](#set_paused_as_with_reason)
    - [is\_contract\_paused](#is_contract_paused)
    - [get\_pause\_reason](#get_pause_reason)
  - [Charge History and Monitoring](#charge-history-and-monitoring) — 8 entry points
    - [get\_charge\_history](#get_charge_history)
    - [get\_charge\_history\_count](#get_charge_history_count)
    - [get\_charge\_history\_page](#get_charge_history_page)
    - [get\_charge\_history\_ttl](#get_charge_history_ttl)
    - [clear\_charge\_history](#clear_charge_history)
    - [prune\_charge\_history](#prune_charge_history)
    - [get\_protocol\_stats](#get_protocol_stats)
    - [contract\_health\_check](#contract_health_check)
- [Documented but not present in the contract](#documented-but-not-present-in-the-contract)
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
- [Merchant fee overrides and emergency operator](#merchant-fee-overrides-and-emergency-operator)
- [Referral reward withdrawals](#referral-reward-withdrawals)

---

## Bounded API delta (Issue 110)

**NOTE:** This document provides one entry for every public entry point exposed by `#[contractimpl]` in `contract/src/lib.rs` (179 at the time of this revision; `node scripts/check-contract-api.mjs` enforces coverage). The previous scoping note referenced below has been superseded by this comprehensive revision.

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
  pub max_pause_seconds: u64,
  pub max_additional_subscriptions: u32,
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
| `max_pause_seconds`  | `u64`             | Maximum subscription pause duration (0 = unlimited)               |
| `max_additional_subscriptions` | `u32` | Maximum `subscribe_additional` records per subscriber (default 50) |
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

The 179 public entry points are grouped into 18 categories. Within a category they are ordered by lifecycle (creation, mutation, reads); each name is also a stable anchor, for example `#charge`.

### Entry template

Every entry uses the same fields, in this order. Fields that do not apply say `None`.

| Field | Meaning |
| --- | --- |
| `> Summary:` | One line, identical to the first `///` paragraph in `contract/src/lib.rs` (checked by the API guard). |
| **Signature** | The Rust signature copied from `contract/src/lib.rs`. |
| **Parameters** | Name, type and meaning of each argument except `env`. |
| **Returns** | The return value. |
| **Authorization** | Which address must authorize the call, taken from the `require_auth` / `require_admin` sites reachable from the entry point. `None` means any account may call it. |
| **Description** | What the function does, with behavior notes. |
| **Errors** | `ContractError` / `ContractErrorExt` variants that can be raised on a code path reachable from the entry point. Some depend on arguments or state. The numeric codes are defined in [ERROR-CODES.md](./ERROR-CODES.md). |
| **Events** | Event topics published on a code path reachable from the entry point; some are conditional. Payloads are in [EVENTS.md](./EVENTS.md). |
| **Example** | A `soroban contract invoke` command. Placeholders such as `<ADMIN_KEY>` stand for values you supply. |

## Initialization and Upgrades

Deploy-time setup, contract upgrades, schema migration and version reporting.

### `initialize`

> Summary: One-time deploy entrypoint: persists the default SAC token and the contract admin. Admin must authorize this invoke.

**Signature**

```rust
pub fn initialize(env: Env, token: Address, admin: Address);
```

**Parameters**

| Name    | Type      | Description                               |
| ------- | --------- | ----------------------------------------- |
| `token` | `Address` | SAC token used for subscription payments. |
| `admin` | `Address` | Initial contract admin.                   |

Auth: `admin.require_auth()`. The address passed as `admin` (the address being installed) must sign; no existing admin is involved and none can be, because the call only fails once a token is stored (`AlreadyInitialized`). It does not check whether an admin is already set. See the [Security model](./security/SECURITY-MODEL.md#initialization-trust-model).
**Returns**

`()`.

**Authorization**

- `admin` must authorize the call (`admin.require_auth()`).

**Description**

Stores the default SAC token and the admin in one call and records the current schema version. The only guard is that no default token is stored yet (`AlreadyInitialized`). The call does not check whether an admin is already set, and no pre-existing admin authorizes it: the address passed as `admin` must sign, and that is the only authorization. Deploy scripts (`scripts/deploy-pipeline.ts`, `scripts/testnet-setup.ts`) rely on the `initialize(token, admin)` arity and on the typed `AlreadyInitialized` error.

**Errors**

- `AlreadyInitialized` (#1): `initialize` is called after the default token is already stored. Deploy scripts (`deploy-pipeline.ts`, `testnet-setup.ts`) map this typed code rather than a host string panic.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- initialize --token <ADDRESS> --admin <ADDRESS>
```

### `set_initial_admin`

> Summary: Bootstrap-only entrypoint that writes the contract admin when no admin is configured. This is a narrower alternative to [`Self::initialize`]:

**Signature**

```rust
pub fn set_initial_admin(env: Env, admin: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `admin` | `Address` | — |

**Returns**

`()`.

**Authorization**

- `admin` must authorize the call (`admin.require_auth()`).

**Description**

Bootstrap-only path that writes just the admin slot, for partial-recovery or segmented deployments where the token is written separately. It is an initialization step, not an admin-gated operation: there is no admin yet, so the only authorization is the signature of the address being installed as `admin`; an existing admin is not consulted. Once any admin is stored the call fails with `AdminAlreadySet`. Use `initialize` for a standard deployment, which sets the token and admin together.

**Errors**

- `AdminAlreadySet` (#44): `set_initial_admin` is called after an admin has already been stored. Distinct from `AlreadyInitialized` (code 1), which guards `initialize` (token + admin together); this variant covers the narrow bootstrap path where only the admin slot is being set.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_initial_admin --admin <ADDRESS>
```

### `propose_upgrade`

**Signature**

```rust
pub fn propose_upgrade(env: Env, new_wasm_hash: BytesN<32>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `new_wasm_hash` | `BytesN<32>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Queues a WASM hash for the two-step upgrade flow. Auth: admin. The pending
proposal is stored temporarily and refreshed to a 17,280-ledger TTL.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`upg_proposed`](./EVENTS.md#upg_proposed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- propose_upgrade --new_wasm_hash <HEX>
```

### `cancel_pending_upgrade`

**Signature**

```rust
pub fn cancel_pending_upgrade(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Clears the pending upgrade proposal. Auth: admin.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`upg_cancelled`](./EVENTS.md#upg_cancelled)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- cancel_pending_upgrade
```

### `commit_upgrade`

**Signature**

```rust
pub fn commit_upgrade(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Commits the pending WASM hash and clears the proposal. Auth: admin. Panics
with `NoPendingProposal` when the proposal was cancelled or expired.
### `create_plan`

> Summary: Publishes a fixed subscription plan for `merchant` under `plan_id`.

Publishes a merchant-defined subscription plan (issue #1600). See [PLAN-SUBSCRIPTIONS.md](architecture/PLAN-SUBSCRIPTIONS.md).

```
create_plan(env: Env, merchant: Address, plan_id: u64, amount: i128, interval: u64, token: Address) -> SubscriptionPlan
```

`SubscriptionPlan` has `merchant`, `plan_id`, `amount`, `interval`, `token`, `version` (1 at creation), `deprecated`, `created_at`, and `updated_at`.

**Auth:** `merchant.require_auth()`.

**Errors:** `PlanAlreadyExists` (63) if `(merchant, plan_id)` exists; otherwise the same term checks as `subscribe` (`AmountMustBePositive`, `AmountExceedsMaximum`, `IntervalMustBePositive`, `IntervalTooShort`, `IntervalExceedsMaximum`, `InvalidTokenAddress`, `MerchantNotWhitelisted`, `MerchantFrozen`, `ContractPaused`, `InvalidRecipient`). Emits `plan_created`.

### `update_plan`

> Summary: Replaces an active plan's terms and increments its version. Existing subscribers keep the terms and version they subscribed under.

```
update_plan(env: Env, merchant: Address, plan_id: u64, amount: i128, interval: u64, token: Address) -> SubscriptionPlan
```

Replaces the plan's terms and increments `version`. Existing subscribers keep the terms and version they subscribed under. Deprecated plans cannot be updated.

**Auth:** `merchant.require_auth()`. **Errors:** `PlanNotFound` (62), `PlanDeprecated` (64), and the same term checks as `create_plan`. Emits `plan_updated`.

### `deprecate_plan`

> Summary: Stops new subscribers from joining a plan. Existing subscriptions stay active and chargeable. A deprecated plan cannot be updated.

```
deprecate_plan(env: Env, merchant: Address, plan_id: u64)
```

Blocks new subscribers and further updates. Existing subscriptions stay active and chargeable. Terminal and idempotent; emits `plan_deprecated` only on the first call.

**Auth:** `merchant.require_auth()`. **Errors:** `PlanNotFound` (62).

### `subscribe_to_plan`

> Summary: Subscribes `user` to a merchant's plan using the contract's stored terms. Later plan updates do not change this subscription.

```
subscribe_to_plan(env: Env, user: Address, merchant: Address, plan_id: u64)
```

Subscribes `user` using the plan's current `amount`, `interval`, and `token` from storage. The subscriber cannot pass different terms. Validations and side effects match `subscribe`, and the contract stores a `PlanBinding { merchant, plan_id, version }` readable with `get_subscription_plan`. Later plan updates do not change this subscription.

**Auth:** `user.require_auth()`. **Errors:** `PlanNotFound` (62), `PlanDeprecated` (64), plus the `subscribe` validation and allowance errors. Emits `subscribed` and `plan_subscribed`.

### `get_plan`

> Summary: Returns a published plan, or `None` when `(merchant, plan_id)` has no record. Read-only.

```
get_plan(env: Env, merchant: Address, plan_id: u64) -> Option<SubscriptionPlan>
```

Read-only lookup. No auth.

### `get_subscription_plan`

> Summary: Returns the plan version bound to `user`'s primary subscription, or `None` for a subscription created by `subscribe`.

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

**Errors**

- `NoPendingProposal` (#23): A two-step commit is attempted without a pending proposal.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`upgrade`](./EVENTS.md#upgrade)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- commit_upgrade
```

### `get_pending_upgrade`

> Summary: Returns the pending WASM hash queued for the two-step upgrade flow, or `None` if no upgrade has been proposed.

**Signature**

```rust
pub fn get_pending_upgrade(env: Env) -> Option<BytesN<32>>;
```

**Parameters**

None.

**Returns**

`Option<BytesN<32>>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns the pending upgrade hash, or `None` when no proposal exists. Auth: none.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_pending_upgrade
```

### `migrate`

> Summary: Migrates the listed accounts toward the latest schema version. Admin only.

**Signature**

```rust
pub fn migrate(env: Env, users: Vec<Address>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).
- Note: admin (`require_auth` on the stored admin).

**Description**

Migrates the listed accounts in batches. It is idempotent per account: an account
that an earlier batch already processed is skipped, so re-sending a batch is safe.
Each processed account counts once toward `get_migration_progress().migrated_accounts`.

**`migrate` does not advance the schema version.** It stays at its pre-upgrade value
until `finalize_migration` succeeds, so `SchemaMigrationRequired` (42) keeps blocking
new subscriptions during the run.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `SubscriptionIdAlreadyExists` (#56): A live record already occupies the next allocated subscription ID.

Documented notes: `NotInitialized` (7) when no admin is set; admin auth failures panic.

**Events**

- [`migration_progress`](./EVENTS.md#migration_progress)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- migrate --users '["<USER_ADDRESS>"]'
```

### `finalize_migration`

> Summary: Completes the schema migration. Admin only.

**Signature**

```rust
pub fn finalize_migration(env: Env, expected_total: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `expected_total` | `u64` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Advances the schema version to the current version, which unblocks new subscriptions.
It succeeds only when `migrated_accounts >= expected_total`, where `expected_total` is
the number of accounts the operator believes need migrating. Once complete, repeated
calls do nothing and emit nothing. On success it emits
[`migration_completed`](./EVENTS.md#migration_completed).

processed.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `MigrationIncomplete` (#52): `finalize_migration` while fewer accounts have been migrated than the operator-supplied total, so the schema version cannot be advanced.

Documented notes: `MigrationIncomplete` (52) when fewer than `expected_total` accounts have been

**Events**

- [`migration_completed`](./EVENTS.md#migration_completed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- finalize_migration --expected_total 1200
```

### `get_migration_progress`

> Summary: Returns the migration progress: stored schema version, target version, accounts processed so far, and whether the migration is complete. Read-only, no auth required.

**Signature**

```rust
pub fn get_migration_progress(env: Env) -> migration::MigrationProgress;
```

**Parameters**

None.

**Returns**

`migration::MigrationProgress`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns a struct with `schema_version`, `target_version`, `migrated_accounts` (u64) and
`complete` (bool). Use `migrated_accounts` as the resume position when feeding the
operator's account list to `migrate`. [`scripts/migrate-contract.ts`](../scripts/migrate-contract.ts)
does this.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_migration_progress
```

### `get_schema_version`

> Summary: Returns the current storage schema version.

**Signature**

```rust
pub fn get_schema_version(env: Env) -> u32;
```

**Parameters**

None.

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the [full reference entry below](#get_schema_version).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_schema_version
```

### `get_version`

> Summary: Returns the release version of the running WASM (the `version` in `contract/Cargo.toml`, embedded at build time). Unlike `get_schema_version`, which tracks the storage layout, this ties a deployed contract to a release. Read-only, no auth required.

**Signature**

```rust
pub fn get_version(env: Env) -> String;
```

**Parameters**

None.

**Returns**

`String`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns the release semver of the running WASM, embedded at build time from `contract/Cargo.toml` (`env!("CARGO_PKG_VERSION")`). The same value is returned as `version` in [`get_contract_config`](#get_contract_config). `get_schema_version` tracks the storage layout; `get_version` ties a deployed contract to a release. `scripts/deploy-pipeline.ts` reads it and records it in `deployments/manifest.json` as `contractVersion`.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_version
```

---

## Creating Subscriptions

Subscriber entry points that create a subscription, including the additional-subscription slots.

### `subscribe`

> Summary: Creates or replaces a recurring subscription for `user`.

**Signature**

```rust
pub fn subscribe(
    env: Env,
    user: Address,
    merchant: Address,
    amount: i128,
    interval: u64,
    token: Address,
    trial_period: Option<u64>,
    referrer: Option<Address>,
);
```

**Parameters**

| Name           | Type              | Description                                |
| -------------- | ----------------- | ------------------------------------------ |
| `user`         | `Address`         | Subscriber and transaction signer.         |
| `merchant`     | `Address`         | Merchant receiving funds.                  |
| `amount`       | `i128`            | Recurring amount in stroops.               |
| `interval`     | `u64`             | Billing interval in seconds.               |
| `token`        | `Address`         | Token contract used for this subscription. |
| `trial_period` | `Option<u64>`     | Optional delay before the first charge.    |
| `referrer`     | `Option<Address>` | Optional referrer address.                 |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `InvalidTokenAddress` (#12): The token address is not a contract.
- `MerchantFrozen` (#22): Attempting to subscribe to a frozen merchant.
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `MetadataLabelTooLong` (#14): The metadata label exceeds the 64-byte length limit.
- `SchemaMigrationRequired` (#42): A state-mutating operation is attempted before all storage entries required by the current WASM schema are migrated.
- `SelfReferral` (#11): A user attempts to refer themselves.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `InvalidEndCondition` (#61): `subscribe_with_end_conditions` when `max_cycles` is `Some(0)` or `end_at` is not in the future.
- `TrialAlreadyUsed` (#51): `subscribe`/`subscribe_with_referral` requests a trial for a (user, merchant) pair that has already consumed its one trial.

Documented notes: `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::IntervalMustBePositive`, `ContractError::MerchantNotWhitelisted`, `ContractError::ContractPausedError`, `ContractError::InvalidTokenAddress`, `ContractError::IntervalTooShort`, `ContractError::InsufficientAllowance`.

**Events**

- [`metadata_set`](./EVENTS.md#metadata_set)
- [`referred`](./EVENTS.md#referred)
- [`subscribed`](./EVENTS.md#subscribed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS> --amount 50000000 --interval 2592000 --token <TOKEN_ADDRESS>
```

### `subscribe_with_params`

> Summary: This is the canonical subscription entrypoint. The legacy `subscribe`, `subscribe_with_metadata`, and `subscribe_with_end_conditions` methods remain available as wrappers.

**Signature**

```rust
pub fn subscribe_with_params(env: Env, user: Address, params: SubscribeParams);
```

**Parameters**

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

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).
- Note: Errors and side effects match the corresponding

**Description**

The canonical subscription entrypoint accepts a `SubscribeParams` contract
type, combining the base subscription fields with optional trial, referral,
fixed-term, and metadata settings. Existing `subscribe`,
`subscribe_with_metadata`, and `subscribe_with_end_conditions` entrypoints
remain available and delegate through this path.

legacy entrypoints; an invalid end condition or metadata label returns the
same contract error as its legacy counterpart.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `InvalidTokenAddress` (#12): The token address is not a contract.
- `MerchantFrozen` (#22): Attempting to subscribe to a frozen merchant.
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `MetadataLabelTooLong` (#14): The metadata label exceeds the 64-byte length limit.
- `SchemaMigrationRequired` (#42): A state-mutating operation is attempted before all storage entries required by the current WASM schema are migrated.
- `SelfReferral` (#11): A user attempts to refer themselves.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `InvalidEndCondition` (#61): `subscribe_with_end_conditions` when `max_cycles` is `Some(0)` or `end_at` is not in the future.
- `TrialAlreadyUsed` (#51): `subscribe`/`subscribe_with_referral` requests a trial for a (user, merchant) pair that has already consumed its one trial.

**Events**

- [`metadata_set`](./EVENTS.md#metadata_set)
- [`referred`](./EVENTS.md#referred)
- [`subscribed`](./EVENTS.md#subscribed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe_with_params --user <ADDRESS> --params '<SubscribeParams as JSON>'
```

### `subscribe_with_metadata`

**Signature**

```rust
pub fn subscribe_with_metadata(
    env: Env,
    user: Address,
    merchant: Address,
    amount: i128,
    interval: u64,
    token: Address,
    trial_period: Option<u64>,
    referrer: Option<Address>,
    label: String,
);
```

**Parameters**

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

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `InvalidTokenAddress` (#12): The token address is not a contract.
- `MerchantFrozen` (#22): Attempting to subscribe to a frozen merchant.
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `MetadataLabelTooLong` (#14): The metadata label exceeds the 64-byte length limit.
- `SchemaMigrationRequired` (#42): A state-mutating operation is attempted before all storage entries required by the current WASM schema are migrated.
- `SelfReferral` (#11): A user attempts to refer themselves.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `InvalidEndCondition` (#61): `subscribe_with_end_conditions` when `max_cycles` is `Some(0)` or `end_at` is not in the future.
- `TrialAlreadyUsed` (#51): `subscribe`/`subscribe_with_referral` requests a trial for a (user, merchant) pair that has already consumed its one trial.

**Events**

- [`metadata_set`](./EVENTS.md#metadata_set)
- [`referred`](./EVENTS.md#referred)
- [`subscribed`](./EVENTS.md#subscribed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe_with_metadata --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS> --amount 50000000 --interval 2592000 --token <TOKEN_ADDRESS> --label pro
```

### `subscribe_with_end_conditions`

> Summary: Creates a fixed-term subscription with optional `max_cycles` and/or `end_at` end conditions (issue #1400).

**Signature**

```rust
pub fn subscribe_with_end_conditions(
    env: Env,
    user: Address,
    merchant: Address,
    amount: i128,
    interval: u64,
    token: Address,
    trial_period: Option<u64>,
    referrer: Option<Address>,
    max_cycles: Option<u32>,
    end_at: Option<u64>,
);
```

**Parameters**

| Name         | Type          | Description |
| ------------ | ------------- | ----------- |
| `max_cycles` | `Option<u32>` | Number of scheduled charges to collect. The charge that reaches it deactivates the subscription. `None` = no limit. |
| `end_at`     | `Option<u64>` | Unix timestamp. Charges after it are rejected; a charge at or after it deactivates the subscription. `None` = no end date. |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

Same as [`subscribe`](#subscribe), plus optional end conditions for a fixed-term subscription (issue #1400).

```
subscribe_with_end_conditions(env: Env, user: Address, merchant: Address, amount: i128, interval: u64,
    token: Address, trial_period: Option<u64>, referrer: Option<Address>,
    max_cycles: Option<u32>, end_at: Option<u64>)
```

All other parameters match `subscribe`.

**Behavior:**

- The conditions are stored as `SubscriptionTerms` under their own key, not on `Subscription`, so records written by earlier versions decode unchanged. Read them with [`get_subscription_terms`](#get_subscription_terms).
- Every subscribe replaces the terms. A plain `subscribe` clears them, so the subscription is open-ended again.
- On completion the subscription goes `active = false`, the active/merchant counters and subscriber indexes are updated exactly as on `cancel`, and `sub_completed(user) -> total_charges` is emitted.
- Once an end condition is reached, `charge`/`charge_with_tip` fail with `SubscriptionInactive` (5); `batch_charge`, `get_batch_charge_estimate` and `simulate_charge` report `Inactive`.
- `get_subscription_health(user).remaining_cycles` reports `max_cycles - charges_made` (or `None` without a cycle limit).

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `InvalidTokenAddress` (#12): The token address is not a contract.
- `MerchantFrozen` (#22): Attempting to subscribe to a frozen merchant.
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `MetadataLabelTooLong` (#14): The metadata label exceeds the 64-byte length limit.
- `SchemaMigrationRequired` (#42): A state-mutating operation is attempted before all storage entries required by the current WASM schema are migrated.
- `SelfReferral` (#11): A user attempts to refer themselves.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `InvalidEndCondition` (#61): `subscribe_with_end_conditions` when `max_cycles` is `Some(0)` or `end_at` is not in the future.
- `TrialAlreadyUsed` (#51): `subscribe`/`subscribe_with_referral` requests a trial for a (user, merchant) pair that has already consumed its one trial.

Documented notes: everything `subscribe` returns, plus `InvalidEndCondition` (61) when `max_cycles == Some(0)` or `end_at <= now`.

**Events**

- [`metadata_set`](./EVENTS.md#metadata_set)
- [`referred`](./EVENTS.md#referred)
- [`subscribed`](./EVENTS.md#subscribed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe_with_end_conditions --user <ADDRESS> --merchant <ADDRESS> --amount <I128> --interval <U64> --token <ADDRESS>
```

### `subscribe_additional`

> Summary: Creates an independent subscription. ID zero addresses the legacy slot.

**Signature**

```rust
pub fn subscribe_additional(
    env: Env,
    user: Address,
    merchant: Address,
    amount: i128,
    interval: u64,
    token: Address,
    trial_period: Option<u64>,
) -> u64;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `merchant` | `Address` | — |
| `amount` | `i128` | — |
| `interval` | `u64` | — |
| `token` | `Address` | — |
| `trial_period` | `Option<u64>` | — |

**Returns**

`u64`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `InvalidTokenAddress` (#12): The token address is not a contract.
- `MerchantFrozen` (#22): Attempting to subscribe to a frozen merchant.
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `SchemaMigrationRequired` (#42): A state-mutating operation is attempted before all storage entries required by the current WASM schema are migrated.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `SubscriptionIdAlreadyExists` (#56): A live record already occupies the next allocated subscription ID.

**Events**

- [`sub_id_created`](./EVENTS.md#sub_id_created)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- subscribe_additional --user <ADDRESS> --merchant <ADDRESS> --amount <I128> --interval <U64> --token <ADDRESS>
```

---

## Managing Subscriptions

Subscriber and admin operations on an existing subscription: cancel, pause, resume, trial, skip, refund, transfer and edits.

### `cancel`

> Summary: Cancels `user`'s active subscription.

**Signature**

```rust
pub fn cancel(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.

**Events**

- [`cancelled`](./EVENTS.md#cancelled)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- cancel --user <USER_ADDRESS>
```

### `cancel_subscription`

**Signature**

```rust
pub fn cancel_subscription(env: Env, user: Address, id: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.

**Events**

- [`cancelled`](./EVENTS.md#cancelled)
- [`sub_id_cancelled`](./EVENTS.md#sub_id_cancelled)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- cancel_subscription --user <ADDRESS> --id <U64>
```

### `cancel_and_refund_prorated`

> Summary: Marks subscription as inactive, calculates prorated amount based on time since last charge, transfers refund to subscriber, and decrements merchant revenue.

> **Note:** `contract/src/lib.rs` currently defines this entry point twice with different signatures (the second takes only `user` and returns `i128`), and the contract crate does not compile until one definition is removed. The signature above is the first definition.

**Signature**

```rust
pub fn cancel_and_refund_prorated(env: Env, user: Address, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `merchant` | `Address` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).
- `merchant` must authorize the call (`merchant.require_auth()`).

**Description**

See the summary above.

**Errors**

- `InsufficientMerchantBalance` (#40): The merchant cannot fund the requested refund.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `RefundAmountMustBePositive` (#39): Prorated cancellation would produce no refund.
- `RefundMerchantMismatch` (#38): A refund is requested by a merchant different from the subscription merchant.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionNotActive` (#16): Attempting to operate on a subscription that is not active.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `ZeroBalanceAvailable` (#21): A merchant attempts to withdraw with no accrued revenue.

**Events**

- [`cancelled_with_refund`](./EVENTS.md#cancelled_with_refund)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- cancel_and_refund_prorated --user <ADDRESS> --merchant <ADDRESS>
```

### `pause`

> Summary: Pauses `user`'s subscription without cancelling it.

**Signature**

```rust
pub fn pause(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

When the admin has set a pause cap ([`set_max_pause_seconds`](#set_max_pause_seconds)), `pause` stores an expiry of `now + max_pause_seconds`, and the subscription auto-resumes on the first charge at or after it. With no cap (the default) the pause is indefinite.

**Errors**

- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.

**Events**

- [`paused`](./EVENTS.md#paused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pause --user <USER_ADDRESS>
```

### `pause_until`

> Summary: Pauses `user`'s subscription until a specific expiry timestamp.

**Signature**

```rust
pub fn pause_until(env: Env, user: Address, expiry: u64);
```

**Parameters**

| Name     | Type      | Description                                                                   |
| -------- | --------- | ----------------------------------------------------------------------------- |
| `user`   | `Address` | Subscriber and signer.                                                        |
| `expiry` | `u64`     | Unix ledger timestamp; must be **strictly greater than** current ledger time. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

Bounded user pause. The subscription auto-resumes on a later `charge` or `batch_charge` when ledger time `>= expiry`. Like indefinite [`pause`](#pause), this sets `paused = true` and leaves `active = true` — pausing never deactivates a subscription (issue #1009; `active = false` is reserved for cancellation). The call also TTL-extends both the `Subscription` and `PauseExpiry` entries so they archive together.

**Success behavior:** writes the subscription, stores pause expiry internally, emits `paused` (`("paused", user)`). See [`EVENTS.md`](./EVENTS.md).

| Condition       | Code | Symbol                  |
| --------------- | ---- | ----------------------- |
| `expiry <= now` | 27   | `InvalidPauseExpiry`    |
| `expiry - now > max_pause_seconds` (cap set) | 60 | `PauseExceedsMaxDuration` |
| No subscription | 4    | `NoSubscriptionFound`   |
| `!sub.active`   | 16   | `SubscriptionNotActive` |

**Pause-expiry read API:** there is **no** public `get_pause_expiry`, `get_pause`, or `paused_until` contract method. Expiry is stored via internal `storage::set_pause_expiry` / `storage::get_pause_expiry` only.

For the full pause state model, auto-resume semantics, TTL considerations, and keeper/indexer guidance see [architecture/PAUSE-LIFECYCLE.md](./architecture/PAUSE-LIFECYCLE.md).

**Errors**

- `InvalidPauseExpiry` (#27): Pause_until expiry_timestamp is not strictly in the future.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionNotActive` (#16): Attempting to operate on a subscription that is not active.
- `PauseExceedsMaxDuration` (#60): `pause` or `pause_until` would exceed the admin-configured `max_pause_seconds`. Never returned while the cap is 0 (the default).

**Events**

- [`pause_until`](./EVENTS.md#pause_until)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pause_until --user <ADDRESS> --expiry <U64>
```

### `resume`

> Summary: Resumes `user`'s paused subscription.

**Signature**

```rust
pub fn resume(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `ResumeGraceLapsed` (#43): Resume is attempted after the subscription grace period elapsed.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.

**Events**

- [`resumed`](./EVENTS.md#resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- resume --user <USER_ADDRESS>
```

### `extend_trial`

> Summary: Extends an active subscription's trial period (or delays next charge) by adding `additional_seconds` to its `last_charged` timestamp.

**Signature**

```rust
pub fn extend_trial(env: Env, user: Address, additional_seconds: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `additional_seconds` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `TrialExtensionExceedsMaximum` (#48): A trial extension exceeds `MAX_TRIAL_EXTENSION` or would push the trial end beyond `MAX_TOTAL_TRIAL` from the current ledger time.

**Events**

- [`trial_extended`](./EVENTS.md#trial_extended)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- extend_trial --user <ADDRESS> --additional_seconds <U64>
```

### `skip_next_charge`

> Summary: Skips exactly one upcoming billing cycle for `user` without pausing or cancelling the subscription.

**Signature**

```rust
pub fn skip_next_charge(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description            |
| ------ | --------- | ---------------------- |
| `user` | `Address` | Subscriber and signer. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

Skips exactly one upcoming billing cycle without pausing or cancelling. Advances `last_charged` by one `interval`, so `next_charge_at` moves one full interval later.

**Abuse limit:** at most one skip per billing interval. The previous skip timestamp is stored in `LastSkipAt(user)`; a second call before `last_skip + interval` fails with `SkipCooldownActive` (#54).

**Side effects:** overwrites `last_charged`, stores `LastSkipAt(user)`, refreshes the subscription TTL, and emits `charge_skipped`.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SkipCooldownActive` (#49): `skip_next_charge` is called again before the cooldown of one full billing interval has elapsed since the previous skip.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.

Documented notes: `NoSubscriptionFound` (#4), `SubscriptionInactive` (#5), `SubscriptionPaused` (#17), `SkipCooldownActive` (#54), `ArithmeticOverflow` (#36).

**Events**

- [`charge_skipped`](./EVENTS.md#charge_skipped)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- skip_next_charge --user <USER_ADDRESS>
```

### `refund_last_charge`

> Summary: Merchant-initiated refund of the subscriber's most recent scheduled charge, **without** cancelling the subscription.

> **Note:** `contract/src/lib.rs` currently defines this entry point twice with different signatures (the second returns `i128`), and the contract crate does not compile until one definition is removed. The signature above is the first definition, which matches the behavior documented here.

**Signature**

```rust
pub fn refund_last_charge(env: Env, user: Address, merchant: Address);
```

**Parameters**

| Name       | Type      | Description                                            |
| ---------- | --------- | ------------------------------------------------------ |
| `user`     | `Address` | Subscriber receiving the refund.                       |
| `merchant` | `Address` | Subscription's merchant; must sign and fund the refund. |

**Returns**

`()`.

**Authorization**

- `merchant` must authorize the call (`merchant.require_auth()`).
- Note: Only the subscription's own merchant may refund (`RefundMerchantMismatch`, #38).

**Description**

Merchant-initiated refund of the subscriber's most recent **scheduled** charge. Unlike `cancel_and_refund_prorated`, this does **not** cancel the subscription: the subscriber keeps the plan and the next cycle charges normally.

**Behavior:** transfers the recorded gross charge (`LastChargeRecord.amount`) from the merchant to the subscriber, reverses the merchant revenue by the booked net, reverses `TotalProtocolFees` by the booked fee (`fee + net == amount`), clears the `LastCharge` record, and emits `refunded`. Because the record is cleared, a second refund fails with `NoLastChargeToRefund` (#50); a later `charge` or `batch_charge` records a new snapshot.

**Errors**

- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `InsufficientMerchantBalance` (#40): The merchant cannot fund the requested refund.
- `NoLastChargeToRefund` (#50): `refund_last_charge` is called but no scheduled charge has been recorded for the subscriber (or the last one was already refunded).
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `RefundMerchantMismatch` (#38): A refund is requested by a merchant different from the subscription merchant.
- `SubscriptionNotActive` (#16): Attempting to operate on a subscription that is not active.
- `ZeroBalanceAvailable` (#21): A merchant attempts to withdraw with no accrued revenue.

Documented notes: `NoSubscriptionFound` (#4), `RefundMerchantMismatch` (#38), `InsufficientMerchantBalance` (#40), `NoLastChargeToRefund` (#50).

**Events**

- [`refunded`](./EVENTS.md#refunded)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- refund_last_charge --user <USER_ADDRESS> --merchant <MERCHANT_ADDRESS>
```

### `transfer_subscription`

> Summary: Transfers subscription ownership from `user` to `new_user`.

**Signature**

```rust
pub fn transfer_subscription(env: Env, user: Address, new_user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `new_user` | `Address` | — |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).
- `new_user` must authorize the call (`new_user.require_auth()`).

**Description**

---

**Errors**

- `ContractPaused` (#18): The contract has been paused by admin.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionAlreadyActive` (#24): Attempting to transfer to an address that already has an active subscription.

**Events**

- [`sub_transferred`](./EVENTS.md#sub_transferred)
- [`subscription_transferred`](./EVENTS.md#subscription_transferred)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- transfer_subscription --user <USER_ADDRESS> --new_user <NEW_USER_ADDRESS>
```

### `set_subscription_amount`

> Summary: Updates the recurring charge amount for `user`'s subscription.

**Signature**

```rust
pub fn set_subscription_amount(env: Env, user: Address, new_amount: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `new_amount` | `i128` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ContractPaused` (#18): The contract has been paused by admin.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.

Documented notes: `ContractError::NoSubscriptionFound`, `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::AmountExceedsMaximum`, `ContractError::ContractPausedError`.

**Events**

- [`sub_amount_updated`](./EVENTS.md#sub_amount_updated)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_subscription_amount --user <USER_ADDRESS> --new_amount 50000000
```

### `set_subscription_interval`

> Summary: Updates the billing interval for `user`'s subscription.

**Signature**

```rust
pub fn set_subscription_interval(env: Env, user: Address, new_interval: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `new_interval` | `u64` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `ContractPaused` (#18): The contract has been paused by admin.
- `IntervalExceedsMaximum` (#46): A subscription interval exceeds `MAX_SUBSCRIPTION_INTERVAL`. Prevents `last_charged + interval` and grace-period math from overflowing a `u64` timestamp. Subscriptions with an extreme legacy interval cannot be re-created; document such cases and re-subscribe with a valid interval.
- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `IntervalTooShort` (#19): A subscription interval is below the minimum permitted floor.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`sub_interval_updated`](./EVENTS.md#sub_interval_updated)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_subscription_interval --user <USER_ADDRESS> --new_interval 604800
```

### `batch_pause_subscriptions`

> Summary: Batch-pauses subscriptions for a list of user addresses.

**Signature**

```rust
pub fn batch_pause_subscriptions(env: Env, users: Vec<Address>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`subscription_paused`](./EVENTS.md#subscription_paused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- batch_pause_subscriptions --users '["<ADDRESS>"]'
```

### `batch_cancel`

**Signature**

```rust
pub fn batch_cancel(env: Env, users: Vec<Address>) -> Vec<CancelResult>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

`Vec<`[`CancelResult`](#cancelresult)`>` — one entry per address indicating whether the cancellation succeeded or why it was skipped.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`cancelled`](./EVENTS.md#cancelled)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- batch_cancel --users '["<ADDRESS>"]'
```

### `set_metadata`

> Summary: Attaches a short label (e.g. plan name) to the caller's subscription.

**Signature**

```rust
pub fn set_metadata(env: Env, user: Address, label: String);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `label` | `String` | — |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `MetadataLabelTooLong` (#14): The metadata label exceeds the 64-byte length limit.

**Events**

- [`metadata_set`](./EVENTS.md#metadata_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- set_metadata --user <USER_ADDRESS> --label pro
```

### `clear_metadata`

> Summary: Clears the metadata label for the caller's subscription.

**Signature**

```rust
pub fn clear_metadata(env: Env, user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

None.

**Events**

- [`metadata_cleared`](./EVENTS.md#metadata_cleared)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- clear_metadata --user <USER_ADDRESS>
```

---

## Charging

Recurring charges, normally triggered by a keeper: single, tipped, batch and per-subscription-ID charges.

### `charge`

> Summary: Charges the next due recurring payment for `user`.

**Signature**

```rust
pub fn charge(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description           |
| ------ | --------- | --------------------- |
| `user` | `Address` | Subscriber to charge. |

**Returns**

`()`.

**Authorization**

- None. Any account may call this entry point.
- Note: none. This is permissionless for keeper use.

**Description**

See the summary above.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `GracePeriodElapsed` (#9): The grace period for a subscription has elapsed.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalNotElapsed` (#6): Attempting to charge before the interval has elapsed.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.

Documented notes: `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`, `ContractError::SubscriptionPaused`, `ContractError::IntervalNotElapsed`, `ContractError::GracePeriodElapsed`, `ContractError::NotInitialized`.

**Events**

- [`charged`](./EVENTS.md#charged)
- [`keeper_tip`](./EVENTS.md#keeper_tip)
- [`referral_reward_accrued`](./EVENTS.md#referral_reward_accrued)
- [`sub_completed`](./EVENTS.md#sub_completed)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)
- [`subscription_auto_resumed`](./EVENTS.md#subscription_auto_resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- charge --user <USER_ADDRESS>
```

### `charge_with_tip`

> Summary: Same as `charge`, but pays `keeper` a tip out of the protocol fee.

**Signature**

```rust
pub fn charge_with_tip(env: Env, user: Address, keeper: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `keeper` | `Address` | — |

**Returns**

`()`.

**Authorization**

- `keeper` must authorize the call (`keeper.require_auth()`).
- Note: The subscriber's auth is not needed, as with `charge`.

**Description**

Same as `charge`, but pays `keeper` a tip out of the protocol fee: `fee * keeper_tip_bps / 10000`,
taken from the subscriber's allowance. The fee collector receives the rest of the fee.
The merchant's net and the gross charge are unchanged. The tip is zero when
`keeper_tip_bps` is 0 or no protocol fee applies.

Side effects: everything `charge` does, plus a [`keeper_tip`](./EVENTS.md#keeper_tip) event when a tip is paid.

Operator guidance: [`KEEPER.md`](./KEEPER.md#keeper-tip-charge_with_tip).

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `GracePeriodElapsed` (#9): The grace period for a subscription has elapsed.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalNotElapsed` (#6): Attempting to charge before the interval has elapsed.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.

Documented notes: the same as `charge`. A missing keeper signature fails the invocation.

**Events**

- [`charged`](./EVENTS.md#charged)
- [`keeper_tip`](./EVENTS.md#keeper_tip)
- [`referral_reward_accrued`](./EVENTS.md#referral_reward_accrued)
- [`sub_completed`](./EVENTS.md#sub_completed)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)
- [`subscription_auto_resumed`](./EVENTS.md#subscription_auto_resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- charge_with_tip --user <USER_ADDRESS> --keeper <KEEPER_ADDRESS>
```

### `charge_subscription`

**Signature**

```rust
pub fn charge_subscription(env: Env, user: Address, id: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `GracePeriodElapsed` (#9): The grace period for a subscription has elapsed.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `IntervalNotElapsed` (#6): Attempting to charge before the interval has elapsed.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.

**Events**

- [`charged`](./EVENTS.md#charged)
- [`keeper_tip`](./EVENTS.md#keeper_tip)
- [`referral_reward_accrued`](./EVENTS.md#referral_reward_accrued)
- [`sub_completed`](./EVENTS.md#sub_completed)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)
- [`subscription_auto_resumed`](./EVENTS.md#subscription_auto_resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- charge_subscription --user <ADDRESS> --id <U64>
```

### `batch_charge`

> Summary: Charges multiple subscribers in a single transaction.

**Signature**

```rust
pub fn batch_charge(env: Env, users: Vec<Address>) -> Vec<ChargeResult>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

`Vec<ChargeResult>` — one entry per input address, in order.

**Authorization**

- None. Any account may call this entry point.

**Description**

A non-`Charged` result for one user never aborts the rest of the batch. Insufficient SAC allowance is `ChargeResult::AllowanceInsufficient` (not a transaction panic). When the batch includes at least one *interesting* non-success (`NoSubscription`, `Inactive`, `Paused`, `GracePeriodElapsed`, `AllowanceInsufficient`), the contract emits [`batch_charge_skips`](./EVENTS.md#batch_charge_skips). All-charged or all-not-due (`Skipped`) batches emit no summary.

The public wrapper calls `ensure_contract_not_paused` first: a paused protocol panics `ContractPaused` (18) for the whole invoke (not a per-user result).

Keeper ops: [`KEEPER.md`](./KEEPER.md).

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `ContractPaused` (#18): The contract has been paused by admin.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.

Documented notes: `ContractError::BatchTooLarge` (20) if `users.len()` exceeds `get_max_batch_size` (default 50, ceiling 200). `get_max_batch_size` is sourced from a single implementation in [contract/src/caps.rs](../contract/src/caps.rs) (the same key and default used by `contract/src/batch.rs`). Ordinary per-user outcomes are enum values. Full cap table: [LIMITS.md](./LIMITS.md#batch-operations).

**Events**

- [`batch_charge_skips`](./EVENTS.md#batch_charge_skips)
- [`charged`](./EVENTS.md#charged)
- [`keeper_tip`](./EVENTS.md#keeper_tip)
- [`referral_reward_accrued`](./EVENTS.md#referral_reward_accrued)
- [`sub_completed`](./EVENTS.md#sub_completed)
- [`subscription_auto_resumed`](./EVENTS.md#subscription_auto_resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <KEEPER_KEY> --network testnet -- batch_charge --users '["<USER_A>","<USER_B>"]'
```

### `set_keeper_tip_bps`

> Summary: Admin-only: sets the keeper tip as basis points of the protocol fee.

**Signature**

```rust
pub fn set_keeper_tip_bps(env: Env, bps: u32);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `bps` | `u32` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Must be at most `MAX_KEEPER_TIP_BPS` (5_000, i.e. at most half of the
protocol fee). 0 disables tips; that is the default.

**Error notes**

- `InvalidKeeperTipBps` (53) when `bps > MAX_KEEPER_TIP_BPS`.
- `NotInitialized` (7) when no admin is set.

`set_keeper_tip_bps` is admin-only. It sets the keeper tip in basis points of the protocol
fee. The maximum is 5000 bps (half the fee), and the default is 0 (off). Values above the
maximum fail with `InvalidKeeperTipBps` (53), and a rejected value is not stored. It emits
[`keeper_tip_bps_set`](./EVENTS.md#keeper_tip_bps_set).

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `InvalidKeeperTipBps` (#53): `set_keeper_tip_bps` when the tip exceeds `MAX_KEEPER_TIP_BPS`.

**Events**

- [`keeper_tip_bps_set`](./EVENTS.md#keeper_tip_bps_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_keeper_tip_bps --bps <U32>
```

### `get_keeper_tip_bps`

> Summary: Returns the keeper tip in bps of the protocol fee. Defaults to 0 (disabled).

**Signature**

```rust
pub fn get_keeper_tip_bps(env: Env) -> u32;
```

**Parameters**

None.

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

`get_keeper_tip_bps` is read-only.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_keeper_tip_bps
```

---

## Pay-Per-Use

Instant payments against an active subscription.

### `pay_per_use`

> Summary: Executes an immediate pay-per-use charge for an active subscription.

**Signature**

```rust
pub fn pay_per_use(env: Env, user: Address, amount: i128);
```

**Parameters**

| Name     | Type      | Description                         |
| -------- | --------- | ----------------------------------- |
| `user`   | `Address` | Subscriber and signer.              |
| `amount` | `i128`    | One-time payment amount in stroops. |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `DailyLimitExceeded` (#25): A pay_per_use call would exceed the user's daily spending limit.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.

Documented notes: `ContractError::AmountMustBePositive`, `ContractErrorExt::AmountBelowMinimum` (#62), `ContractError::AmountExceedsMaximum`, `ContractError::NoSubscriptionFound`, `ContractError::SubscriptionNotActive`, `ContractError::SubscriptionPaused`.

**Events**

- [`daily_window_started`](./EVENTS.md#daily_window_started)
- [`pay_per_use`](./EVENTS.md#pay_per_use)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use --user <USER_ADDRESS> --amount 1000000
```

### `pay_per_use_to`

> Summary: Executes an immediate pay-per-use charge for an active subscription, routing payment to `recipient` instead of the subscription's merchant.

**Signature**

```rust
pub fn pay_per_use_to(env: Env, user: Address, amount: i128, recipient: Address);
```

**Parameters**

| Name        | Type      | Description                                                      |
| ----------- | --------- | ---------------------------------------------------------------- |
| `user`      | `Address` | Subscriber and transaction signer.                               |
| `amount`    | `i128`    | One-time payment amount in stroops.                              |
| `recipient` | `Address` | Address receiving the net payment (after protocol fee if configured). |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

Immediate pay-per-use charge that routes payment to an explicit `recipient` instead of the subscription's merchant. Shares the user's daily spending limit and allowance budget with `pay_per_use`.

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

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `DailyLimitExceeded` (#25): A pay_per_use call would exceed the user's daily spending limit.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.

**Events**

- [`daily_window_started`](./EVENTS.md#daily_window_started)
- [`pay_per_use`](./EVENTS.md#pay_per_use)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use_to --user <USER_ADDRESS> --amount 1000000 --recipient <RECIPIENT_ADDRESS>
```

### `pay_per_use_with_nonce`

> Summary: Idempotent variant of `pay_per_use`: a client retry after a timeout can safely resend the same `(user, nonce)` without double-charging.

**Signature**

```rust
pub fn pay_per_use_with_nonce(env: Env, user: Address, amount: i128, nonce: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `amount` | `i128` | — |
| `nonce` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

**Parameter notes**

- `user`: Subscriber address. Must authorize the call.
- `amount`: One-time amount to transfer. Must be greater than zero.
- `nonce`: Caller-chosen request identity. Replaying an already-seen
`(user, nonce)` pair panics with `NonceAlreadyUsed` instead of
charging again.

**Error notes**

Panics with `NonceAlreadyUsed` if `(user, nonce)` was already recorded
(within its ~1-day TTL); otherwise the same errors as `pay_per_use`.

**Side effects**

Same as `pay_per_use`, plus records `(user, nonce)` in temporary
storage (bounded TTL) once the charge succeeds.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `DailyLimitExceeded` (#25): A pay_per_use call would exceed the user's daily spending limit.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.
- `NonceAlreadyUsed` (#58): `pay_per_use_with_nonce` when the (user, nonce) pair has already been recorded, rejecting a replayed retry without charging again.

**Events**

- [`daily_window_started`](./EVENTS.md#daily_window_started)
- [`pay_per_use`](./EVENTS.md#pay_per_use)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use_with_nonce --user <ADDRESS> --amount <I128> --nonce <U64>
```

### `pay_per_use_subscription`

**Signature**

```rust
pub fn pay_per_use_subscription(env: Env, user: Address, id: u64, amount: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |
| `amount` | `i128` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `ContractPaused` (#18): The contract has been paused by admin.
- `DailyLimitExceeded` (#25): A pay_per_use call would exceed the user's daily spending limit.
- `GlobalVolumeExceeded` (#28): The configured global volume cap is exceeded.
- `InsufficientAllowance` (#8): The user has insufficient token allowance for payment.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).
- `MerchantNotWhitelisted` (#10): A merchant is not whitelisted.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `SubscriptionInactive` (#5): Attempting to charge an inactive subscription.
- `SubscriptionPaused` (#17): Attempting to operate on a subscription that is paused.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.

**Events**

- [`daily_window_started`](./EVENTS.md#daily_window_started)
- [`pay_per_use`](./EVENTS.md#pay_per_use)
- [`sub_id_paid`](./EVENTS.md#sub_id_paid)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- pay_per_use_subscription --user <ADDRESS> --id <U64> --amount <I128>
```

---

## Simulation and Scheduling

Read-only dry runs, estimates and due-date queries used by keepers and frontends.

### `simulate_charge`

> Summary: Dry-run simulation of a charge call. Returns ChargeSimResult variant indicating whether charge would succeed or the reason it would fail.

**Signature**

```rust
pub fn simulate_charge(env: Env, user: Address) -> ChargeSimResult;
```

**Parameters**

| Name   | Type      | Description             |
| ------ | --------- | ----------------------- |
| `user` | `Address` | Subscriber to simulate. |

**Returns**

`ChargeSimResult`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Dry-run of a single `charge()` for `user`. **No storage writes** and **no token transfer**. Outcomes are [`ChargeSimResult`](#chargesimresult) variants, not panics.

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

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- simulate_charge --user <USER_ADDRESS>
```

### `simulate_pay_per_use`

> Summary: Dry-run simulation of a `pay_per_use` call. Returns a PayPerUseSimResult variant indicating whether the pay-per-use would succeed or the reason it would fail (contract paused, amount limits, invalid/inactive/paused subscription, daily limit exceeded, or insufficient allowance). Performs no state writes.

**Signature**

```rust
pub fn simulate_pay_per_use(env: Env, user: Address, amount: i128) -> PayPerUseSimResult;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | Subscriber to simulate. |
| `amount` | `i128` | One-time amount to simulate. |

**Returns**

`PayPerUseSimResult`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Dry-run of a single `pay_per_use()` for `user` and `amount`. **No storage writes** and **no token transfer**. Outcomes are [`PayPerUseSimResult`](#payperusesimresult) variants, not panics.

**Success behavior:** evaluates contract pause, `amount` bounds, subscription presence, paused/inactive state, the daily spending limit (`get_daily_limit` / `get_daily_spent`), then SAC `allowance(user, contract)` vs `amount`. Returns `WouldSucceed` if all pass. Never writes spend tracking or other storage.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- simulate_pay_per_use --user <ADDRESS> --amount <I128>
```

### `simulate_pay_per_use_to`

> Summary: Dry-run simulation of a `pay_per_use_to` call. Mirrors `simulate_pay_per_use` but also validates the `recipient` (contract-address self-reference and merchant whitelist). Performs no state writes.

**Signature**

```rust
pub fn simulate_pay_per_use_to(
    env: Env,
    user: Address,
    amount: i128,
    recipient: Address,
) -> PayPerUseSimResult;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | Subscriber to simulate. |
| `amount` | `i128` | One-time amount to simulate. |
| `recipient` | `Address` | Recipient that would receive the net payment. |

**Returns**

`PayPerUseSimResult`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Dry-run of a single `pay_per_use_to()` for `user`, `amount`, and an explicit `recipient`. Same checks as `simulate_pay_per_use`, plus recipient validation (`InvalidRecipient` if `recipient` is the contract's own address; `MerchantNotWhitelisted` if the whitelist is enabled and `recipient` is not whitelisted). **No storage writes.**

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- simulate_pay_per_use --user <USER_ADDRESS> --amount 1000000
```

### `get_batch_charge_estimate`

**Signature**

```rust
pub fn get_batch_charge_estimate(env: Env, users: Vec<Address>) -> Vec<ChargeResult>;
```

**Parameters**

| Name    | Type           | Description            |
| ------- | -------------- | ---------------------- |
| `users` | `Vec<Address>` | Addresses to estimate. |

**Returns**

one `ChargeResult` per input address, in order.

**Authorization**

- None. Any account may call this entry point.

**Description**

Batch **estimate** (not a transfer). Returns `Vec<ChargeResult>` — the live batch enum — **not** [`ChargeSimResult`](#chargesimresult).

**Success behavior:** for each user, missing sub → `NoSubscription`. If paused, `try_auto_resume` may persist an auto-resume. Then `precheck_charge` runs. If that returns `Ok`, the estimate reads SAC `allowance(user, contract)` against gross `sub.amount` and returns `Charged` or `AllowanceInsufficient`.

**Operational caveats (from `lib.rs`):**

1. Calls real `try_auto_resume`, which **writes** the subscription, clears pause expiry, and emits `subscription_auto_resumed` — **not a pure view**.
2. Does **not** check protocol pause (`is_contract_paused`). `simulate_charge` returns `ContractPaused` instead.
3. Allowance **is** checked (same gross-amount test as live `batch_charge`). A keeper file-header comment that says otherwise is stale.
4. Enforces the same batch cap as live (`get_max_batch_size()`, plus the 200-address ceiling).
5. A repeated address is reported as `Charged` at every position, while live charges the first occurrence and returns `Skipped` for later ones. De-duplicate batches.
6. Transfer-time failures (subscriber balance, hourly global volume cap, SAC errors) abort live `batch_charge` but are not modelled; preflight them before acting on an estimate.

Fees do not change outcomes: allowance is checked against gross and `fee + net == gross`, so only balances differ. The complete list of tolerated differences, and the randomized property test that enforces it, is in [`architecture/BATCH-ESTIMATE-VS-LIVE.md`](./architecture/BATCH-ESTIMATE-VS-LIVE.md).

Use `simulate_charge` when you need a no-write, pause-aware single-user dry-run. Keepers that charge should still call `batch_charge` ([`KEEPER.md`](./KEEPER.md)). Auto-resume event: [`EVENTS.md`](./EVENTS.md).

For a full comparison of estimate vs live semantics (transfers, auto-resume side-effects, protocol-pause handling, repeated addresses, execution-time failures, and result-enum mapping) see [architecture/BATCH-ESTIMATE-VS-LIVE.md](./architecture/BATCH-ESTIMATE-VS-LIVE.md).

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

Documented notes: `ContractError::BatchTooLarge` (20) when `users.len()` exceeds either the configured live cap (`get_max_batch_size()`, default 50) or the shared 200-address ceiling. Ordinary per-user outcomes are enum values, not panics. See [LIMITS.md](./LIMITS.md#batch-operations).

**Events**

- [`subscription_auto_resumed`](./EVENTS.md#subscription_auto_resumed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_batch_charge_estimate --users '["<USER_A>","<USER_B>"]'
```

### `get_charges_due_between`

> Summary: Returns the subscribers whose next charge falls inside the window `[from, to]` (inclusive), paired with that due timestamp.

**Signature**

```rust
pub fn get_charges_due_between(
    env: Env,
    from: u64,
    to: u64,
    offset: u64,
    limit: u32,
) -> Vec<(Address, u64)>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `from` | `u64` | — |
| `to` | `u64` | — |
| `offset` | `u64` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<(Address, u64)>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns the subscribers whose next charge falls in `[from, to]` (inclusive), each paired with
that due timestamp. The timestamp equals `next_charge_at` for that subscriber. Only active,
unpaused subscriptions are returned, and cancelled (tombstoned) slots are skipped.
Grace-lapsed subscriptions are not filtered out.

Bounded scan: each call reads at most `limit` index slots, starting at `offset`. `limit` is capped
at 50 (`BatchTooLarge` otherwise), the same cap as `get_next_charge_batch`. The window is applied
after the slot read, so a page can return fewer rows than `limit`, or none. To cover the whole index,
advance `offset` by `limit` until `offset >= get_subscriber_count()`. An inverted window
(`from > to`) or `limit == 0` returns an empty list.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charges_due_between --from 1700000000 --to 1700086400 --offset 0 --limit 50
```

### `get_next_charge_batch`

> Summary: Returns a list of subscriber addresses that are currently due for charging. Reads from the `SubscriberIndex` starting from `offset` up to `offset + limit`. Capped at 50 per call. Optionally filters out grace-lapsed subscriptions when `exclude_lapsed` is `Some(true)` or `None`.

**Signature**

```rust
pub fn get_next_charge_batch(
    env: Env,
    offset: u64,
    limit: u32,
    exclude_lapsed: Option<bool>,
) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `offset` | `u64` | — |
| `limit` | `u32` | — |
| `exclude_lapsed` | `Option<bool>` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- get_next_charge_batch --offset <U64> --limit <U32>
```

### `is_charge_due`

> Summary: Returns `true` when `user` has a charge due right now.

**Signature**

```rust
pub fn is_charge_due(env: Env, user: Address) -> bool;
```

**Parameters**

| Name   | Type      | Description                     |
| ------ | --------- | ------------------------------- |
| `user` | `Address` | The subscriber address to test. |

**Returns**

`bool` — `true` when all of the following conditions hold simultaneously:

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only predicate. Returns `true` when a subscriber has a charge due at the current ledger timestamp — that is, when calling `charge(user)` right now would succeed rather than panic.

**Parameters**

- A subscription exists for `user`
- The subscription is active (`active == true`) and not paused (`paused == false`)
- `now >= next_charge_at` — the billing interval has elapsed
- `now <= next_charge_at + grace_period` — the charge is still within the grace window (this condition is skipped when `grace_period == 0`)

Returns `false` for any absent subscription, inactive or paused subscription, interval not yet elapsed, or expired grace window.

**Storage read:** `DataKey::Subscription(user)` in persistent storage; `DataKey::GracePeriod` in instance storage.

**Usage for keepers:** Poll `is_charge_due` for each subscriber before deciding whether to submit a `charge()` transaction, saving gas on calls that would revert.

**See also:** [`next_charge_at`](#next_charge_at) for the exact scheduled timestamp; [`get_grace_period`](#get_grace_period) for the contract-wide grace window; [`charge`](#charge) for the write operation.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- is_charge_due \
  --user <USER_ADDRESS>
```

### `next_charge_at`

> Summary: Returns the Unix timestamp of the next scheduled charge for a user.

**Signature**

```rust
pub fn next_charge_at(env: Env, user: Address) -> Option<u64>;
```

**Parameters**

| Name   | Type      | Description                      |
| ------ | --------- | -------------------------------- |
| `user` | `Address` | The subscriber address to query. |

**Returns**

`Option<u64>` — `Some(last_charged + interval)` if the subscription is active and not paused. Returns `None` when:

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only view. Returns the Unix timestamp of the next scheduled charge for a user.

**Parameters**

- No subscription exists for `user`
- The subscription is inactive (cancelled, `active == false`)
- The subscription is paused (`paused == true`)

The returned timestamp does not change between charges; it reflects the scheduled billing time regardless of whether the charge has been triggered yet.

**Storage read:** `DataKey::Subscription(user)` in persistent storage.

**See also:** [`is_charge_due`](#is_charge_due) to test whether the charge window is open right now; [`get_subscription`](#get_subscription) to inspect the full record.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- next_charge_at \
  --user <USER_ADDRESS>
```

### `next_charge_at_by_id`

**Signature**

```rust
pub fn next_charge_at_by_id(env: Env, user: Address, id: u64) -> Option<u64>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |

**Returns**

`Option<u64>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- next_charge_at_by_id --user <ADDRESS> --id <U64>
```

### `get_required_allowance`

> Summary: Returns the gross SAC allowance required for `cycles` billing cycles of `user`'s subscription.

**Signature**

```rust
pub fn get_required_allowance(env: Env, user: Address, cycles: u32) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `cycles` | `u32` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Matches the exact validation logic in `charge` and `validation::has_sufficient_allowance`:
allowance must cover the gross subscription amount per cycle.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_required_allowance --user <ADDRESS> --cycles <U32>
```

---

## Subscription Queries

Read-only lookups of subscription state, terms, metadata and per-ID records.

### `get_subscription`

**Signature**

```rust
pub fn get_subscription(env: Env, user: Address) -> Option<Subscription>;
```

**Parameters**

| Name   | Type      | Description                    |
| ------ | --------- | ------------------------------ |
| `user` | `Address` | Subscriber address to look up. |

**Returns**

`Option<Subscription>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription --user <USER_ADDRESS>
```

### `get_subscriptions`

> Summary: Returns subscriptions for multiple users in a single call, preserving input order (`result[i]` corresponds to `users[i]`; `None` where no subscription exists, mirroring `get_subscription`).

**Signature**

```rust
pub fn get_subscriptions(env: Env, users: Vec<Address>) -> Vec<Option<Subscription>>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

`Vec<Option<Subscription>>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Capped at `MAX_SUBSCRIPTIONS_BATCH` (50); panics with `BatchTooLarge`
above that.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriptions --users '["<ADDRESS>"]'
```

### `get_subscription_by_id`

**Signature**

```rust
pub fn get_subscription_by_id(env: Env, user: Address, id: u64) -> Option<Subscription>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |

**Returns**

`Option<Subscription>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_by_id --user <ADDRESS> --id <U64>
```

### `get_subscription_ids`

> Summary: Returns up to 50 allocated IDs from the inclusive cursor, including cancelled records.

**Signature**

```rust
pub fn get_subscription_ids(env: Env, user: Address, from: u64, limit: u32) -> Vec<u64>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `from` | `u64` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<u64>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_ids --user <ADDRESS> --from <U64> --limit <U32>
```

### `get_subscription_age`

**Signature**

```rust
pub fn get_subscription_age(env: Env, user: Address) -> Option<u64>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<u64>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_age --user <ADDRESS>
```

### `get_subscription_terms`

> Summary: Returns the fixed-term end conditions (`max_cycles`, `end_at`) and the number of charges collected under them, or `None` for an open-ended subscription.

**Signature**

```rust
pub fn get_subscription_terms(env: Env, user: Address) -> Option<SubscriptionTerms>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<SubscriptionTerms>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns `{ max_cycles, end_at, charges_made }` for a fixed-term subscription, or `None` for an open-ended one. No auth.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_terms --user <ADDRESS>
```

### `get_subscription_token`

> Summary: Returns the token address for a user's subscription without decoding the full `Subscription` struct.

**Signature**

```rust
pub fn get_subscription_token(env: Env, user: Address) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_token --user <ADDRESS>
```

### `get_subscriber_merchant`

> Summary: Returns just the merchant address for a user's subscription, without decoding the full `Subscription` struct. Lighter-weight than `get_subscription` for callers that only need to know which merchant a user subscribes to.

**Signature**

```rust
pub fn get_subscriber_merchant(env: Env, user: Address) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_merchant --user <ADDRESS>
```

### `get_subscription_health`

> Summary: Returns a composite health report for a user's subscription.

**Signature**

```rust
pub fn get_subscription_health(env: Env, user: Address) -> SubscriptionHealth;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

[`SubscriptionHealth`](#subscriptionhealth) — a composite snapshot of the subscription's current state for frontend display.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_health --user <USER_ADDRESS>
```

### `get_trial_end`

> Summary: Returns the trial end timestamp if the user is in a trial period.

**Signature**

```rust
pub fn get_trial_end(env: Env, user: Address) -> Option<u64>;
```

**Parameters**

| Name   | Type      | Description                      |
| ------ | --------- | -------------------------------- |
| `user` | `Address` | The subscriber address to query. |

**Returns**

`Option<u64>` — Unix timestamp (seconds) of trial expiry when `last_charged > now`, otherwise `None`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only view. Returns the Unix timestamp when a subscriber's trial period ends, or `None` if the subscriber is not currently in a trial or has no subscription.

**Parameters**

**How trials work:** When `subscribe()` is called with a `trial_period` of `N` seconds, the contract sets `last_charged = now + N` instead of `now`. This pushes the first eligible charge forward by the trial duration. `get_trial_end` returns `Some(last_charged)` while that timestamp is still in the future, indicating the subscriber is actively in a trial. Once the trial expires — that is, once `last_charged <= now` — this function returns `None` because the first charge window has opened. No separate storage key is used; the trial end is encoded directly in `last_charged`.

Returns `None` if no subscription exists for `user`.

**Storage read:** `DataKey::Subscription(user)` in persistent storage (reads `last_charged` field).

**Bounded extensions:** `extend_trial(user, additional_seconds)` adds at most `MAX_TRIAL_EXTENSION` (90 days) per call, and the resulting trial end may not exceed `now + MAX_TOTAL_TRIAL` (365 days). Extensions beyond either bound fail with `TrialExtensionExceedsMaximum` (#48), preventing an effectively unlimited free subscription.

**See also:** [`subscribe`](#subscribe) for the `trial_period` parameter; [`next_charge_at`](#next_charge_at) which returns `Some(last_charged + interval)` once the trial ends.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_trial_end \
  --user <USER_ADDRESS>
```

### `get_storage_footprint`

> Summary: Returns the per-subscriber storage footprint for rent estimation.

**Signature**

```rust
pub fn get_storage_footprint(env: Env, user: Address) -> StorageFootprint;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`StorageFootprint`.

**Authorization**

- None. Any account may call this entry point.
- Note: none. `ttl_ledgers` is `0` in production (Soroban does not expose `get_ttl()` on-chain); `0` must not be interpreted as expired. Tests report real TTLs.

**Description**

Returns every per-subscriber storage key the contract can create, with presence flags and (test builds only) remaining TTLs, for rent estimation.

Each entry is `{ key: Symbol, present: bool, ttl_ledgers: u32 }`. Keys reported: `subscription`, `referral`, `metadata`, `charge_history`, `index_slot`, `pause_expiry`, `last_charge`, `last_skip`, `daily_limit`, `daily_spent`, `day_start`. The full key/TTL mapping lives in [architecture/STORAGE-AND-TTL.md](./architecture/STORAGE-AND-TTL.md).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_storage_footprint --user <ADDRESS>
```

### `get_metadata`

> Summary: Returns the metadata label for a subscriber, or `None` if not set.

**Signature**

```rust
pub fn get_metadata(env: Env, user: Address) -> Option<String>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<String>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

**Alias:** `get_metadata` and [`get_subscription_label`](#get_subscription_label) are byte-identical readers of `DataKey::SubscriptionMeta(user)`; `get_metadata` is the canonical implementation and `get_subscription_label` is a thin delegation to it. Both names remain exported.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_metadata --user <USER_ADDRESS>
```

### `get_subscription_label`

> Summary: Alias for `get_metadata` — returns the metadata label for a subscriber, or `None` if not set.

**Signature**

```rust
pub fn get_subscription_label(env: Env, user: Address) -> Option<String>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<String>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

**Alias:** thin delegation to [`get_metadata`](#get_metadata); both read `DataKey::SubscriptionMeta(user)` through the same implementation.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscription_label --user <USER_ADDRESS>
```

---

## Subscriber Index

Enumeration and maintenance of the on-chain subscriber index.

### `get_active_count`

> Summary: Returns the current number of active subscriptions.

**Signature**

```rust
pub fn get_active_count(env: Env) -> u64;
```

**Parameters**

None.

**Returns**

`u64`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_active_count
```

### `get_subscriber_count`

> Summary: Returns the total number of unique subscribers ever recorded (append-only count).

**Signature**

```rust
pub fn get_subscriber_count(env: Env) -> u64;
```

**Parameters**

None.

**Returns**

`u64`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_count
```

### `get_subscriber_at`

> Summary: Returns the subscriber address at the given index slot, or `None` if out of range or the slot has been pruned (cancelled subscriber).

**Signature**

```rust
pub fn get_subscriber_at(env: Env, index: u64) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `index` | `u64` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_at --index 0
```

### `get_subscriber_page`

> Summary: Returns a page of subscriber addresses starting at `offset`, capped at 50 per call. Pruned (cancelled) slots are skipped. Returns an empty Vec when `offset >= count` or `limit == 0`.

**Signature**

```rust
pub fn get_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `offset` | `u64` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

**Shared scan implementation:** `get_subscriber_page`, `get_active_subscriber_page`, and `get_next_charge_batch` all delegate their index-bounds lookup, `SubscriberIndex` slot reads, and tombstone skipping to a common internal helper (`scan_subscriber_slots` in `subscriber_scan.rs`). Each caller then applies its own per-address filter on the returned list. This means all three functions share identical tombstone-skip and out-of-bounds behavior.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_subscriber_page --offset 0 --limit 10
```

### `get_active_subscriber_page`

> Summary: Returns a page of subscriber addresses starting at `offset`, capped at 50 per call, filtered to only those whose subscription is currently active. Avoids forcing callers to over-fetch via `get_subscriber_page` and filter client-side.

**Signature**

```rust
pub fn get_active_subscriber_page(env: Env, offset: u64, limit: u32) -> Vec<Address>;
```

**Parameters**

| Name     | Type  | Description                                                                |
| -------- | ----- | -------------------------------------------------------------------------- |
| `offset` | `u64` | **Index-slot** cursor into `SubscriberIndex`, not “Nth active subscriber”. |
| `limit`  | `u32` | Requested page size. Silently clamped to **50**. `0` returns empty.        |

**Returns**

`Vec<Address>`. Empty when `offset >= index_size` or `cap == 0`. Length may be **less than** `limit` when many slots are missing or inactive; the scan continues until `result.len() == cap` or the index ends.

**Authorization**

- None. Any account may call this entry point.

**Description**

View of **active** subscriber addresses from the append-only `SubscriberIndex`. Sibling [`get_subscriber_page`](#get_subscriber_page) does not filter on `sub.active`.

**Pagination:** increment `offset` by the number of **index slots consumed**, not by `result.len()`, if you need to walk the whole index. The implementation walks `i` from `offset` upward and pushes only addresses whose `Subscription` exists and `sub.active` is true.

**Related:** `ChargeResult` / keeper paging still typically use `batch_charge` with an operator-supplied address list ([`KEEPER.md`](./KEEPER.md)).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_active_subscriber_page --offset 0 --limit 50
```

### `clear_subscriber_index_entry`

> Summary: Admin-only repair: tombstones a single stale subscriber index slot.

**Signature**

```rust
pub fn clear_subscriber_index_entry(env: Env, index: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `index` | `u64` | Slot in the append-only `SubscriberIndex`. |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Admin repair for a **single** stale subscriber-index slot. Looks up the occupant of `index`, refuses if that subscriber currently has an active subscription, then tombstones the slot so keepers skip it. Does **not** garbage-collect the rest of the index.

**Event emitted**

| Event name | Topic | Data |
| --- | --- | --- |
| `subscriber_index_cleared` | `("subscriber_index_cleared", user_address)` | `index: u64` |

**Errors**

- `CannotClearActiveSubscriber` (#41): Admin repair would tombstone an index slot whose subscriber still has an active subscription.
- `NoSubscriptionFound` (#4): No subscription exists for a given user and token.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: `ContractError::NoSubscriptionFound` if `index` is out of range, empty, or already tombstoned. `ContractError::CannotClearActiveSubscriber` if the occupant still has an active subscription.

**Events**

- [`subscriber_index_cleared`](./EVENTS.md#subscriber_index_cleared)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet --source-account <ADMIN> -- clear_subscriber_index_entry --index 0
```

### `extend_subscriber_index_ttl`

> Summary: Extends the TTL of all subscriber index entries to prevent archival.

**Signature**

```rust
pub fn extend_subscriber_index_ttl(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`subscriber_index_ttl_extended`](./EVENTS.md#subscriber_index_ttl_extended)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- extend_subscriber_index_ttl
```

---

## Storage TTL Maintenance

Entry points that extend storage lifetimes.

### `bump_instance_ttl`

> Summary: Permissionlessly refreshes the shared instance storage TTL.

**Signature**

```rust
pub fn bump_instance_ttl(env: Env);
```

**Parameters**

None.

**Returns**

`()`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Permissionlessly refreshes the shared instance storage TTL. Keeper liveness probes may call it during read- or simulation-heavy periods. It does not inspect pause state, transfer funds, or mutate protocol state.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- bump_instance_ttl
```

### `extend_subscription_ttl`

**Signature**

```rust
pub fn extend_subscription_ttl(env: Env, user: Address);
```

**Parameters**

| Name   | Type      | Description                               |
| ------ | --------- | ----------------------------------------- |
| `user` | `Address` | Subscriber whose TTL should be refreshed. |

**Returns**

`()`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- extend_subscription_ttl --user <USER_ADDRESS>
```

### `bump_subscription`

> Summary: Permissionlessly refreshes the TTL of any subscription entry. Returns early (no-op) if no subscription exists for `user`. No auth required — safe for keeper bots to call for dormant subscribers.

**Signature**

```rust
pub fn bump_subscription(env: Env, user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

Nothing (`()`).

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- bump_subscription --user <ADDRESS>
```

### `batch_extend_subscription_ttl`

> Summary: Bumps TTL for multiple subscription entries in a single call. Returns a list of addresses whose TTLs were actually extended.

**Signature**

```rust
pub fn batch_extend_subscription_ttl(env: Env, users: Vec<Address>) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `users` | `Vec<Address>` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- batch_extend_subscription_ttl --users '["<ADDRESS>"]'
```

### `bump_subscription_by_id`

**Signature**

```rust
pub fn bump_subscription_by_id(env: Env, user: Address, id: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `id` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- bump_subscription_by_id --user <ADDRESS> --id <U64>
```

### `extend_merchant_state_ttl`

> Summary: Extends the TTL of whitelist, freeze, and merchant-index/revenue state so a long-idle deployment does not silently lose those keys to archival.

**Signature**

```rust
pub fn extend_merchant_state_ttl(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_state_ttl_extended`](./EVENTS.md#merchant_state_ttl_extended)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- extend_merchant_state_ttl
```

---

## Merchant Whitelist

Merchant allow-listing and its batch and paging helpers.

### `add_merchant`

> Summary: Adds a merchant to the whitelist.

**Signature**

```rust
pub fn add_merchant(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

_See also: [Merchant Integration Cookbook — Getting Started](./MERCHANT-INTEGRATION.md#1-getting-started) for whitelist request flow._

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_added`](./EVENTS.md#merchant_added)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- add_merchant --merchant <MERCHANT_ADDRESS>
```

### `remove_merchant`

> Summary: Removes a merchant from the whitelist.

**Signature**

```rust
pub fn remove_merchant(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_fee_recipient_cleared`](./EVENTS.md#merchant_fee_recipient_cleared)
- [`merchant_removed`](./EVENTS.md#merchant_removed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- remove_merchant --merchant <MERCHANT_ADDRESS>
```

### `whitelist_batch_add`

> Summary: Adds multiple merchants to the whitelist in a single call. Admin-only. Duplicates are idempotent. Returns the number of merchants **actually added**.

**Signature**

```rust
pub fn whitelist_batch_add(env: Env, merchants: Vec<Address>) -> u32;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchants` | `Vec<Address>` | — |

**Returns**

`u32`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_added`](./EVENTS.md#merchant_added)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- whitelist_batch_add --merchants '["<ADDRESS>"]'
```

### `whitelist_batch_remove`

> Summary: Removes multiple merchants from the whitelist in a single call. Admin-only. Removing a non-whitelisted merchant is a no-op. Returns the number of merchants **actually removed**.

**Signature**

```rust
pub fn whitelist_batch_remove(env: Env, merchants: Vec<Address>) -> u32;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchants` | `Vec<Address>` | — |

**Returns**

`u32`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_fee_recipient_cleared`](./EVENTS.md#merchant_fee_recipient_cleared)
- [`merchant_removed`](./EVENTS.md#merchant_removed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- whitelist_batch_remove --merchants '["<ADDRESS>"]'
```

### `set_whitelist_enabled`

> Summary: Enables or disables the merchant whitelist.

**Signature**

```rust
pub fn set_whitelist_enabled(env: Env, enabled: bool);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `enabled` | `bool` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`whitelist_enabled`](./EVENTS.md#whitelist_enabled)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_whitelist_enabled --enabled true
```

### `get_whitelist_enabled`

> Summary: Returns whether the merchant whitelist is currently enabled. Defaults to true.

**Signature**

```rust
pub fn get_whitelist_enabled(env: Env) -> bool;
```

**Parameters**

None.

**Returns**

`bool` (`true` by default if not set).

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_whitelist_enabled
```

### `is_whitelist_enabled`

> Summary: Returns whether the merchant whitelist is currently enabled.

**Signature**

```rust
pub fn is_whitelist_enabled(env: Env) -> bool;
```

**Parameters**

None.

**Returns**

`bool` (`true` by default if not set).

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_whitelist_enabled
```

### `is_merchant_whitelisted`

> Summary: Returns whether a merchant is whitelisted.

**Signature**

```rust
pub fn is_merchant_whitelisted(env: Env, merchant: Address) -> bool;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`bool`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_merchant_whitelisted --merchant <MERCHANT_ADDRESS>
```

### `get_whitelist_page`

> Summary: Returns a paginated vector of whitelisted merchants.

**Signature**

```rust
pub fn get_whitelist_page(env: Env, offset: u32, limit: u32) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `offset` | `u32` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_whitelist_page --offset <U32> --limit <U32>
```

### `get_whitelist_size`

> Summary: Returns the total count of whitelisted merchants.

**Signature**

```rust
pub fn get_whitelist_size(env: Env) -> u32;
```

**Parameters**

None.

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_whitelist_size
```

### `get_merchant_page`

> Summary: Returns a page of merchants from the full merchant index, including merchants with no active subscribers. The slot scan is capped at 50.

**Signature**

```rust
pub fn get_merchant_page(env: Env, offset: u32, limit: u32) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `offset` | `u32` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_page --offset <U32> --limit <U32>
```

### `get_merchant_statuses`

> Summary: Returns the whitelist and freeze status for a batch of merchant addresses. Capped at the configurable whitelist batch limit (`get_max_whitelist_batch_size`, default 50) so the read path and the admin write paths share one number.

**Signature**

```rust
pub fn get_merchant_statuses(env: Env, merchants: Vec<Address>) -> Vec<(Address, bool, bool)>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchants` | `Vec<Address>` | — |

**Returns**

`Vec<(Address, bool, bool)>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_statuses --merchants '["<ADDRESS>"]'
```

### `get_max_whitelist_batch_size`

> Summary: Returns the batch cap applied to the admin whitelist batch entrypoints (`whitelist_batch_add`, `whitelist_batch_remove`, `get_merchant_statuses`).

**Signature**

```rust
pub fn get_max_whitelist_batch_size(env: Env) -> u32;
```

**Parameters**

None.

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_max_whitelist_batch_size
```

### `set_max_whitelist_batch_size`

> Summary: Admin-only: overrides the whitelist batch cap.

**Signature**

```rust
pub fn set_max_whitelist_batch_size(env: Env, size: u32);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `size` | `u32` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `InvalidBatchSize` (#29): A configured batch limit is invalid.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`max_wl_batch_size_set`](./EVENTS.md#max_wl_batch_size_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_max_whitelist_batch_size --size <U32>
```

---

## Merchant Settings and Freezing

Per-merchant fee, payout, limit and profile settings, and merchant freezes.

### `set_merchant_fee_recipient`

> Summary: Sets a custom fee recipient for a merchant. The caller must be the merchant. The recipient cannot be the contract address and contract must not be paused.

**Signature**

```rust
pub fn set_merchant_fee_recipient(env: Env, merchant: Address, recipient: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `recipient` | `Address` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `merchant` must authorize the call (`merchant.require_auth()`).

**Description**

See the summary above.

**Errors**

- `ContractPaused` (#18): The contract has been paused by admin.
- `InvalidRecipient` (#32): A provided recipient address is invalid (e.g., contract address).

**Events**

- [`merchant_fee_recipient_set`](./EVENTS.md#merchant_fee_recipient_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- set_merchant_fee_recipient --merchant <ADDRESS> --recipient <ADDRESS>
```

### `get_merchant_fee_recipient`

> Summary: Returns the configured merchant fee recipient, or None when unset.

**Signature**

```rust
pub fn get_merchant_fee_recipient(env: Env, merchant: Address) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- get_merchant_fee_recipient --merchant <ADDRESS>
```

### `set_merchant_fee_bps`

> Summary: Admin sets or clears a merchant-specific protocol fee override.

**Signature**

```rust
pub fn set_merchant_fee_bps(env: Env, merchant: Address, bps: Option<u32>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `bps` | `Option<u32>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `InvalidMerchantFeeBps` (#55): Merchant fee override exceeds current configured protocol bounds.

**Events**

- [`merchant_fee_bps_set`](./EVENTS.md#merchant_fee_bps_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_merchant_fee_bps --merchant <ADDRESS>
```

### `get_merchant_fee_bps`

**Signature**

```rust
pub fn get_merchant_fee_bps(env: Env, merchant: Address) -> Option<u32>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`Option<u32>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_fee_bps --merchant <ADDRESS>
```

### `get_effective_fee_bps`

**Signature**

```rust
pub fn get_effective_fee_bps(env: Env, merchant: Address) -> u32;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_effective_fee_bps --merchant <ADDRESS>
```

### `set_merchant_max_per_use`

> Summary: Sets a per-call maximum `pay_per_use`/`pay_per_use_to` amount for a merchant. The caller must be the merchant. Enforced alongside the existing global `MAX_AMOUNT` cap, not in place of it.

**Signature**

```rust
pub fn set_merchant_max_per_use(env: Env, merchant: Address, max_amount: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `max_amount` | `i128` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `merchant` must authorize the call (`merchant.require_auth()`).

**Description**

See the summary above.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `ContractPaused` (#18): The contract has been paused by admin.
- `AmountBelowMinimum` (#62): A recurring or pay-per-use amount is below the configured floor.

**Events**

- [`merchant_max_per_use_set`](./EVENTS.md#merchant_max_per_use_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- set_merchant_max_per_use --merchant <ADDRESS> --max_amount <I128>
```

### `get_merchant_max_per_use`

> Summary: Returns the configured merchant per-call maximum, or None when unset.

**Signature**

```rust
pub fn get_merchant_max_per_use(env: Env, merchant: Address) -> Option<i128>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`Option<i128>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_max_per_use --merchant <ADDRESS>
```

### `set_merchant_profile`

> Summary: Stores the profile, refreshes its TTL, and emits `merchant_profile_set`.

> **Note:** The source references `whitelist::set_merchant_profile` and a `MerchantProfile` type that are not defined in the crate at the time of writing, so this entry point does not compile yet. The signature is copied from `contract/src/lib.rs`.

**Signature**

```rust
pub fn set_merchant_profile(env: Env, merchant: Address, name: String, metadata_hash: String);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `name` | `String` | — |
| `metadata_hash` | `String` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `merchant` must authorize the call (`merchant.require_auth()`).

**Description**

`name` is a display name (max 64 bytes). `metadata_hash` is a pointer
to off-chain metadata, for example a URL hash (max 128 bytes).

**Auth**

Requires authorization from `merchant`. Only the merchant can set its
own profile.

**Errors**

Panics with `MerchantNameTooLong` or `MerchantMetadataHashTooLong`
when a field exceeds its length cap.

**Side Effects**

Stores the profile, refreshes its TTL, and emits `merchant_profile_set`.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- set_merchant_profile --merchant <ADDRESS> --name <STRING> --metadata_hash <STRING>
```

### `get_merchant_profile`

> Summary: Returns the on-chain profile for `merchant`, or `None` if not set.

> **Note:** The `MerchantProfile` type used here is not defined in the crate at the time of writing, so this entry point does not compile yet. The signature is copied from `contract/src/lib.rs`.

**Signature**

```rust
pub fn get_merchant_profile(env: Env, merchant: Address) -> Option<MerchantProfile>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`Option<MerchantProfile>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_profile --merchant <ADDRESS>
```

### `freeze_merchant`

> Summary: Freezes a merchant, blocking new subscriptions while leaving existing subscribers' charge and pay_per_use calls unaffected. Independent of whitelist status — idempotent.

**Signature**

```rust
pub fn freeze_merchant(env: Env, merchant: Address, reason: Option<String>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `reason` | `Option<String>` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

When an operator is configured with `set_operator`, it may only stop activity through `freeze_merchant_as` and `set_contract_paused_as(..., true)`. Unfreezing and unpausing remain admin-only.

**Errors**

- `FreezeReasonTooLong` (#47): A merchant freeze reason exceeds the 128-byte length limit.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_fee_recipient_cleared`](./EVENTS.md#merchant_fee_recipient_cleared)
- [`merchant_frozen`](./EVENTS.md#merchant_frozen)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- freeze_merchant --merchant <ADDRESS>
```

### `unfreeze_merchant`

> Summary: Unfreezes a merchant, allowing new subscriptions again. Idempotent.

**Signature**

```rust
pub fn unfreeze_merchant(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_unfrozen`](./EVENTS.md#merchant_unfrozen)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- unfreeze_merchant --merchant <ADDRESS>
```

### `freeze_merchant_as`

> Summary: Returns the reason a merchant was frozen, if any.

**Signature**

```rust
pub fn freeze_merchant_as(env: Env, actor: Address, merchant: Address, reason: Option<String>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `actor` | `Address` | — |
| `merchant` | `Address` | — |
| `reason` | `Option<String>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `actor` must be either the configured emergency operator or the admin, and must authorize the call (`admin::require_operator_or_admin`).
- `actor` must authorize the call (`actor.require_auth()`).

**Description**

Allows the admin or designated emergency operator to freeze a merchant.
Freezing blocks new subscriptions but leaves existing charges unaffected.

**Errors**

- `FreezeReasonTooLong` (#47): A merchant freeze reason exceeds the 128-byte length limit.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `Unauthorized` (#57): The named emergency actor is neither the operator nor the admin.

**Events**

- [`merchant_fee_recipient_cleared`](./EVENTS.md#merchant_fee_recipient_cleared)
- [`merchant_frozen`](./EVENTS.md#merchant_frozen)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <OPERATOR_OR_ADMIN_KEY> --network testnet -- freeze_merchant_as --actor <ADDRESS> --merchant <ADDRESS>
```

### `unfreeze_merchant_as`

**Signature**

```rust
pub fn unfreeze_merchant_as(env: Env, actor: Address, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `actor` | `Address` | — |
| `merchant` | `Address` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `actor` must be either the configured emergency operator or the admin, and must authorize the call (`admin::require_operator_or_admin`).
- `actor` must authorize the call (`actor.require_auth()`).

**Description**

Admin only. The emergency operator cannot unfreeze merchants; use this
admin-only entrypoint to restore subscription access.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `Unauthorized` (#57): The named emergency actor is neither the operator nor the admin.

**Events**

- [`merchant_unfrozen`](./EVENTS.md#merchant_unfrozen)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <OPERATOR_OR_ADMIN_KEY> --network testnet -- unfreeze_merchant_as --actor <ADDRESS> --merchant <ADDRESS>
```

### `get_merchant_freeze_reason`

**Signature**

```rust
pub fn get_merchant_freeze_reason(env: Env, merchant: Address) -> Option<String>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`Option<String>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_freeze_reason --merchant <ADDRESS>
```

### `is_merchant_frozen`

> Summary: Returns whether a merchant is currently frozen.

**Signature**

```rust
pub fn is_merchant_frozen(env: Env, merchant: Address) -> bool;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`bool`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_merchant_frozen --merchant <MERCHANT_ADDRESS>
```

---

## Merchant Revenue and Analytics

Merchant revenue balances, daily revenue buckets, withdrawals and subscriber counts.

### `get_merchant_revenue`

> Summary: Returns the total amount charged to a merchant's subscribers (sum of all successful `charge()` and `pay_per_use()` calls).

**Signature**

```rust
pub fn get_merchant_revenue(env: Env, merchant: Address) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `withdraw_merchant_revenue`

> Summary: Withdraws the accumulated revenue for a merchant and transfers it to them. Requires merchant auth. Panics if the balance is zero.

**Signature**

```rust
pub fn withdraw_merchant_revenue(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`. Transfers the accumulated revenue balance from contract storage to the merchant's wallet and resets the stored balance to zero.

**Authorization**

- `merchant` must authorize the call (`merchant.require_auth()`).

**Description**

See the summary above.

**Errors**

- `ContractPaused` (#18): The contract has been paused by admin.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `ZeroBalanceAvailable` (#21): A merchant attempts to withdraw with no accrued revenue.

**Events**

- [`merchant_withdrawal`](./EVENTS.md#merchant_withdrawal)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <MERCHANT_KEY> --network testnet -- withdraw_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_revenue_history`

> Summary: Returns per-charge revenue entries for the merchant (up to `days` most recent, from a history capped at `MAX_REVENUE_HISTORY` entries). Oldest -> newest. Returns an empty Vec when no history has been recorded or after clearing.

**Signature**

```rust
pub fn get_merchant_revenue_history(env: Env, merchant: Address, days: u32) -> Vec<i128>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `days` | `u32` | — |

**Returns**

`Vec<i128>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_history --merchant <MERCHANT_ADDRESS> --days 7
```

### `get_merchant_revenue_summary`

> Summary: Returns aggregate revenue statistics for a merchant: (total, count, min_charge, max_charge). `total` is all-time; `count`/`min_charge`/`max_charge` cover the retained history window (at most `MAX_REVENUE_HISTORY` most recent charges).

**Signature**

```rust
pub fn get_merchant_revenue_summary(env: Env, merchant: Address) -> (i128, i128, i128, i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`(i128, i128, i128, i128)`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_summary --merchant <ADDRESS>
```

### `clear_merchant_revenue_history`

> Summary: Clears the merchant's revenue history Vec from persistent storage. Only the contract admin can call this. Idempotent — safe to call when no history exists. Does not affect the cumulative revenue total.

**Signature**

```rust
pub fn clear_merchant_revenue_history(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merch_hist_cleared`](./EVENTS.md#merch_hist_cleared)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- clear_merchant_revenue_history --merchant <MERCHANT_ADDRESS>
```

### `reset_merchant_revenue`

> Summary: Fully clears a merchant's revenue accounting. Only the contract admin can call this.

**Signature**

```rust
pub fn reset_merchant_revenue(env: Env, merchant: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

> **Note on Non-Custodial Revenue:**
> Merchant revenue in PayFlow is non-custodial. Charges and pay-per-use operations transfer tokens directly from subscriber to merchant via SAC `transfer_from`. The contract never holds merchant revenue funds; `get_merchant_revenue` maintains an on-chain cumulative metric for merchant metrics and analytics.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_revenue_reset`](./EVENTS.md#merchant_revenue_reset)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- reset_merchant_revenue --merchant <MERCHANT_ADDRESS>
```

### `bump_merchant_revenue_day`

> Summary: Extends the TTL of a specific merchant daily revenue bucket.

**Signature**

```rust
pub fn bump_merchant_revenue_day(env: Env, merchant: Address, day: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `day` | `u64` | — |

**Returns**

`()`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- bump_merchant_revenue_day --merchant <MERCHANT_ADDRESS> --day 20000
```

### `prune_merchant_revenue_days`

> Summary: Prunes missing or expired daily revenue buckets safely. Admin only. Panics with `BatchTooLarge` when `days` exceeds `MAX_PRUNE_REVENUE_DAYS`.

**Signature**

```rust
pub fn prune_merchant_revenue_days(env: Env, merchant: Address, days: Vec<u64>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `days` | `Vec<u64>` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`merchant_revenue_pruned`](./EVENTS.md#merchant_revenue_pruned)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- prune_merchant_revenue_days --merchant <ADDRESS> --days '<Vecu64 as JSON>'
```

### `get_merchant_revenue_day`

> Summary: Retrieves a specific daily revenue bucket. Returns 0 if missing.

**Signature**

```rust
pub fn get_merchant_revenue_day(env: Env, merchant: Address, day: u64) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `day` | `u64` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_day --merchant <MERCHANT_ADDRESS> --day 20000
```

### `get_merchant_revenue_day_page`

> Summary: Returns paginated per-day revenue pairs for a merchant. Limit is capped at 30. Returns an empty Vec if no history or out of bounds.

**Signature**

```rust
pub fn get_merchant_revenue_day_page(
    env: Env,
    merchant: Address,
    offset: u32,
    limit: u32,
) -> Vec<(u64, i128)>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `offset` | `u32` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<(u64, i128)>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_revenue_day_page --merchant <ADDRESS> --offset <U32> --limit <U32>
```

### `get_settled_token_revenue`

**Signature**

```rust
pub fn get_settled_token_revenue(env: Env, merchant: Address, token: Address) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `token` | `Address` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_settled_token_revenue --merchant <ADDRESS> --token <ADDRESS>
```

### `get_merchant_subscriber_count`

> Summary: Returns the number of active subscribers for a given merchant.

**Signature**

```rust
pub fn get_merchant_subscriber_count(env: Env, merchant: Address) -> u64;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`u64`.

**Authorization**

- None. Any account may call this entry point.

**Description**

**Alias:** this is the canonical reader for `DataKey::MerchantSubCount`; it delegates to the single implementation in `contract/src/merchant_stats.rs`. [`get_merchant_sub_count`](#get_merchant_sub_count) is a thin alias over the same body.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_subscriber_count --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_sub_count`

> Summary: Returns the number of active subscribers for a given merchant (as u32).

**Signature**

```rust
pub fn get_merchant_sub_count(env: Env, merchant: Address) -> u64;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |

**Returns**

`u32` — active subscriber count for `merchant` (same `MerchantSubCount` storage as `get_merchant_subscriber_count`, narrowed to `u32`).

**Authorization**

- None. Any account may call this entry point.

**Description**

**Alias:** thin delegation to [`get_merchant_subscriber_count`](#get_merchant_subscriber_count); both read `DataKey::MerchantSubCount` through the same `merchant_stats` implementation, so the two can never disagree.

_See also: [Merchant Integration Cookbook — Monitoring Subscribers](./MERCHANT-INTEGRATION.md#3-monitoring-subscribers)._

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_sub_count --merchant <MERCHANT_ADDRESS>
```

### `get_merchant_sub_counts`

> Summary: Returns active subscriber counts for multiple merchants in a single call. Capped at 50 merchants; panics with `BatchTooLarge` above that. Returns `(addr, 0)` for merchants with no recorded count. No auth required.

**Signature**

```rust
pub fn get_merchant_sub_counts(env: Env, merchants: Vec<Address>) -> Vec<(Address, u64)>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchants` | `Vec<Address>` | — |

**Returns**

`Vec<(Address, u64)>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_sub_counts --merchants '["<ADDRESS>"]'
```

### `get_merchant_subscribers`

> Summary: Returns a paginated list of subscriber addresses for `merchant` (issue #1399).

**Signature**

```rust
pub fn get_merchant_subscribers(
    env: Env,
    merchant: Address,
    offset: u64,
    limit: u32,
) -> Vec<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | — |
| `offset` | `u64` | — |
| `limit` | `u32` | — |

**Returns**

`Vec<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Pages through the merchant's active subscribers (issue #1399). `offset` is a slot index; `limit` is capped at `SUBSCRIBER_PAGE_SIZE` (50), and `limit = 0` returns an empty page. Auth: none.

The index is updated on the same edges as `get_merchant_subscriber_count` (subscribe, cancel, merchant switch, fixed-term completion), so a full walk returns that many addresses when nothing changes between pages. Removal swaps the last entry into the vacated slot, so order is not stable across cancels. Each entry's TTL is refreshed with its subscription's TTL.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_merchant_subscribers --merchant <MERCHANT_ADDRESS> --offset 0 --limit 50
```

### `get_top_merchants_by_subs`

> Summary: Returns top N merchants ranked by subscriber count in descending order. `limit` is capped at 20; panics with `ContractError::BatchTooLarge` if exceeded.

**Signature**

```rust
pub fn get_top_merchants_by_subs(env: Env, limit: u32) -> Vec<(Address, u32)>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `limit` | `u32` | — |

**Returns**

`Vec<(Address, u32)>` (top N merchants ranked by active subscriber count in descending order).

**Authorization**

- None. Any account may call this entry point.

**Description**

Panics: `ContractError::BatchTooLarge` if `limit > 20`. The 20 is `caps::TOP_MERCHANTS_PAGE_SIZE`; see [LIMITS.md](./LIMITS.md#pagination).

The query scans at most 100 merchant-index entries per call. If the index is
larger, the returned top-N list is ranked only within the first 100 indexed
merchants. Use `get_merchant_page(offset, limit)` to read the full index in
bounded pages and `get_merchant_sub_counts(merchants)` to retrieve counts for
each page when computing a global ranking off-chain.

**Errors**

- `BatchTooLarge` (#20): The batch size exceeds the maximum allowed.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_top_merchants_by_subs --limit 10
```

---

## Protocol Fees

Protocol fee proposal, commit, bounds and reporting.

### `get_fee`

> Summary: Returns the current protocol fee settings, or `None` if unset.

**Signature**

```rust
pub fn get_fee(env: Env) -> Option<(Address, u32)>;
```

**Parameters**

None.

**Returns**

`Option<(Address, u32)>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_fee
```

### `propose_fee`

> Summary: Proposes new protocol fee collection settings (step 1 of two-step commit). Stores the proposed `(collector, bps)` in temporary storage and emits `fee_proposed`. Must be followed by `commit_fee()` to take effect.

**Signature**

```rust
pub fn propose_fee(env: Env, collector: Address, bps: u32);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `collector` | `Address` | — |
| `bps` | `u32` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `InvalidFeeBps` (#13): Fee basis points exceed 10000.
- `InvalidFeeCollector` (#26): The fee collector address is invalid (e.g. the contract's own address).
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: `ContractError::InvalidFeeBps`. The proposal lives in temporary storage for `PENDING_PROPOSAL_TTL_LEDGERS` = 17,280 ledgers (~24 h); `propose_fee` also records an instance expiry marker so `commit_fee` can tell an expired proposal from a missing one.

**Events**

- [`fee_proposed`](./EVENTS.md#fee_proposed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- propose_fee --collector <COLLECTOR_ADDRESS> --bps 100
```

### `commit_fee`

> Summary: Commits a pending fee proposal (step 2 of two-step commit). Reads the pending `(collector, bps)` from temporary storage, applies it to instance storage, removes the pending entry, and emits `fee_committed`.

**Signature**

```rust
pub fn commit_fee(env: Env);
```

**Parameters**

None.

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `FeeOutOfBoundsAtCommit` (#35): A pending fee proposal violates the current fee bounds at commit time.
- `NoPendingProposal` (#23): A two-step commit is attempted without a pending proposal.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `PendingProposalExpired` (#63): `commit_fee` when the temporary fee proposal has expired. Distinct from `NoPendingProposal` (23), which means no proposal was ever staged (or the proposal was explicitly overwritten/removed).

Documented notes: `ContractError::NoPendingProposal` (23) when no proposal was staged, `PendingProposalExpired` (63) when the proposal's ~24-hour TTL has elapsed, and `ContractError::FeeOutOfBoundsAtCommit` (35) if pending bps is outside [`get_fee_bounds`](#get_fee_bounds).

**Events**

- [`fee_committed`](./EVENTS.md#fee_committed)
> Summary: Dry-run simulation of a `pay_per_use` call. Returns a PayPerUseSimResult variant indicating whether the pay-per-use would succeed or the reason it would fail (contract paused, amount limits, invalid/inactive/paused subscription, daily limit exceeded, or insufficient allowance). Performs no state writes.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- commit_fee
```

### `clear_fee`

**Signature**

```rust
pub fn clear_fee(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`fee_cleared`](./EVENTS.md#fee_cleared)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- clear_fee
```

### `get_fee_collector`

**Signature**

```rust
pub fn get_fee_collector(env: Env) -> Option<Address>;
```

**Parameters**

None.

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_fee_collector
```

### `get_total_protocol_fees`

> Summary: Returns the cumulative protocol fees collected across all merchants, accumulated from every `charge()` and `pay_per_use()` call.

**Signature**

```rust
pub fn get_total_protocol_fees(env: Env) -> i128;
```

**Parameters**

None.

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_total_protocol_fees
```

### `set_fee_bounds`

> Summary: Admin-only: configures the allowed [min_bps, max_bps] range for future fee proposals, guarding against accidental fee misconfiguration (e.g. an operator typo setting bps close to 10000).

**Signature**

```rust
pub fn set_fee_bounds(env: Env, min_bps: u32, max_bps: u32);
```

**Parameters**

| Name      | Type  | Description                                        |
| --------- | ----- | -------------------------------------------------- |
| `min_bps` | `u32` | Inclusive minimum bps for a pending fee at commit. |
| `max_bps` | `u32` | Inclusive maximum bps; must be `<= 10_000`.        |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Admin-only guardrails for **future** fee commits. Stored on instance as `DataKey::MinFeeBps` / `DataKey::MaxFeeBps`.

**Bounds semantics:** `propose_fee` does **not** apply these bounds (it only rejects `bps > 10_000` and an invalid collector). `commit_fee` rejects pending bps outside `[min_bps, max_bps]` with `FeeOutOfBoundsAtCommit` (35). The admin dashboard's Protocol Fee panel reads these bounds and blocks an out-of-range proposal or commit before signing with the contract's error wording.

**Errors**

- `InvalidFeeBounds` (#34): Configured fee bounds are inconsistent (min > max, or max > 10000).
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: `ContractError::InvalidFeeBounds` (34) if `min_bps > max_bps` or `max_bps > 10_000`. Unauthorized callers fail admin auth.

**Events**

- [`fee_bounds_set`](./EVENTS.md#fee_bounds_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_fee_bounds --min_bps 0 --max_bps 500
```

### `get_fee_bounds`

> Summary: Returns the configured (min_bps, max_bps) fee bounds, defaulting to (0, 10000) when governance has not configured explicit bounds.

**Signature**

```rust
pub fn get_fee_bounds(env: Env) -> (u32, u32);
```

**Parameters**

None.

**Returns**

`(min_bps, max_bps)`. Defaults to `(0, 10000)` when governance has not set explicit bounds.

**Authorization**

- None. Any account may call this entry point.

**Description**

Operational gate: [`MAINNET-DEPLOYMENT.md`](./MAINNET-DEPLOYMENT.md#1-fee-bounds).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_fee_bounds
```

---

## Referrals

Referrer lookup, reward policy, balances and withdrawals.

### `get_referral`

> Summary: Returns the referrer address for a given subscriber, or `None`.

**Signature**

```rust
pub fn get_referral(env: Env, user: Address) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ANY_KEY> --network testnet -- get_referral --user <ADDRESS>
```

### `get_referrer`

> Summary: Returns the referrer address for a given subscriber, or `None`.

**Signature**

```rust
pub fn get_referrer(env: Env, user: Address) -> Option<Address>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

**Alias:** `get_referral` and `get_referrer` are byte-identical readers of `DataKey::Referral(user)`; `get_referrer` is the canonical implementation and `get_referral` is a thin delegation to it. Both names remain exported.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_referrer --user <USER_ADDRESS>
```

### `set_referral_reward_policy`

> Summary: Admin policy: share of protocol fee paid as referral credit and eligible charge count.

**Signature**

```rust
pub fn set_referral_reward_policy(env: Env, bps: u32, max_charges: u32);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `bps` | `u32` | — |
| `max_charges` | `u32` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `InvalidMerchantFeeBps` (#55): Merchant fee override exceeds current configured protocol bounds.

**Events**

- [`referral_reward_policy`](./EVENTS.md#referral_reward_policy)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_referral_reward_policy --bps <U32> --max_charges <U32>
```

### `get_referral_reward_balance`

**Signature**

```rust
pub fn get_referral_reward_balance(env: Env, token: Address, referrer: Address) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `token` | `Address` | — |
| `referrer` | `Address` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_referral_reward_balance --token <ADDRESS> --referrer <ADDRESS>
```

### `withdraw_referral_rewards`

> Summary: Withdraws accrued referral rewards for the supplied SAC token.

**Signature**

```rust
pub fn withdraw_referral_rewards(env: Env, token: Address, referrer: Address) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `token` | `Address` | — |
| `referrer` | `Address` | — |

**Returns**

`i128`.

**Authorization**

- `referrer` must authorize the call (`referrer.require_auth()`).

**Description**

See the summary above.

**Errors**

- `ZeroBalanceAvailable` (#21): A merchant attempts to withdraw with no accrued revenue.

**Events**

- [`referral_reward_withdrawn`](./EVENTS.md#referral_reward_withdrawn)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <REFERRER_KEY> --network testnet -- withdraw_referral_rewards --token <ADDRESS> --referrer <ADDRESS>
```

---

## Spending Limits

Per-subscriber daily spending limits.

### `set_daily_limit`

> Summary: Sets a daily spending cap for `pay_per_use()` for the calling user. Stored in temporary storage; resets automatically after ~1 day.

**Signature**

```rust
pub fn set_daily_limit(env: Env, user: Address, limit: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |
| `limit` | `i128` | — |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

CLI example:
_See also: [Daily Spending Limits Guide](./DAILY-LIMITS.md) for a conceptual overview of the `pay_per_use` spending cap._
For a complete list of all error codes returned by the contract, see [ERROR-CODES.md](./ERROR-CODES.md).

**Errors**

- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.

**Events**

- [`daily_limit_set`](./EVENTS.md#daily_limit_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- set_daily_limit --user <USER_ADDRESS> --limit 50000000
```

### `remove_daily_limit`

> Summary: Removes the caller's daily spending cap for `pay_per_use()`.

**Signature**

```rust
pub fn remove_daily_limit(env: Env, user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`()`.

**Authorization**

- `user` must authorize the call (`user.require_auth()`).

**Description**

See the summary above.

**Errors**

None.

**Events**

- [`daily_limit_removed`](./EVENTS.md#daily_limit_removed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet -- remove_daily_limit --user <USER_ADDRESS>
```

### `get_daily_limit`

> Summary: Returns the current daily spending limit for the caller, or `None` if unset.

**Signature**

```rust
pub fn get_daily_limit(env: Env, user: Address) -> Option<i128>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<i128>` — the configured positive daily spending limit, or `None` if the user has not set one. The limit is stored in temporary storage and expires after approximately one day.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_daily_limit --user <USER_ADDRESS>
```

### `get_daily_spent`

> Summary: Returns the amount spent so far today via `pay_per_use()` for the caller.

**Signature**

```rust
pub fn get_daily_spent(env: Env, user: Address) -> i128;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the [full reference entry below](#get_daily_spent).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_daily_spent --user <ADDRESS>
```

### `get_day_start`

**Signature**

```rust
pub fn get_day_start(env: Env, user: Address) -> Option<u64>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Option<u64>` — `Some(timestamp)` while the current ~24h spend window is active, where `timestamp` is the ledger timestamp of the window's first `pay_per_use` / `pay_per_use_to`; `None` if no window has started or `DataKey::DayStart(user)` has expired. The window ends when that temporary entry's TTL expires, not at a fixed `timestamp + 86400`.

**Authorization**

- None. Any account may call this entry point.

**Description**

CLI example:
_See also: [Daily Spending Limits Deep-Dive](./DAILY-LIMITS.md)._

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_day_start --user <USER_ADDRESS>
```

### `get_daily_limit_status`

> Summary: Returns a consistent snapshot of a user's daily spending window. `remaining` is `None` when no limit is configured and is clamped to zero when spending has reached or exceeded the configured limit.

**Signature**

```rust
pub fn get_daily_limit_status(env: Env, user: Address) -> DailyLimitStatus;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**
**What the grace period means:** After a billing interval elapses, keepers have a window of `grace_period` seconds in which to submit `charge()`. Concretely, `charge()` accepts a call only while `now` falls within `[next_charge_at, next_charge_at + grace_period]`. Calls that arrive after this window panic with `"grace period elapsed"`. In `batch_charge`, users whose grace window has closed are returned as `ChargeResult::GracePeriodElapsed` without aborting the batch. This getter returns the **contract-wide fallback**; a merchant can set a per-merchant override with [`set_merchant_grace_period`](#set_merchant_grace_period), and charge paths apply [`get_effective_grace_period`](#get_effective_grace_period).

`DailyLimitStatus { limit: Option<i128>, spent: i128, day_start: Option<u64>, remaining: Option<i128> }` — the values of `get_daily_limit`, `get_daily_spent` and `get_day_start` read together, plus `remaining`, which is `None` when no limit is set and `max(limit - spent, 0)` otherwise.

**Authorization**

- None. Any account may call this entry point.

**Description**

_See also: [Daily Spending Limits Deep-Dive](./DAILY-LIMITS.md#state-inspection)._

**Errors**

None.

**Events**

None.
**See also:** [`propose_grace_period`](#propose_grace_period) and [`commit_grace_period`](#commit_grace_period) to change this value (admin, two-step); [`get_effective_grace_period`](#get_effective_grace_period) for the value applied to a specific merchant's subscriptions; [`is_charge_due`](#is_charge_due) which incorporates the grace window into its result.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_daily_limit_status --user <USER_ADDRESS>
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

## Administration and Configuration

Admin transfer, operator role, protocol-wide parameters and configuration reads.

### `transfer_admin`

> Summary: Proposes a new admin (step 1 of two-step transfer). The proposed address must call `accept_admin()` to complete the transfer.

**Signature**

```rust
pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), ContractError>;
```

**Parameters**

| Name        | Type      | Description             |
| ----------- | --------- | ----------------------- |
| `new_admin` | `Address` | Proposed admin address. |

**Returns**

`()`.

**Authorization**

- The current admin must authorize the call (`current_admin.require_auth()`).

**Description**

See the summary above.

**Errors**

- `InvalidAdminAddress` (#54): An admin transfer targets the current admin or this contract.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`admin_transfer_proposed`](./EVENTS.md#admin_transfer_proposed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <CURRENT_ADMIN_KEY> --network testnet -- transfer_admin --new_admin <ADDRESS>
```

### `accept_admin`

> Summary: Accepts a pending admin transfer (step 2 of two-step transfer). Emits `admin_transferred` and replaces the active admin.

**Signature**

```rust
pub fn accept_admin(env: Env);
```

**Parameters**

None.

**Returns**

`()`.

**Authorization**

- The pending admin (the address staged by `transfer_admin`) must authorize the call (`pending.require_auth()`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: `expect("no pending admin")` if no proposal exists.

**Events**

- [`admin_transferred`](./EVENTS.md#admin_transferred)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <PENDING_KEY> --network testnet -- accept_admin
```

### `get_pending_admin`

> Summary: Returns the proposed admin address awaiting `accept_admin()`, or `None` if there is no pending transfer.

Admin-only. Sets the contract-wide minimum recurring and pay-per-use amount in
token base units. The configured value must be positive and no greater than
`MAX_AMOUNT`, the pay-per-use ceiling. This one floor applies uniformly across
tokens; token-specific decimals and minimums are not inferred.

**Signature**

```rust
pub fn get_pending_admin(env: Env) -> Option<Address>;
```

**Parameters**

None.

**Returns**

`Option<Address>`.
> Summary: Returns the configured minimum payment amount, in token base units. Defaults to 1 when unset.

Read-only view. Returns the current minimum amount in token base units.
Defaults to `1` when unset.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_pending_admin
```

### `get_admin`

> Summary: Returns the current admin address, or `None` if no admin has been set.

**Signature**

```rust
pub fn get_admin(env: Env) -> Option<Address>;
```

**Parameters**

None.

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_admin
```

### `set_operator`

> Summary: Admin assigns or clears the emergency operator role.

**Signature**

```rust
pub fn set_operator(env: Env, operator: Option<Address>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `operator` | `Option<Address>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `InvalidOperatorAddress` (#59): Operator cannot be the contract itself.

**Events**

- [`operator_changed`](./EVENTS.md#operator_changed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_operator
```

### `get_operator`

**Signature**

```rust
pub fn get_operator(env: Env) -> Option<Address>;
```

**Parameters**

None.

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

Auth: admin only (`admin::require_admin`). The emergency operator stops merchants through [`freeze_merchant_as`](#freeze_merchant_as).
None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_operator
```

### `get_token`

> Summary: Returns the default token address set during `initialize()`, or `None` if not initialized.

**Signature**

```rust
pub fn get_token(env: Env) -> Option<Address>;
```

Auth: admin only (`admin::require_admin`). The operator cannot unfreeze, including through [`unfreeze_merchant_as`](#unfreeze_merchant_as).
**Parameters**

None.

**Returns**

`Option<Address>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_token
```

### `get_contract_config`

**Signature**

```rust
pub fn get_contract_config(env: Env) -> ContractConfig;
```

Auth: admin only. The public wrapper has no check of its own; `merchant_stats::prune_merchant_revenue_days` calls `admin::require_admin`.
**Parameters**

None.

**Returns**

[`ContractConfig`](#contractconfig) — a snapshot of contract-wide configuration settings, including the minimum payment amount, fee, grace period, interval floor, whitelist mode, pause flag, and schema version.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_contract_config
```

### `set_min_amount`

> Summary: Sets the minimum recurring and pay-per-use amount, in token base units. The floor must be positive and no greater than the pay-per-use maximum.

**Signature**

```rust
pub fn set_min_amount(env: Env, amount: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `amount` | `i128` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Admin-only. Sets the contract-wide minimum recurring and pay-per-use amount in
token base units. The configured value must be positive and no greater than
`MAX_AMOUNT`, the pay-per-use ceiling. This one floor applies uniformly across
tokens; token-specific decimals and minimums are not inferred.

New or admin-updated recurring amounts and every pay-per-use amount below the
floor fail with `AmountBelowMinimum` (#62). Existing subscriptions remain
chargeable at their stored amount when the floor is raised; update or replace
those subscriptions if they should comply with the new floor.

**Errors**

- `AmountExceedsMaximum` (#15): A payment amount is greater than the configured maximum.
- `AmountMustBePositive` (#2): A payment or subscription amount is not positive.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`min_amount_set`](./EVENTS.md#min_amount_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_min_amount --amount <I128>
```

### `get_min_amount`

> Summary: Returns the configured minimum payment amount, in token base units. Defaults to 1 when unset.

**Signature**

```rust
pub fn get_min_amount(env: Env) -> i128;
```

**Parameters**

None.

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only view. Returns the current minimum amount in token base units.
Defaults to `1` when unset.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_min_amount
```

### `set_min_interval`

> Summary: Sets the minimum allowed subscription interval in seconds. Only the contract admin can call this.

**Signature**

```rust
pub fn set_min_interval(env: Env, seconds: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `seconds` | `u64` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `IntervalMustBePositive` (#3): A subscription interval is not positive.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: aborts with the typed `ContractError::IntervalMustBePositive` (code `3`) if `seconds == 0`, and with `ContractError::NotInitialized` (code `7`) if no admin has been stored yet. `seconds` is validated before the admin guard, so an unconfigured contract still reports the invalid input.

**Events**

- [`min_interval_set`](./EVENTS.md#min_interval_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_min_interval --seconds 3600
```

### `get_min_interval`

> Summary: Returns the minimum allowed subscription interval in seconds. Defaults to 3600 (1 hour) when unset.

**Signature**

```rust
pub fn get_min_interval(env: Env) -> u64;
```

**Parameters**

None.

**Returns**

`u64` — minimum interval in seconds. **Default: `3600` (1 hour)** when `set_min_interval` has never been called.

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only view. Returns the minimum allowed subscription interval in seconds.

**What this controls:** When `subscribe()` or `set_subscription_interval()` is called, the requested `interval` is validated against this floor. Any attempt to create or update a subscription with `interval < get_min_interval()` will panic with `ContractError::IntervalTooShort`. The floor prevents subscriptions from being charged too frequently (e.g. every second), protecting both users and the network from spam.

**Storage read:** `DataKey::MinInterval` in instance storage. Falls back to the compile-time constant `DEFAULT_MIN_INTERVAL = 3600` when the key is absent.

**See also:** [`set_min_interval`](#set_min_interval) to change this value (admin only); [`subscribe`](#subscribe) and [`set_subscription_interval`](#set_subscription_interval) which enforce it.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_min_interval
```

### `propose_grace_period`

> Summary: Proposes a new contract-wide grace period for charges. Only the contract admin can call this.

**Signature**

```rust
pub fn propose_grace_period(env: Env, seconds: u64);
```

**Parameters**

| Name      | Type  | Description                       |
| --------- | ----- | --------------------------------- |
| `seconds` | `u64` | Proposed grace period in seconds. |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `ArithmeticOverflow` (#36): A checked arithmetic operation overflows (trial extension, fee calculation, protocol-fee accrual, or global volume accumulation).
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

Documented notes: `ContractError::NoPendingProposal` is not used here; `seconds` is validated in the helper.

**Events**

- [`grace_period_proposed`](./EVENTS.md#grace_period_proposed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- propose_grace_period --seconds 86400
```

### `commit_grace_period`

> Summary: Commits a pending contract-wide grace period proposal. Only the contract admin can call this.

**Signature**

```rust
pub fn commit_grace_period(env: Env);
```

**Parameters**

None.

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NoPendingProposal` (#23): A two-step commit is attempted without a pending proposal.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`grace_period_committed`](./EVENTS.md#grace_period_committed)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- commit_grace_period
```

### `get_grace_period`

> Summary: Returns the current grace period in seconds. Returns 0 if not set.

**Signature**

```rust
pub fn get_grace_period(env: Env) -> u64;
```

**Parameters**

None.

**Returns**

`u64` — grace period in seconds. Returns `0` when no grace period has been configured, which means charges must arrive exactly at or after `next_charge_at` with no tolerance window.

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only view. Returns the current contract-wide grace period in seconds.

**What the grace period means:** After a billing interval elapses, keepers have a window of `grace_period` seconds in which to submit `charge()`. Concretely, `charge()` accepts a call only while `now` falls within `[next_charge_at, next_charge_at + grace_period]`. Calls that arrive after this window panic with `"grace period elapsed"`. In `batch_charge`, users whose grace window has closed are returned as `ChargeResult::GracePeriodElapsed` without aborting the batch.

**Storage read:** `DataKey::GracePeriod` in instance storage. Defaults to `0` when the key is absent.

**See also:** [`propose_grace_period`](#propose_grace_period) and [`commit_grace_period`](#commit_grace_period) to change this value (admin, two-step); [`is_charge_due`](#is_charge_due) which incorporates the grace window into its result.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_grace_period
```

### `set_max_batch_size`

**Signature**

```rust
pub fn set_max_batch_size(env: Env, size: u32);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `size` | `u32` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `InvalidBatchSize` (#29): A configured batch limit is invalid.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`max_batch_size_set`](./EVENTS.md#max_batch_size_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_max_batch_size --size <U32>
```

### `get_max_batch_size`

**Signature**

```rust
pub fn get_max_batch_size(env: Env) -> u32;
```

**Parameters**

None.

**Returns**

`u32`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_max_batch_size
```

### `set_max_pause_seconds`

> Summary: Admin-only: sets the maximum permitted pause duration in seconds.

**Signature**

```rust
pub fn set_max_pause_seconds(env: Env, max_seconds: u64);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `max_seconds` | `u64` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

When `max_seconds` is `0`, the cap is removed and indefinite pauses
are allowed again (backward-compatible default). A positive value
causes `pause` to cap its expiry at `now + max_seconds` and
`pause_until` to reject calls where `expiry - now > max_seconds`.

This setting does not retroactively shorten existing pauses.

Admin-configurable cap on pause length (issue #1401). `0` (the default) means no cap. With a cap set, `pause` expires after `max_seconds` and `pause_until` rejects an expiry more than `max_seconds` away with `PauseExceedsMaxDuration` (60). Existing pauses are not shortened. The value is also reported as `get_contract_config().max_pause_seconds`.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`max_pause_set`](./EVENTS.md#max_pause_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_max_pause_seconds --max_seconds <U64>
```

### `get_max_pause_seconds`

> Summary: Returns the admin-configured maximum pause duration in seconds. Returns `0` when no limit has been set, which preserves backward- compatible behavior (indefinite pauses are allowed).

**Signature**

```rust
pub fn get_max_pause_seconds(env: Env) -> u64;
```

**Parameters**

None.

**Returns**

`u64`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_max_pause_seconds
```

### `set_global_volume_cap`

> Summary: Admin-only: overrides the global hourly volume cap without requiring a contract upgrade. `new_cap` must be strictly positive.

**Signature**

```rust
pub fn set_global_volume_cap(env: Env, new_cap: i128);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `new_cap` | `i128` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `InvalidVolumeCap` (#33): A configured global volume cap is not positive.
- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`global_volume_cap_set`](./EVENTS.md#global_volume_cap_set)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- set_global_volume_cap --new_cap <I128>
```

### `get_global_volume_cap`

> Summary: Returns the currently effective global hourly volume cap (stroops). Falls back to the compile-time `GLOBAL_MAX_VOLUME_PER_HOUR` default when no operator override has been configured.

**Signature**

```rust
pub fn get_global_volume_cap(env: Env) -> i128;
```

**Parameters**

None.

**Returns**

`i128`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_global_volume_cap
```

### `get_global_volume_window`

> Summary: Returns the current global volume window as `(accumulated_volume, window_start_timestamp)`. Returns `(0, 0)` if no window has been started yet. No auth required.

**Signature**

```rust
pub fn get_global_volume_window(env: Env) -> (i128, u64);
```

**Parameters**

None.

**Returns**

`(i128, u64)`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_global_volume_window
```

---

## Pause Control

Contract-wide pause and unpause, including the operator (`_as`) variants.

### `pause_contract`

> Summary: Pauses the contract. Only the admin can call this.

**Signature**

```rust
pub fn pause_contract(env: Env);
```

**Parameters**

None.

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

Pauses without recording a reason. Use `pause_contract_with_reason` when an explanation is available.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `PauseReasonTooLong` (#62): A contract-pause reason exceeds `MAX_PAUSE_REASON_BYTES`.

**Events**

- [`contract_paused`](./EVENTS.md#contract_paused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- pause_contract
```

### `pause_contract_with_reason`

> Summary: Pauses the contract with an optional reason, capped at `MAX_PAUSE_REASON_BYTES` bytes. The reason is recorded with the acting admin and ledger timestamp, returned by `get_pause_reason`, and included in the `contract_paused` event payload.

**Signature**

```rust
pub fn pause_contract_with_reason(env: Env, reason: Option<String>);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `reason` | `Option<String>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

`reason` is optional (`null` to omit) and must be at most 128 bytes; longer values fail with `PauseReasonTooLong` (62). On success the reason, acting admin, and ledger timestamp are stored as instance state, returned by [`get_pause_reason`](#get_pause_reason), and included in the `contract_paused` event payload.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `PauseReasonTooLong` (#62): A contract-pause reason exceeds `MAX_PAUSE_REASON_BYTES`.

**Events**

- [`contract_paused`](./EVENTS.md#contract_paused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- \
  pause_contract_with_reason --reason "suspected exploit in charge path"
```

### `unpause_contract`

> Summary: Unpauses the contract. Only the admin can call this.

**Signature**

```rust
pub fn unpause_contract(env: Env);
```

**Parameters**

None.

**Returns**

`()`. Clears the pause reason, actor, and timestamp recorded by the last pause.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

- [`contract_unpaused`](./EVENTS.md#contract_unpaused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- unpause_contract
```

### `set_contract_paused_as`

> Summary: Pauses or unpauses as the named operator/admin.

**Signature**

```rust
pub fn set_contract_paused_as(env: Env, actor: Address, paused: bool);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `actor` | `Address` | — |
| `paused` | `bool` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `actor` must be either the configured emergency operator or the admin, and must authorize the call (`admin::require_operator_or_admin`).
- `actor` must authorize the call (`actor.require_auth()`).

**Description**

The admin or designated emergency operator may set `paused = true` to stop
contract payments. Only the admin may set `paused = false`; use the
admin-only `unpause_contract` entrypoint to resume the contract.
Pauses or unpauses as the named operator/admin without recording a reason. Unauthorized actors fail with `Unauthorized` (57).

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `PauseReasonTooLong` (#62): A contract-pause reason exceeds `MAX_PAUSE_REASON_BYTES`.
- `Unauthorized` (#57): The named emergency actor is neither the operator nor the admin.

**Events**

- [`contract_paused`](./EVENTS.md#contract_paused)
- [`contract_unpaused`](./EVENTS.md#contract_unpaused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <OPERATOR_OR_ADMIN_KEY> --network testnet -- set_contract_paused_as --actor <ADDRESS> --paused <BOOL>
```

### `set_paused_as_with_reason`

> Summary: Pauses or unpauses as the named operator/admin, with an optional reason used only when `paused` is `true`.

**Signature**

```rust
pub fn set_paused_as_with_reason(env: Env, actor: Address, paused: bool, reason: Option<String>);
```

**Parameters**
### `get_charge_history_detailed`

> Summary: Returns the last (up to 12) charge records for a subscriber, ordered oldest -> newest. Each record carries `timestamp`, gross `amount`, and protocol `fee`. Legacy entries migrated from the timestamp-only schema read back with `amount = 0, fee = 0`.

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

| Name | Type | Description |
| --- | --- | --- |
| `actor` | `Address` | — |
| `paused` | `bool` | — |
| `reason` | `Option<String>` | — |

**Returns**

Nothing (`()`).

**Authorization**

- `actor` must be either the configured emergency operator or the admin, and must authorize the call (`admin::require_operator_or_admin`).
- `actor` must authorize the call (`actor.require_auth()`).

**Description**

Pauses or unpauses as the named operator/admin. When `paused` is `true`, `reason` follows the same 128-byte cap and provenance rules as [`pause_contract_with_reason`](#pause_contract_with_reason); when `paused` is `false`, any supplied reason is ignored and existing provenance is cleared.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.
- `PauseReasonTooLong` (#62): A contract-pause reason exceeds `MAX_PAUSE_REASON_BYTES`.
- `Unauthorized` (#57): The named emergency actor is neither the operator nor the admin.

**Events**

- [`contract_paused`](./EVENTS.md#contract_paused)
- [`contract_unpaused`](./EVENTS.md#contract_unpaused)

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <OPERATOR_OR_ADMIN_KEY> --network testnet -- set_paused_as_with_reason --actor <ADDRESS> --paused <BOOL>
```

### `is_contract_paused`

> Summary: Returns whether the contract is currently paused.

```
pause_contract_with_reason(env: Env, reason: Option<String>)
```

**Signature**

```rust
pub fn is_contract_paused(env: Env) -> bool;
```
`reason` is optional (`null` to omit) and must be at most 128 bytes; longer values fail with `PauseReasonTooLong` (64). On success the reason, acting admin, and ledger timestamp are stored as instance state, returned by [`get_pause_reason`](#get_pause_reason), and included in the `contract_paused` event payload.

**Parameters**

None.

**Returns**

`bool`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**
> Summary: Returns the reason supplied for the current contract pause, or `None` when the contract is unpaused or the pause had no reason.

```
get_pause_reason(env: Env) -> Option<String>
```

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- is_contract_paused
```

### `get_pause_reason`

> Summary: Returns the reason supplied for the current contract pause, or `None` when the contract is unpaused or the pause had no reason.

Auth: `admin.require_auth()`. The address passed as `admin` (the address being installed) must sign; an existing admin is not consulted, because the call is only possible while no admin is stored. See the [Security model](./security/SECURITY-MODEL.md#initialization-trust-model).
**Signature**

```rust
pub fn get_pause_reason(env: Env) -> Option<String>;
```

Errors: `ContractError::AdminAlreadySet` (#44) if an admin is already stored.
**Parameters**

None.

**Returns**

`Option<String>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

Returns the optional reason recorded for the **current** pause, or `null` when the contract is unpaused or no reason was supplied. No auth required; the actor and timestamp are available in the `contract_paused` event payload.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_pause_reason
```

---

## Charge History and Monitoring

Charge history reads and maintenance, protocol statistics and health checks.

### `get_charge_history`

> Summary: Returns the last (up to 12) charge timestamps for a subscriber, ordered oldest → newest.

**Signature**

```rust
pub fn get_charge_history(env: Env, user: Address) -> Vec<u64>;
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`Vec<u64>`, the subscriber's most recent charge timestamps (at most 12, oldest first). See [ADR 0002](adr/0002-CHARGE-HISTORY-RING-BUFFER.md) for why the history is capped.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

Auth: admin only (`admin::require_admin`). Subscribers do not sign; the admin cancels on their behalf.
**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- batch_cancel --users '["<USER1>","<USER2>"]'
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history --user <USER_ADDRESS>
```

### `get_charge_history_count`

> Summary: Returns the count of stored charge timestamps for a subscriber.

**Signature**

```rust
pub fn get_charge_history_count(env: Env, user: Address) -> u32;
```

Auth: admin only (`admin::require_admin`); the subscriber does not sign.
**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`u32`.

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- clear_charge_history --user <USER_ADDRESS>
```
**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history_count --user <ADDRESS>
```

### `get_charge_history_page`

> Summary: Returns a paginated slice of charge timestamps for a subscriber. limit is capped at 12. If `ascending` is false, records are returned in descending order (newest first).

**Signature**

```rust
pub fn get_charge_history_page(
    env: Env,
    user: Address,
    offset: u32,
    limit: u32,
    ascending: bool,
) -> Vec<u64>;
```

**Parameters**

| `offset` | `limit` | Result                      | Notes                                           |
| -------- | ------- | --------------------------- | ----------------------------------------------- |
| `0`      | `12`    | `[c4..c14]` (11 items)      | `limit` capped at 12, but history only has 11   |
| `0`      | `5`     | `[c4, c5, c6, c7, c8]`      | oldest 5                                        |
| `6`      | `5`     | `[c10, c11, c12, c13, c14]` | newest 5 (see Example 2)                        |
| `11`     | `5`     | `[]`                        | `offset == len`, empty result                   |
| `20`     | `5`     | `[]`                        | `offset > len`, empty result, no error          |
| `9`      | `100`   | `[c13, c14]`                | `limit` capped then clamped to remaining length |

**Returns**

`Vec<u64>`.

**Authorization**

- None. Any account may call this entry point.

**Description**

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

With a history of `[c4..c14]` (11 entries), this returns all 11 entries, oldest to newest. If the subscriber has fewer than 12 charges total, one call is always enough — you never need a second page.

_Example 2 — most recent 5 records (no `ascending` param, so compute the offset):_

```typescript
const all = await getChargeHistoryPage(user, 0, 12); // at most 12 entries ever exist
const mostRecent5 = all.slice(-5); // last 5 = newest 5, since storage is oldest → newest
```

Equivalently, on-chain: `offset = max(0, total - 5)`, `limit = 5`. If `total = 11`, call `get_charge_history_page(user, 6, 5)` to get entries `[6..11)`.

_Example 3 — offset beyond the record count (returns empty, not an error):_

For a subscriber with only 1 recorded charge, `offset=5 >= len(1)` so this returns `[]`. This mirrors the covering test [`test_get_charge_history_page_offset_beyond_length`](../contract/src/test.rs).

**Offset / limit reference table** (history has 11 entries, `c4`..`c14`, oldest → newest):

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

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- \
  get_charge_history_page --user <USER_ADDRESS> --offset 5 --limit 2
```

### `get_charge_history_ttl`

> Summary: Returns ChargeHistory TTL in ledgers in test/testutils builds. On-chain always returns `0` because `get_ttl()` is unavailable; `0` also means the entry is absent in test builds. Not a live production TTL.

**Signature**

```rust
pub fn get_charge_history_ttl(env: Env, user: Address) -> u32;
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

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

### `subscribe_additional_with_params`

> Summary: Creates an additional subscription with the same optional settings as `subscribe_with_params`, including its own referrer, terms and label.

```
subscribe_additional_with_params(env: Env, user: Address, params: SubscribeParams) -> u64
```

Creates an independent subscription. ID zero addresses the legacy slot. Each subscriber can allocate at most `MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER` (50) additional IDs; cancelled records still count. Exceeding the cap panics with `AdditionalSubscriptionLimitReached` (67).
Allocates an independent nonzero ID and stores `referrer` on that subscription.
`max_cycles` and `end_at` are stored under ID-scoped `SubscriptionTerms`;
`label` is stored under ID-scoped metadata. A charge reaching the cycle limit
deactivates only that subscription ID. `get_subscription_terms_by_id` and
`get_subscription_metadata_by_id` read these options. Errors match
`subscribe_with_params`, including `InvalidEndCondition` and
`MetadataLabelTooLong`.

### `get_subscription_by_id`
**Returns**

In **test/testutils** builds, the persistent TTL of `ChargeHistory(user)`, or `0` if the key is absent. **On-chain / production always returns `0`** because Soroban does not expose `get_ttl()` outside tests. Do not treat the production value as a live remaining-TTL measurement, and do not treat `0` as “history expired”.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_charge_history_ttl --user <USER_ADDRESS>
```

### `clear_charge_history`

> Summary: Clears the charge history for a subscriber. Only the contract admin can call this.

### `cancel_and_refund_prorated_by_id`

> Summary: Cancels one subscription ID and returns its unused-period refund.

```
cancel_and_refund_prorated_by_id(env: Env, user: Address, merchant: Address, id: u64)
```

Requires both subscriber and merchant authorization. Cancels the selected ID
and returns the unused portion of its current billing interval from the
merchant's balance. Other subscription IDs remain active.

### `refund_last_charge_by_id`

> Summary: Reverses the latest scheduled charge for one subscription ID.

```
refund_last_charge_by_id(env: Env, user: Address, merchant: Address, id: u64)
```

Requires merchant authorization. Refunds the selected subscription's latest
scheduled charge, reverses its settled token revenue and protocol-fee total,
and reverses its unwithdrawn referral reward. A reward already withdrawn makes
the refund fail with `ReferralRewardAlreadyWithdrawn` (71). Clearing the
per-ID charge snapshot prevents double refunds.

### `pause_subscription`

> Summary: Pauses one subscription ID indefinitely.

```
pause_subscription(env: Env, user: Address, id: u64)
```

Requires subscriber authorization. Mirrors [`pause`](#pause) for additional IDs:
ID `0` targets the legacy slot, any other ID targets a `subscribe_additional`
record. The pause is bounded by the admin-configured `max_pause_seconds` cap
when one is set. Emits `sub_id_paused` carrying the subscription `id`.

### `pause_subscription_until`

> Summary: Pauses one subscription ID until a specific expiry timestamp.

```
pause_subscription_until(env: Env, user: Address, id: u64, expiry: u64)
```

Requires subscriber authorization. Mirrors [`pause_until`](#pause_until) for
additional IDs: the subscription auto-resumes via `charge_subscription` or
`batch_charge_subscriptions` once the ledger timestamp reaches `expiry`, and the
admin-configured `max_pause_seconds` cap is enforced. Panics with
`InvalidPauseExpiry` (27) when `expiry` is not strictly in the future. Emits
`sub_id_pause_until` carrying the subscription `id` and the expiry.

### `resume_subscription`

> Summary: Resumes one paused subscription ID.

```
resume_subscription(env: Env, user: Address, id: u64)
```

Requires subscriber authorization. Mirrors [`resume`](#resume) for additional
IDs, including the grace-lapse guard. Clears the `paused` flag and the per-ID
pause expiry. Errors: `NoSubscriptionFound` (4), `SubscriptionInactive` (16),
`ResumeGraceLapsed` (43). Emits `sub_id_resumed` carrying the subscription `id`.

### `set_subscription_amount_by_id`

> Summary: Updates the recurring charge amount for one subscription ID.

```
set_subscription_amount_by_id(env: Env, user: Address, id: u64, new_amount: i128)
```

Requires contract-admin authorization (the contract must not be paused). ID `0`
targets the legacy slot; other IDs target `subscribe_additional` records.
`new_amount` must be positive and must not exceed `MAX_SUBSCRIPTION_AMOUNT`.
Panics if no subscription exists for `(user, id)` or the amount fails
validation. Emits `sub_id_amount_updated` carrying the subscription `id`.

### `set_subscription_interval_by_id`

> Summary: Updates the billing interval for one subscription ID.

```
set_subscription_interval_by_id(env: Env, user: Address, id: u64, new_interval: u64)
```

Requires contract-admin authorization (the contract must not be paused). ID `0`
targets the legacy slot; other IDs target `subscribe_additional` records.
`new_interval` must be strictly greater than zero (`IntervalTooShort`, 19).
Panics if no subscription exists for `(user, id)`. Emits
`sub_id_interval_updated` carrying the subscription `id`.

### `get_subscription_terms_by_id`

```
get_subscription_terms_by_id(env: Env, user: Address, id: u64) -> Option<SubscriptionTerms>
```

Returns terms and the number of scheduled charges for one subscription ID.

### `get_subscription_metadata_by_id`

```
get_subscription_metadata_by_id(env: Env, user: Address, id: u64) -> Option<String>
```

Returns the metadata label for one subscription ID.

### `next_charge_at_by_id`
**Signature**

```rust
pub fn clear_charge_history(env: Env, user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

`()`.

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

**Alias:** `clear_charge_history` and `prune_charge_history` are byte-identical; `clear_charge_history` is the canonical implementation and `prune_charge_history` is a thin delegation to it. Both names remain exported.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- clear_charge_history --user <ADDRESS>
```

### `prune_charge_history`

> Summary: Admin-only: removes the ChargeHistory entry for `user` entirely.

**Signature**

```rust
pub fn prune_charge_history(env: Env, user: Address);
```

**Parameters**

| Name | Type | Description |
| --- | --- | --- |
| `user` | `Address` | — |

**Returns**

Nothing (`()`).

**Authorization**

- The contract admin (the address stored as admin) must authorize the call (`admin::require_admin`).

**Description**

See the summary above.

**Errors**

- `NotInitialized` (#7): Attempting to use contract functionality before initialization.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_KEY> --network testnet -- prune_charge_history --user <ADDRESS>
```

### `get_protocol_stats`

> Summary: Returns a snapshot of all protocol-level state in a single call.

**Signature**

```rust
pub fn get_protocol_stats(env: Env) -> ProtocolStats;
```

**Parameters**

None.

**Returns**

`ProtocolStats`.

**Authorization**

- None. Any account may call this entry point.

**Description**

See the summary above.

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_protocol_stats
```

### `contract_health_check`

> Summary: Returns a snapshot of contract health. Safe to call at any time — no auth required, no storage writes.

**Signature**

```rust
pub fn contract_health_check(env: Env) -> HealthReport;
```

**Parameters**

None.

**Returns**

[`HealthReport`](#healthreport).

**Authorization**

- None. Any account may call this entry point.

**Description**

Read-only snapshot of protocol health. Safe at any time: **no auth, no storage writes**. There is no `health_check` or `get_health` export.

**Success behavior:** builds the struct; does not panic on the normal path. `is_healthy` is true only when the contract is not paused and token and admin are set. Instance TTL is not part of that decision.

**Operational notes.** The deep monitor alerts when maintenance age is missing or exceeds 17,280 ledgers. Shallow monitoring probes the schema version and active count. See [deployment health checks](./MAINNET-DEPLOYMENT.md#3-health).

**Errors**

None.

**Events**

None.

**Example**

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- contract_health_check
> Summary: Pauses or unpauses as the named operator/admin.

```

---

## Documented but not present in the contract
> Summary: Pauses or unpauses as the named operator/admin, with an optional reason used only when `paused` is `true`.

```
set_paused_as_with_reason(env: Env, actor: Address, paused: bool, reason: Option<String>)
```

Pauses or unpauses as the named operator/admin. **Unlike `set_contract_paused_as`, this entry point does not restrict `paused = false` to the admin:** the code ignores the result of `require_operator_or_admin`, so the configured operator can also unpause through it (see [known deviations](./security/SECURITY-MODEL.md#known-deviations-between-the-documented-model-and-the-code)). When `paused` is `true`, `reason` follows the same 128-byte cap and provenance rules as [`pause_contract_with_reason`](#pause_contract_with_reason); when `paused` is `false`, any supplied reason is ignored and existing provenance is cleared.
The two entries below were part of the previous revision of this file but have no matching `pub fn` in `contract/src/lib.rs` (the repository has no `validate_subscription`, `repair_subscription` or `SubscriptionValidationReport` outside the frontend and these docs, and no `subscription_repaired` event is emitted). They are kept so the information is not lost, and are not callable on the current contract. The frontend (`frontend/src/services/`) still builds invocations for them.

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

### `set_merchant_profile`

> Summary: Stores the profile, refreshes its TTL, and emits `merchant_profile_set`.

```rust
set_merchant_profile(env: Env, merchant: Address, name: String, metadata_hash: String)
```

Requires `merchant` authorization. `name` is capped at 64 bytes and `metadata_hash` at 128 bytes. Emits `merchant_profile_set`.

### `get_merchant_profile`

> Summary: Returns the on-chain profile for `merchant`, or `None` if not set.

```rust
get_merchant_profile(env: Env, merchant: Address) -> Option<MerchantProfile>
```

### `simulate_charge_by_id`

> Summary: Dry-run simulation of a charge for a specific subscription ID.

```rust
simulate_charge_by_id(env: Env, user: Address, id: u64) -> ChargeSimResult
```

Same state-free preflight as [`simulate_charge`](#simulate_charge), addressed by subscription ID. ID `0` mirrors the legacy slot; other IDs address `subscribe_additional` records. Fixed-term terms apply only to ID `0`.

### `get_subscription_health_by_id`

> Summary: Returns a composite health report for a specific subscription ID.

```rust
get_subscription_health_by_id(env: Env, user: Address, id: u64) -> SubscriptionHealth
```

Same fields as [`get_subscription_health`](#get_subscription_health), computed from the requested subscription record. ID `0` mirrors the legacy slot. User-scoped fields (`trial_active`, `daily_limit_set`) still reflect the user; `remaining_cycles` applies only to ID `0`.

### `get_required_allowance_by_id`

> Summary: Returns the required SAC allowance for a specific subscription ID.

```rust
get_required_allowance_by_id(env: Env, user: Address, id: u64, cycles: u32) -> i128
```

Same calculation as [`get_required_allowance`](#get_required_allowance), reading the subscription addressed by ID. Returns `0` when the ID has no record or `cycles` is `0`.

### `get_storage_footprint_by_id`

> Summary: Returns the per-subscriber storage footprint for a specific subscription ID.

```rust
get_storage_footprint_by_id(env: Env, user: Address, id: u64) -> StorageFootprint
```

Same key inventory as [`get_storage_footprint`](#get_storage_footprint), but the `subscription` entry checks the requested ID's slot (`SubscriptionById(user, id)`) instead of the legacy slot.
### `batch_charge_subscriptions`

> Summary: Charges a batch of `(subscriber, subscription ID)` pairs in one transaction.

```rust
batch_charge_subscriptions(env: Env, keeper: Address, items: Vec<(Address, u64)>) -> Vec<ChargeResult>
```

Requires `keeper` authorization. Same cap (`get_max_batch_size`), per-item `ChargeResult` semantics, and `batch_charge_skips` summary event as [`batch_charge`](#batch_charge). ID `0` uses the legacy slot and its fixed-term terms; other IDs address `subscribe_additional` records. Any configured keeper tip is paid to `keeper`, like `charge_with_tip`.

### `get_next_charge_batch_by_id`

> Summary: Returns due `(subscriber, subscription ID)` pairs for additional subscriptions.

```rust
get_next_charge_batch_by_id(env: Env, offset: u64, limit: u32, exclude_lapsed: Option<bool>) -> Vec<(Address, u64)>
```

Scans up to `limit` subscriber-index slots from `offset` (`limit` ≤ 50, else `BatchTooLarge`) and returns due active `subscribe_additional` records (`id >= 1`). Grace-lapsed items are excluded when `exclude_lapsed` is `None` or `Some(true)`.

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
| `subscriber_index_cleared` | `("subscriber_index_cleared", user_address)` | `index: u64` |

---

## Error Codes

All error conditions are returned as `ContractError` values. Client SDKs can decode these programmatically. Each variant is identified by its `u32` discriminant.

For the complete error codes reference with detailed recovery steps and prevention guidance, see [ERROR-CODES.md](./ERROR-CODES.md).

## Merchant fee overrides and emergency operator

`set_merchant_fee_bps(env, merchant, bps: Option<u32>)` is admin-only. The configured rate must be within the current `MinFeeBps` / `MaxFeeBps`; pass `None` to clear the override and inherit the global rate. `get_merchant_fee_bps` returns the override and `get_effective_fee_bps` returns the applied rate. Successful `charged` event payloads include `fee_bps`.

`set_operator(env, operator: Option<Address>)` is admin-only and emits `operator_changed`. The designated operator is stop-only: via the `_as` entrypoints, it may pause the contract and freeze merchants, but cannot unpause or unfreeze. One exception in the current code: `set_paused_as_with_reason` does not restrict `paused = false` to the admin (see [known deviations](./security/SECURITY-MODEL.md#known-deviations-between-the-documented-model-and-the-code)). Those reversal actions, all parameter changes, fee setters, and upgrade methods remain admin-only.

## Referral reward withdrawals

The default referral policy reserves 10% of each protocol fee for the first 12 successful recurring charges. Admins configure it with `set_referral_reward_policy(bps, max_charges)`; `bps` is capped at 5,000. `get_referral_reward_balance(token, referrer)` reports the token-specific claim. `withdraw_referral_rewards(token, referrer)` requires referrer authorization and transfers the accrued balance from the contract reserve.
