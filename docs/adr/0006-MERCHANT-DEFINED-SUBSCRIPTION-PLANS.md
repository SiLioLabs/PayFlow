# 0006. Store merchant-defined subscription plans as separate entries

- **Status:** Proposed
- **Date:** 2026-12-20

## Context

`subscribe` takes `amount`, `interval`, and `token` from the caller. The contract validates them but cannot tell whether they match a merchant's offer, so a modified frontend can create a subscription on terms the merchant never agreed to (issue #1600).

The contract needs merchant-published plans. Three constraints shape the design: existing `Subscription` records must decode without a migration, a merchant price change must not silently change what existing subscribers pay, and the charge and fee paths must not be duplicated.

## Decision

- Store each plan in its own persistent entry, `DataKey::Plan(merchant, plan_id) -> SubscriptionPlan`, with a `version` that starts at 1 and increments on every update.
- `subscribe_to_plan(user, merchant, plan_id)` copies the plan's current `amount`, `interval`, and `token` into a normal `Subscription` via the existing `prepare_subscription` path. The `Subscription` struct does not change.
- Record which plan version the subscriber joined from in a separate persistent entry, `DataKey::SubscriptionPlanRef(user) -> PlanBinding`.
- `update_plan` changes the stored plan only; existing subscribers keep the terms in their `Subscription`. Subscribers adopt new terms by subscribing again.
- `deprecate_plan` blocks new subscribers and further updates but leaves existing subscriptions active and chargeable. Deprecation is terminal; the merchant creates a new plan ID.
- Fees remain on the existing charge path and are resolved at charge time. Plan management takes no fee.

Full design note: [Merchant-Defined Subscription Plans](../architecture/PLAN-SUBSCRIPTIONS.md).

## Consequences

- No migration is needed, and direct `subscribe` keeps working unchanged. A direct subscribe clears any plan binding.
- Existing subscribers cannot be repriced or moved to another token without their own transaction.
- Each plan subscriber pays for one extra persistent entry (~180 bytes estimated), reported in `get_storage_footprint` as `plan_binding`. A plan itself is one shared entry per `(merchant, plan_id)`.
- Three new error codes (62–64) and four events join the wire catalog; the frontend error map and docs must stay in step.
- Additional subscriptions (ID > 0) are not plan-bound in the spike, and the frontend still calls `subscribe`.
