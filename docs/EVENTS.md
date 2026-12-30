---
verified_against: 0.1.0
---

# Events Reference

This document provides a complete reference for all events emitted by the FlowPay smart contract. Events are grouped by functional area for easy navigation.

> **Building on these events?** This file is the payload/schema reference. For polling Soroban RPC, deduplication, reaction patterns (keeper / analytics / notifications / reconciliation), ordering, and reliability, see the companion cookbook: [`docs/EVENT-DRIVEN-GUIDE.md`](EVENT-DRIVEN-GUIDE.md). For delivering events over signed HTTP webhooks with retries and dead-letter queues, see [`docs/WEBHOOKS.md`](WEBHOOKS.md). Reference scripts: [`scripts/watch-events.ts`](../scripts/watch-events.ts), [`scripts/replay-events.ts`](../scripts/replay-events.ts).

> **Catalog version:** Synchronized with `contract/src/events.rs` and `contract/src/multi_subscription.rs` as of 2026-12-21. Every event emitted by the contract is documented below.
>
> **Schema version markers:** Most `events.rs` helpers call `publish_versioned()`, which appends a trailing `"v2"` topic. `charged` appends `"v3"`. Five legacy/unversioned helpers (`refunded`, `charge_skipped`, `keeper_tip_bps_set`, `keeper_tip`, and `migration_progress`) append no marker. Events in `multi_subscription.rs` (`sub_id_created`, `sub_id_cancelled`, `sub_id_paid`, `sub_id_completed`, `sub_id_refunded`, `sub_id_cancelled_refund`, `sub_id_amount_updated`, `sub_id_interval_updated`, `sub_id_paused`, `sub_id_pause_until`, `sub_id_resumed`, `sub_id_auto_resumed`) use Soroban `#[contractevent]` encoding.

## Permanent abbreviated topics

These topic strings are **intentional and permanent**. They are the public wire names. Do **not** expand or rename them during cleanup. Consumers must not assume a longer sibling name will be emitted instead; any rename requires a coordinated dual-emission migration.

| Emitted topic | Event | Permanent? | Rationale |
| --- | --- | --- | --- |
| `max_wl_batch_size_set` | Max whitelist batch size changed (`publish_max_whitelist_batch_size_set`) | Yes | Historical short form next to `max_batch_size_set`; kept so existing indexers keep matching. |
| `merch_hist_cleared` | Merchant revenue history cleared (`publish_merchant_history_cleared`) | Yes | Abbreviation shipped on the original helper; sibling prose names are documentation only. |
| `upg_proposed` | WASM upgrade proposed (`publish_upgrade_proposed`) | Yes | Short topic used by watchers and playbooks; expanding it would break those filters. |
| `upg_cancelled` | Pending WASM upgrade cancelled (`publish_upgrade_cancelled`) | Yes | Pair of `upg_proposed`; same abbreviated prefix is the on-chain name. |
| `sub_completed` | Fixed-term subscription completed (`publish_subscription_completed`) | Yes | Abbreviated on-chain topic emitted when `max_cycles` or `end_at` is reached. |
| `max_pause_set` | Max pause duration cap changed (`publish_max_pause_seconds_set`) | Yes | Abbreviated on-chain topic for `set_max_pause_seconds()`. |

---

## Table of Contents

- [Subscription Lifecycle Events](#subscription-lifecycle-events)
- [Charge & Payment Events](#charge--payment-events)
- [Subscription Config Events](#subscription-config-events)
- [Admin Events](#admin-events)
- [Fee Events](#fee-events)
- [Merchant Events](#merchant-events)
- [Daily Limit Events](#daily-limit-events)
- [Grace Period Events](#grace-period-events)
- [Referral Events](#referral-events)
- [Migration & Infrastructure Events](#migration--infrastructure-events)
- [Related Documentation](#related-documentation)

---

## Subscription Lifecycle Events

Events related to subscription lifecycle transitions.

### subscribed

- **Trigger**: `subscribe()` or `subscribe_with_metadata()`
- **Topic keys**: `["subscribed", user_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    amount: i128,
    interval: u64,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["subscribed", "GABC...XYZ"],
    "data": {
      "merchant": "GDEF...ABC",
      "amount": 50000000,
      "interval": 2592000,
      "ledger_sequence": 12345
    }
  }
  ```

### paused

- **Trigger**: `pause()` (user-initiated)
- **Topic keys**: `["paused", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["paused", "GABC...XYZ"],
    "data": []
  }
  ```

### pause_until

- **Trigger**: `pause_until()` (bounded pause with auto-resume expiry)
- **Topic keys**: `["pause_until", user_address]`
- **Payload schema**:
  ```rust
  {
    expiry_timestamp: u64,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["pause_until", "GABC...XYZ"],
    "data": {
      "expiry_timestamp": 1720000000,
      "ledger_sequence": 12345
    }
  }
  ```

### resumed

- **Trigger**: `resume()`
- **Topic keys**: `["resumed", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["resumed", "GABC...XYZ"],
    "data": []
  }
  ```

### cancelled

- **Trigger**: `cancel()`
- **Topic keys**: `["cancelled", user_address]`
- **Payload schema**:
  ```rust
  {
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["cancelled", "GABC...XYZ"],
    "data": {
      "ledger_sequence": 12345
    }
  }
  ```

### cancelled_with_refund

- **Trigger**: `cancel_and_refund_prorated()`
- **Topic keys**: `["cancelled_with_refund", user_address]`
- **Payload schema**:
  ```rust
  {
    refund_amount: i128,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["cancelled_with_refund", "GABC...XYZ"],
    "data": {
      "refund_amount": 25000000,
      "ledger_sequence": 12345
    }
  }
  ```

### refunded

- **Trigger**: `refund_last_charge()` (merchant-initiated refund of the last scheduled charge; subscription stays active)
- **Topic keys**: `["refunded", user_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    amount: i128,
    fee: i128,
    net: i128,
    charged_at: u64,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["refunded", "GABC...XYZ"],
    "data": {
      "merchant": "GDEF...ABC",
      "amount": 10000000,
      "fee": 500000,
      "net": 9500000,
      "charged_at": 1719388800,
      "ledger_sequence": 12345
    }
  }
  ```

### subscription_paused

- **Trigger**: `batch_pause_subscriptions()` (admin batch operation)
- **Topic keys**: `["subscription_paused", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["subscription_paused", "GABC...XYZ"],
    "data": []
  }
  ```

### subscription_auto_resumed

- **Trigger**: `charge()` or `batch_charge()` when `pause_until` expiry has passed
- **Topic keys**: `["subscription_auto_resumed", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["subscription_auto_resumed", "GABC...XYZ"],
    "data": []
  }
  ```

### trial_extended

- **Trigger**: `extend_trial()`
- **Topic keys**: `["trial_extended", user_address]`
- **Payload schema**:
  ```rust
  {
    additional_seconds: u64,
    new_last_charged: u64,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["trial_extended", "GABC...XYZ"],
    "data": {
      "additional_seconds": 604800,
      "new_last_charged": 1719388800,
      "ledger_sequence": 12345
    }
  }
  ```

### charge_skipped

- **Trigger**: `skip_next_charge()`
- **Topic keys**: `["charge_skipped", user_address]`
- **Payload schema**:
  ```rust
  {
    interval: u64,
    new_last_charged: u64,
    next_charge_at: u64,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["charge_skipped", "GABC...XYZ"],
    "data": {
      "interval": 2592000,
      "new_last_charged": 1721980800,
      "next_charge_at": 1724572800,
      "ledger_sequence": 12345
    }
  }
  ```

### sub_completed

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)).
- **Trigger**: `charge()` / `charge_with_tip()` / `batch_charge()` when a fixed-term subscription reaches `max_cycles` or `end_at` and is automatically deactivated
- **Topic keys**: `["sub_completed", user_address, "v2"]`
- **Payload schema**: `total_charges: u32`
- **JSON example**:
  ```json
  {
    "topic": ["sub_completed", "GABC...XYZ", "v2"],
    "data": 12
  }
  ```

### sub_id_created

- **Trigger**: `subscribe_additional()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_created", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionCreated {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
      pub merchant: Address,
      pub token: Address,
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["sub_id_created", "GABC...XYZ", 1],
    "data": {
      "merchant": "GDEF...ABC",
      "token": "CDLZ...TOKEN"
    }
  }
  ```

### sub_id_cancelled

- **Trigger**: `cancel_subscription()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_cancelled", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionCancelled {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
  }
  ```

### sub_id_completed

- **Trigger**: A by-ID scheduled charge reaches `max_cycles` or `end_at`.
- **Topic keys**: `["sub_id_completed", user, id]`
- **Payload schema**: `{ charges_made: u32 }`

### sub_id_cancelled_refund

- **Trigger**: `cancel_and_refund_prorated_by_id()` successfully cancels one ID.
- **Topic keys**: `["sub_id_cancelled_refund", user, id]`
- **Payload schema**: `{ amount: i128 }`

### sub_id_refunded

- **Trigger**: `refund_last_charge_by_id()` reverses one scheduled charge.
- **Topic keys**: `["sub_id_refunded", user, id]`
- **Payload schema**:
  ```rust
  {
    amount: i128,
    fee: i128,
    net: i128,
    charged_at: u64
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["sub_id_cancelled", "GABC...XYZ", 1],
    "data": null
  }
  ```

### sub_id_amount_updated

- **Trigger**: `set_subscription_amount_by_id()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_amount_updated", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionAmountUpdated {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
      pub old_amount: i128,
      pub new_amount: i128,
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["sub_id_amount_updated", "GABC...XYZ", 1],
    "data": {
      "old_amount": 1000000,
      "new_amount": 2000000
    }
  }
  ```

### sub_id_interval_updated

- **Trigger**: `set_subscription_interval_by_id()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_interval_updated", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionIntervalUpdated {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
      pub old_interval: u64,
      pub new_interval: u64,
  }
  ```

### sub_id_paused

- **Trigger**: `pause_subscription()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_paused", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionPaused {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
  }
  ```

### sub_id_pause_until

- **Trigger**: `pause_subscription_until()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_pause_until", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionPauseUntil {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
      pub expiry: u64,
  }
  ```

### sub_id_resumed

- **Trigger**: `resume_subscription()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_resumed", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionResumed {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
  }
  ```

### sub_id_auto_resumed

- **Trigger**: `charge_subscription()` / `batch_charge_subscriptions()` auto-resumes a bounded per-ID pause once `expiry` is reached (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_auto_resumed", user, id]`
- **Payload schema**:
  ```rust
  pub struct AdditionalSubscriptionAutoResumed {
      #[topic]
      pub user: Address,
      #[topic]
      pub id: u64,
  }
  ```

---

## Charge & Payment Events

Events related to charges and payments.

### charged

- **Trigger**: `charge()` or `batch_charge()`
- **Topic keys**: `["charged", user_address]`
- **Schema marker**: `v3` (appended after existing topics)
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    gross: i128,
    fee: i128,
    net: i128,
    charged_at: u64,
    ledger_sequence: u32,
    paid_to: Option<Address>,
    fee_bps: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["charged", "GABC...XYZ"],
    "data": {
      "merchant": "GDEF...ABC",
      "gross": 50000000,
      "fee": 500000,
      "net": 49500000,
      "charged_at": 1719388800,
      "ledger_sequence": 12345,
      "paid_to": "GCOLLECTOR...XYZ",
      "fee_bps": 100
    }
  }
  ```
- **Fee destination (`paid_to`)**: Records the address receiving the collector share (`MerchantFeeRecipient` if configured for the merchant, otherwise the global `FeeCollector`). It is `None` when no protocol fee is charged.
- **Effective rate (`fee_bps`)**: The merchant override when configured, otherwise the global rate. The marker advances to `v3` so consumers can distinguish this payload from v2.

### batch_charge_skips

- **Trigger**: `batch_charge()` — **only** when the batch contained at least one _interesting_ non-success outcome (`NoSubscription`, `Inactive`, `Paused`, `GracePeriodElapsed`, `AllowanceInsufficient`). An all-charged or all-not-due batch emits nothing.
- **Topic keys**: `["batch_charge_skips"]` — batch-level, so there is **no address topic**
- **Payload schema**:
  ```rust
  {
    total: u32,            // addresses submitted
    charged: u32,          // ChargeResult::Charged
    not_due: u32,          // ChargeResult::Skipped (interval not elapsed)
    no_subscription: u32,  // ChargeResult::NoSubscription
    inactive: u32,         // ChargeResult::Inactive
    paused: u32,           // ChargeResult::Paused
    grace_elapsed: u32,    // ChargeResult::GracePeriodElapsed
    allowance_insufficient: u32, // ChargeResult::AllowanceInsufficient
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["batch_charge_skips"],
    "data": {
      "total": 5,
      "charged": 1,
      "not_due": 0,
      "no_subscription": 1,
      "inactive": 1,
      "paused": 1,
      "grace_elapsed": 1,
      "allowance_insufficient": 0,
      "ledger_sequence": 12345
    }
  }
  ```

**Parser note for indexers**

- `charged` is **unchanged**; this event is purely additive. Consumers that ignore unknown event names keep working.
- The topic tuple has length 1. Parsers that assume `topic[1]` is a subscriber address (as [`scripts/indexer.ts`](../scripts/indexer.ts) does) will store an empty `address` for this row — that is correct, not a parse failure. Do not drop the event for a missing `topic[1]`.
- Counts reconcile: `charged + not_due + no_subscription + inactive + paused + grace_elapsed + allowance_insufficient == total`. Use this to detect a truncated or mis-decoded payload.
- **Per-user attribution is deliberately not in the event.** One summary per batch keeps event fees and ledger footprint flat in batch size, rather than growing one event per skipped address. To identify _which_ subscribers were skipped, read the `batch_charge` return value, or call `get_batch_charge_estimate(users)` — it returns the same per-address `ChargeResult` vector without mutating state.
- **`allowance_insufficient` is the alerting count.** `batch_charge` tolerates a subscriber whose allowance is below the gross amount: it records `ChargeResult::AllowanceInsufficient` for that address and continues the batch (no funds move, the subscription stays active). Those subscribers keep failing every cycle until they re-approve, so a non-zero count here is the signal to notify them. Outside `batch_charge` — single `charge()` and `pay_per_use*()` — an insufficient allowance still aborts the invocation with error `8 InsufficientAllowance` and emits nothing.
- **Instruction impact:** measured on an 11-address batch (10 charged, 1 skipped): **+39,515 CPU instructions and +13,262 memory bytes** versus the same batch without the event — a flat per-batch cost, paid only when the event actually fires.

### pay_per_use

- **Trigger**: `pay_per_use()` or `pay_per_use_to()`
- **Topic keys**: `["pay_per_use", user_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    amount: i128,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["pay_per_use", "GABC...XYZ"],
    "data": {
      "merchant": "GDEF...ABC",
      "amount": 1000000,
      "ledger_sequence": 12345
    }
  }
  ```

### daily_window_started

- **Trigger**: Daily spending window reset in `spending_limit.rs`
- **Topic keys**: `["daily_window_started", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["daily_window_started", "GABC...XYZ"],
    "data": []
  }
  ```

### sub_id_paid

- **Trigger**: `charge_subscription()` / `pay_per_use_subscription()` (`#[contractevent]` in `contract/src/multi_subscription.rs`)
- **Topic keys**: `["sub_id_paid", user, id]`
- **Payload schema**:
  ```rust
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
  ```
- **JSON example**:
  ```json
  {
    "topic": ["sub_id_paid", "GABC...XYZ", 1],
    "data": {
      "merchant": "GDEF...ABC",
      "token": "CDLZ...TOKEN",
      "amount": 10000000,
      "fee": 500000,
      "pay_per_use": false
    }
  }
  ```

---

## Subscription Config Events

Events related to subscription configuration changes.

### sub_amount_updated

- **Trigger**: `set_subscription_amount()`
- **Topic keys**: `["sub_amount_updated", user_address]`
- **Payload schema**: `(old_amount: i128, new_amount: i128)`
- **JSON example**:
  ```json
  {
    "topic": ["sub_amount_updated", "GABC...XYZ"],
    "data": [50000000, 75000000]
  }
  ```

### sub_interval_updated

- **Trigger**: `set_subscription_interval()`
- **Topic keys**: `["sub_interval_updated", user_address]`
- **Payload schema**: `(old_interval: u64, new_interval: u64)`
- **JSON example**:
  ```json
  {
    "topic": ["sub_interval_updated", "GABC...XYZ"],
    "data": [2592000, 1814400]
  }
  ```

### sub_transferred

- **Trigger**: `transfer_subscription()` — compact/legacy event, always emitted first
- **Helper**: `publish_subscription_transferred`
- **Topic keys**: `["sub_transferred", old_user_address]`
- **Payload schema**: `new_user: Address`
- **Relationship**: Same transfer also emits `subscription_transferred` with a richer payload. Keep this topic for existing compact consumers; do not treat the two events as interchangeable.
- **JSON example**:
  ```json
  {
    "topic": ["sub_transferred", "GOLD...USER"],
    "data": "GNEW...USER"
  }
  ```

### subscription_transferred

- **Trigger**: `transfer_subscription()` — detailed event, always emitted after `sub_transferred`
- **Helper**: `publish_subscription_transferred_detailed`
- **Topic keys**: `["subscription_transferred", from_address, to_address]`
- **Payload schema**: `(merchant: Address, amount: i128, interval: u64, token: Address)`
- **Consumer guidance**: Prefer this event for new indexers (from/to in topics plus merchant/amount/interval/token). The contract still emits `sub_transferred` as well; both names are permanent.
- **JSON example**:
  ```json
  {
    "topic": ["subscription_transferred", "GFROM...XYZ", "GTO...ABC"],
    "data": ["GMERCH...DEF", 50000000, 2592000, "GTOKEN...GHI"]
  }
  ```

### metadata_set

- **Trigger**: `set_metadata()`
- **Topic keys**: `["metadata_set", user_address]`
- **Payload schema**:
  ```rust
  {
    user: Address,
    label: String,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["metadata_set", "GABC...XYZ"],
    "data": {
      "user": "GABC...XYZ",
      "label": "pro",
      "ledger_sequence": 12345
    }
  }
  ```

### metadata_cleared

- **Trigger**: `clear_metadata()`
- **Topic keys**: `["metadata_cleared", user_address]`
- **Payload schema**:
  ```rust
  {
    user: Address,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["metadata_cleared", "GABC...XYZ"],
    "data": {
      "user": "GABC...XYZ",
      "ledger_sequence": 12345
    }
  }
  ```

---

## Subscription Plan Events

Events emitted by the merchant-defined plan entrypoints (`contract/src/plans.rs`, issue #1600).

### plan_created

- **Trigger**: `create_plan()`
- **Topic keys**: `["plan_created", merchant, plan_id]` (the plan owner `merchant` is also a struct field)
- **Payload schema**:
  ```rust
  {
    amount: i128,
    interval: u64,
    token: Address,
    version: u32
  }
  ```

### plan_updated

- **Trigger**: `update_plan()`
- **Topic keys**: `["plan_updated", merchant, plan_id]` (the plan owner `merchant` is also a struct field)
- **Payload schema**:
  ```rust
  {
    amount: i128,
    interval: u64,
    token: Address,
    version: u32
  }
  ```

### plan_deprecated

- **Trigger**: `deprecate_plan()` (first call only)
- **Topic keys**: `["plan_deprecated", merchant, plan_id]` (the plan owner `merchant` is also a struct field)
- **Payload schema**: `()`

### plan_subscribed

- **Trigger**: `subscribe_to_plan()`, after the standard `subscribed` event
- **Topic keys**: `["plan_subscribed", user]` (the subscribing `user` is also a struct field)
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    plan_id: u64,
    version: u32
  }
  ```

## Admin Events

Events related to admin operations.

### contract_paused

- **Trigger**: Admin/operator pauses the contract globally via `pause_contract` or `set_contract_paused_as(..., paused = true)`
- **Topic keys**: `["contract_paused", "v2"]` (the version marker is unchanged)
- **Payload schema**: `ContractPauseInfo { reason: Option<String>, actor: Address, paused_at: u64 }`
  - `reason`: optional operator reason (≤ 128 bytes), or `null`
  - `actor`: admin for `pause_contract`, named actor for `set_contract_paused_as`
  - `paused_at`: ledger timestamp when the pause was applied
- **JSON example**:
  ```json
  {
    "topic": ["contract_paused", "v2"],
    "data": {
      "reason": "suspected exploit in charge path",
      "actor": "G...ADMIN",
      "paused_at": 1730000000
    }
  }
  ```

> **Payload change:** older WASM published a unit `()` payload under the same topics. Consumers decoding that shape must read `ContractPauseInfo` for new events; topic filters are unchanged.

### contract_unpaused

- **Trigger**: Admin unpauses the contract globally
- **Topic keys**: `["contract_unpaused"]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["contract_unpaused"],
    "data": []
  }
  ```

### admin_transfer_proposed

- **Trigger**: `transfer_admin()` (step 1 of two-step admin transfer)
- **Topic keys**: `["admin_transfer_proposed", new_admin_address]`
- **Payload schema**:
  ```rust
  {
    new_admin: Address,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["admin_transfer_proposed", "GNEW...ADMIN"],
    "data": {
      "new_admin": "GNEW...ADMIN",
      "ledger_sequence": 12345
    }
  }
  ```

### admin_transferred

- **Trigger**: Two-step admin transfer completed (`accept_admin()`)
- **Topic keys**: `["admin_transferred"]`
- **Payload schema**: `(old_admin: Address, new_admin: Address)`
- **JSON example**:
  ```json
  {
    "topic": ["admin_transferred"],
    "data": ["GOLD...ADMIN", "GNEW...ADMIN"]
  }
  ```

### upgrade

- **Trigger**: Contract WASM upgraded (`commit_upgrade()`)
- **Topic keys**: `["upgrade", "v2"]`
- **Payload schema**: `new_wasm_hash: BytesN<32>`
- **JSON example**:
  ```json
  {
    "topic": ["upgrade", "v2"],
    "data": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
  ```

### upg_proposed

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)). Do not rename to `upgrade_proposed`.
- **Trigger**: WASM upgrade proposed (`propose_upgrade()`)
- **Topic keys**: `["upg_proposed"]`
- **Payload schema**: `new_wasm_hash: BytesN<32>`
- **JSON example**:
  ```json
  {
    "topic": ["upg_proposed"],
    "data": "0xabcdef123456..."
  }
  ```

### upg_cancelled

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)). Do not rename to `upgrade_cancelled`.
- **Trigger**: Pending WASM upgrade cancelled (`cancel_pending_upgrade()`)
- **Topic keys**: `["upg_cancelled"]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["upg_cancelled"],
    "data": []
  }
  ```

### min_interval_set

- **Trigger**: `set_min_interval()`
- **Topic keys**: `["min_interval_set"]`
- **Payload schema**:
  ```rust
  {
    old: u64,
    new: u64
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["min_interval_set"],
    "data": {
      "old": 3600,
      "new": 86400
    }
  }
  ```

### min_amount_set

- **Trigger**: `set_min_amount()`
- **Topic keys**: `["min_amount_set"]`
- **Payload schema**:
  ```rust
  {
    old: i128,
    new: i128
  }
  ```
- **Meaning**: The admin changed the contract-wide minimum payment amount in
  token base units.

### merch_hist_cleared

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)). Do not rename to `merchant_history_cleared`.
- **Trigger**: `clear_merchant_revenue_history()`
- **Topic keys**: `["merch_hist_cleared"]`
- **Payload schema**: `merchant: Address`
- **JSON example**:
  ```json
  {
    "topic": ["merch_hist_cleared"],
    "data": "GDEF...ABC"
  }
  ```

### max_batch_size_set

- **Trigger**: `set_max_batch_size()`
- **Topic keys**: `["max_batch_size_set"]`
- **Payload schema**:
  ```rust
  {
    old: u32,
    new: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["max_batch_size_set"],
    "data": {
      "old": 50,
      "new": 100
    }
  }
  ```

### max_wl_batch_size_set

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)). Do not rename to `max_whitelist_batch_size_set`.
- **Trigger**: `set_max_whitelist_batch_size()`
- **Topic keys**: `["max_wl_batch_size_set"]`
- **Payload schema**: `(old: u32, new: u32)`
- **JSON example**:
  ```json
  {
    "topic": ["max_wl_batch_size_set"],
    "data": [50, 100]
  }
  ```

### whitelist_enabled

- **Trigger**: `set_whitelist_enabled()`
- **Topic keys**: `["whitelist_enabled"]`
- **Payload schema**: `enabled: bool`
- **JSON example**:
  ```json
  {
    "topic": ["whitelist_enabled"],
    "data": true
  }
  ```

### operator_changed

- **Trigger**: `set_operator()` (admin)
- **Topic keys**: `["operator_changed", "v2"]`
- **Payload schema**: `operator: Option<Address>`
- **JSON example**:
  ```json
  {
    "topic": ["operator_changed", "v2"],
    "data": "GOPS...ADDR"
  }
  ```

### max_pause_set

- **Compatibility**: topic spelling is **permanent** (see [Permanent abbreviated topics](#permanent-abbreviated-topics)).
- **Trigger**: `set_max_pause_seconds()` (admin)
- **Topic keys**: `["max_pause_set", "v2"]`
- **Payload schema**: `(old: u64, new: u64)`
- **JSON example**:
  ```json
  {
    "topic": ["max_pause_set", "v2"],
    "data": [0, 2592000]
  }
  ```

---

## Fee Events

Events related to protocol fee configuration.

### fee_proposed

- **Trigger**: `propose_fee()` (two-step commit)
- **Topic keys**: `["fee_proposed"]`
- **Payload schema**: `(collector: Address, bps: u32)`
- **JSON example**:
  ```json
  {
    "topic": ["fee_proposed"],
    "data": ["GFEE...COLL", 100]
  }
  ```

### fee_committed

- **Trigger**: `commit_fee()` (two-step commit)
- **Topic keys**: `["fee_committed"]`
- **Payload schema**: `(collector: Address, bps: u32)`
- **JSON example**:
  ```json
  {
    "topic": ["fee_committed"],
    "data": ["GFEE...COLL", 100]
  }
  ```

### fee_cleared

- **Trigger**: `clear_fee()`
- **Topic keys**: `["fee_cleared"]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["fee_cleared"],
    "data": []
  }
  ```

### merchant_fee_recipient_set

- **Trigger**: `set_merchant_fee_recipient()`
- **Topic keys**: `["merchant_fee_recipient_set", merchant_address]`
- **Payload schema**: `recipient: Address`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_fee_recipient_set", "GMERCH...ABC"],
    "data": "GFEE...RECV"
  }
  ```

### merchant_fee_recipient_cleared

- **Trigger**: Clearing a merchant's custom fee recipient (reverts to the global fee collector)
- **Topic keys**: `["merchant_fee_recipient_cleared", merchant_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_fee_recipient_cleared", "GMERCH...ABC"],
    "data": []
  }
  ```

### fee_bounds_set

- **Trigger**: `set_fee_bounds()`
- **Topic keys**: `["fee_bounds_set"]`
- **Payload schema**: `(min_bps: u32, max_bps: u32)`
- **JSON example**:
  ```json
  {
    "topic": ["fee_bounds_set"],
    "data": [0, 10000]
  }
  ```

### global_volume_cap_set

- **Trigger**: `set_global_volume_cap()`
- **Topic keys**: `["global_volume_cap_set"]`
- **Payload schema**: `(old: i128, new: i128)`
- **JSON example**:
  ```json
  {
    "topic": ["global_volume_cap_set"],
    "data": [50000000000000, 25000000000000]
  }
  ```

### merchant_fee_bps_set

- **Trigger**: `set_merchant_fee_bps()` (admin)
- **Topic keys**: `["merchant_fee_bps_set", merchant_address, "v2"]`
- **Payload schema**: `bps: Option<u32>` (`null` when the override is cleared to inherit the global fee rate)
- **JSON example**:
  ```json
  {
    "topic": ["merchant_fee_bps_set", "GDEF...ABC", "v2"],
    "data": 250
  }
  ```

---

## Merchant Events

Events related to merchant management.

### merchant_added

- **Trigger**: `add_merchant()`
- **Topic keys**: `["merchant_added", merchant_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_added", "GDEF...ABC"],
    "data": []
  }
  ```

### merchant_removed

- **Trigger**: `remove_merchant()`
- **Topic keys**: `["merchant_removed", merchant_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_removed", "GDEF...ABC"],
    "data": []
  }
  ```

### merchant_frozen

- **Trigger**: `freeze_merchant()`
- **Topic keys**: `["merchant_frozen", merchant_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_frozen", "GDEF...ABC"],
    "data": []
  }
  ```

### merchant_unfrozen

- **Trigger**: `unfreeze_merchant()`
- **Topic keys**: `["merchant_unfrozen", merchant_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_unfrozen", "GDEF...ABC"],
    "data": []
  }
  ```

### merchant_profile_set

- **Trigger**: `set_merchant_profile(merchant, name, metadata_hash)`
- **Topic keys**: `["merchant_profile_set", merchant_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    name: String,          // display name, max 64 bytes
    metadata_hash: String, // off-chain metadata pointer, max 128 bytes
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["merchant_profile_set", "GDEF...ABC"],
    "data": {
      "merchant": "GDEF...ABC",
      "name": "Acme Coffee",
      "metadata_hash": "sha256:9f86d081...",
      "ledger_sequence": 12345
    }
  }
  ```

### merchant_revenue_reset

- **Trigger**: `reset_merchant_revenue()` (admin operation)
- **Topic keys**: `["merchant_revenue_reset", merchant_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["merchant_revenue_reset", "GDEF...ABC"],
    "data": {
      "merchant": "GDEF...ABC",
      "ledger_sequence": 12345
    }
  }
  ```
### merchant_revenue_pruned

- **Trigger**: `prune_merchant_revenue_days()` (admin operation)
- **Topic keys**: `["merchant_revenue_pruned", merchant_address]`
- **Payload schema**:
  ```rust
  {
    merchant: Address,
    removed_days: u32,
    ledger_sequence: u32
  }
  ```
- **JSON example**:
  ```json
  {
    "topic": ["merchant_revenue_pruned", "GDEF...ABC"],
    "data": {
      "merchant": "GDEF...ABC",
      "removed_days": 30,
      "ledger_sequence": 12345
    }
  }
  ```

### merchant_withdrawal

- **Trigger**: `withdraw_merchant_revenue()`
- **Topic keys**: `["merchant_withdrawal", merchant_address]`
- **Payload schema**: `amount: i128`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_withdrawal", "GDEF...ABC"],
    "data": 1000000000
  }
  ```

### merchant_max_per_use_set

- **Trigger**: `set_merchant_max_per_use()` (merchant)
- **Topic keys**: `["merchant_max_per_use_set", merchant_address, "v2"]`
- **Payload schema**: `max_amount: i128`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_max_per_use_set", "GDEF...ABC", "v2"],
    "data": 50000000
  }
  ```

---

## Daily Limit Events

Events related to user daily limit configuration.

### daily_limit_set

- **Trigger**: `set_daily_limit()`
- **Topic keys**: `["daily_limit_set", user_address]`
- **Payload schema**: `limit: i128`
- **JSON example**:
  ```json
  {
    "topic": ["daily_limit_set", "GABC...XYZ"],
    "data": 50000000
  }
  ```

### daily_limit_removed

- **Trigger**: `remove_daily_limit()`
- **Topic keys**: `["daily_limit_removed", user_address]`
- **Payload schema**: `()`
- **JSON example**:
  ```json
  {
    "topic": ["daily_limit_removed", "GABC...XYZ"],
    "data": []
  }
  ```

---

## Grace Period Events

Events related to grace period configuration.

### grace_period_proposed

- **Trigger**: `propose_grace_period()` (two-step commit)
- **Topic keys**: `["grace_period_proposed"]`
- **Payload schema**: `seconds: u64`
- **JSON example**:
  ```json
  {
    "topic": ["grace_period_proposed"],
    "data": 86400
  }
  ```

### grace_period_committed

- **Trigger**: `commit_grace_period()` (two-step commit)
- **Topic keys**: `["grace_period_committed"]`
- **Payload schema**: `seconds: u64`
- **JSON example**:
  ```json
  {
    "topic": ["grace_period_committed"],
    "data": 86400
  }
  ```

### merchant_grace_period_set

- **Trigger**: `set_merchant_grace_period()` — emitted when a merchant sets an override or clears it
- **Topic keys**: `["merchant_grace_period_set", merchant_address]`
- **Payload schema**: `seconds: Option<u64>` (`null` when the override is cleared)
- **JSON example**:
  ```json
  {
    "topic": ["merchant_grace_period_set", "GMER..."],
    "data": 3600
  }
  ```

### grace_period_bounds_set

- **Trigger**: `set_grace_period_bounds()` — admin updates the merchant override bounds
- **Topic keys**: `["grace_period_bounds_set"]`
- **Payload schema**: `(min_seconds: u64, max_seconds: u64)`
- **JSON example**:
  ```json
  {
    "topic": ["grace_period_bounds_set"],
    "data": [0, 86400]
  }
  ```

---

## Referral Events

Events related to referral tracking.

### referred

- **Trigger**: `subscribe()` (when referrer is provided)
- **Topic keys**: `["referred", user_address]`
- **Payload schema**: `referrer: Address`
- **JSON example**:
  ```json
  {
    "topic": ["referred", "GABC...XYZ"],
    "data": "GDEF...ABC"
  }
  ```

See the canonical referral guide: [`REFERRALS.md`](./REFERRALS.md#referred-event).

### referral_reward_accrued

- **Trigger**: `charge()` / `charge_with_tip()` / `batch_charge()` (when a referrer accrues a non-zero share of `fee - tip`)
- **Topic keys**: `["referral_reward_accrued", user_address, "v2"]`
- **Payload schema**: `(referrer: Address, amount: i128)`
- **JSON example**:
  ```json
  {
    "topic": ["referral_reward_accrued", "GABC...XYZ", "v2"],
    "data": ["GDEF...REF", 50000]
  }
  ```

### referral_reward_withdrawn

- **Trigger**: `withdraw_referral_rewards()` (referrer)
- **Topic keys**: `["referral_reward_withdrawn", referrer_address, "v2"]`
- **Payload schema**: `amount: i128`
- **JSON example**:
  ```json
  {
    "topic": ["referral_reward_withdrawn", "GDEF...REF", "v2"],
    "data": 50000
  }
  ```

### referral_reward_policy

- **Trigger**: `set_referral_reward_policy()` (admin)
- **Topic keys**: `["referral_reward_policy", "v2"]`
- **Payload schema**: `(bps: u32, max_charges: u32)`
- **JSON example**:
  ```json
  {
    "topic": ["referral_reward_policy", "v2"],
    "data": [1000, 12]
  }
  ```

---

## Migration & Infrastructure Events

Events related to contract migration and infrastructure operations.

### migration_completed

- **Trigger**: `finalize_migration()`, once the schema version advances to the current version. `migrate()` emits nothing.
- **Topic keys**: `["migration_completed"]`
- **Payload schema**: `(version: u32, user_count: u32)`, where `user_count` is the number of accounts processed.
- **JSON example**:
  ```json
  {
    "topic": ["migration_completed"],
    "data": [3, 150]
  }
  ```

### migration_progress

- **Trigger**: `migrate()`, when a batch processes at least one new account
- **Topic keys**: `["migration_progress"]`
- **Payload schema**: `migrated_accounts: u64`, the running total for this upgrade
- **JSON example**:
  ```json
  {
    "topic": ["migration_progress"],
    "data": 150
  }
  ```

### keeper_tip_bps_set

- **Trigger**: `set_keeper_tip_bps()` (admin)
- **Topic keys**: `["keeper_tip_bps_set"]`
- **Payload schema**: `(old: u32, new: u32)`, in basis points of the protocol fee
- **JSON example**:
  ```json
  {
    "topic": ["keeper_tip_bps_set"],
    "data": [0, 2000]
  }
  ```

### keeper_tip

- **Trigger**: `charge_with_tip()`, when a tip is paid to the keeper
- **Topic keys**: `["keeper_tip", <keeper: Address>]`
- **Payload schema**: `(user: Address, tip: i128)`, in token base units. Emitted only when `tip > 0`.
- **JSON example**:
  ```json
  {
    "topic": ["keeper_tip", "G...KEEPER"],
    "data": ["G...SUBSCRIBER", 100000]
  }
  ```

### subscriber_index_ttl_extended

- **Trigger**: `extend_subscriber_index_ttl()` (admin TTL refresh)
- **Topic keys**: `["subscriber_index_ttl_extended"]`
- **Payload schema**: `count: u64`
- **JSON example**:
  ```json
  {
    "topic": ["subscriber_index_ttl_extended"],
    "data": 150
  }
  ```

### subscriber_index_cleared
- **Trigger**: `clear_subscriber_index_entry()` (admin repair of a stale index slot)
- **Topic keys**: `["subscriber_index_cleared", user_address]`
- **Payload schema**: `index: u64`
- **JSON example**:
  ```json
  {
    "topic": ["subscriber_index_cleared", "GABC...XYZ"],
    "data": 42
  }
  ```

### merchant_state_ttl_extended

- **Trigger**: `extend_merchant_state_ttl()` (admin TTL refresh)
- **Topic keys**: `["merchant_state_ttl_extended", "v2"]`
- **Payload schema**: `count: u64`
- **JSON example**:
  ```json
  {
    "topic": ["merchant_state_ttl_extended", "v2"],
    "data": 25
  }
  ```

---

## Related Documentation

| Doc                                                       | Role                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| [`docs/EVENT-DRIVEN-GUIDE.md`](EVENT-DRIVEN-GUIDE.md)     | Cookbook: consume events reliably, react, dedupe, detect gaps  |
| [`docs/WEBHOOKS.md`](WEBHOOKS.md)                         | Webhook delivery, schemas, signatures, retries, and DLQ replay |
| [`docs/KEEPER.md`](KEEPER.md)                             | Keeper operations (primary producer/consumer of charge cycles) |
| [`docs/INTEGRATION-GUIDE.md`](INTEGRATION-GUIDE.md)       | Third-party app integration (transactions + reads)             |
| [`docs/API.md`](API.md)                                   | Contract function surface                                      |
| [`scripts/watch-events.ts`](../scripts/watch-events.ts)   | Live poller reference implementation                           |
| [`scripts/replay-events.ts`](../scripts/replay-events.ts) | Historical range replay with upsert semantics                  |
