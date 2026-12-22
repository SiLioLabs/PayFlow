---
verified_against: 0.1.0
---

# Security Model

This is the single technical security document for PayFlow (the `FlowPay` contract). It covers the trust model, the authorization matrix, the threat model, audit preparation and operational security guidance.

- **Reporting a vulnerability:** see the [security policy](../../SECURITY.md). That file is the disclosure policy only; everything technical lives here.
- **Review history:** [Security review, 2026-08-28](REVIEW-2026-08-28.md) (point-in-time, not an audit).
- **Dependency auditing:** [SECURITY-AUDITS.md](../development/SECURITY-AUDITS.md) explains the `cargo audit` allowlist.

> **Verification note.** The [authorization matrix](#authorization-matrix) was rebuilt from the code, not from earlier documentation. Every `require_auth()` site and every `admin::require_admin` / `admin::require_operator_or_admin` call in `contract/src/` (excluding tests) was traced from each public entry point. The tree used was `master` at commit `bd0b711b`. Corrections to earlier statements are listed under [Corrections made when this document was consolidated](#corrections-made-when-this-document-was-consolidated). Where the code and a test disagree with an earlier claim, the code and tests win.

---

## Current status

FlowPay is deployed on Testnet only and has not been formally audited. Treat the contract as experimental until an independent review is complete.

### Audit roadmap

1. Complete the [audit preparation checklist](#audit-preparation) below.
2. Freeze and tag an audit candidate commit; publish the WASM hash.
3. Engage an independent Soroban-focused auditor with the in-scope contract sources.
4. Remediate findings, re-test, and publish the report (or summary) before Mainnet.

---

## Roles and trust assumptions

| Role | Who | What it can do |
| --- | --- | --- |
| **Admin** | The single address stored under `DataKey::Admin` | Everything in [Administrator powers](#administrator-powers-and-delays): parameters, fees, whitelist, pause and unpause, freezes, upgrades, migrations. Highly trusted. |
| **Pending admin** | Address staged by `transfer_admin` | Can only call `accept_admin`. Holds no power until it accepts. |
| **Emergency operator** | Optional address set by the admin (`set_operator`) | Intended to be stop-only: pause the contract and freeze merchants via the `_as` entrypoints. See [Known deviations](#known-deviations-between-the-documented-model-and-the-code) for one path that does not enforce this. |
| **Subscriber (`user`)** | Any address | Authorizes its own subscription operations (subscribe, cancel, pause, resume, limits, metadata, pay-per-use). |
| **Merchant** | Any address | Authorizes its own settings, withdrawals and refunds. It cannot start charges. |
| **Keeper** | Any address | Calls the permissionless `charge`, `batch_charge` and TTL entry points. `charge_with_tip` additionally needs the keeper's own signature so the tip is paid to the signer. |
| **Referrer** | Any address | Authorizes `withdraw_referral_rewards` for its own balance. |

The admin account should be a governed multisig rather than a single hot key. Run proposals and commits as separate reviewed transactions, keep a tested recovery playbook, and store multisig signer keys independently.

---

## Authorization matrix

Authorization is enforced with Soroban `require_auth()`. "Admin" means the address stored as admin, authorized through `admin::require_admin`. All 179 public entry points of `contract/src/lib.rs` appear in exactly one row group below.

### Initialization trust model

`initialize` and `set_initial_admin` are the only entry points whose authorization does not come from an existing admin, because no admin exists yet. They are authorized by the **signature of the address being installed as admin** (the `admin` argument), not by an existing admin:

| Entry point | What must sign | Guard against repeat calls | Effect |
| --- | --- | --- | --- |
| `initialize(token, admin)` | `admin` (via `admin::initialize_admin`) | Fails with `AlreadyInitialized` once `DataKey::Token` is stored. It does **not** check whether an admin is already set. | Stores the admin, then the token, and writes the current schema version. |
| `set_initial_admin(admin)` | `admin` | Fails with `AdminAlreadySet` once `DataKey::Admin` is stored. | Stores only the admin slot (partial-recovery or segmented deployments). |

What follows from the code:

- Neither function consults or requires an existing admin. Earlier documentation that described `set_initial_admin` as "admin-gated" was only true in the sense that the proposed admin must sign. After an admin exists, `set_initial_admin` is permanently closed.
- Initialization is first-come-first-served among signers. Anyone can call either function on an uninitialized contract with their *own* address as `admin`; no one can install an admin address they cannot sign for. A deployer should therefore initialize in the same step as deployment (or immediately after) and verify with `get_admin()` that the expected address holds the role.
- Because `initialize` checks only the token key, `set_initial_admin(x)` followed by `initialize(token, y)` succeeds and replaces `x` with `y`. After a successful `initialize`, both functions are closed.
- A successful `initialize` or `set_initial_admin` emits no event.

Tests: `test_set_initial_admin_success_once`, `test_set_initial_admin_second_call_returns_typed_error`, `test_set_initial_admin_unauthenticated_fails` and `test_set_initial_admin_token_present_admin_missing` in `contract/src/test/admin.rs`.

### Matrix by principal

**Admin only** (43 entry points; `admin::require_admin`):

| Area | Entry points |
| --- | --- |
| Configuration | `set_max_batch_size`, `set_max_whitelist_batch_size`, `set_min_amount`, `set_min_interval`, `set_keeper_tip_bps`, `set_global_volume_cap`, `set_max_pause_seconds`, `set_fee_bounds`, `set_referral_reward_policy`, `set_operator`, `set_whitelist_enabled` |
| Two-step changes | `propose_upgrade`, `cancel_pending_upgrade`, `commit_upgrade`, `propose_grace_period`, `commit_grace_period`, `propose_fee`, `commit_fee`, `clear_fee` |
| Subscription administration | `set_subscription_amount`, `set_subscription_interval`, `batch_pause_subscriptions`, `batch_cancel` |
| Merchants | `add_merchant`, `remove_merchant`, `whitelist_batch_add`, `whitelist_batch_remove`, `set_merchant_fee_bps`, `freeze_merchant`, `unfreeze_merchant` |
| Pause | `pause_contract`, `pause_contract_with_reason`, `unpause_contract` |
| Data maintenance | `clear_charge_history`, `prune_charge_history`, `clear_merchant_revenue_history`, `reset_merchant_revenue`, `prune_merchant_revenue_days`, `clear_subscriber_index_entry`, `extend_subscriber_index_ttl`, `extend_merchant_state_ttl` |
| Migration | `migrate`, `finalize_migration` |

`freeze_merchant` and `unfreeze_merchant` are admin-only. An earlier matrix listed them as "admin or configured operator"; the operator uses `freeze_merchant_as`.

**Admin or emergency operator** (`actor` must sign; `admin::require_operator_or_admin` rejects any other address with `Unauthorized`):

| Entry point | Who may call | Notes |
| --- | --- | --- |
| `freeze_merchant_as(actor, merchant, reason)` | operator or admin | Stop action. |
| `set_contract_paused_as(actor, paused)` | operator or admin to pause; **admin only** to unpause | An operator calling it with `paused = false` fails with `Unauthorized`. Covered by `test_merchant_fee_override_bounds_and_operator_assignment`. |
| `unfreeze_merchant_as(actor, merchant)` | admin only | The operator is rejected with `Unauthorized`. |
| `set_paused_as_with_reason(actor, paused, reason)` | operator or admin, **for both pause and unpause** | See [Known deviations](#known-deviations-between-the-documented-model-and-the-code). |

**Pending admin:** `accept_admin` (the address staged by `transfer_admin` must sign). **Current admin:** `transfer_admin(new_admin)`.

**Installing admin (no prior admin required):** `initialize`, `set_initial_admin`. See above.

**Subscriber (`user` must sign):** `subscribe`, `subscribe_with_params`, `subscribe_with_metadata`, `subscribe_with_end_conditions`, `subscribe_additional`, `cancel`, `cancel_subscription`, `pause`, `pause_until`, `resume`, `extend_trial`, `skip_next_charge`, `pay_per_use`, `pay_per_use_to`, `pay_per_use_with_nonce`, `pay_per_use_subscription`, `set_daily_limit`, `remove_daily_limit`, `set_metadata`, `clear_metadata`.

**Two signers required:**

| Entry point | Signers |
| --- | --- |
| `transfer_subscription(user, new_user)` | `user` **and** `new_user` |
| `cancel_and_refund_prorated(user, merchant)` | `user` **and** `merchant` (see the duplicate-definition note below) |

**Merchant (`merchant` must sign):** `refund_last_charge`, `withdraw_merchant_revenue`, `set_merchant_fee_recipient`, `set_merchant_max_per_use`, `set_merchant_profile`.

**Keeper:** `charge_with_tip` requires `keeper` to sign. The subscriber's signature is not needed.

**Referrer:** `withdraw_referral_rewards(token, referrer)` requires `referrer` to sign.

**No authorization required.** Anyone can call these (99 entry points):

- State-changing but bounded by contract checks: `charge`, `batch_charge`, `charge_subscription`, `bump_instance_ttl`, `extend_subscription_ttl`, `bump_subscription`, `batch_extend_subscription_ttl`, `bump_subscription_by_id`, `bump_merchant_revenue_day`. Permissionless charging is by design: correctness comes from allowance, interval, grace and active-state checks, not from keeper identity.
- Read-only: every `get_*` and `is_*` entry point, `next_charge_at`, `next_charge_at_by_id`, `get_batch_charge_estimate`, `simulate_charge`, `simulate_pay_per_use`, `simulate_pay_per_use_to`, `contract_health_check`.

### Known deviations between the documented model and the code

These were found while verifying the matrix. They are reported, not changed, because this work is documentation only.

1. **`set_paused_as_with_reason` does not restrict unpausing to the admin.** It calls `admin::require_operator_or_admin(&env, &actor)` but ignores the returned `is_admin` flag, then runs `unpause_contract_inner` when `paused` is `false`. A configured operator can therefore unpause the contract through this entry point, which contradicts the stop-only role that `set_contract_paused_as`, `unfreeze_merchant_as`, `unpause_contract` and `unfreeze_merchant` enforce. No test covers this path. This is reported as a follow-up (see the pull request); until it is fixed, treat the operator key as able to unpause.
2. **Duplicate definitions.** `contract/src/lib.rs` on `master` defines `refund_last_charge` and `cancel_and_refund_prorated` twice, with different signatures and auth (the second `cancel_and_refund_prorated` takes only `user`), and the crate does not currently compile. The matrix above describes the first definitions, which match the existing tests and documentation. Re-verify both rows once the duplicates are resolved.
3. **Stale code comments.** Comments and test documentation in `lib.rs` and `test/admin.rs` describe `AdminAlreadySet` as "code 42"; `contract/src/errors.rs` defines it as 44.

### Reproducing the matrix

```bash
# every direct signature requirement (non-test source)
grep -n 'require_auth()' contract/src/*.rs | grep -v '/test\|bench\|scenario'
# every admin / operator gate
grep -n 'require_admin(\|require_operator_or_admin(' contract/src/*.rs | grep -v '/test'
```

At the verified commit there are 32 direct `require_auth()` sites outside tests (5 in `admin.rs`, one each in `charge_exec.rs`, `fee.rs`, `multi_subscription.rs` and `referral.rs`, the rest in `lib.rs`) and 42 `require_admin` call sites. Add a row here whenever a public function is added; `node scripts/check-contract-api.mjs` checks that each public function has an entry in [API.md](../API.md), whose per-function **Authorization** sections follow the same code paths.

---

## Administrator powers and delays

The contract admin is a highly trusted role. An admin-compromised deployment may change billing parameters, stop charges, alter subscriptions, freeze merchants, or replace the contract WASM.

| Admin-gated functions | Effective power | Delay / governance |
| --- | --- | --- |
| `initialize`, `set_initial_admin` | Configure the token and the initial admin. | Setup only, authorized by the address being installed (see [Initialization trust model](#initialization-trust-model)); `initialize` cannot be repeated once the token is stored and `set_initial_admin` cannot be repeated once an admin exists. |
| `transfer_admin`, `accept_admin` | Transfers administrative authority to a pending address. | Two-step: current admin proposes; pending admin accepts. |
| `set_operator` | Assigns or clears the emergency operator. | Admin-signed direct change with an `operator_changed` event. |
| `pause_contract`, `pause_contract_with_reason`, `unpause_contract`, `freeze_merchant`, `unfreeze_merchant` | Stop and restore operations. The operator may stop (not restore) through the `_as` entry points. | Direct, no on-chain delay. |
| `set_subscription_amount`, `set_subscription_interval` | Rewrites an existing user's amount or billing interval. | Direct; only the stored subscription is changed. |
| `set_min_interval`, `set_min_amount` | Raises or lowers the minimum allowed subscription interval or amount. | Direct, no on-chain delay. |
| `batch_pause_subscriptions`, `batch_cancel` | Pauses or cancels many subscriptions in one call. | Direct batch action; subject to batch limits. |
| `add_merchant`, `remove_merchant`, `set_whitelist_enabled`, `whitelist_batch_add`, `whitelist_batch_remove` | Changes which merchants may receive subscriptions. | Direct; batch calls are size-limited. |
| `clear_fee`, `propose_fee`, `commit_fee` | Removes or changes the protocol fee collector and basis points. | `propose_fee` / `commit_fee` is two-step; a pending proposal expires from temporary storage after 17,280 ledgers (about 24 hours). |
| `set_fee_bounds` | Changes the allowed minimum and maximum protocol fee. | Direct, no on-chain delay. Enforced when a fee is committed. |
| `set_merchant_fee_bps`, `set_referral_reward_policy`, `set_keeper_tip_bps` | Sets a bounded merchant fee override, the referral share policy or the keeper tip share. | Admin-only; merchant rates must be inside the configured fee bounds. |
| `set_global_volume_cap` | Replaces or removes the configurable rolling-volume cap. | Direct, no on-chain delay. |
| `set_max_batch_size`, `set_max_whitelist_batch_size`, `set_max_pause_seconds` | Raises or lowers batch ceilings and the maximum pause duration. | Direct; batch values remain subject to the protocol ceiling (200). |
| `propose_grace_period`, `commit_grace_period` | Changes the contract-wide grace window. | Two-step; pending grace periods expire from temporary storage after about 24 hours. |
| `clear_charge_history`, `prune_charge_history` | Deletes a user's charge timestamps. | Direct cleanup only; affects audit/history data, not the subscription. |
| `clear_subscriber_index_entry`, `extend_subscriber_index_ttl`, `extend_merchant_state_ttl` | Removes a subscriber-index slot or extends index storage lifetime. | Direct maintenance; no on-chain delay. |
| `clear_merchant_revenue_history`, `reset_merchant_revenue`, `prune_merchant_revenue_days` | Deletes or rewrites merchant accounting/history data. | Direct; destructive to derived or historical views, not token balances. |
| `propose_upgrade`, `cancel_pending_upgrade`, `commit_upgrade` | Queues, removes, or installs replacement contract WASM. | Proposal is pending for 17,280 ledgers (about 24 hours); commit performs the upgrade. |
| `migrate`, `finalize_migration` | Applies and finalizes storage schema migrations for supplied subscriptions. | Direct, after deployment of compatible WASM; callers supply the affected user set. |

---

## Threat model

FlowPay is designed so an attacker can try to disrupt execution, but not silently move funds beyond approved limits. The contract fails closed: if a precondition is violated, the call panics and no funds are transferred.

### What an attacker can do

- Call permissionless entry points such as `charge()` and `batch_charge()`.
- Submit malformed or repeated transactions.
- Try to front-run keeper calls or send charges too early.
- Attempt to use stale or expired state.
- Race the first call to `initialize` / `set_initial_admin` on an uninitialized contract (see [Initialization trust model](#initialization-trust-model)).
- Abuse admin-style entry points if they control the required signer.

### What an attacker cannot do, by design

- Spend more than the user-approved token allowance.
- Change another user's subscription without that user's signature.
- Reinitialize the contract once `initialize()` has succeeded.
- Bypass the contract's interval and grace-window checks.
- Move tokens without going through the token contract's own authorization checks.

### Threat vectors and mitigations

| Threat | Vector | Mitigations in the code |
| --- | --- | --- |
| Token allowance draining | A malicious merchant or integration pulls more than a user intended; a user approves too much. | Per-call cap `MAX_AMOUNT` (100,000,000,000 stroops) and `MAX_SUBSCRIPTION_AMOUNT`; minimum interval; charges only up to the user's allowance; optional per-user daily limit (`set_daily_limit`, opt-in); merchant per-use cap (`set_merchant_max_per_use`); global hourly volume cap. |
| Unauthenticated administrative access | A caller attempts admin operations. | Every admin entry point calls `admin::require_admin`, which runs `require_auth()` on the stored admin address, so the Soroban host aborts the transaction without that signature. Authority moves with the two-step `transfer_admin` / `accept_admin` handoff. |
| Short-interval spam | Very short intervals and repeated `charge()` calls. | Minimum subscription interval (default 3,600 seconds, admin-configurable via `set_min_interval`; `IntervalTooShort`); `charge` rejects before the interval elapses (`IntervalNotElapsed`); `batch_charge` takes an explicit list of users capped by `get_max_batch_size` (default 50, ceiling 200; `BatchTooLarge`). |
| Excessive permissionless `charge()` calls | Griefing, gas spam. | Interval, grace and active-state checks; fail closed; permissionless access does not bypass amount rules. |
| Keeper downtime | Billing delayed. | Off-chain HA keepers and monitoring; users can re-subscribe after the grace window. The keeper is an external liveness dependency. |
| Admin key compromise | Stolen admin key. | Multisig or hardware wallet before Mainnet; pause circuit breaker; two-step changes with expiring proposals for fee, grace period and upgrade. |
| Storage corruption or stale state | TTL expiry, migration bugs. | Persistent TTL refreshed on lifecycle changes; temporary data treated as non-authoritative; explicit, versioned migrations. |
| Malicious or buggy upgrade | Upgrade authority abuse. | `propose_upgrade` / `commit_upgrade` with a pending window; explicit `migrate`; WASM hash verification before and after. |
| Re-entrancy by a hostile token | Token calls back into FlowPay. | Host-level re-entry prevention plus checks-effects-interactions ordering (next section). |

### Re-entrancy and checks-effects-interactions ordering

**Threat:** a hostile token contract calls back into FlowPay during a token transfer, observing or modifying state before it is fully committed. Classic EVM-style re-entrancy: a callback re-reads pre-charge state (`last_charged`, `DailySpent`, `MerchantRevenue`) and charges again.

**Defences (both must hold):**

1. **Host-level re-entry prevention.** Soroban rejects a cross-contract call back into a contract instance that is still on the call stack, so a token cannot re-enter FlowPay mid-transfer. This is host-enforced; no opt-in guard is needed.
2. **Checks-effects-interactions ordering.** Independently of the host guarantee, every money-moving entrypoint commits *all* of its state writes (including events) **before** the first token call, so even a permitted callback could never observe stale state. This is the ordering an auditor reads off the code, and the ordering pinned by the tests below.

**How the ordering is enforced:** the fee helpers are split into a planning half and a settlement half:

- `fee::plan_subscription_charge` / `fee::plan_pay_per_use`: allowance preflight, fee split, `TotalProtocolFees` accrual, referral accrual. **No token calls.**
- `fee::settle_subscription_charge` / `fee::settle_pay_per_use`: the token transfers described by the plan. Called last, after the caller's effects.

**Ordering per entry point** (`C` = checks, `E` = effects/state writes + events, `I` = token interactions):

| Entry point | Checks | Effects (all before any token call) | Interactions (last) | Order |
|---|---|---|---|---|
| `charge(user)` (also `charge_with_tip`, `batch_charge`, and `charge_subscription(id=0)` via `charge_exec::execute_charge`) | pause, auth, subscription state, interval, grace, allowance preflight, fee split | `GlobalVolume`, `MerchantRevenue`, last-charge record, `last_charged`, subscription TTL, charge history, `TotalProtocolFees`, referral accrual, `charged` / keeper-tip events | `transfer_from` legs: fee collector, keeper tip, referral reward, merchant net | ✅ C → E → I |
| `charge_subscription(user, id≠0)` (`multi_subscription::settle`) | interval, grace, allowance preflight, fee split | `GlobalVolume`, per-token settled revenue, `last_charged`, subscription TTL, `additional_subscription_paid` | `transfer_from` legs (same as `charge`) | ✅ C → E → I |
| `pay_per_use(user, amount)` (`pay_per_use_inner`, id 0) | pause, auth, amount caps, active/paused, allowance preflight, per-use merchant cap, daily limit | fee accrual, `GlobalVolume`, `DailySpent`/`DayStart`, `MerchantRevenue`, subscription TTL, `pay_per_use` event | `transfer_from`: fee collector, merchant net | ✅ C → E → I |
| `pay_per_use_to(user, amount, recipient)` | as `pay_per_use` + recipient sanity + whitelist | fee accrual, `GlobalVolume`, `DailySpent`/`DayStart`, `MerchantRevenue`, TTL, `pay_per_use` event | `transfer_from`: fee collector, recipient net | ✅ C → E → I |
| `pay_per_use_with_nonce(user, amount, nonce)` | nonce unused + everything `pay_per_use` checks | nonce recorded, then the `pay_per_use` effects above | as `pay_per_use` | ✅ C → E → I |
| `pay_per_use_subscription(user, id≠0)` | as `pay_per_use` | fee accrual, `GlobalVolume`, `DailySpent`/`DayStart`, per-token settled revenue, TTL, `additional_subscription_paid` | `transfer_from`: fee collector, merchant net | ✅ C → E → I |
| `cancel_and_refund_prorated(user, merchant)` | active, not paused, merchant match, refund > 0, merchant balance | `cancel_inner` (`active = false`, active count, subscriber index, referral removal, TTL), `cancelled_with_refund` event | `transfer` merchant → user | ✅ C → E → I |
| `refund_last_charge(user, merchant)` | merchant match, last-charge present, amount > 0, merchant balance | `MerchantRevenue` reversal, `TotalProtocolFees` reversal, last-charge record cleared, TTL, `refunded` event | `transfer` merchant → user | ✅ C → E → I |
| `withdraw_merchant_revenue(merchant)` | pause, auth, non-zero revenue | `MerchantRevenue` reset, `merchant_withdrawal` event | `transfer` contract → merchant | ✅ C → E → I |
| `subscribe` / `cancel` / `pause` / admin setters | none | state writes only | none | ✅ no interaction |

**Tests:** `contract/src/test/reentrancy.rs` deploys a `HostileToken` (a working SAC-shaped token that calls back into FlowPay from inside `transfer` / `transfer_from`) and asserts, per money-moving path, that the re-entrant call is rejected (`try_*` returns `Err`) and that no partial state or balance change survives:

- `hostile_token_without_reentry_completes_charge` (control: the mock token is a valid token)
- `reentrant_token_cannot_double_charge_via_charge`
- `reentrant_token_cannot_double_spend_via_pay_per_use`
- `reentrant_token_cannot_double_spend_via_pay_per_use_to`
- `reentrant_token_cannot_double_refund_via_cancel_and_refund`
- `reentrant_token_cannot_double_refund_via_refund_last_charge`
- `reentrant_token_cannot_double_withdraw_merchant_revenue`

**Residual notes:**

- `cancel_inner`, `refund_last_charge` and `withdraw_merchant_revenue` still validate the merchant's token balance with a `balance()` read before their writes. A read-only token call cannot mutate FlowPay state, so it does not affect CEI ordering; it exists to convert an underfunded merchant into a typed `InsufficientMerchantBalance` instead of an opaque SAC failure.
- Events are emitted in the effects phase, before the transfers. Soroban rolls back events and storage together if a transfer fails, so this does not change failure behaviour.

**References:** Soroban host re-entry prevention (single contract instance per call stack); the [checks-effects-interactions pattern](https://docs.soliditylang.org/en/latest/security-considerations.html#re-entrancy).

### Emergency circuit breaker

`pause_contract` and `freeze_merchant` are admin-only direct entrypoints. The configured emergency operator can invoke the equivalent stop actions through `set_contract_paused_as(actor, true)` and `freeze_merchant_as(actor, merchant, reason)`. The intent is that only the admin can call `unpause_contract`, `unfreeze_merchant`, `set_contract_paused_as(actor, false)` or `unfreeze_merchant_as(actor, merchant)`; the one path that does not enforce this is `set_paused_as_with_reason` ([Known deviations](#known-deviations-between-the-documented-model-and-the-code)).

This separation lets a dedicated emergency key halt activity quickly without granting it authority to reverse an admin decision. A contract-wide pause stops payment entrypoints; a merchant freeze blocks new subscriptions while existing subscriber payments continue. Freezing is therefore not a substitute for the contract-wide pause when existing payments must also stop.

---

## Storage security

- Persistent storage holds long-lived subscription, merchant, metadata, referral and history data.
- Temporary storage holds short-lived proposals and daily-limit counters.
- Instance storage holds protocol-wide configuration and pause flags.

Temporary data can disappear if its TTL expires, so it must only hold values that are safe to recompute or re-propose, and read paths that depend on it must tolerate missing entries. Persistent subscription entries have their TTL refreshed during active lifecycle changes so they are less likely to be evicted. If TTL is not refreshed when expected, users may lose history or proposal state; the contract prefers safe defaults and does not treat temporary data as authoritative when a fallback exists.

## Upgrade risks

The contract includes an upgrade wrapper (`propose_upgrade`, `commit_upgrade`, `cancel_pending_upgrade`), so upgrade governance matters.

- A malicious or compromised upgrade authority could replace contract behavior.
- An upgrade can accidentally change storage layout or event semantics.
- Off-chain integrations may break if a new version changes function behavior without a migration plan.

Mitigations: keep migrations explicit and versioned, preserve storage compatibility when adding fields, update docs and tests whenever the public ABI changes, and review upgrade authority handling before Mainnet.

## Known limitations (intentional design)

Document these so reviewers do **not** file them as unexpected vulnerabilities without context.

| Behavior | Why it exists | Residual risk |
| --- | --- | --- |
| `charge()` / `batch_charge()` are permissionless | Keepers (or anyone) must trigger billing without holding user keys. | Spam transactions and gas griefing; mitigated by interval checks and fail-closed transfers. |
| Broad admin powers (pause, freeze, fee, upgrade-related operations) | The early protocol needs emergency control. | Key compromise impact is high; require a hardware wallet or multisig for Mainnet. |
| First-come initialization | There is no admin before `initialize` / `set_initial_admin`. | A deployer must initialize promptly and confirm `get_admin()`. |
| External keeper liveness | Soroban has no native cron. | Missed cycles can elapse the grace window; the user re-subscribes. |
| No on-chain dispute layer | Product scope. | Failed or delayed charges are handled operationally. |
| Temporary storage for daily limits and proposals | TTL auto-reset and short-lived commits. | Entries can disappear; code must tolerate absence. |
| Upgrade wrapper present | Allows bugfix evolution. | Upgrade authority must be governed carefully. |

Single-token-per-deployment is no longer a limitation: each subscription carries its own token (see [MULTI-TOKEN.md](../MULTI-TOKEN.md)).

For merchant finance teams assembling billing records for accounting or regulatory review, see [COMPLIANCE.md](../COMPLIANCE.md) (audit trail generation, on-chain vs ephemeral data, retention, and explicit non-goals such as KYC and tax calculation).

---

## Audit preparation

Use this section to prepare the protocol team for a formal Soroban smart-contract security audit: assemble artifacts, document invariants, scope the engagement, and brief auditors on intentional design choices that can look like bugs.

### Preparation checklist

Complete these items **before** kickoff with an external auditor.

**Documents to assemble**

- [ ] This document (invariants, scope, known limitations, authorization matrix)
- [ ] [ARCHITECTURE.md](../ARCHITECTURE.md) and storage/TTL notes
- [ ] [API.md](../API.md) public ABI reference
- [ ] Latest testnet deployment addresses and WASM hashes
- [ ] `cargo test` passing report for the audit-tagged commit
- [ ] Diff since last reviewed commit (if any prior review)

**Code freeze and tagging**

- [ ] Tag the audit candidate: `git tag audit-vX.Y.Z <commit>`
- [ ] Freeze non-critical merges to the tagged branch
- [ ] Publish SHA256 of the release WASM artifact

**Access for auditors**

- [ ] Read access to the GitHub repo (or a mirror) at the tagged commit
- [ ] Build instructions: Rust toolchain, `wasm32v1-none`, `cd contract && cargo test`
- [ ] Point of contact for private questions (see the [security policy](../../SECURITY.md))

### Contract invariants

Auditors should treat the following as **required properties** of a correct deployment. Statements use RFC-style language.

**Funds and allowances**

1. The contract **MUST NOT** transfer more tokens from a user than that user's current Stellar Asset Contract (SAC) allowance to the FlowPay contract.
2. A successful `charge()` / `pay_per_use()` **MUST** move funds only via the token contract's authorized transfer path (`transfer_from` or equivalent).
3. The protocol fee portion **MUST NOT** exceed `amount * bps / 10_000` for the configured `bps`, and `bps` **MUST** be in `[0, 10000]`.

**Subscription lifecycle**

4. `initialize()` **MUST** succeed at most once per deployed instance (`AlreadyInitialized` thereafter), and `set_initial_admin()` **MUST** succeed only while no admin is stored (`AdminAlreadySet` thereafter).
5. Subscription amount and interval **MUST NOT** change without the subscriber's or the admin's authorization through the documented entry points.
6. A charge **MUST NOT** succeed unless the subscription exists, is active, is not user-paused, and the billing interval has elapsed.
7. A charge **MUST NOT** succeed after `last_charged + interval + grace_period` (`GracePeriodElapsed`).
8. User-authenticated entry points (`subscribe`, `cancel`, `pause`, `resume`, `set_daily_limit`, and so on) **MUST** require the subject user's signature.

**Limits and batching**

9. Daily spent for `pay_per_use` **MUST NOT** exceed the user-configured daily limit while that limit is present in temporary storage.
10. `batch_charge` input size **MUST NOT** exceed the configured or hard maximum (`BatchTooLarge`).
11. Global volume accounting **MUST NOT** allow a charge that would exceed the configured global volume cap (`GlobalVolumeExceeded`).

**Admin and pause**

12. Admin-only functions **MUST** require authorization from the stored admin address (or complete the documented two-step transfer or proposal flow). The matrix above is the reference for which function needs which signer.
13. While the contract pause flag is set, charge and subscribe paths **MUST** fail closed (`ContractPaused` / `ContractPausedError`).
14. Two-step commits (admin transfer, fee, grace) **MUST NOT** succeed without a pending, non-expired proposal (`NoPendingProposal`).
15. The emergency operator **MUST NOT** be able to unpause the contract or unfreeze a merchant. (Currently violated by `set_paused_as_with_reason`; see [Known deviations](#known-deviations-between-the-documented-model-and-the-code).)

**Merchants and validation**

16. When whitelist mode is enabled, subscribe **MUST NOT** succeed for a non-whitelisted merchant.
17. Subscribe **MUST NOT** succeed for a frozen merchant.
18. Self-referral **MUST NOT** be accepted (`referrer != user`).
19. Invalid fee collectors (for example the contract's own address) **MUST** be rejected.

### Threat summary for briefing

Ratings are qualitative (Likelihood x Impact: L/M/H).

| Threat | Category | L | I | Primary mitigations |
| --- | --- | --- | --- | --- |
| Token allowance draining via repeated charges | Access / funds | M | H | Per-call max amount; min interval; grace window; SAC allowance ceiling |
| Unauthenticated admin actions | Access control | L | H | `require_auth` / admin checks on privileged entrypoints; two-step admin transfer |
| Short-interval spam / resource exhaustion | DoS | M | M | Min interval floor; batch size caps |
| Excessive permissionless `charge()` calls | Abuse | H | L | Interval + grace checks; fail closed; no auth does not bypass amount rules |
| Keeper downtime / delayed billing | Liveness | M | M | Off-chain HA keepers; monitoring; user re-subscribe after grace |
| Admin key compromise | Access control | L | H | Hardware wallet / multisig before mainnet; pause circuit breaker |
| First-come initialization | Access control | L | H | Initialize at deploy time; verify `get_admin()` |
| Storage TTL expiry / stale temporary proposals | Integrity | M | M | Persistent TTL refresh on lifecycle; temp data treated as non-authoritative |
| Malicious or buggy upgrade | Upgrade | L | H | Explicit migrate; governance of upgrade authority; WASM hash verification |

Deep-dive categories: (1) access control (admin, merchant freeze/whitelist, user auth boundaries, operator scope); (2) arithmetic and accounting (fees, daily limits, global volume, revenue balances); (3) reentrancy and external calls (token interactions, fail-closed panics); (4) liveness and operations (keeper permissionless charge, pause behavior).

### Audit scope

**In scope**

| Component | Path / artifact | Notes |
| --- | --- | --- |
| FlowPay Soroban contract | `contract/src/**` | All public entry points and modules |
| Error taxonomy | `contract/src/errors.rs` | Panic codes and fail-closed behavior |
| Build and tests | `contract/Cargo.toml`, `contract/src/test/` | Unit and integration tests in the repo |
| Deployed WASM at audit tag | Release build `flowpay.wasm` | Hash must match the tag |

**Out of scope (unless explicitly added)**

| Component | Reason |
| --- | --- |
| Frontend (`frontend/`) | UX and wallet integration; not on-chain fund custody logic |
| Scripts (`scripts/`) | Operational helpers; not consensus-critical |
| Keeper bots / off-chain schedulers | Liveness dependency; document assumptions but not full code audit unless contracted |
| Third-party SAC / Stellar core | Platform trust assumptions |
| Documentation typos | Non-security unless they contradict invariants |

**Assumptions auditors may rely on:** Stellar/Soroban consensus and the SAC implementation behave correctly; users understand allowance risks when approving the contract; admin keys are held by trusted operators until governance hardens.

### Suggested kickoff brief

Provide auditors with a short written brief containing:

1. Tag / commit SHA and WASM hash.
2. A link to this document.
3. The top three concerns you want emphasized (for example fee math, pause paths, `batch_charge`, operator scope).
4. Timeline and severity triage SLA.
5. Disclosure preference (GitHub Security Advisories or email).

### After the audit

- [ ] Triage findings by severity; assign owners
- [ ] Patch in private forks if needed; re-run full `cargo test`
- [ ] Re-audit or delta-review critical fixes
- [ ] Publish the report (or summary) before mainnet
- [ ] Update the [current status](#current-status) from "not audited" when complete

For mainnet go-live gates after the audit, see [MAINNET-DEPLOYMENT.md](../MAINNET-DEPLOYMENT.md) and [DEPLOYMENT.md](../DEPLOYMENT.md).

---

## Operational security

### Secrets and testnet keys

**All testnet secret keys previously committed to this repository are considered burned and must not be used.** `scripts/data/testnet-accounts.json` was once tracked in git and contained Stellar secret keys for testnet accounts. They had no mainnet value, but they remain in git history for anyone who cloned the repository earlier and should be treated as compromised. `testnet-setup.ts` now generates fresh random keypairs locally.

Current measures:

1. **Local generation:** all testnet keypairs are generated locally by `testnet-setup.ts`.
2. **Gitignored:** `testnet-accounts.json` and all `*.local.json` files are excluded from git.
3. **Secret scanning:** the pre-commit hook `.husky/pre-commit-secret-scan` runs `gitleaks` (configuration in `.gitleaks.toml`). If `gitleaks` is not installed the hook warns but allows the commit, so run `gitleaks detect` manually before pushing.
4. **Example files:** `testnet-accounts.example.json` provides structure without secrets.

Install and run gitleaks:

```bash
# macOS
brew install gitleaks
# Linux
wget https://github.com/gitleaks/gitleaks/releases/download/v8.18.0/gitleaks_8.18.0_linux_x64.tar.gz
tar -xzf gitleaks_8.18.0_linux_x64.tar.gz && sudo mv gitleaks /usr/local/bin/
# Windows
choco install gitleaks

gitleaks detect --config .gitleaks.toml --verbose                  # whole repository
gitleaks protect --staged --config .gitleaks.toml --verbose        # staged changes
gitleaks detect --log-opts="--all" --config .gitleaks.toml         # all commits
```

`npm install` installs husky and sets up the git hooks.

### Practices

**Contributors**

- Run `gitleaks detect` before pushing.
- Use `.example` or `.template` files for configuration templates; store secrets in environment variables or secure credential stores; use `.gitignore` for any file containing sensitive data.
- Do not commit secret keys, passwords or API tokens; do not use production credentials in test or development code; do not share secret keys through email, chat or screenshots; do not reuse testnet keys for mainnet.

**Maintainers**

- Audit `.gitignore` for complete coverage and review PRs for accidentally committed secrets.
- Rotate any secret that is exposed, and keep scanning tools updated.

**Local checks before pushing:** secret scanning with `gitleaks detect`; confirm `testnet-accounts.json` is not among committed files; dependency audits (`npm audit` in `frontend/` and `scripts/`, `cargo audit` in `contract/` and `vesting/`).

### Mainnet deployment

Never use testnet keys, development seeds or any credentials from this repository for mainnet. Always:

1. Generate fresh keypairs for mainnet.
2. Use hardware wallets or secure key management systems for mainnet admin keys.
3. Store mainnet secrets in encrypted vaults (for example 1Password or AWS Secrets Manager).
4. Enable multi-signature for critical mainnet operations.
5. Regularly rotate credentials and audit access logs.
6. Initialize the contract in the same step as deployment and confirm `get_admin()` returns the intended multisig (see [Initialization trust model](#initialization-trust-model)).

### Incident response for exposed secrets

If a secret is accidentally committed:

1. **Immediately** rotate the exposed credentials.
2. Remove the secret from git history with `git filter-repo` or similar.
3. Update `.gitignore` to prevent recurrence.
4. Notify affected users if necessary.
5. Document the incident and remediation steps.

For operational incident handling of the deployed protocol, see the [incident response runbook](../operations/INCIDENT-RESPONSE-RUNBOOK.md).

---

## Corrections made when this document was consolidated

This document replaces `docs/SECURITY.md`, `docs/security/THREAT-MATRIX.md` and `docs/security/AUDIT-PREPARATION.md`. The following statements in those files did not match the code and were corrected or dropped:

| Earlier statement | Source | Actual behavior |
| --- | --- | --- |
| `set_initial_admin` was "corrected to admin-gated" | `docs/SECURITY.md` revision note | Authorized only by the signature of the address being installed; no existing admin is involved. |
| `initialize()`, `set_initial_admin()` required signer "admin" | `docs/SECURITY.md` matrix | The `admin` argument itself (the new admin), see [Initialization trust model](#initialization-trust-model). |
| `freeze_merchant()`, `unfreeze_merchant()`, `pause_contract_with_reason()`, `unpause_contract()` require "admin or configured operator" | `docs/SECURITY.md` matrix (a second row contradicted the first) | Admin only. The operator uses the `_as` entry points. |
| "All 22 `require_auth` call sites accounted for" | `docs/SECURITY.md` | 32 direct sites outside tests, plus the `admin::require_admin` / `require_operator_or_admin` helpers. |
| Merchant role can "initiate `batch_charge` operations" and "view subscriber lists" | `THREAT-MATRIX.md` role diagram | `batch_charge` is permissionless; merchants hold no charging authority. |
| Admin checks compare `env.invoker()` to the stored admin; failed auth attempts are emitted as events | `THREAT-MATRIX.md` | The contract uses `admin.require_auth()`; there is no `env.invoker()` in Soroban and failed authorization aborts the transaction without an event. |
| `admin_emergency_freeze()` and `admin_update_*` functions | `THREAT-MATRIX.md` | These functions do not exist; the admin entry points are listed in the matrix. |
| Minimum billing interval 86,400 s; `MAX_AMOUNT` 1,000,000,000,000 as `u128`; `TooEarlyToCharge`; `batch_charge(page_offset, page_size)` capped at 100 | `THREAT-MATRIX.md` code excerpts | Default minimum interval 3,600 s (`set_min_interval`); `MAX_AMOUNT` is 100,000,000,000 as `i128`; the error is `IntervalNotElapsed`; `batch_charge(users)` is capped by `get_max_batch_size` (default 50, ceiling 200). |
| "Single-token-per-deployment default" limitation | `AUDIT-PREPARATION.md` | Subscriptions carry their own token; see [MULTI-TOKEN.md](../MULTI-TOKEN.md). |
| Operator "cannot unpause", including via the `_as` entry points | `THREAT-MATRIX.md`, `docs/SECURITY.md` | True for `set_contract_paused_as`, `unfreeze_merchant_as`, `unpause_contract` and `unfreeze_merchant`; not true for `set_paused_as_with_reason`. |
