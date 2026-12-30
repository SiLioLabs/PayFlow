# Pause Lifecycle

This document describes the two pause mechanisms in FlowPay — `pause` (indefinite) and `pause_until` (bounded) — how the `PauseExpiry` storage key mediates auto-resume, and what keepers, indexers, and frontend integrations need to know about each state. Each mechanism exists in a legacy single-slot form and a per-subscription-ID form (`pause_subscription`, `pause_subscription_until`, `resume_subscription`).

Source of truth: `contract/src/lib.rs` (`pause`, `pause_until`, `resume`, `pause_subscription`, `pause_subscription_until`, `resume_subscription`), `contract/src/multi_subscription.rs` (per-ID `pause` / `pause_until` / `resume`), `contract/src/storage.rs` (`extend_subscription_ttl`, `set_pause_expiry`, `get_pause_expiry`, `clear_pause_expiry`, `set_pause_expiry_by_id`, `get_pause_expiry_by_id`, `clear_pause_expiry_by_id`), `contract/src/charge_exec.rs` (`try_auto_resume`, `dry_run_skip_precheck`).

Merchant freeze is a separate per-merchant gate, not a contract pause. See the [merchant freeze matrix](./MERCHANT-FREEZE.md) next to the pause matrix in [`docs/spec/LIFECYCLE-SPEC.md`](../spec/LIFECYCLE-SPEC.md#pause-matrix).

---

## Table of Contents

- [State model](#state-model)
- [pause — indefinite pause](#pause--indefinite-pause)
- [pause_until — bounded pause with auto-resume](#pause_until--bounded-pause-with-auto-resume)
- [resume — manual resume](#resume--manual-resume)
- [Per-ID pause, pause-until and resume](#per-id-pause-pause-until-and-resume)
- [Auto-resume on charge / batch_charge](#auto-resume-on-charge--batch_charge)
- [Interaction with simulate_charge and get_batch_charge_estimate](#interaction-with-simulate_charge-and-get_batch_charge_estimate)
- [PauseExpiry storage and TTL](#pauseexpiry-storage-and-ttl)
- [Archival risk](#archival-risk)
- [State transition diagram](#state-transition-diagram)
- [Keeper and indexer guidance](#keeper-and-indexer-guidance)
- [Frontend guidance](#frontend-guidance)
- [Error reference](#error-reference)

---

## State model

A subscription can be in one of four observable states:

| `active` | `paused` | Meaning                                                                        |
| :------- | :------- | :----------------------------------------------------------------------------- |
| `true`   | `false`  | **Active** — eligible to charge when interval elapses.                         |
| `true`   | `true`   | **Paused** — set by `pause` (indefinite) or `pause_until` (bounded). Charge attempts skip with `Paused`; a bounded pause auto-resumes when `PauseExpiry` ≤ now. |
| `false`  | `false`  | **Cancelled / inactive** — set by `cancel` or `batch_cancel`.                  |

The `active/paused` combination is the full state: there is no separate status field.

> **Active-flag rule (issue #1009):** pausing — indefinite or bounded — **never clears
> `active`**. `active = false` means cancelled, written only by `cancel`, `batch_cancel`,
> and `cancel_and_refund_prorated`. This is encoded once in `storage::is_cancelled`
> (`contract/src/storage.rs`). A legacy `paused && !active` state (written by
> pre-#1009 `pause_until`) may still exist on-chain; readers treat it as paused, and
> the next auto-resume or `resume()` rewrites the row with `active = true`.

---

## `pause` — indefinite pause

```
pause(env: Env, user: Address)
```

| Auth  | Errors                                              |
| :---- | :-------------------------------------------------- |
| `user.require_auth()` | `NoSubscriptionFound` (4), `SubscriptionInactive` (5) |

**What it writes:**

```
sub.paused = true        (active remains true)
PauseExpiry(user) = u64::MAX
```

Setting `PauseExpiry` to `u64::MAX` ensures the auto-resume path (`try_auto_resume`) never fires — `u64::MAX` is always greater than any real ledger timestamp.

**Event emitted:** `paused` (`("paused", user)` topic pair).

**To exit:** the user must explicitly call `resume()`.

---

## `pause_until` — bounded pause with auto-resume

```
pause_until(env: Env, user: Address, expiry: u64)
```

| Parameter | Description                                                      |
| :-------- | :--------------------------------------------------------------- |
| `expiry`  | Unix ledger timestamp. Must be **strictly greater than** `now`.  |

| Auth  | Errors                                                                         |
| :---- | :----------------------------------------------------------------------------- |
| `user.require_auth()` | `InvalidPauseExpiry` (27), `NoSubscriptionFound` (4), `SubscriptionNotActive` (16) |

**What it writes:**

```
sub.paused = true        (active remains true — same as indefinite pause)
PauseExpiry(user) = expiry
```

Since issue #1009, `pause_until` sets **only** `paused = true`; `active` stays `true`, exactly like `pause`. `active = false` is reserved for cancellation, so every reader (active counts, refunds, batch auto-resume, subscriber index) interprets paused subscriptions identically. Charge attempts are blocked by the `paused` check — `paused = true` alone is what makes the subscription not charge-eligible until auto-resume or an explicit `resume()`.

`pause_until` also TTL-extends **both** the `Subscription` entry and the `PauseExpiry` entry (via `storage::extend_subscription_ttl`, the same helper `pause` uses). If `PauseExpiry` archived while the subscription survived, bounded-pause auto-resume would silently lose its trigger key — the two entries must archive together.

**Event emitted:** `paused` (`("paused", user)` topic pair) — same topic as indefinite pause; the expiry timestamp is in the event payload. See [`EVENTS.md`](../EVENTS.md) for the full payload shape.

**To exit:** either the user calls `resume()` manually, or auto-resume fires on the next `charge` / `batch_charge` call after `ledger.timestamp >= expiry`.

> **Note:** there is no public `get_pause_expiry` contract method. Expiry is stored internally via `storage::set_pause_expiry` / `storage::get_pause_expiry`. Keepers and indexers must infer paused state from the `paused` and `active` subscription fields and from contract events.

---

## `resume` — manual resume

```
resume(env: Env, user: Address)
```

| Auth  | Errors                                                                                    |
| :---- | :---------------------------------------------------------------------------------------- |
| `user.require_auth()` | `NoSubscriptionFound` (4), `SubscriptionInactive` (5), `ResumeGraceLapsed` (43) |

Works for **both** indefinite and bounded-pause subscriptions:
- Current rows: `paused` becomes `false`; `active` was already `true` and stays `true`.
- Legacy bounded-pause rows (pre-issue #1009 `pause_until`, which wrote `active = false`): both flags are reset to their live state, so `resume` is also the repair path for those rows.

`resume` rejects only genuinely cancelled rows via `storage::is_cancelled` (`!active && !paused`).

`resume` also clears `PauseExpiry` from storage and emits the `resumed` event.

**Grace window guard:** if the subscription's billing interval plus grace period has fully elapsed while paused, `resume` is rejected with `ResumeGraceLapsed` (43). The subscription is no longer chargeable. The user must cancel and re-subscribe. This prevents false recoverability signals.

---

## Per-ID pause, pause-until and resume

A user may hold several concurrent subscriptions addressed by a `u64` ID. The pause lifecycle is mirrored per ID so one subscription can be paused or resumed without touching the user's other subscriptions.

```
pause_subscription(env: Env, user: Address, id: u64)
pause_subscription_until(env: Env, user: Address, id: u64, expiry: u64)
resume_subscription(env: Env, user: Address, id: u64)
```

`id == 0` addresses the legacy single slot and delegates to `pause` / `pause_until` / `resume`, which read and write `PauseExpiry(user)`. For `id >= 1` the entrypoints delegate to `contract/src/multi_subscription.rs` and store the expiry under `PauseExpiryById(user, id)`. Keeping ID 0 on the legacy key leaves previously stored pause data readable.

| Entrypoint                 | Auth                  | Errors                                                                                                              |
| :------------------------- | :-------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `pause_subscription`       | `user.require_auth()` | `NoSubscriptionFound` (4), `SubscriptionInactive` (5)                                                                |
| `pause_subscription_until` | `user.require_auth()` | `InvalidPauseExpiry` (27), `PauseExceedsMaxDuration` (60), `NoSubscriptionFound` (4), `SubscriptionNotActive` (16) |
| `resume_subscription`      | `user.require_auth()` | `NoSubscriptionFound` (4), `SubscriptionInactive` (5), `ResumeGraceLapsed` (43)                                      |

**What it writes:** identical to the legacy path, but scoped to the ID.

- `pause_subscription` sets `sub.paused = true` (`active` stays `true`) and stores `PauseExpiryById(user, id) = u64::MAX` when `max_pause_seconds` is `0`, otherwise `now + max_pause_seconds` — the same cap rule as `pause`.
- `pause_subscription_until` rejects `expiry <= now` (`InvalidPauseExpiry`), enforces the `max_pause_seconds` cap (`PauseExceedsMaxDuration`, 60), sets `sub.paused = true`, and stores `PauseExpiryById(user, id) = expiry`.
- `resume_subscription` rejects cancelled rows (`storage::is_cancelled`) and rows whose interval plus grace window has fully elapsed (`ResumeGraceLapsed` 43), then sets `paused = false`, `active = true`, and removes `PauseExpiryById(user, id)`.

All three refresh TTLs through the per-ID bump helper, which co-extends the subscription record and its `PauseExpiryById` key so bounded auto-resume keeps its trigger key — the per-ID analogue of `extend_subscription_ttl` for the legacy slot.

**Events** (each carries the subscription `id` as a topic, in addition to `user`):

| Topic                 | Emitted by                  | Payload struct (`multi_subscription.rs`)                          |
| :-------------------- | :-------------------------- | :---------------------------------------------------------------- |
| `sub_id_paused`       | `pause_subscription`        | `AdditionalSubscriptionPaused` (`user`, `id`)                     |
| `sub_id_pause_until`  | `pause_subscription_until`  | `AdditionalSubscriptionPauseUntil` (`user`, `id`, `expiry`)       |
| `sub_id_resumed`      | `resume_subscription`       | `AdditionalSubscriptionResumed` (`user`, `id`)                    |
| `sub_id_auto_resumed` | auto-resume on charge       | `AdditionalSubscriptionAutoResumed` (`user`, `id`)                |

**Auto-resume:** `charge_subscription(user, id)` and `batch_charge_subscriptions` call `charge_exec::try_auto_resume(env, user, id, sub, now)`, which reads `get_pause_expiry_by_id(user, id)`. When `now >= expiry` the subscription is unpaused (`paused = false`, `active = true`), the per-ID expiry is cleared, `sub_id_auto_resumed` is emitted, and the charge proceeds in the same invocation. An indefinite pause (`expiry = u64::MAX`) never auto-resumes, so the user must call `resume_subscription`. A per-ID subscription that is still paused when `charge_subscription` runs panics with `SubscriptionPaused` (17), exactly like the legacy slot.

---

## Auto-resume on `charge` / `batch_charge`

Auto-resume is the mechanism by which a `pause_until` subscription silently transitions back to active when the keeper next attempts a charge. It is implemented in `charge_exec::try_auto_resume`.

**How it works:**

```rust
// charge_exec.rs
pub fn try_auto_resume(env: &Env, user: &Address, sub: &mut Subscription, now: u64) -> bool {
    if sub.paused {
        let expiry = storage::get_pause_expiry(env, user);
        if let Some(expiry_ts) = expiry {
            if now >= expiry_ts {
                sub.paused = false;
                sub.active = true;
                // Writes subscription, clears PauseExpiry, emits subscription_auto_resumed
                ...
                return true;
            }
        }
    }
    false
}
```

**Trigger condition:** `sub.paused == true` AND `PauseExpiry(user) <= now`.

**Side effects on auto-resume:**
1. `Subscription` is written back with `paused = false`, `active = true`.
2. `PauseExpiry` key is removed from persistent storage.
3. `subscription_auto_resumed` event is emitted.
4. Charge proceeds immediately in the same invocation (interval/grace checks follow).

**`batch_charge` behavior:** auto-resume and immediate charge happen atomically within a single user's slot in the batch. Other users in the same batch are unaffected. The `ChargeResult` for that user is `Charged` (not `Paused`), and the `subscription_auto_resumed` event precedes the `charged` event in the same transaction.

**Indefinite pause (`PauseExpiry = u64::MAX`):** `now >= u64::MAX` is never true, so auto-resume never fires. The user must call `resume()` explicitly.

---

## Interaction with `simulate_charge` and `get_batch_charge_estimate`

Both dry-run surfaces use the shared `dry_run_skip_precheck` helper in `charge_exec.rs`, which performs a **virtual** auto-resume: if the subscription is paused with `PauseExpiry <= now`, the local copy of the subscription is updated to the post-auto-resume state, but **no storage writes occur**.

| Surface                   | Auto-resume | Storage writes | Protocol-pause check |
| :------------------------ | :---------- | :------------- | :------------------- |
| `charge`                  | Real        | Yes            | Yes (panics)         |
| `batch_charge`            | Real        | Yes            | Yes (panics)         |
| `simulate_charge`         | Virtual     | No             | Yes                  |
| `get_batch_charge_estimate` | **Real**  | **Yes**        | No                   |

> **`get_batch_charge_estimate` is not a pure read.** When auto-resume fires inside the estimate, it writes the subscription and emits `subscription_auto_resumed`. See [`docs/architecture/BATCH-ESTIMATE-VS-LIVE.md`](./BATCH-ESTIMATE-VS-LIVE.md) for the full comparison table.

---

## `PauseExpiry` storage and TTL

`PauseExpiry(Address)` is a **persistent** storage key holding a `u64` Unix timestamp. Additional subscription IDs use the parallel `PauseExpiryById(Address, u64)` key; `id == 0` continues to use `PauseExpiry(Address)`.

| Operation                                        | Written by                          | Value                   |
| :----------------------------------------------- | :---------------------------------- | :---------------------- |
| `pause`                                          | `storage::set_pause_expiry`         | `u64::MAX`              |
| `pause_until`                                    | `storage::set_pause_expiry`         | caller-supplied expiry  |
| `resume`                                         | `storage::clear_pause_expiry`       | (removed)               |
| auto-resume                                      | `storage::clear_pause_expiry`       | (removed)               |
| `pause_subscription` / `pause_subscription_until` | `storage::set_pause_expiry_by_id`  | `u64::MAX` or caller-supplied expiry |
| `resume_subscription` / per-ID auto-resume       | `storage::clear_pause_expiry_by_id` | (removed)               |

**TTL:** `PauseExpiry` is NOT bumped by `pause` or `pause_until` themselves. It is co-bumped alongside the `Subscription` key by `storage::extend_subscription_ttl`, which is called from:
- `charge` / `batch_charge` (on a successful charge)
- `resume`
- the public `extend_subscription_ttl` entrypoint

For a subscription that is paused indefinitely and never charged or resumed, `PauseExpiry` will eventually archive unless `extend_subscription_ttl` is called. See [Archival risk](#archival-risk).

---

## Archival risk

If `PauseExpiry` archives (is evicted from the ledger) while the `Subscription` key survives:

- `try_auto_resume` calls `storage::get_pause_expiry` and receives `None`.
- The condition `if let Some(expiry_ts) = expiry` is never true.
- The subscription is stuck in `paused = true` state indefinitely — even after the intended expiry has passed.
- Keepers see `ChargeResult::Paused` forever.

**Prevention:**

1. For subscriptions paused via `pause_until`, ensure `extend_subscription_ttl(user)` is called at least once before `SUBSCRIPTION_TTL_LEDGERS / 2` ledgers have elapsed since the pause.
2. Keepers should call `batch_extend_subscription_ttl` on paused subscribers periodically.
3. The `STORAGE-AND-TTL.md` [archival risk table](./STORAGE-AND-TTL.md#8-archival-risk-and-operator-checklist) lists all affected keys.

If a `PauseExpiry` key is already archived and the subscriber's expiry has passed, the admin can unblock them by calling `resume(user)` on their behalf (no longer blocked since the expiry is gone and the grace check uses `last_charged`), or by having the user re-subscribe after cancelling.

---

## State transition diagram

```mermaid
stateDiagram-v2
    [*] --> Active : subscribe()
    Active --> IndefinitePause : pause()
    Active --> BoundedPause : pause_until(expiry)
    IndefinitePause --> Active : resume()
    BoundedPause --> Active : resume() before expiry
    BoundedPause --> Active : auto-resume on charge()/batch_charge()\nwhen now >= expiry
    Active --> Inactive : cancel() / batch_cancel()
    IndefinitePause --> Inactive : cancel()
    BoundedPause --> Inactive : cancel()

    note right of BoundedPause
        Emits subscription_auto_resumed,
        then charges immediately.
        resume() after grace window
        fails with ResumeGraceLapsed (43).
    end note
```

<details>
<summary>ASCII fallback (same transitions)</summary>

```
                    subscribe()
                        │
                        ▼
                   ┌─────────┐
                   │ Active  │◄──────────────────────────────────┐
                   │ a=T p=F │                                   │
                   └────┬────┘                                   │
                        │                                        │
           ┌────────────┴───────────────┐                        │
           │ pause()                    │ pause_until(expiry)     │
           ▼                            ▼                        │
    ┌─────────────┐            ┌─────────────────┐               │
    │ Indefinite  │            │  Bounded Pause  │               │
    │   Pause     │            │  a=F  p=T       │               │
    │ a=T  p=T    │            │  Expiry=expiry  │───auto-resume─┘
    │ Expiry=MAX  │            └────────┬────────┘  (charge/batch_charge
    └──────┬──────┘                     │            when now >= expiry)
           │ resume()                   │ resume()
           │                            │ (before expiry)
           └─────────────┬──────────────┘
                         ▼
                    ┌─────────┐
                    │ Active  │  (same as top)
                    │ a=T p=F │
                    └────┬────┘
                         │ cancel() / batch_cancel()
                         ▼
                    ┌──────────┐
                    │ Inactive │
                    │ a=F p=F  │
                    └──────────┘
```

</details>

> From any paused state: if `resume()` is called after the grace window has closed, it fails with `ResumeGraceLapsed` (43) and the subscription moves to effectively-lapsed. The user must `cancel()` and re-subscribe.

---

## Keeper and indexer guidance

**Detecting pause state from events:**

| Event topic             | Meaning                                      |
| :---------------------- | :------------------------------------------- |
| `paused`                | Subscription was paused (indefinite or bounded; check payload for expiry) |
| `resumed`               | User manually called `resume()`              |
| `subscription_auto_resumed` | `pause_until` expiry passed; auto-resumed by `charge` or `batch_charge` |
| `sub_id_paused`         | Additional-ID subscription paused; check the accompanying `sub_id_pause_until` payload for expiry |
| `sub_id_resumed`        | User manually called `resume_subscription`   |
| `sub_id_auto_resumed`   | Additional-ID `pause_subscription_until` expiry passed; auto-resumed by `charge_subscription` or `batch_charge_subscriptions` |

**Keeper batch_charge behavior:**

- `ChargeResult::Paused` — subscription is currently paused and auto-resume did not fire (either indefinite, or expiry not yet reached).
- `ChargeResult::Charged` — subscription may have been auto-resumed in this same invocation (check for `subscription_auto_resumed` event in the same tx).

**Recommended keeper practice:**

1. Maintain a separate "paused" queue in the indexer using the `paused` / `resumed` / `subscription_auto_resumed` events.
2. Still include bounded-pause subscribers in `batch_charge` after their `PauseExpiry` timestamp — the contract handles auto-resume atomically.
3. For indefinitely-paused subscribers: exclude from charge queues; include in `batch_extend_subscription_ttl` runs so `PauseExpiry` does not archive.
4. Alert on `ChargeResult::Paused` that persists beyond the expected `PauseExpiry` (may indicate archived key).

---

## Frontend guidance

- **Indefinite pause:** show a "Resume" button. The subscription is billed again after the user resumes and the next interval elapses.
- **Bounded pause (`pause_until`):** the pause modal offers an optional local date/time picker. `SubscriptionCard` validates that the expiry is strictly in the future (contract error 27, `InvalidPauseExpiry`) before signing and displays "Auto-resumes <date>" on the card. No user action is required; auto-resume fires on the next keeper cycle after the expiry.
- **No `get_pause_expiry` API:** the expiry is not readable from the contract. The frontend reads the `pause_until` event payload (`expiry_timestamp`) to restore the auto-resume date after a reload; indexers should do the same.
- **`ResumeGraceLapsed` (43):** inform the user that the subscription has lapsed and they must re-subscribe rather than resume.

---

## Error reference

| Code | Name                        | When                                                                          |
| :--- | :-------------------------- | :---------------------------------------------------------------------------- |
| 4    | `NoSubscriptionFound`       | `pause`, `pause_until`, `resume` (and their `_subscription` forms) called for a non-existent sub |
| 5    | `SubscriptionInactive`      | `pause` / `pause_subscription` called when `sub.active == false`              |
| 16   | `SubscriptionNotActive`     | `pause_until` / `pause_subscription_until` called when `sub.active == false`  |
| 17   | `SubscriptionPaused`        | `charge` / `charge_subscription` / `pay_per_use` called while sub is paused   |
| 27   | `InvalidPauseExpiry`        | `pause_until` / `pause_subscription_until` expiry is not strictly in the future |
| 43   | `ResumeGraceLapsed`         | `resume` / `resume_subscription` called after the grace window closed         |
| 60   | `PauseExceedsMaxDuration`   | `pause_until` / `pause_subscription_until` duration exceeds `max_pause_seconds` |

Full recovery steps: [`docs/ERROR-CODES.md`](../ERROR-CODES.md).

---

## Related

- [API.md — pause](../API.md#pause)
- [API.md — pause_until](../API.md#pause_until)
- [API.md — resume](../API.md#resume)
- [API.md — pause_subscription](../API.md#pay_per_use_subscription)
- [API.md — pause_subscription_until](../API.md#set_subscription_amount)
- [API.md — resume_subscription](../API.md#bump_subscription)
- [STORAGE-AND-TTL.md — PauseExpiry row](./STORAGE-AND-TTL.md)
- [BATCH-ESTIMATE-VS-LIVE.md](./BATCH-ESTIMATE-VS-LIVE.md) — auto-resume side-effects in estimate vs live paths
- [EVENTS.md](../EVENTS.md) — `paused`, `resumed`, `subscription_auto_resumed`, `sub_id_paused`, `sub_id_pause_until`, `sub_id_resumed`, `sub_id_auto_resumed` event shapes
- [MERCHANT-FREEZE.md](./MERCHANT-FREEZE.md) — frozen-merchant behaviour matrix
- [SUBSCRIBER-LIFECYCLE.md](../SUBSCRIBER-LIFECYCLE.md)
- [`contract/src/charge_exec.rs`](../../contract/src/charge_exec.rs) — `try_auto_resume`, `dry_run_skip_precheck`
- [`contract/src/storage.rs`](../../contract/src/storage.rs) — `extend_subscription_ttl`, `set_pause_expiry`, `set_pause_expiry_by_id`
- [`contract/src/multi_subscription.rs`](../../contract/src/multi_subscription.rs) — per-ID `pause`, `pause_until`, `resume`
