# Storage and TTL Management Architecture

This document is the **canonical, exhaustive** reference for FlowPay storage: every `DataKey` variant, the value it holds, which Soroban storage tier it uses, how TTL is managed, and which contract functions read or write it. [ARCHITECTURE.md](../ARCHITECTURE.md#storage-strategy) carries only a high-level summary and links here for the full per-key breakdown — when the two disagree, this document wins.

Stellar's Soroban platform archives unused state to limit ledger growth. Contributors who add keys or touch lifecycle code must choose the correct tier and TTL policy so data neither vanishes unexpectedly nor permanently bloats the ledger.

Source of truth: `DataKey` in [`contract/src/types.rs`](../../contract/src/types.rs). Cross-check public entry points in [API.md](../API.md).

Rent estimation: [`get_storage_footprint(user)`](../API.md#get_storage_footprint) enumerates every per-subscriber key below (subscription, referral, metadata, charge history, subscriber-index slot, pause expiry, fixed-term terms, plan binding, last charge, last skip, and the temporary daily-limit keys) with presence flags. `storage::PER_USER_STORAGE_KEY_COUNT` and `test_storage_footprint_covers_every_per_user_key` fail the suite when a new per-user key is added without extending the footprint.

Verification: `node scripts/check-storage-key-table.mjs` is a lightweight doc guard that fails if a `DataKey` variant is missing from §3, duplicated, or listed with no storage class. It does not run contract tests.

---

## 1. Soroban storage tiers

FlowPay uses all three Soroban tiers.

| Storage tier   | Lifecycle                     | When expired                                           | Use in FlowPay                                                         |
| :------------- | :---------------------------- | :----------------------------------------------------- | :--------------------------------------------------------------------- |
| **Instance**   | Tied to the contract instance | Contract becomes unusable until instance TTL is bumped | Protocol-wide config, admin, counters, pause flags                     |
| **Persistent** | Per-key                       | Archived (evicted); can be restored for a fee          | Long-lived per-user / per-merchant state that must not be lost forever |
| **Temporary**  | Per-key                       | **Permanently deleted**; not restorable                | Daily spending caps and short-lived two-step proposals                 |

### When to use each tier

- **Instance** — one shared value for the whole deployment (token default, admin, fee bps, global pause). All instance keys share one TTL budget; FlowPay bumps it via `bump_instance_ttl` / related helpers on mutating paths.
- **Persistent** — anything that must survive idle periods and remain recoverable after archival (subscriptions, revenue, whitelist flags, charge history). Prefer explicit `extend_ttl` on write or on critical reads.
- **Temporary** — values that are safe to forget: daily spend windows that reset naturally, and pending propose/commit payloads that expire if never committed. Never store irreplaceable audit data here.

---

## 2. TTL constants

| Constant / literal          | Value (ledgers) | Approx. time (5s ledgers) | Used for                                                                                             |
| :-------------------------- | --------------: | :------------------------ | :--------------------------------------------------------------------------------------------------- |
| `SUBSCRIPTION_TTL_LEDGERS`  |     `6_307_200` | ~1 year                   | Subscriptions, metadata, charge history, fee recipient, subscriber index slots; instance bump target |
| Merchant-stats literal      |     `1_555_200` | ~90 days                  | Merchant revenue, day buckets, revenue history, merchant sub counts                                  |
| `LEDGERS_PER_DAY` / `PENDING_PROPOSAL_TTL_LEDGERS` | `17_280` | ~24 hours | Daily limit keys; `PendingFee` / `PendingGracePeriod` / `PendingUpgrade` proposals |

Subscription persistent keys typically use threshold `SUBSCRIPTION_TTL_LEDGERS / 2` and extend-to `SUBSCRIPTION_TTL_LEDGERS` (see `storage::extend_subscription_ttl`). Some keys bump with full/full. Temporary keys extend with threshold = extend-to = `LEDGERS_PER_DAY` or `PENDING_PROPOSAL_TTL_LEDGERS` (`17_280`).

---

## 3. Complete DataKey reference

Every variant declared in the `DataKey` enum in `contract/src/types.rs` is listed below — this is the exhaustive per-key reference; [ARCHITECTURE.md](../ARCHITECTURE.md#storage-strategy) only summarizes it. “None” under TTL policy means no explicit `extend_ttl` call was found for that key — it relies on network defaults and risks archival if never bumped. When adding a variant, append it at the end of the enum and add **one row per variant** here with an explicit storage class. `node scripts/check-storage-key-table.mjs` verifies the table covers the enum.

| DataKey                            | Value type                                                        | Storage tier | TTL policy                                                                 | Written by                                                                                                                                                                                                                | Read by                                                                                                                              |
| :--------------------------------- | :---------------------------------------------------------------- | :----------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------- |
| `SubscriptionById(Address, u64)` | `Subscription` | persistent | Legacy policy for ID zero. Positive IDs refresh with their allocator on writes and maintenance. | Subscription creation, migration, lifecycle and payments | ID lookups and legacy primary reads |
| `NextSubscriptionId(Address)` | `u64` | persistent | Refreshed together with positive-ID records | `subscribe_additional` | Allocation and paging |
| `SettledRevenueByToken(Address, Address)` | `i128` | persistent | Refreshed on payment | Positive-ID settlement | `get_settled_token_revenue` |
| `LastInstanceBumpLedger` | `u32` | instance | Shared instance TTL | Instance TTL maintenance | `contract_health_check` |
| `MigratedToV4(Address)` | `bool` | persistent | Bumped to the subscription TTL on creation | `migrate` | Per-account v4 migration deduplication |
| `MigratedToV4Count` | `u64` | instance | Shared instance TTL | `migrate` | V4 migration progress and finalization |
| `MigratedToV5(Address)` | `bool` | persistent | Bumped to the subscription TTL on creation | `migrate` | Per-account v5 migration deduplication |
| `MigratedToV5Count` | `u64` | instance | Shared instance TTL | `migrate` | V5 migration progress and finalization |
| `MerchantGracePeriod(Address)` | `u64` | persistent | Merchant state TTL (`MERCHANT_STATE_TTL_LEDGERS`), refreshed on write | `set_merchant_grace_period` | Per-merchant grace period override, within the admin bounds; absent means the contract-wide grace period applies |
| `MinMerchantGracePeriod` | `u64` | instance | Shared instance TTL | `set_grace_period_bounds` | Lower bound for merchant grace period overrides |
| `MaxMerchantGracePeriod` | `u64` | instance | Shared instance TTL | `set_grace_period_bounds` | Upper bound for merchant grace period overrides |
| `MinAmount` | `i128` | instance | Shared instance TTL | `set_min_amount` | Minimum recurring and pay-per-use amount (0 disables the floor) |
| `PauseExpiryById(Address, u64)` | `u64` | persistent | Co-bumped with the by-id subscription entry; not refreshed on `pause_subscription*` writes | `pause_subscription`, `pause_subscription_until`; removed by resume and auto-resume | Pause expiry for subscriptions created with `subscribe_additional` |
| `MigratedAccount(Address)` | `bool` | persistent | Set at subscription TTL on creation | `migrate` | Per-account migration deduplication (paged migration) |
| `MigratedAccountCount` | `u64` | instance | Shared instance TTL (declared; no public storage path in current source) | No writer in current source — the paged counter is not used by any live entrypoint | Informational only; do not infer progress from it (use `MigratedToV4Count` / `migration_progress`) |
| `Subscription(Address)`            | `Subscription`                                                    | persistent   | `extend_ttl` ~½→1 year via `extend_subscription_ttl` / `bump_subscription` | `subscribe`, `subscribe_with_metadata`, `charge` / `batch_charge`, `cancel*`, `pause*`, `resume`, `batch_pause_subscriptions`, `set_subscription_amount`, `set_subscription_interval`, `transfer_subscription`, `migrate` | `get_subscription`, charge / PPU / cancel / pause / resume / next-charge helpers, `migrate`, and other flows that load the sub first |
| `Token`                            | `Address`                                                         | instance     | Shares instance TTL (`bump_instance_ttl`)                                  | `initialize`                                                                                                                                                                                                              | `get_token`, `contract_health_check`                                                                                 |
| `Admin`                            | `Address`                                                         | instance     | Shares instance TTL                                                        | `initialize` → `admin::initialize_admin`, `accept_admin`, `set_initial_admin`                                                                                                                                             | `get_admin`, `admin::require_admin` callers, `accept_admin`, `contract_health_check`                                                 |
| `GracePeriod`                      | `u64`                                                             | instance     | Instance bump on read/commit                                               | `commit_grace_period`                                                                                                                                                                                                     | `get_grace_period`, `charge`, `batch_charge`, `is_charge_due`, `get_protocol_stats`                                                  |
| `MerchantWhitelist(Address)`       | `bool` (presence = whitelisted)                                   | persistent   | `extend_ttl(1_555_200, 1_555_200)` on add                                  | `add_merchant`, `whitelist_batch_add`; removed by `remove_merchant` / `whitelist_batch_remove`                                                                                                                            | `is_merchant_whitelisted`, `subscribe*`, `pay_per_use_to`                                                                            |
| `WhitelistEnabled`                 | `bool`                                                            | instance     | Shares instance TTL                                                        | `set_whitelist_enabled`                                                                                                                                                                                                   | `is_whitelist_enabled`, `subscribe*`, `pay_per_use_to`, `get_protocol_stats`                                                         |
| `WhitelistIndex(u32)`              | `Address`                                                         | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write / swap-remove                  | `add_merchant`, `whitelist_batch_add`; last slot swap-removed by `remove_merchant` / `whitelist_batch_remove`                                                                                                             | `get_whitelist_page`, `remove_merchant` (slot lookup + legacy scan)                                                                  |
| `WhitelistIndexSize`               | `u32`                                                             | persistent   | `extend_ttl(1_555_200, 1_555_200)` on inc/dec                              | `add_merchant` / `whitelist_batch_add` (+1); `remove_merchant` / `whitelist_batch_remove` (−1)                                                                                                                           | `get_whitelist_size` (public), `get_whitelist_page`, `add_merchant`, `remove_merchant`                                               |
| `WhitelistIndexSlot(Address)`      | `u32`                                                             | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write / moved-slot rewrite           | `add_merchant`; moved entry rewritten by `remove_merchant`; removed by `remove_merchant`                                                                                                                                  | `remove_merchant` (O(1) slot lookup; legacy entries fall back to scan)                                                               |
| `MerchantFrozen(Address)`          | `bool` (presence = frozen)                                        | persistent   | `extend_ttl(1_555_200, 1_555_200)` on freeze                               | `freeze_merchant`; removed by `unfreeze_merchant`                                                                                                                                                                         | `is_merchant_frozen`, `subscribe*`                                                                                                   |
| `MerchantFreezeReason(Address)`    | `String` (max 128 bytes)                                          | persistent   | `extend_ttl(1_555_200, 1_555_200)` on freeze                               | `freeze_merchant` (when `Some(reason)`); removed by `unfreeze_merchant`                                                                                                                                                  | `get_merchant_freeze_reason` → `whitelist::get_freeze_reason`                                                                        |
| `FeeCollector`                     | `Address`                                                         | instance     | Shares instance TTL                                                        | `commit_fee`; removed by `clear_fee`                                                                                                                                                                                      | `get_fee`, `get_fee_collector`, `get_protocol_stats`, fee transfers in charge / PPU                                                  |
| `FeeBps`                           | `u32`                                                             | instance     | Shares instance TTL                                                        | `commit_fee`; removed by `clear_fee`                                                                                                                                                                                      | `get_fee`, `get_protocol_stats`, fee transfers                                                                                       |
| `MinFeeBps`                        | `u32`                                                             | instance     | Shares instance TTL                                                        | `set_fee_bounds`                                                                                                                                                                                                          | `get_fee_bounds` (default `0`); `commit_fee` (bounds re-check at commit)                                                             |
| `MaxFeeBps`                        | `u32`                                                             | instance     | Shares instance TTL                                                        | `set_fee_bounds`                                                                                                                                                                                                          | `get_fee_bounds` (default `10_000`); `commit_fee` (bounds re-check at commit)                                                        |
| `TotalProtocolFees`                | `i128`                                                           | instance     | Shares instance TTL                                                        | fee transfer in charge / batch_charge / pay_per_use* → `accumulate_protocol_fees`                                                                                                                                        | `get_total_protocol_fees` (public); same accumulate path                                                                             |
| `ActiveCount`                      | `u64`                                                             | instance     | Shares instance TTL                                                        | `subscribe*` (inc), `cancel*` (dec)                                                                                                                                                                                       | `get_active_count`, `get_protocol_stats`, `contract_health_check`                                                                    |
| `MerchantRevenue(Address)`         | `i128`                                                            | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write                                | charge / PPU → `increment_revenue*`; `reset_merchant_revenue`                                                                                                                                                             | `get_merchant_revenue`                                                                                                               |
| `MerchantRevenueDay(Address, u64)` | `i128`                                                            | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write / `bump_merchant_revenue_day`  | `increment_revenue_with_daily`; removed by `prune_merchant_revenue_days`                                                                                                                                                  | `get_merchant_revenue_day`, `bump_merchant_revenue_day`                                                                              |
| `MerchantRevenueDayIndex(Address)` | `Vec<u64>` (Unix day numbers; max 90 retained)                   | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write                                | `increment_revenue_with_daily` (new day); `prune_merchant_revenue_days` (compaction); `reset_merchant_revenue` (emptied)                                                                                                  | `get_merchant_revenue_day_page`, `prune_merchant_revenue_days`, `reset_merchant_revenue`                                             |
| `DailyLimit(Address)`              | `i128`                                                            | temporary    | `extend_ttl(LEDGERS_PER_DAY, LEDGERS_PER_DAY)` on set                      | `set_daily_limit`; removed by `remove_daily_limit`                                                                                                                                                                        | `get_daily_limit`, `pay_per_use*` → `enforce_limit`                                                                                  |
| `DailySpent(Address)`              | `i128`                                                            | temporary    | `extend_ttl(LEDGERS_PER_DAY, LEDGERS_PER_DAY)` on `record_spend`           | `pay_per_use*` → `record_spend`; removed by `remove_daily_limit`                                                                                                                                                          | `get_daily_spent`, `enforce_limit` / `record_spend`                                                                                  |
| `DayStart(Address)`                | `u64` (day-window start timestamp)                                | temporary    | `extend_ttl(LEDGERS_PER_DAY, LEDGERS_PER_DAY)` on first spend of day       | `record_spend` (if absent); removed by `remove_daily_limit`                                                                                                                                                               | `get_daily_spent`, `get_day_start`, `record_spend` (`temporary().has`)                                                               |
| `Referral(Address)`                | `Address`                                                         | persistent   | `extend_ttl` ~½→1 year on store / read / transfer                          | `subscribe*` → `store_referral`; removed on `cancel*`; moved on `transfer_subscription`                                                                                                                                   | `get_referrer` (re-bumps TTL on read)                                                                                                |
| `ReferralReward(Address, Address)` | `i128`                                                            | persistent   | `extend_ttl` ~½→1 year on accrual                                          | `accrue_charge_reward` on eligible charges; `withdraw_reward` zeroes the balance                                                                                                                                          | `get_referral_reward_balance`, `withdraw_reward`                                                                                     |
| `ReferralRewardChargeCount(Address)` | `u32`                                                           | persistent   | `extend_ttl` ~½→1 year on increment                                        | `accrue_charge_reward`; removed by `remove_referral` on cancel                                                                                                                                                            | `accrue_charge_reward` (max-charges policy)                                                                                          |
| `ReferralRewardBps`                | `u32`                                                             | instance     | Shared instance TTL                                                        | `set_referral_reward_policy`                                                                                                                                                                                              | `get_reward_bps` (default `1_000`)                                                                                                  |
| `ReferralRewardMaxCharges`         | `u32`                                                             | instance     | Shared instance TTL                                                        | `set_referral_reward_policy`                                                                                                                                                                                              | `get_reward_max_charges` (default `12`)                                                                                             |
| `SchemaVersion`                    | `u32`                                                             | instance     | Shares instance TTL                                                        | `migrate` (sets current schema version)                                                                                                                                                                                   | `get_schema_version`, `migrate`, `get_protocol_stats`, `contract_health_check` (defaults to `1` if unset)                            |
| `SubscriptionMeta(Address)`        | `String` (max 64 bytes)                                           | persistent   | `extend_ttl` ~1 year on set                                                | `set_metadata`, `subscribe_with_metadata`; removed by `clear_metadata`                                                                                                                                                    | `get_metadata`, `get_subscription_label`                                                                                             |
| `ChargeHistory(Address)`           | `Vec<u64>` (legacy rolling, max 12; converted to v2 by the v4 → v5 migration or next charge) | persistent   | `extend_ttl` ~½→1 year on record                                           | legacy charge → `record_charge` before v5; removed by migration, `record_charge`, `clear_charge_history` / `prune_charge_history`                                                                                         | `get_charge_history`, `get_charge_history_page`, `get_charge_history_detailed` (fallback)                                            |
| `ChargeHistoryV2(Address)`         | `Vec<ChargeRecord>` (rolling, max 12; schema v5)                  | persistent   | `extend_ttl` ~½→1 year on record                                           | charge → `record_charge`; `migrate` converts legacy entries with `amount = 0, fee = 0`; removed by `clear_charge_history` / `prune_charge_history`                                                                        | `get_charge_history`, `get_charge_history_detailed`, `get_charge_history_page`                                                      |
| `MerchantProfile(Address)`         | `MerchantProfile { name: String, metadata_hash: String }` (optional) | persistent   | `extend_ttl` ~1 year on set                                                | `set_merchant_profile`                                                                                                                                                                                                   | `get_merchant_profile`                                                                                                               |
| `GlobalVolumeWindow`               | `GlobalVolumeWindow { current_window_start, accumulated_volume }` | instance     | Shares instance TTL                                                        | charge / PPU → `check_and_update_global_volume`                                                                                                                                                                           | `get_global_volume_window`, `contract_health_check`, same check-and-update path                                                      |
| `GlobalVolumeCapOverride`          | `i128`                                                           | instance     | Shares instance TTL                                                        | `set_global_volume_cap`                                                                                                                                                                                                   | `effective_global_volume_cap` → `get_global_volume_cap`, `check_and_update_global_volume` (charge / PPU), `contract_health_check`     |
| `MaxBatchSize`                     | `u32`                                                             | instance     | Shares instance TTL                                                        | `set_max_batch_size`                                                                                                                                                                                                      | `get_max_batch_size`, `batch_charge` (default `50` if unset)                                                                         |
| `MaxWhitelistBatchSize`            | `u32`                                                             | instance     | Shares instance TTL                                                        | `set_max_whitelist_batch_size`                                                                                                                                                                                            | `get_max_whitelist_batch_size`, `whitelist_batch_add` / `whitelist_batch_remove` / `get_merchant_statuses` (default `50` if unset)   |
| `ContractPaused`                   | `bool`                                                            | instance     | Shares instance TTL                                                        | `pause_contract`, `unpause_contract`, `set_contract_paused_as`                                                                                                                                                           | `is_contract_paused`, `get_protocol_stats`, `subscribe*`, `ensure_contract_not_paused`, `contract_health_check`                      |
| `ContractPauseInfo`                | `ContractPauseInfo { reason: Option<String>, actor: Address, paused_at: u64 }` | instance | Shares instance TTL | `pause_contract_inner` on pause; removed by `unpause_contract_inner` | `get_pause_reason`, `contract_paused` event payload |
| `MinInterval`                      | `u64`                                                             | instance     | Shares instance TTL                                                        | `set_min_interval`                                                                                                                                                                                                        | `get_min_interval`, `subscribe*` (default `3600` if unset)                                                                           |
| `MerchantRevenueHistory(Address)`  | `Vec<i128>`                                                       | persistent   | `extend_ttl(1_555_200, 1_555_200)` on append                               | `increment_revenue_with_daily`; removed by `clear_merchant_revenue_history`                                                                                                                                               | `get_merchant_revenue_history`                                                                                                       |
| `MerchantRevenueAggregate(Address)` | `MerchantRevenueAggregate { total, count, min, max }` (running summary) | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write / backfill                     | `increment_revenue_with_daily`; `decrement_revenue` (total); lazily backfilled by `get_merchant_revenue_summary`; removed by `clear_revenue_history` / `reset_merchant_revenue` | `get_merchant_revenue_summary`                                                                                                       |
| `SubscriberIndex(u64)`             | `Address`                                                         | persistent   | `extend_ttl` ~1 year on append                                             | `subscribe*` → `append_subscriber_index`                                                                                                                                                                                  | `get_subscriber_at`, `get_subscriber_page`                                                                                           |
| `SubscriberIndexSize`              | `u64`                                                             | persistent   | `extend_ttl(SUBSCRIPTION_TTL_LEDGERS, SUBSCRIPTION_TTL_LEDGERS)` on append (`append_subscriber_index`, issue #1010) and by the admin-only `extend_subscriber_index_ttl` entrypoint, which also re-bumps every `SubscriberIndex` slot in the same call | `append_subscriber_index`; `clear_subscriber_index_entry` (also opportunistically re-bumps size TTL)                                                                                                                     | `get_subscriber_count`, `get_subscriber_page`, `append_subscriber_index`, `extend_subscriber_index_ttl`                               |
| `SubscriberIndexSlot(Address)`     | `u64`                                                             | persistent   | `extend_ttl(SUBSCRIPTION_TTL_LEDGERS, SUBSCRIPTION_TTL_LEDGERS)` on append | `append_subscriber_index`, `transfer_subscriber_index`; removed by `remove_subscriber_index`, `clear_subscriber_index_entry`                                                                                             | `remove_subscriber_index`, `transfer_subscriber_index`, `clear_subscriber_index_entry`                                               |
| `SubscriberIndexRemoved(u64)`      | `bool` (presence = tombstoned)                                   | persistent   | None                                                                       | `remove_subscriber_index`, `clear_subscriber_index_entry`                                                                                                                                                                 | `is_subscriber_index_removed` → `get_subscriber_at`, `get_subscriber_page`, `get_next_charge_batch`, `get_active_subscriber_page`, `clear_subscriber_index_entry` |
| `MerchantSubCount(Address)`        | `u64`                                                             | persistent   | `extend_ttl(1_555_200, 1_555_200)` on inc/dec                              | `subscribe*` / `cancel*` → merchant sub count helpers                                                                                                                                                                     | `get_merchant_subscriber_count`, `get_merchant_sub_count`                                                                            |
| `MerchantSubIndex(Address, u64)` | `Address` | persistent | ~90 days on write; entry co-bumped with the subscriber's `Subscription` in `storage::extend_subscription_ttl` | merchant sub count helpers (`*_with_user`) on subscribe / cancel / merchant switch / fixed-term completion | `get_merchant_subscribers` |
| `MerchantSubIndexSlot(Address, Address)` | `u64` | persistent | ~90 days on write; slot co-bumped with the subscriber's `Subscription` in `storage::extend_subscription_ttl` | merchant sub count helpers (`*_with_user`); removed on cancel / swap-remove | slot read on removal |
| `MerchantSubIndexSize(Address)` | `u64` | persistent | ~90 days on write; size bumped by `extend_merchant_state_ttl` | merchant sub count helpers (`*_with_user`) | `get_merchant_subscribers` (page bound) |
| `MerchantIndex(u32)`               | `Address`                                                         | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write / moved-slot rewrite           | `index_merchant`; last slot swap-removed by `unindex_merchant`                                                                                                                                                            | `get_merchant_page`, `get_top_merchants_by_subs`, `unindex_merchant`                                                                 |
| `MerchantIndexSize`                | `u32`                                                             | persistent   | `extend_ttl(1_555_200, 1_555_200)` on inc/dec                              | `index_merchant` (+1); `unindex_merchant` (−1)                                                                                                                                                                            | `get_merchant_index_size` → `get_merchant_page`, `get_top_merchants_by_subs`, `index_merchant`, `unindex_merchant`                   |
| `MerchantKnown(Address)`           | `bool` (presence = indexed)                                      | persistent   | `extend_ttl(1_555_200, 1_555_200)` on write                                | `index_merchant`; removed by `unindex_merchant`                                                                                                                                                                           | `index_merchant` (dedup check)                                                                                                       |
| `PendingMerchantRevCount`          | `u32`                                                             | instance     | Shares instance TTL                                                        | `increment_revenue` (first revenue crosses 0); decremented by `reset_merchant_revenue` (incl. the reset inside `withdraw_merchant_revenue`)                                                                               | `get_pending_merchant_rev_count` → `contract_health_check`                                                                           |
| `BillingState(Address)`            | `BillingState { last_charge: Option<LastChargeRecord { merchant, token, amount, fee, net, charged_at }>, last_skip_at: Option<u64> }` | persistent   | `extend_ttl` ~½→1 year on write                                            | `charge` / `batch_charge` → `set_last_charge`; `skip_next_charge` → `set_last_skip_at`; `refund_last_charge` clears `last_charge`                                                                                          | `refund_last_charge`, `skip_next_charge` (cooldown guard), `get_storage_footprint` (reports `last_charge` / `last_skip` logical entries) |
| `KeeperTipBps`                     | `u32`                                                             | instance     | Shares instance TTL                                                        | `set_keeper_tip_bps`                                                                                                                                                                                                      | `get_keeper_tip_bps`, `plan_subscription_charge` (default `0`)                                                                       |
| `PendingAdmin`                     | `Address`                                                         | instance     | Shares instance TTL                                                        | `transfer_admin`; removed by `accept_admin`                                                                                                                                                                               | `accept_admin`                                                                                                                       |
| `Operator`                         | `Address`                                                         | instance     | Shares instance TTL                                                        | `set_operator` (removed when set to `None`)                                                                                                                                                                              | `admin::require_operator_or_admin`, `get_operator`                                                                                   |
| `PendingFee`                       | `(Address, u32)`                                                  | temporary    | `extend_ttl(PENDING_PROPOSAL_TTL_LEDGERS, PENDING_PROPOSAL_TTL_LEDGERS)` on propose | `propose_fee`; removed by `commit_fee`                                                                                                                                                                    | `commit_fee`                                                                                                                         |
| `PendingFeeExpiresAt`              | `u32` (ledger sequence)                                           | instance     | Shares instance TTL                                                        | `propose_fee` (sequence + `PENDING_PROPOSAL_TTL_LEDGERS`); removed by `commit_fee`                                                                                                                                       | `commit_fee` → `PendingProposalExpired` (63) vs `NoPendingProposal` (23)                                                             |
| `MerchantFeeRecipient(Address)`    | `Address`                                                         | persistent   | `extend_ttl` ~1 year on set                                                | `set_merchant_fee_recipient`                                                                                                                                                                                              | `get_merchant_fee_recipient`; fee transfer during charge                                                                             |
| `MerchantFeeBps(Address)`          | `u32`                                                             | persistent   | `extend_ttl` ~1 year on set                                                | `set_merchant_fee_bps` (removed when set to `None`)                                                                                                                                                                    | `get_merchant_fee_bps`, `effective_fee_bps`                                                                                          |
| `PendingGracePeriod`               | `u64`                                                             | temporary    | `extend_ttl(PENDING_PROPOSAL_TTL_LEDGERS, PENDING_PROPOSAL_TTL_LEDGERS)` on propose | `propose_grace_period`; removed by `commit_grace_period`                                                                                                                                                                  | `commit_grace_period`                                                                                                                |
| `PendingUpgrade`                   | `BytesN<32>`                                                      | temporary    | `extend_ttl(PENDING_PROPOSAL_TTL_LEDGERS, PENDING_PROPOSAL_TTL_LEDGERS)` on propose | `propose_upgrade`; removed by `commit_upgrade`                                                                                                                                                                            | `commit_upgrade`                                                                                                                     |
| `PauseExpiry(Address)`             | `u64`                                                             | persistent   | Co-bumped ~½→1 year alongside `Subscription` key via `storage::extend_subscription_ttl` (called on `charge`, `batch_charge`, `resume`, and the public `extend_subscription_ttl` entrypoint). Write paths (`pause`, `pause_until`) do NOT call `extend_ttl` — the key is kept alive by the first subsequent charge or explicit TTL extension. If `PauseExpiry` archives while the subscription survives, bounded-pause auto-resume silently breaks. See `storage::extend_subscription_ttl` source comment and [Pause Lifecycle](PAUSE-LIFECYCLE.md). | `pause` (`u64::MAX`), `pause_until`; removed by `resume` / auto-resume in charge                                                                                                                                          | `charge` / `batch_charge` → `try_auto_resume` (no public getter). See [Pause Lifecycle](PAUSE-LIFECYCLE.md) for full expiry semantics. |
| `SubscriptionTerms(Address)` | `SubscriptionTerms { max_cycles: Option<u32>, end_at: Option<u64>, charges_made: u32 }` | persistent | Co-bumped ~½→1 year with `Subscription` via `storage::extend_subscription_ttl` | `subscribe_with_end_conditions` (set); plain `subscribe*` (removed); each charge increments `charges_made` | every charge path and dry run (`charge_exec::end_condition_reached`), `get_subscription_terms`, `get_subscription_health`, `get_storage_footprint` (`terms`) |
| `SubscriptionTermsById(Address, u64)` | `SubscriptionTerms { max_cycles, end_at, charges_made }` | persistent | Refreshed with its positive-ID subscription | `subscribe_additional_with_params`; by-ID scheduled charge updates `charges_made` | `charge_subscription`, `get_subscription_terms_by_id` |
| `SubscriptionMetaById(Address, u64)` | `String` | persistent | Refreshed with its positive-ID subscription | `subscribe_additional_with_params` | `get_subscription_metadata_by_id` |
| `LastChargeById(Address, u64)` | `ByIdLastChargeRecord` | persistent | Refreshed with its positive-ID subscription; removed on successful refund | By-ID scheduled charge; cleared by `refund_last_charge_by_id` | `refund_last_charge_by_id` |
| `ReferralRewardChargeCountById(Address, u64)` | `u32` | persistent | Refreshed with its positive-ID subscription | By-ID scheduled charge with a referrer; decremented when that charge is refunded | By-ID referral reward accrual and refund |
| `MaxPauseSeconds` | `u64` | instance | instance TTL | `set_max_pause_seconds` | `pause`, `pause_until`, `get_max_pause_seconds`, `get_contract_config` |
| `Plan(Address, u64)` | `SubscriptionPlan { merchant, plan_id, amount, interval, token, version, deprecated, created_at, updated_at }` | persistent | `extend_ttl` ~½→1 year on create/update/deprecate and on `subscribe_to_plan` read | `create_plan`, `update_plan`, `deprecate_plan` | `get_plan`, `subscribe_to_plan` (`plans::get_plan_for_subscribe`) |
| `SubscriptionPlanRef(Address)` | `PlanBinding { merchant, plan_id, version }` | persistent | `extend_ttl` ~½→1 year on set; co-bumped with `Subscription` via `storage::extend_subscription_ttl`; moved by `transfer_subscription` | `subscribe_to_plan` → `plans::set_binding`; cleared by `store_subscription` and moved by `transfer_subscription` | `get_subscription_plan`, `get_storage_footprint` (`plan_binding`) |
| `TrialUsed(Address, Address)` | `bool` (presence = used) | persistent | `extend_ttl(SUBSCRIPTION_TTL_LEDGERS / 2, SUBSCRIPTION_TTL_LEDGERS)` on grant | `trial::mark_trial_used` on subscribe with trial | `trial::require_trial_unused` on later subscribe attempts |
| `PayPerUseNonce(Address, u64)` | `bool` (presence = used) | temporary | `extend_ttl(LEDGERS_PER_DAY, LEDGERS_PER_DAY)` on write | `pay_per_use_with_nonce` → `spending_limit::record_nonce` | `pay_per_use_with_nonce` → `spending_limit::enforce_nonce_unused` (`NonceAlreadyUsed`, 58) |
| `MerchantMaxPerUse(Address)` | `i128` | persistent | `extend_ttl(SUBSCRIPTION_TTL_LEDGERS / 2, SUBSCRIPTION_TTL_LEDGERS)` on set | `set_merchant_max_per_use` | `get_merchant_max_per_use`, `pay_per_use*` validation |

```mermaid
graph TD
    DataKey[DataKey enum] --> Instance[Instance]
    DataKey --> Persistent[Persistent]
    DataKey --> Temporary[Temporary]

    subgraph Instance
        LastInstanceBumpLedger
        Token
        Admin
        GracePeriod
        WhitelistEnabled
        FeeCollector
        FeeBps
        MinFeeBps
        MaxFeeBps
        TotalProtocolFees
        ActiveCount
        SchemaVersion
        GlobalVolumeWindow
        GlobalVolumeCapOverride
        MaxBatchSize
        MaxWhitelistBatchSize
        ContractPaused
        ContractPauseInfo
        PendingFeeExpiresAt
        MinInterval
        PendingAdmin
        PendingMerchantRevCount
        KeeperTipBps
        MigratedToV4Count
        MigratedAccountCount
        Operator
        ReferralRewardBps
        ReferralRewardMaxCharges
        MaxPauseSeconds
    end

    subgraph Persistent
        Subscription
        SubscriptionById
        NextSubscriptionId
        SettledRevenueByToken
        MigratedToV4
        MigratedAccount
        MerchantWhitelist
        WhitelistIndex
        WhitelistIndexSize
        WhitelistIndexSlot
        MerchantFrozen
        MerchantFreezeReason
        MerchantRevenue
        MerchantRevenueDay
        MerchantRevenueDayIndex
        MerchantRevenueHistory
        MerchantRevenueAggregate
        MerchantSubCount
        MerchantSubIndex
        MerchantSubIndexSlot
        MerchantSubIndexSize
        MerchantIndex
        MerchantIndexSize
        MerchantKnown
        Referral
        ReferralReward
        ReferralRewardChargeCount
        SubscriptionMeta
        SubscriptionTerms
        ChargeHistory
        TrialUsed
        SubscriberIndex
        SubscriberIndexSize
        SubscriberIndexSlot
        SubscriberIndexRemoved
        MerchantFeeRecipient
        MerchantFeeBps
        PauseExpiry
        Plan
        SubscriptionPlanRef
        BillingState
        MerchantMaxPerUse
    end

    subgraph Temporary
        DailyLimit
        DailySpent
        DayStart
        PayPerUseNonce
        PendingFee
        PendingGracePeriod
        PendingUpgrade
    end
```

---

## 4. TTL management strategy

1. **Instance** — `bump_instance_ttl` runs on mutating entrypoints (`initialize`, `charge`, `pay_per_use`, `cancel`, `pause*` / `resume`, fee/grace propose/commit, whitelist updates, `batch_charge`, subscribe path). Grace get/commit and `extend_subscription_ttl` also refresh instance TTL. (Unlike an earlier short summary that suggested only automatic bumps, the contract **does** call `instance().extend_ttl(...)` explicitly.)
2. **Subscription family** — ~1 year via `SUBSCRIPTION_TTL_LEDGERS` on subscribe, charge, and the public `extend_subscription_ttl` entrypoint for keepers/idle subs.
3. **Merchant revenue family** — ~90 days (`1_555_200`) on write; day buckets can be refreshed with `bump_merchant_revenue_day`.
4. **Temporary day / pending proposals** — ~1 day (`17_280`).
5. **No explicit TTL on write** — `SubscriberIndexRemoved` tombstones have no `extend_ttl` call on their write paths (`remove_subscriber_index`, `clear_subscriber_index_entry`) and rely on network defaults. `PauseExpiry` is bumped, but not on its own write path:
   - `PauseExpiry` is co-bumped by `extend_subscription_ttl` (charge, batch_charge, resume, the public entrypoint) — never by `pause` / `pause_until` themselves.
   - `SubscriberIndexSize` is bumped on every `append_subscriber_index` write (issue #1010) and again by the admin-only `extend_subscriber_index_ttl` entrypoint.

> [!NOTE]
> Keepers and integrators should monitor TTL of active subscriptions and call `extend_subscription_ttl` if a subscription is paused or idle for a long time, so the key does not archive.

---

## 4a. Merchant revenue aggregates migration (issue #1595)

`get_merchant_revenue_summary` returns `(total, count, min, max)`. Previously it walked the retained `MerchantRevenueHistory` on every call. The running aggregate is now stored in `MerchantRevenueAggregate(Address)`:

- Updated at write time by `increment_revenue_with_daily` (every charge / pay-per-use). When the history ring buffer drops an entry at `MAX_REVENUE_HISTORY` (100), the aggregate is recomputed only if the dropped entry was the window min or max; otherwise min/max update in O(1).
- `total` stays in sync with `MerchantRevenue(Address)`, including `decrement_revenue` refunds.
- **Migration / lazy backfill:** existing merchants have no aggregate key. The first `get_merchant_revenue_summary` call after upgrading sees the missing key, walks the retained history once, stores the aggregate, and returns it. Later reads are O(1) and do not walk history. No schema version bump is needed because absence of the key is a supported state and self-heals on read or the next charge.
- `clear_revenue_history`, `clear_merchant_revenue_history` and `reset_merchant_revenue` remove the aggregate together with the history. The next charge or summary read rebuilds it.

---

## 4b. Charge-history v5 schema: footprint and rent impact
## 4a. Charge-history v5 schema: footprint and rent impact

Schema v5 changes each charge-history entry from a timestamp (`u64`) to a `ChargeRecord { timestamp: u64, amount: i128, fee: i128 }`.

| Form | XDR value size at 0 entries | XDR value size at 12 entries |
| :--- | --------------------------: | ---------------------------: |
| Legacy `Vec<u64>` (`ChargeHistory`) | 4 bytes | 4 + 12 × 8 = **100 bytes** |
| v5 `Vec<ChargeRecord>` (`ChargeHistoryV2`) | 4 bytes | 4 + 12 × 40 = **484 bytes** |

- Each `ChargeRecord` is 40 bytes: `u64` (8) + `i128` (16) + `i128` (16). A full 12-entry history grows by about **384 bytes** per subscriber (roughly 4.8× the old value size).
- The entry key size is unchanged (the enum discriminant and `Address` are the same), so total ledger bytes per subscriber with full history rise by about 0.4 KB.
- Soroban persistent rent scales with stored entry size and remaining TTL. Expect the rent for a full charge-history entry to rise by roughly the same factor (about 4–5×) under the network's current rent parameters. An entry with fewer than 12 charges costs proportionally less.
- Migration converts one user at a time: it writes the `ChargeHistoryV2` entry and removes the legacy `ChargeHistory` entry in the same invocation, so the net footprint after migration is only the new entry. The legacy entry is also removed on the next `record_charge` or by `clear_charge_history` / `prune_charge_history`.
- TTL policy is unchanged: threshold `SUBSCRIPTION_TTL_LEDGERS / 2`, extend to `SUBSCRIPTION_TTL_LEDGERS` (~1 year), so the larger entry is kept alive on the same schedule.
- Migration plan: `CURRENT_VERSION` is bumped from 4 to 5. Operators page through `migrate(users)` (admin only, idempotent per account via `MigratedToV5`), which also runs any pending v1→v4 subscription steps when starting below v4, then call `finalize_migration(expected_total)`. `SchemaMigrationRequired` blocks new writes until finalize. A contract already at v4 keeps its old `MigratedToV4` markers and can still migrate to v5.

---

## 5. Why temporary storage for DailyLimit

Daily spending limits are a **short-lived** guard on `pay_per_use`, not a permanent account setting.

- Caps live in temporary storage with a ~24-hour TTL (`LEDGERS_PER_DAY` = `17_280`).
- `DayStart` (unit) anchors the calendar window. When it expires, spend is treated as zero for a new day even if a stale `DailySpent` value were somehow present.
- Idle users do not leave permanent ledger entries for limits they no longer use.
- Expired temporary data is **gone forever** (cannot be restored like archived persistent data). That is intentional: daily-limit keys are operational controls, not a long-term archive — see [DAILY-LIMITS.md](../DAILY-LIMITS.md).

`set_daily_limit` writes and bumps TTL; `remove_daily_limit` clears `DailyLimit`, `DailySpent`, and `DayStart` together.

---

## 6. Implementation sketches

### Persistent subscription extension

```rust
fn extend_subscription_ttl(env: &Env, user: &Address) {
    env.storage().persistent().extend_ttl(
        &DataKey::Subscription(user.clone()),
        SUBSCRIPTION_TTL_LEDGERS / 2,
        SUBSCRIPTION_TTL_LEDGERS,
    );
}
```

Called during subscribe, successful charge paths, and the public `extend_subscription_ttl` entrypoint.

### Temporary daily limit

```rust
const LEDGERS_PER_DAY: u32 = 17_280;

pub fn set_daily_limit(env: &Env, user: &Address, limit: i128) {
    let key = DataKey::DailyLimit(user.clone());
    env.storage().temporary().set(&key, &limit);
    env.storage()
        .temporary()
        .extend_ttl(&key, LEDGERS_PER_DAY, LEDGERS_PER_DAY);
}
```

---

## 7. Cross-references

| Area                       | Docs / APIs                                            |
| :------------------------- | :----------------------------------------------------- |
| Public function contracts  | [API.md](../API.md)                                    |
| Two-step `Pending*` flows  | [TWO-STEP-AUTH.md](./TWO-STEP-AUTH.md)                 |
| High-level storage table   | [ARCHITECTURE.md](../ARCHITECTURE.md#storage-strategy) |
| Daily limits product guide | [DAILY-LIMITS.md](../DAILY-LIMITS.md)                  |
| Pause lifecycle + PauseExpiry semantics | [PAUSE-LIFECYCLE.md](./PAUSE-LIFECYCLE.md) |

When adding a new `DataKey` variant: pick the tier deliberately, document TTL here, wire writers/readers, and update [API.md](../API.md) if a public getter/setter is exposed.

---

## 8. Archival risk and operator checklist

The following persistent keys are written without an immediate `extend_ttl` call on their **own** write path. They are kept alive by other code paths, but operators of idle deployments must ensure those paths fire regularly:

| Key                    | Kept alive by                                                     | Operator action if idle                                       |
| :--------------------- | :---------------------------------------------------------------- | :------------------------------------------------------------ |
| `PauseExpiry`          | `extend_subscription_ttl` (charge, batch_charge, resume, extend)  | Call `extend_subscription_ttl(user)` for each paused user     |
| `SubscriberIndexRemoved` | No bump on tombstone write — relies on network defaults         | Accept tombstone archival, or re-tombstone via `clear_subscriber_index_entry` if the slot must stay marked |

Keys previously listed here (`MerchantWhitelist`, `MerchantFrozen`, `Referral`, `SubscriberIndexSize`) now receive explicit `extend_ttl` calls on their write paths — see the table in §3.

> If `PauseExpiry` archives while the corresponding `Subscription` key survives, the subscription will not auto-resume on schedule — the keeper will see it as `Paused` indefinitely. See [PAUSE-LIFECYCLE.md](./PAUSE-LIFECYCLE.md#archival-risk) for details.
