---
verified_against: 0.1.0
---

# Merchant-Defined Subscription Plans

- **Issue:** #1600
- **Status:** Design note (review pending). A spike implementation lives in
  `contract/src/plans.rs` and `contract/src/test_plans.rs`; it is covered by
  unit tests and is not connected to the frontend yet.
- **Related:** [ADR 0006](../adr/0006-MERCHANT-DEFINED-SUBSCRIPTION-PLANS.md),
  [Storage and TTL](./STORAGE-AND-TTL.md), [API Reference](../API.md)

## 1. Problem

In `subscribe`, the subscriber passes `amount`, `interval`, and `token` as
arguments. The contract checks that they are valid, but it cannot check that
they match what the merchant offered. A modified frontend, or any caller, can
create a subscription on different terms, for example a lower amount, a longer
interval, or another token. The merchant has no on-chain way to say "this is
my price" or to reject a subscription that uses other terms.

## 2. Goals and non-goals

**Goals**

- A merchant can publish a fixed plan: `amount`, `interval`, and `token`.
- A subscriber can join a plan by naming only the merchant and the plan ID.
  The contract reads the terms from storage and enforces them.
- Plan changes are predictable for existing subscribers.
- A merchant can stop new subscribers without breaking existing ones.
- Fees and the charge path stay the same as for `subscribe`.
- Existing subscriptions and `subscribe` callers keep working with no
  migration.

**Non-goals (follow-ups)**

- Frontend merchant and subscriber screens for plans.
- Binding additional subscriptions (`subscribe_additional`, ID > 0) to plans.
- A subscriber-initiated "switch to the latest plan version" entrypoint.
  For now a subscriber re-subscribes with `subscribe_to_plan`.
- Trial periods, referrers, and subscription labels on plan subscriptions.
  `subscribe_to_plan` creates the subscription with no trial, no referrer,
  and no label; `subscribe_with_metadata` still works for direct
  subscriptions.
- Per-plan subscriber caps or waiting lists.

## 3. Public interface

| Function | Auth | Purpose |
| --- | --- | --- |
| `create_plan(merchant, plan_id, amount, interval, token) -> SubscriptionPlan` | merchant | Publish a new plan under `(merchant, plan_id)`. |
| `update_plan(merchant, plan_id, amount, interval, token) -> SubscriptionPlan` | merchant | Replace the terms of an active plan; increments `version`. |
| `deprecate_plan(merchant, plan_id)` | merchant | Block new subscribers. Terminal and idempotent. |
| `subscribe_to_plan(user, merchant, plan_id)` | user | Subscribe with the plan's current terms. |
| `get_plan(merchant, plan_id) -> Option<SubscriptionPlan>` | none | Read a plan. |
| `get_subscription_plan(user) -> Option<PlanBinding>` | none | Read which plan version a subscriber joined from. |

Term validation is the same as `subscribe`: `amount > 0` and at most
`MAX_SUBSCRIPTION_AMOUNT`, `interval` at least the minimum interval floor and
at most `MAX_SUBSCRIPTION_INTERVAL`, `token` must be a contract address, and
the merchant must not be the contract itself. If the whitelist is enabled the
merchant must be whitelisted, and a frozen merchant cannot publish or update a
plan. The contract pause blocks `create_plan`, `update_plan`, and
`subscribe_to_plan`.

`subscribe_to_plan` calls the same `prepare_subscription` helper as
`subscribe`. That helper checks the user is not the merchant, requires the
user's authorization, checks the whitelist, merchant freeze, contract pause,
amount, interval, token kind, and that the user's SAC allowance covers the
gross plan amount.

## 4. Storage layout

Two new `DataKey` variants are appended at the end of the enum, so all
existing discriminants keep their values:

```rust
DataKey::Plan(Address, u64)            // (merchant, plan_id) -> SubscriptionPlan
DataKey::SubscriptionPlanRef(Address)  // user -> PlanBinding
```

```rust
pub struct SubscriptionPlan {
    pub merchant: Address,
    pub plan_id: u64,
    pub amount: i128,
    pub interval: u64,
    pub token: Address,
    pub version: u32,       // 1 at create, +1 on each update
    pub deprecated: bool,
    pub created_at: u64,
    pub updated_at: u64,
}

pub struct PlanBinding {
    pub merchant: Address,
    pub plan_id: u64,
    pub version: u32,
}
```

The existing `Subscription` struct is **not changed**. `subscribe_to_plan`
copies the plan's `amount`, `interval`, and `token` into a normal
`Subscription` in the primary (ID 0) slot. This is the same approach used
for fixed-term terms (issue #1400): new per-subscription data lives in its
own key, so old `Subscription` records decode without a migration and the
schema version stays at 4.

Both keys use **persistent** storage:

- A plan must survive idle periods; it is merchant-owned configuration, not
  disposable data.
- A plan binding is metadata for an active subscription. It must archive
  with that subscription, not before it.

### TTL policy

| Key | TTL target | Threshold | Refreshed by |
| --- | --- | --- | --- |
| `Plan(merchant, plan_id)` | `SUBSCRIPTION_TTL_LEDGERS` (6,307,200 ledgers, about 1 year at 5 s/ledger) | half | `create_plan`, `update_plan`, `deprecate_plan`, and each `subscribe_to_plan` read |
| `SubscriptionPlanRef(user)` | `SUBSCRIPTION_TTL_LEDGERS` | half | `set_binding`, and `storage::extend_subscription_ttl` (co-bumped with `Subscription`, `PauseExpiry`, and `SubscriptionTerms`) |

The plan entry is kept alive by subscriber activity as well as merchant
edits. An active plan that is read by a `subscribe_to_plan` call gets its TTL
refreshed. A plan idle for the full window archives; the merchant can publish
a new plan ID.

`get_storage_footprint(user)` now reports a `plan_binding` entry, and
`storage::PER_USER_STORAGE_KEY_COUNT` is 13.

> **Network TTL cap:** as of December 2026, mainnet `max_entry_ttl` is
> 3,110,400 ledgers (about 180 days), below the contract's
> `SUBSCRIPTION_TTL_LEDGERS`. This is the same situation as the existing
> `Subscription` keys. The spike follows the existing constant for
> consistency. Before a mainnet rollout, clamp targets with
> `env.storage().max_ttl()` in the shared TTL helpers.

### Storage and TTL cost estimate

Estimates use Stellar mainnet settings read on 2026-12-03 (Protocol 30): the
rent rate is at its floor of 1,000 stroops per KB, a persistent entry pays
rent per byte per ledger, and each TTL extension also pays a fixed fee of
about 1,271 stroops. The official reference point from the Stellar docs is a
148-byte persistent record at about **0.087 XLM in its first year** under a
threshold policy (11 extensions, 52,111 stroops of fixed extension fees
included).

Soroban computes rent as
`ceil(size_bytes × ledgers × fee_per_rent_1kb / (1024 × persistent_rent_rate_denominator))`
plus the fixed fee per extension (`soroban-env-host` v30.0.1 `fees.rs`). The
rate is a network setting and rises if live contract state grows past the
target size.

Approximate sizes include the key, value, and ledger-entry wrapper:

| Entry | Estimated size | Estimated first-year cost (threshold policy, floor rate) |
| --- | ---: | ---: |
| `Plan(merchant, plan_id)` | ~380 bytes | ~0.22 XLM per merchant per plan |
| `SubscriptionPlanRef(user)` | ~180 bytes | ~0.11 XLM per plan subscriber |

Interpretation:

- A plan is **shared state**. The merchant pays for one `Plan` entry, and any
  number of subscribers can read it.
- Each plan subscriber adds one binding entry, on top of the existing
  subscription keys. It is roughly the size of a small subscription record
  and is refreshed with the subscription on every charge.
- **Write path cost:** `create_plan`, `update_plan`, and `deprecate_plan`
  write one plan entry plus one event. `subscribe_to_plan` writes the same
  subscription state as `subscribe` plus one binding entry, and emits the
  usual `subscribed` event plus `plan_subscribed`.
- **Read path cost:** `get_plan` is read-only. `get_subscription_plan` is
  read-only. `subscribe_to_plan` reads one plan entry and refreshes its TTL.
- Sizes are estimates; confirm them on the test host or with simulation
  before mainnet deployment.

## 5. Plan updates versus existing subscribers

**Decision: a plan update affects new subscribers only.**

`subscribe_to_plan` copies the terms into the subscriber's `Subscription` at
subscription time. The charge, pause, cancel, and refund paths read only that
`Subscription`, never the plan. Therefore:

1. `update_plan` writes the plan with `version + 1` and emits `plan_updated`.
2. Existing subscribers keep their original `amount`, `interval`, and `token`,
   and their `PlanBinding.version` stays at the version they joined under.
3. New subscribers get the updated terms and the new version.

Why not apply updates to existing subscribers immediately?

- A subscription is an allowance-based agreement. Changing the amount changes
  the required SAC allowance without the subscriber's consent. A charge then
  fails with `InsufficientAllowance` or drains more than the subscriber
  expected.
- Changing the token would leave existing allowances on the old token
  unusable.
- The contract cannot obtain a fresh signature from every subscriber in one
  merchant transaction.

A subscriber who wants the new terms calls `subscribe_to_plan` again (or
`subscribe` directly). That replaces the subscription in the primary slot,
updates counters and merchant subscriber indexes the same way a direct
re-subscribe does, and records the new plan version. No forced migration or
silent price change exists.

The `PlanBinding` record is informational for views and indexers. The charge
path never reads it, so an expired or missing binding cannot change billing.
`transfer_subscription` moves the binding with the subscription.
Cancellation leaves the binding in place until the next subscribe replaces or
clears it; the binding is only reported for a record, and consumers should
check that the subscription exists and is active.

## 6. Deprecation

**Decision: deprecation is terminal for new subscribers and does not cancel
existing subscriptions.**

- `deprecate_plan` sets `deprecated = true` and keeps the entry in storage, so
  a later lookup returns `PlanDeprecated` (64) instead of `PlanNotFound` (62).
- `subscribe_to_plan` rejects a deprecated plan with `PlanDeprecated`.
- `update_plan` rejects a deprecated plan with `PlanDeprecated`. The merchant
  publishes a new plan ID instead. Plan IDs stay taken, so an old ID cannot
  silently change meaning.
- Existing subscribers stay active and keep charging under their stored
  terms. Deprecation must not release subscribers from their billing history
  or trap them in a cancelled state.
- A second `deprecate_plan` call is a no-op and emits no event.
- The plan entry keeps its TTL. If it archives, subsequent subscribe attempts
  see `PlanNotFound`.

## 7. Fee handling

Plans add no new fee path and no escrow.

- `create_plan`, `update_plan`, `deprecate_plan`, and `subscribe_to_plan`
  charge no protocol fee.
- Each `charge` on a plan subscription runs the existing
  `charge_exec::execute_charge` / `fee::plan_subscription_charge` path. The
  gross amount moved from the subscriber is the plan amount copied into the
  `Subscription`.
- The protocol fee is resolved **at charge time** from the global fee basis
  points, the merchant fee override, the keeper tip basis points, referral
  policy, and the fee collector / merchant fee recipient. A plan does not
  freeze the fee schedule at creation time.
- The allowance check covers the **gross** plan amount, exactly as for
  `subscribe` and `charge`. The split between fee collector, keeper tip,
  referral reward, and merchant net stays the same.
- Merchant revenue, daily revenue buckets, global volume accounting, and
  settled revenue by token are updated by the existing charge path.
- `pay_per_use` on a plan subscription uses the subscription's stored token
  and merchant, unchanged.

## 8. Backward compatibility with `subscribe`

- `subscribe`, `subscribe_with_metadata`, `subscribe_with_end_conditions`,
  and `subscribe_additional` are unchanged and keep their behavior.
- The `Subscription` layout and schema version (4) are unchanged. No
  migration step is needed for existing deployments.
- A subscription created by `subscribe` has no `SubscriptionPlanRef` entry, so
  `get_subscription_plan` returns `None`. A missing binding means "not created
  from a plan", not an error.
- A plan subscription is an ordinary subscription. `charge`,
  `batch_charge`, `cancel`, `pause`, `pause_until`, `resume`,
  `skip_next_charge`, `refund_last_charge`, `cancel_and_refund_prorated`,
  `transfer_subscription`, `pay_per_use`, and simulation entrypoints all work
  without special cases.
- A direct `subscribe` on a plan subscription replaces its terms and clears
  the binding. This is the escape hatch when a subscriber wants custom terms
  or wants to move off a plan.
- `subscribe_to_plan` on a user who already has a subscription replaces it
  with the same counter and merchant-subscriber-index rules as a direct
  re-subscribe (for example, switching merchants decrements the old
  merchant's subscriber count).
- `transfer_subscription` moves the plan binding to the new subscriber
  address, like fixed-term terms.

## 9. Events and errors

New events (`contract/src/plans.rs`, `#[contractevent]`):

| Event | Topics | Data |
| --- | --- | --- |
| `plan_created` | `merchant`, `plan_id` | `amount`, `interval`, `token`, `version` |
| `plan_updated` | `merchant`, `plan_id` | `amount`, `interval`, `token`, `version` |
| `plan_deprecated` | `merchant`, `plan_id` | none |
| `plan_subscribed` | `user` | `merchant`, `plan_id`, `version` |

`subscribe_to_plan` also emits the existing `subscribed` event.

New errors (`ContractErrorExt`, next free codes):

| Code | Variant | When |
| --- | --- | --- |
| 62 | `PlanNotFound` | No plan for `(merchant, plan_id)`. |
| 63 | `PlanAlreadyExists` | `create_plan` reuses an existing `(merchant, plan_id)`. |
| 64 | `PlanDeprecated` | `subscribe_to_plan` or `update_plan` on a deprecated plan. |

## 10. Spike test coverage

`contract/src/test_plans.rs` covers plan creation and validation, duplicate
IDs, merchant authorization, subscribing and charging under plan terms, plan
updates leaving existing subscribers unchanged, deprecation, protocol fee
split on a plan charge, direct `subscribe` replacing a plan subscription and
clearing the binding, plan subscription replacing a direct subscription and
fixing merchant subscriber counts, TTL and storage footprint reporting, and
plan binding transfer.
