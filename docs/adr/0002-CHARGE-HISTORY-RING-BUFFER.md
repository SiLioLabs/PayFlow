# 0002. Keep per-subscriber charge history as a 12-entry ring buffer

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Clients want recent charge times for a subscriber (for example "last charged", or a short billing timeline) without running an indexer. Storing every charge on-chain would let one `ChargeHistory(user)` entry grow forever. Each charge would then rewrite a bigger persistent entry, raising rent and write fees and eventually hitting entry size limits.

## Decision

`ChargeHistory(user)` is a persistent `Vec<u64>` of charge timestamps capped at `MAX_HISTORY = 12` (`contract/src/subscription_history.rs`). `record_charge` appends the new timestamp and drops the oldest once the cap is reached, so the vector is always ordered oldest → newest. `get_charge_history` returns it as-is, and admins can clear it with `clear_charge_history` / `prune_charge_history`.

Twelve entries cover a year of monthly billing, which is enough for on-chain views.

## Consequences

- Storage per subscriber is bounded, so the cost of a charge does not grow with the subscription's age.
- The contract is not a full ledger of charges. Anything older than the last 12, and amounts, must come from events (the `charged` event) or the indexer.
- Dropping the oldest entry rewrites the whole vector. That is fine at 12 entries but would not scale if the cap were raised a lot.
- Changing the cap changes what `get_charge_history` can return, so treat it as an API change.

Reference: [`get_charge_history`](../API.md#get_charge_history).
