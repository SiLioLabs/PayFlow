# PayFlow Contract Limits

> **Auto-generated table** -- do not edit by hand.
> Run `node scripts/emit-caps-table.mjs --check` to verify this file is in sync
> with `contract/src/` and `scripts/lib/contract-limits.ts`.

This table is the operator-facing reference for every hard cap enforced by the
deployed contract.  The authoritative values live in:

- **Contract (Rust):** `contract/src/batch.rs`, `contract/src/lib.rs`,
  `contract/src/migration.rs`, `contract/src/spending_limit.rs`,
  `contract/src/upgrade.rs`
- **Scripts (TypeScript):** `scripts/lib/contract-limits.ts`

## Batch sizes

| Constant | Value | Description |
|---|---|---|
| `MAX_BATCH_SIZE` | 50 | Default maximum users per `batch_charge` call |
| `MAX_BATCH_SIZE_CEILING` | 200 | Hard ceiling on `set_max_batch_size` |
| `MAX_BATCH_PAUSE` | 25 | Maximum subscriptions per batch pause call |
| `MAX_WHITELIST_BATCH` | 50 | Maximum addresses per whitelist batch operation |
| `MAX_SUBSCRIPTIONS_BATCH` | 50 | Maximum addresses per `get_subscriptions` batch read |
| `MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER` | 50 | Maximum additional subscriptions per subscriber |

## Schema version

| Constant | Value | Description |
|---|---|---|
| `CURRENT_SCHEMA_VERSION` | 2 | Current on-chain storage schema version |

## Ledger-time constants

| Constant | Value | Description |
|---|---|---|
| `LEDGERS_PER_DAY` | 17280 | Approximate ledgers per day (~5 s/ledger) |
| `UPGRADE_TTL_LEDGERS` | 17280 | TTL for pending WASM upgrade proposals |
| `SUBSCRIPTION_TTL_LEDGERS` | 6307200 | Subscription entry TTL (~1 year) |

## Amount limits (token base units)

| Constant | Value | Description |
|---|---|---|
| `MAX_AMOUNT` | 100000000000 | Maximum single pay-per-use amount |
| `MAX_SUBSCRIPTION_AMOUNT` | 100000000000000 | Maximum subscription charge amount |
| `DEFAULT_MIN_AMOUNT` | 1 | Default contract-wide minimum recurring and pay-per-use amount |
| `GLOBAL_MAX_VOLUME_PER_HOUR` | 50000000000000 | Global max volume per hour (all merchants) |

`set_min_amount` can raise the minimum at runtime up to `MAX_AMOUNT`. It is
measured in each token's base units and applies uniformly across supported
tokens; the contract does not convert decimals or support per-token floors.
Existing subscription amounts remain chargeable after the floor is raised.

## Token decimals

| Constant | Value | Description |
|---|---|---|
| `XLM_DECIMALS` | 7 | XLM decimal places (1 XLM = 10^7 stroops) |
| `STROOPS_PER_XLM` | 10000000 | Stroops per XLM |

> ⚠️ **Multi-token note:** `XLM_DECIMALS` and `STROOPS_PER_XLM` apply only to
> XLM and XLM-derived SAC tokens. Non-XLM SEP-41 tokens may use different decimal
> counts — always query the token's `decimals()` entry-point rather than
> hard-coding these values for arbitrary tokens.

## Other constants

| Constant | Value | Description |
|---|---|---|
| `HOUR_IN_SECONDS` | 3600 | Seconds per hour |
# Batch and Pagination Caps

One operator reference for every batch-size and page-size limit the FlowPay
contract enforces. Values are read from the constants in
[`contract/src/caps.rs`](../contract/src/caps.rs); if a number here disagrees
with that file, the file is right and this page is a bug.

**Related docs:**
[`API.md`](API.md) (per-endpoint signatures and errors) |
[`ERROR-CODES.md`](ERROR-CODES.md) (`BatchTooLarge` = 20, `InvalidBatchSize` = 29, `GlobalVolumeExceeded` = 28, `InvalidVolumeCap` = 33) |
[`DEPLOYMENT.md`](DEPLOYMENT.md) (post-deploy gates) |
[`MAINNET-DEPLOYMENT.md`](MAINNET-DEPLOYMENT.md#2-volume-cap) (volume cap operational checklist) |
[`DAILY-LIMITS.md`](DAILY-LIMITS.md) (per-user `pay_per_use` daily cap - a different topic) |
[`CHARGE-RESULTS.md`](CHARGE-RESULTS.md) (what a capped batch returns)

---

## Table of Contents

- [The constants](#the-constants)
- [Configurable limits](#configurable-limits)
- [Batch operations](#batch-operations)
- [Pagination](#pagination)
- [Uncapped read paths](#uncapped-read-paths)
- [Enforcement: panic vs silent clamp](#enforcement-panic-vs-silent-clamp)
- [Why the ceilings exist](#why-the-ceilings-exist)
- [Off-chain mirrors](#off-chain-mirrors)
- [Verifying this page](#verifying-this-page)
- [Global hourly volume cap](#global-hourly-volume-cap)
- [Related](#related)

---

## The constants

These are the only numbers in the contract that bound a batch or a page. Every
capped entrypoint below reads one of them, so this is the complete set.

| Constant                          | Value | Bounds                                        | Configurable at runtime |
| --------------------------------- | ----: | --------------------------------------------- | ---------------------- |
| `DEFAULT_BATCH_SIZE`              | 50    | `batch_charge`, `batch_extend_subscription_ttl` | Yes, via `set_max_batch_size` |
| `MAX_BATCH_SIZE_CEILING`          | 200   | Hard ceiling on the above, and on the whitelist batch | No - it is the ceiling |
| `MAX_BATCH_PAUSE_SUBSCRIPTIONS`   | 25    | `batch_cancel`, `batch_pause_subscriptions`   | No                     |
| `MAX_WHITELIST_BATCH_SIZE`        | 50    | `whitelist_batch_add` / `_remove`, `get_merchant_statuses` | Yes, via `set_max_whitelist_batch_size` |
| `MAX_MERCHANT_SUB_COUNT_BATCH`    | 50    | `get_merchant_sub_counts`                    | No                     |
| `MAX_PRUNE_REVENUE_DAYS`          | 90    | `prune_merchant_revenue_days`                | No                     |
| `SUBSCRIBER_PAGE_SIZE`            | 50    | `get_subscriber_page`, `get_active_subscriber_page`, `get_next_charge_batch` | No |
| `MERCHANT_PAGE_SIZE`              | 50    | `get_merchant_page`                           | No                     |
| `REVENUE_DAY_PAGE_SIZE`           | 30    | `get_merchant_revenue_day_page`              | No                     |
| `TOP_MERCHANTS_PAGE_SIZE`         | 20    | `get_top_merchants_by_subs`                  | No                     |
| `WHITELIST_PAGE_SIZE`             | 50    | `get_whitelist_page`                         | No                     |
| `MAX_SUBSCRIPTIONS_BATCH`         | 50    | `get_subscriptions`                           | No                     |
| `MAX_PAUSE_REASON_BYTES`          | 128   | `pause_contract_with_reason` / `set_paused_as_with_reason` reason cap | No                     |
| `MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER` | 50 | `subscribe_additional` per-user allocation cap | No |

Two consequences worth internalising:

- **`DEFAULT_BATCH_SIZE` and `MAX_WHITELIST_BATCH_SIZE` are separate knobs.**
  They happen to both be 50. Raising one does nothing for the other.
- **`MAX_BATCH_SIZE_CEILING` is shared.** A configured batch limit can never
  exceed 200, for either knob. This is deliberate: it means a compromised admin
  key still cannot force an unbounded transaction.

## Configurable limits

Two of the constants above are defaults, not fixed values. An admin can change
the *effective* limit, but only within the ceiling.

| Knob                          | Storage key              | Getter                       | Setter                            | Default | Range        | Rejects `0`? |
| ----------------------------- | ------------------------ | ---------------------------- | --------------------------------- | ------- | ------------ | ------------ |
| Charge / extend batch size    | `DataKey::MaxBatchSize`  | `get_max_batch_size`         | `set_max_batch_size`              | 50      | 1 - 200      | Yes          |
| Whitelist batch size          | `DataKey::MaxWhitelistBatchSize` | `get_max_whitelist_batch_size` | `set_max_whitelist_batch_size` | 50      | 1 - 200      | Yes          |

Both setters are admin-only and panic with `InvalidBatchSize` (error 29) when
the value is zero or above 200.

## Batch operations

Every row here panics `BatchTooLarge` (error 20) when the input is over the cap.
"Same knob" means the limit is read from `get_max_batch_size`, so changing it
changes all the rows that share it.

| Entrypoint                     | Admin? | Effective cap                                   | Reads cap from                       |
| ------------------------------ | ------ | ----------------------------------------------- | ------------------------------------ |
| `batch_charge`                 | No     | `get_max_batch_size()` (default 50, max 200)    | `DataKey::MaxBatchSize`              |
| `batch_extend_subscription_ttl`| No     | `get_max_batch_size()` (default 50, max 200)    | `DataKey::MaxBatchSize`              |
| `batch_cancel`                 | Yes    | 25, fixed                                        | `MAX_BATCH_PAUSE_SUBSCRIPTIONS`      |
| `batch_pause_subscriptions`    | Yes    | 25, fixed                                        | `MAX_BATCH_PAUSE_SUBSCRIPTIONS`      |
| `get_batch_charge_estimate`    | No     | `get_max_batch_size()` (default 50, max 200)    | `DataKey::MaxBatchSize`              |
| `whitelist_batch_add`          | Yes    | `get_max_whitelist_batch_size()` (default 50, max 200) | `DataKey::MaxWhitelistBatchSize` |
| `whitelist_batch_remove`       | Yes    | `get_max_whitelist_batch_size()` (default 50, max 200) | `DataKey::MaxWhitelistBatchSize` |
| `get_merchant_statuses`        | No     | `get_max_whitelist_batch_size()` (default 50, max 200) | `DataKey::MaxWhitelistBatchSize` |
| `get_merchant_sub_counts`      | No     | 50, fixed                                        | `MAX_MERCHANT_SUB_COUNT_BATCH`       |
| `prune_merchant_revenue_days`  | Yes    | 90, fixed                                        | `MAX_PRUNE_REVENUE_DAYS`             |
| `get_subscriptions`            | No     | 50, fixed                                        | `MAX_SUBSCRIPTIONS_BATCH`            |

Two rows surprise people:

- **`get_batch_charge_estimate` shares the same cap as `batch_charge`.** Both
  the 200 ceiling and the configured `get_max_batch_size()` are applied, so the
  estimate never succeeds for a batch the live call would reject.
- **Cancel and pause share the 25 cap, and both are admin-only.** Neither is
  configurable, and there is no `set_max_pause_batch_size`. `batch_charge` and
  `batch_extend_subscription_ttl` need no admin authorization, so a keeper can
  call them with the subscriber key alone; the pause/cancel pair is the
  opposite trade.

## Pagination

Read entrypoints. Every one of these takes an explicit `limit` (or `days`); none
of them has a default, so a caller must always pass one.

| Entrypoint                      | Argument  | Cap   | Over the cap            | Returns            |
| ------------------------------- | --------- | ----- | ----------------------- | ------------------ |
| `get_subscriber_page`           | `limit`   | 50    | Silently clamps to 50   | Up to 50 addresses |
| `get_active_subscriber_page`    | `limit`   | 50    | Silently clamps to 50   | Up to 50 addresses |
| `get_merchant_page`             | `limit`   | 50    | Silently clamps to 50   | Up to 50 merchants |
| `get_next_charge_batch`         | `limit`   | 50    | Panics `BatchTooLarge`  | Up to 50 addresses |
| `get_top_merchants_by_subs`     | `limit`   | 20    | Panics `BatchTooLarge`  | Up to 20 rows      |
| `get_merchant_revenue_day_page` | `limit`   | 30    | Panics `BatchTooLarge`  | Up to 30 `(day, amount)` pairs |
| `get_merchant_revenue_history`  | `days`    | none  | -                      | Whole history      |
| `get_whitelist_page`            | `limit`   | 50    | Silently clamps to 50   | Up to 50 merchants |

Notes:

- `limit = 0` returns empty for every one of these; it is never an error.
- `get_top_merchants_by_subs` returns an empty list for `limit = 0` *before*
  touching the index, so it is cheap.
- `get_top_merchants_by_subs` iterates the whole merchant index regardless of
  `limit`. The cap bounds the output, not the work.
- `get_merchant_revenue_day_page` walks `offset` forward from the start of the
  merchant's day history, so deep pages are progressively more expensive.
- `get_whitelist_page` clamps `limit` to 50 (`WHITELIST_PAGE_SIZE`) like the
  other `*_page` readers, and its offset arithmetic is saturating so no
  `(offset, limit)` pair can trap.
- `get_merchant_page` scans at most 50 merchant-index slots per call. Its
  offset is a slot index, and missing slots are skipped.

There is one more read cap that is not a page cap and is not in `caps.rs`:

| Entrypoint                 | Argument | Cap  | Over the cap          | Notes                                   |
| -------------------------- | -------- | ---- | --------------------- | --------------------------------------- |
| `get_charge_history_page`  | `limit`  | 12   | Silently clamps to 12 | `MAX_HISTORY` in `subscription_history.rs`. This is a retention length, not a batch size: history is trimmed to 12 entries, so there is never more to return. |

## Uncapped read paths

Worth calling out because an operator scanning this page for "is anything
uncapped?" should find the answer here rather than by reading the code:

| Entrypoint                    | Uncapped because                          | Practical risk                                        |
| ----------------------------- | ----------------------------------------- | ----------------------------------------------------- |
| `get_merchant_revenue_history`| `days` is never validated                  | Reads the whole stored history; bounded by retention, not by the argument |

It is not an unbounded *write*, and it does not let a caller exceed the
network's per-transaction limits, so it is not an availability hazard in the
way a missing batch cap would be. It is listed so the gap is documented rather
than discovered.

## Enforcement: panic vs silent clamp

The distinction matters when writing a client. Three of the entrypoints clamp
silently, meaning a request for 500 addresses *succeeds* and returns 50:

| Behaviour        | Entrypoints                                                      |
| ---------------- | ---------------------------------------------------------------- |
| **Panic** `BatchTooLarge` (20) | `batch_charge`, `batch_extend_subscription_ttl`, `batch_cancel`, `batch_pause_subscriptions`, `get_batch_charge_estimate`, `whitelist_batch_add`, `whitelist_batch_remove`, `get_merchant_statuses`, `get_merchant_sub_counts`, `get_next_charge_batch`, `get_top_merchants_by_subs`, `get_merchant_revenue_day_page`, `get_subscriptions` |
| **Silently clamps** | `get_subscriber_page`, `get_active_subscriber_page`, `get_charge_history_page`, `get_whitelist_page` |
| **No limit**     | `get_merchant_revenue_history`                                     |

Practical rule: a clamping call never errors, so a client that walks a large
result set by incrementing `offset` can loop forever if it assumes it got
everything it asked for. Check the returned length against your requested
`limit` and stop when it is short.

## Why the ceilings exist

- **`MAX_BATCH_SIZE_CEILING` (200)** bounds transaction size. Every address in
  a batch becomes a `transfer_from` plus storage writes; an unbounded batch is
  a way to make the contract unspendable to call. Capping configuration, not
  just the default, means a compromised admin key still cannot remove the bound.
- **`MAX_BATCH_PAUSE_SUBSCRIPTIONS` (25)** is much lower than the charge cap on
  purpose. Pause and cancel are rarer and higher-consequence than charging, and
  a pause batch that exceeds 25 is almost always a script bug rather than a
  real workload.
- **`SUBSCRIBER_PAGE_SIZE` (50)** matches the default charge batch, so a keeper
  can read a page and charge it in one transaction without re-chunking.
- **`REVENUE_DAY_PAGE_SIZE` (30)** and **`TOP_MERCHANTS_PAGE_SIZE` (20)** are
  dashboard-shaped, not workload-shaped. A month of days is 30 rows; a leaderboard
  of 20 is what fits on a screen.

## Off-chain mirrors

These are the places that will submit over a cap if the constants move. They are
**not** read from the chain automatically, so a constant change can leave them
stale.

| Consumer                          | Mirrors                                   | Source of the number          |
| --------------------------------- | ----------------------------------------- | ----------------------------- |
| `scripts/keeper.ts`               | 50 default, 200 ceiling                   | `BATCH_SIZE` env, then clamps down to the live `get_max_batch_size()` |
| `scripts/batch-optimizer.ts`      | 50 default, page size clamped to 50       | `MAX_BATCH_SIZE` / `PAGE_SIZE` env |
| `scripts/top-merchants.ts`        | 20                                        | `MAX_BATCH_SIZE = 20` (the top-merchants cap, despite the name colliding with the charge default) |
| `scripts/config.ts`               | 200 upper bound on `BATCH_SIZE`           | zod schema, `.max(200)`       |
| `scripts/subscriber-health-dashboard.ts` | page size clamped to 50, ledger batch clamped to 200 | `PAGE_SIZE` / `LEDGER_ENTRY_BATCH` |
| `frontend` `BatchPausePanel`      | chunks at 25                              | `MAX_PAUSE_BATCH = 25`        |
| `frontend` `BatchWhitelistPanel`  | chunks at 50                              | `MAX_WHITELIST_BATCH = 50`    |

The frontend panels hardcode their chunk sizes rather than reading the chain, so
if an admin *lowers* the whitelist cap below 50 the UI will keep submitting
50-address chunks and get `BatchTooLarge` back. The keeper does not have this
problem: it simulates `get_max_batch_size()` at startup and narrows to whatever
the chain currently reports.

## Verifying this page

```bash
# The constants this page is built from
sed -n '/pub const/p' contract/src/caps.rs

# Every place they are enforced
rg -n "caps::|MAX_BATCH_SIZE_CEILING|MAX_BATCH_PAUSE_SUBSCRIPTIONS|MAX_WHITELIST_BATCH_SIZE|SUBSCRIBER_PAGE_SIZE|REVENUE_DAY_PAGE_SIZE|TOP_MERCHANTS_PAGE_SIZE|MAX_MERCHANT_SUB_COUNT_BATCH" contract/src

# Off-chain mirrors
rg -n "MAX_PAUSE_BATCH|MAX_WHITELIST_BATCH|MAX_BATCH_SIZE|PAGE_SIZE|BATCH_SIZE_CEILING" scripts frontend/src

# Drift check: fails if any number here disagrees with caps.rs
node scripts/emit-caps-table.mjs --check
```

`scripts/emit-caps-table.mjs` parses `caps.rs` and diffs the result against this
page, so a constant change without a doc change is a one-line command away from
being caught.

## Global Hourly Volume Cap

The global volume cap is a separate, protocol-wide throughput limit. Unlike the batch and page caps above, it is not in `caps.rs` — it lives in `contract/src/lib.rs` as a compile-time constant with an admin-configurable override.

### Constants and storage

| Name | Value | Location |
| ---- | ----: | -------- |
| `GLOBAL_MAX_VOLUME_PER_HOUR` | `50_000_000_000_000` (50 trillion stroops) | `contract/src/lib.rs` |
| `HOUR_IN_SECONDS` | `3600` | `contract/src/lib.rs` |
| `DataKey::GlobalVolumeCapOverride` | admin override (instance storage) | set by `set_global_volume_cap` |
| `DataKey::GlobalVolumeWindow` | rolling accumulator + window start (instance storage) | written on every charge |

### Effective cap rule

The **effective cap** is determined by `effective_global_volume_cap(env)` — a shared helper called by enforcement, the getter, and the config reader:

```
effective cap = GlobalVolumeCapOverride  (if set by admin)
              | GLOBAL_MAX_VOLUME_PER_HOUR  (compile-time fallback)
```

Setting `set_global_volume_cap(new_cap)` writes `GlobalVolumeCapOverride` to instance storage and immediately changes the cap that enforcement reads. Clearing the override (or deploying a fresh contract) restores the compile-time default. There is no separate "activation" step.

### Enforcement point

`check_and_update_global_volume(env, amount)` is called inside `charge_exec::execute_charge` on every successful charge — **after** the token transfer succeeds but within the same atomic Soroban invocation. It:

1. Reads the current `GlobalVolumeWindow` (resets the window if the rolling hour has elapsed).
2. Computes `new_volume = accumulated + amount`. Overflows surface as `ArithmeticOverflow` (not `GlobalVolumeExceeded`) so clients can tell the two apart.
3. Compares `new_volume` against `effective_global_volume_cap(env)` — the override when set, otherwise the compile-time constant.
4. Panics `GlobalVolumeExceeded` (error 28) if the cap is exceeded; otherwise writes `new_volume` back.

The same path runs for both single `charge()` and every successful hit in `batch_charge()`. `pay_per_use` and `pay_per_use_to` also call `check_and_update_global_volume`.

### Getters and their scope

| Function | Auth | Returns | Note |
| -------- | ---- | ------- | ---- |
| `get_global_volume_cap() -> i128` | none | Effective cap (override or compile-time constant) | Uses `effective_global_volume_cap` — same value enforcement uses |
| `get_global_volume_window() -> (i128, u64)` | none | `(accumulated_volume, window_start_timestamp)` | Returns `(0, 0)` when no window has been written yet |
| `get_contract_config() -> ContractConfig` | none | `.global_volume_cap` field reflects the effective cap | Reads `effective_global_volume_cap` — consistent with `get_global_volume_cap` |

All three agree on the effective cap because they all delegate to `effective_global_volume_cap`. An operator who sets an override will see it immediately in all three.

### Setting and reading the cap (CLI)

```bash
# Read effective cap
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_global_volume_cap

# Read current window accumulation
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_global_volume_window

# Set an override (admin only); panics InvalidVolumeCap (33) if new_cap <= 0
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <ADMIN_KEY> \
  --network testnet \
  -- set_global_volume_cap \
  --new_cap 25000000000000
```

### Note on this wave

`effective_global_volume_cap` was introduced to wire the override into charge enforcement. Earlier versions of this doc (and `docs/MULTI-TOKEN.md`) noted that the override was "stored but not enforced" — that was true before this change. The override now takes full effect in the charge path.

---

## Fee Rounding and Dust

All protocol fees, merchant fee overrides, keeper tips, and referral rewards are expressed in **basis points** (`1 bps = 0.01%`, denominator `10_000`) and computed with integer division in Rust.

### Rounding rule

- **Direction:** Integer division in Rust truncates toward zero. For all non-negative inputs (`amount >= 0`, `bps >= 0`), every fee calculation **floors** (`floor(amount * bps / 10_000)`).
- **Overflow:** Multiplication uses `checked_mul` and panics with `ArithmeticOverflow` (code `36`) rather than wrapping or string-panicking.
- **Zero / non-positive guard:** `calculate_fee_amount(env, amount, bps)` returns `0` immediately when `bps == 0` or `amount <= 0`.

### Formulae and remainder recipients

There are only two division-by-`10_000` sites in the contract:

| Calculation | Formula | Location | Remainder recipient |
| ----------- | ------- | -------- | ------------------- |
| Protocol fee (global or merchant override) | `fee = floor(amount * bps / 10_000)` | `contract/src/fee.rs` (`calculate_fee_amount`) | Merchant (`net = amount - fee`) |
| Keeper tip (when `keeper` is supplied) | `tip = floor(fee * keeper_tip_bps / 10_000)` | `contract/src/fee.rs` (`calculate_fee_amount`) | Fee collector / referral pool (`fee - tip`) |
| Referral reward (when eligible) | `reward = floor((fee - tip) * referral_reward_bps / 10_000)` | `contract/src/referral.rs` (`accrue_charge_reward`) | Fee collector (`fee - tip - reward`) |

### Dust behavior (`amount * bps < 10_000`)

- **Protocol fee dust:** When `amount * bps < 10_000`, `fee` truncates to `0`. No fee transfer leg is executed, `TotalProtocolFees` is unchanged, and the merchant receives the full gross `amount`. The allowance preflight still requires the full gross `amount`.
- **Merchant fee overrides:** `set_merchant_fee_bps` validates `bps` against `[MinFeeBps, MaxFeeBps]` (default `[0, 10_000]`). Overrides flow through the exact same `effective_fee_bps` → `calculate_fee_amount` path, so dust rounds to `0` and goes to the merchant identically to the global rate.
- **Keeper tip dust:** Tips are carved solely from `fee` (never from the merchant's `net`), capped at `MAX_KEEPER_TIP_BPS = 5_000` (50% of `fee`). When `fee == 0` or `fee * keeper_tip_bps < 10_000`, `tip` truncates to `0`, no tip transfer leg runs, and the protocol keeps the entire `fee`.
- **Referral reward dust:** Rewards are carved from `fee - tip` (capped at `MAX_REFERRAL_REWARD_BPS = 5_000`). When `(fee - tip) * referral_reward_bps < 10_000`, `reward` truncates to `0`, no reward is credited, and the fee collector keeps the remainder. Note that `ReferralRewardChargeCount` is incremented *before* computing `reward` whenever `fee - tip > 0`, so a dust charge that floors the reward to `0` still consumes one of the `max_charges` slots.

### Conservation invariants

Every charge and `pay_per_use` payment satisfies exact conservation with zero dust lost or created:

```text
fee + net == amount
to_collector + tip + reward == fee
to_collector + tip + reward + net == amount
```

- `net` is always computed by subtraction (`amount - fee`), never by multiplying by `(10_000 - bps) / 10_000`.
- `to_collector` is always computed by subtraction (`fee - tip - reward`).
- `TotalProtocolFees` is incremented by `to_collector + reward` (`= fee - tip`), matching the portion retained by the protocol (collector share plus accrued referral rewards).

### Boundary values

| `bps` | Result for positive `amount` |
| ----: | ---------------------------- |
| `0` | `fee = 0`, `net = amount` |
| `1` | `fee = 0` for `amount < 10_000`; `fee = 1` at `amount = 10_000` |
| `9_999` | `fee = amount - ceil(amount / 10_000)` (for `amount = 1`, `fee = 0`, `net = 1`) |
| `10_000` | `fee = amount`, `net = 0` |

---

## Related

- [`API.md`](API.md) - per-endpoint signature and error list
- [`ERROR-CODES.md`](ERROR-CODES.md) - `BatchTooLarge` (20), `InvalidBatchSize` (29)
- [`DAILY-LIMITS.md`](DAILY-LIMITS.md) - the per-user `pay_per_use` daily cap
- [`ARCHITECTURE.md`](ARCHITECTURE.md#storage-strategy) - storage tiers, and where the two batch-size keys live
- [`architecture/STORAGE-AND-TTL.md`](architecture/STORAGE-AND-TTL.md#3-complete-datakey-reference) - per-key TTL behaviour of the capped keys
- [`scripts/README.md`](../scripts/README.md) - keeper and off-chain tooling
