---
verified_against: 0.1.0
---

# Error Codes Reference & Recovery Playbook

This document is the complete reference for all error codes returned by the FlowPay smart contract (`contract/src/errors.rs`). Each error includes when it occurs, the immediate cause, numbered recovery steps, and prevention advice.

Plain-language Q&A for non-operators: [`FAQ.md`](FAQ.md) (every code below is reachable from an FAQ answer via its coverage table).

Use the [quick-reference table](#quick-reference-table) for lookups, then jump to the detailed recovery section for that code. Audience-specific walkthroughs are at the end:

- [Common error scenarios](#common-error-scenarios)
- [Keeper operators (`batch_charge`)](#keeper-operators-batch_charge)
- [Frontend developers](#frontend-developers)

---

## Quick-Reference Table

| Code | Name                        | Category     | When it occurs (short)             |
| ---- | --------------------------- | ------------ | ---------------------------------- |
| 1    | `AlreadyInitialized`        | State        | `initialize()` called twice        |
| 2    | `AmountMustBePositive`      | Validation   | Amount ≤ 0                         |
| 3    | `IntervalMustBePositive`    | Validation   | Interval ≤ 0                       |
| 4    | `NoSubscriptionFound`       | State        | No subscription for user/token     |
| 5    | `SubscriptionInactive`      | State        | Charge/pay on cancelled sub        |
| 6    | `IntervalNotElapsed`        | Limit        | Charge before interval ends        |
| 7    | `NotInitialized`            | State        | Call before `initialize()`         |
| 8    | `InsufficientAllowance`     | Auth / Limit | Token allowance too low            |
| 9    | `GracePeriodElapsed`        | Limit        | Charge after grace window          |
| 10   | `MerchantNotWhitelisted`    | Auth         | Merchant not on whitelist          |
| 11   | `SelfReferral`              | Validation   | Referrer == subscriber             |
| 12   | `InvalidTokenAddress`       | Validation   | Token is not a contract/SAC        |
| 13   | `InvalidFeeBps`             | Validation   | Fee bps > 10000                    |
| 14   | `MetadataLabelTooLong`      | Validation   | Label > 64 bytes                   |
| 15   | `AmountExceedsMaximum`      | Limit        | Amount above max                   |
| 16   | `SubscriptionNotActive`     | State        | Op requires active sub             |
| 17   | `SubscriptionPaused`        | State        | Charge while user-paused           |
| 18   | `ContractPaused`            | State        | Op while protocol paused           |
| 19   | `IntervalTooShort`          | Validation   | Interval below min floor           |
| 20   | `BatchTooLarge`             | Limit        | Batch size above max               |
| 21   | `ZeroBalanceAvailable`              | State        | Merchant withdraw attempted with no accrued revenue |
| 22   | `MerchantFrozen`            | Auth         | Subscribe to frozen merchant       |
| 23   | `NoPendingProposal`         | State        | Commit without proposal            |
| 24   | `SubscriptionAlreadyActive` | State        | Transfer target already subscribed |
| 25   | `DailyLimitExceeded`        | Limit        | `pay_per_use` over daily cap       |
| 26   | `InvalidFeeCollector`       | Validation   | Fee collector invalid              |
| 27   | `InvalidPauseExpiry`        | Validation   | Pause expiry not in future         |
| 28   | `GlobalVolumeExceeded`      | Limit        | Protocol volume cap hit            |
| 29   | `InvalidBatchSize`          | Validation   | Configured batch limit invalid     |
| 30   | `ContractPausedError` (deprecated) | Compatibility | Deprecated alias; never emitted by current WASM |
| 31   | `Reserved31` (deprecated)   | Reserved     | Reserved compatibility variant; not emitted |
| 32   | `InvalidRecipient`          | Validation   | Recipient address invalid           |
| 33   | `InvalidVolumeCap`          | Validation   | Volume cap override not positive   |
| 34   | `InvalidFeeBounds`          | Validation   | Fee bounds min/max invalid         |
| 35   | `FeeOutOfBoundsAtCommit`    | Validation   | Pending fee outside bounds         |
| 36   | `ArithmeticOverflow`        | State        | Checked arithmetic would overflow  |
| 37   | `Reserved37` (deprecated)   | Reserved     | Reserved slot; never emitted       |
| 38   | `RefundMerchantMismatch`    | Validation   | Refund caller is not merchant     |
| 39   | `RefundAmountMustBePositive`| Validation   | Prorated refund is zero           |
| 40   | `InsufficientMerchantBalance`| Limit       | Merchant cannot fund refund       |
| 41   | `CannotClearActiveSubscriber` | State      | Admin index repair of an active subscriber |
| 42   | `SchemaMigrationRequired`   | State        | Stale schema — subscription writes denied until migrate |
| 43   | `ResumeGraceLapsed`         | State        | Resume after grace period elapsed |
| 44   | `AdminAlreadySet`           | State        | `set_initial_admin` after admin already stored |
| 45   | `NoPendingAdmin`            | State        | `accept_admin` with no staged transfer |
| 46   | `IntervalExceedsMaximum`    | Validation   | Interval above `MAX_SUBSCRIPTION_INTERVAL` (400 yr) |
| 47   | `FreezeReasonTooLong`       | Validation   | Merchant freeze reason > 128 bytes |
| 48   | `TrialExtensionExceedsMaximum` | Validation | Trial extension over the per-call or total cap |
| 49   | `SkipCooldownActive`        | Limit / timing | Second `skip_next_charge` before one interval elapsed |
| 50   | `NoLastChargeToRefund`      | State        | No refundable scheduled charge recorded |
| 51   | `TrialAlreadyUsed`          | State        | `subscribe`/`subscribe_with_referral` trial requested for a (user, merchant) pair that already consumed its one trial |
| 52   | `MigrationIncomplete`       | State        | `finalize_migration` called before `expected_total` accounts were migrated |
| 53   | `InvalidKeeperTipBps`       | Validation   | `set_keeper_tip_bps` above the 5000 bps cap |
| 54   | `InvalidAdminAddress`       | Validation   | New admin is current admin or contract address |
| 55   | `InvalidMerchantFeeBps`     | Validation   | Merchant override (or referral reward policy) is outside configured bounds |
| 56   | `SubscriptionIdAlreadyExists` | State      | A live record already occupies the next allocated subscription ID |
| 57   | `Unauthorized`              | Auth         | The named emergency actor is neither the operator nor the admin |
| 58   | `NonceAlreadyUsed`          | State        | `pay_per_use_with_nonce` replayed a (user, nonce) pair |
| 59   | `InvalidOperatorAddress`    | Validation   | Operator cannot be the contract itself |
| 60   | `PauseExceedsMaxDuration`   | Limit / timing | `pause_until` expiry is more than `max_pause_seconds` away |
| 61   | `InvalidEndCondition`       | Validation   | `subscribe_with_end_conditions` with `max_cycles = 0` or `end_at` not in the future |
| 62   | `PlanNotFound`              | State        | No plan exists for `(merchant, plan_id)` |
| 63   | `PlanAlreadyExists`         | State        | `create_plan` reuses an existing `(merchant, plan_id)` |
| 64   | `PlanDeprecated`            | State        | `subscribe_to_plan` or `update_plan` targets a deprecated plan |
| 62   | `AmountBelowMinimum`        | Validation   | Recurring or pay-per-use amount below the configured floor |
| 63   | `PendingProposalExpired`    | State        | `commit_fee` after the pending fee proposal's TTL elapsed |
| 64   | `PauseReasonTooLong`        | Validation   | Contract pause reason > 128 bytes |
| 65   | `MerchantNameTooLong`       | Validation   | Merchant profile name > 64 bytes |
| 66   | `MerchantMetadataHashTooLong` | Validation | Merchant profile metadata hash > 128 bytes |
| 67   | `AdditionalSubscriptionLimitReached` | Limit | Subscriber reached `MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER` |
| 64   | `ReferralRewardAlreadyWithdrawn` | State   | By-ID last-charge refund after the associated referral reward was withdrawn |
| 64   | `InvalidGracePeriodBounds`  | Validation   | `set_grace_period_bounds` with `min > max` or `max > u64::MAX / 2` |
| 65   | `MerchantGracePeriodOutOfBounds` | Validation | `set_merchant_grace_period` outside admin-configured bounds |
| 64   | `PauseReasonTooLong`        | Validation   | Contract pause reason > 128 bytes |
| 65   | `MerchantNameTooLong`       | Validation   | `set_merchant_profile` display name longer than 64 bytes |
| 66   | `MerchantMetadataHashTooLong` | Validation | `set_merchant_profile` metadata hash longer than 128 bytes |

## ContractError / ContractErrorExt split

Soroban SDK 30 caps an exported error enum at 50 cases, so the catalog is split across two exported enums in [`contract/src/errors.rs`](../contract/src/errors.rs). The numeric code is the wire value; which enum declares it is an implementation detail of the contract.

| Enum | Codes | Notes |
| ---- | ----- | ----- |
| `ContractError` | 1–50, plus **54** | Base enum. `InvalidAdminAddress = 54` is the explicit exception in the base enum, not an `Ext` code. |
| `ContractErrorExt` | 51–53, 55+ | Overflow enum, raised with `env.panic_with_error` exactly like the base enum. |

Codes are unique across both enums and continue a single numbering; only the enum boundary is at 50, not the code sequence. Earlier branches reused several of these numbers for different errors; the quick-reference table above is the single resolved assignment and matches `contract/src/errors.rs`. See [ADR 0004](adr/0004-SPLIT-THE-ERROR-ENUM-AT-50-CASES.md).

**Client compatibility:** a generated client built from only one enum will not recognise codes from the other. A client that knows only `ContractError` sees codes 51–53 and 55+ as an unknown contract error, and a client that knows only `ContractErrorExt` will not resolve 1–50 or 54. Decode by the numeric code (`error(contract, #N)`), or generate types from both enums, and keep this table and the frontend error maps (`frontend/src/utils/errors.ts`, `frontend/src/i18n/en.ts`) updated together. New codes go into `ContractErrorExt` at the next free number; never move an existing code between enums, because that changes which spec a client must load.

> **Compatibility:** code 18 (`ContractPaused`) is the sole canonical contract-paused error and is emitted by every pause guard. `ContractPausedError` remains a deprecated Rust enum variant at code 30 only for source/wire compatibility with clients that published that value; it is never emitted by current WASM. Codes 31 and 37 have deprecated `Reserved31` / `Reserved37` Rust enum variants that claim the reserved wire-map slots; neither is emitted by contract logic. The numeric sequence has **no undeclared gaps**: `scripts/check-error-codes.mjs` fails if a code between 1 and the highest code is missing from `errors.rs`, and fails if any deprecated variant is referenced outside `errors.rs`. New errors must use the next free code and update this table, frontend handling, and mapping tests together. Removal timeline for 30 and 31: [Deprecation schedule](#deprecation-schedule). Source of truth: [`contract/src/errors.rs`](../contract/src/errors.rs).

## Deprecation Schedule

| Code | Variant | Status | Removal criteria | Earliest removal |
| ---- | ------- | ------ | ---------------- | ---------------- |
| 30 | `ContractPausedError` | Deprecated alias of `ContractPaused` (18); never emitted | (1) No WASM that can emit 30 is deployed on any network listed in `deployments/` (every instance runs a build where all pause guards emit 18), **and** (2) the frontend and keeper treat 30 only as a legacy alias of 18, **and** (3) one full MINOR release has shipped with this schedule published | The first MAJOR release after both criteria hold, and no earlier than 2027-06-01 |
| 31 | `Reserved31` | Reserved slot; never emitted | Same as code 30. Removing the variant must not free the number: the code stays listed here as `*(retired)*` so it is never reassigned | Same as code 30 |
| 37 | `Reserved37` | Reserved slot; never emitted | Not scheduled for removal. It exists only to stop code 37 from being reused | n/a |

Removing a deprecated variant is a **BREAKING** change (it alters the Rust enum and the published ABI). The removal PR must note it in `CHANGELOG.md` and keep the numeric code reserved in this table. Until then, the guard blocks any new emission: `check-error-codes.mjs` fails if `ContractError::ContractPausedError`, `ContractError::Reserved31` or `ContractError::Reserved37` appears in contract code outside `errors.rs`. Tests are exempt when they compare against the deprecated code.

---

## Recovery by Error Code

### 1 — `AlreadyInitialized`

| Field               | Detail                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| **When it occurs**  | Calling `initialize()` on a contract that already has an admin/token configured |
| **Immediate cause** | Instance storage already holds initialization state                             |

**Recovery steps**

1. Confirm the contract ID — you may be targeting an already-deployed instance.
2. If you need a fresh deployment, upload WASM and deploy a **new** contract ID.
3. Do not retry `initialize()` on the live instance; use admin/config entrypoints instead.

**Prevention:** Run deploy scripts that call `initialize()` only once and persist the contract ID in env/config.

---

### 2 — `AmountMustBePositive`

| Field               | Detail                                                                  |
| ------------------- | ----------------------------------------------------------------------- |
| **When it occurs**  | `subscribe()`, `pay_per_use()`, or amount setters receive `amount <= 0` |
| **Immediate cause** | Validation rejects non-positive amounts                                 |

**Recovery steps**

1. Inspect the amount passed from the client (watch for unit mistakes: stroops vs whole tokens).
2. Resubmit with `amount > 0`.
3. If the UI allows zero, fix client-side validation before signing.

**Prevention:** Validate `amount > 0` in the frontend and keeper before invoking the contract.

---

### 3 — `IntervalMustBePositive`

| Field               | Detail                                                      |
| ------------------- | ----------------------------------------------------------- |
| **When it occurs**  | `subscribe()` (or interval setters) receive `interval <= 0`; also `set_min_interval(0)` |
| **Immediate cause** | Interval failed the positive check                          |

**Recovery steps**

1. Ensure interval is expressed in **seconds** and is greater than zero.
2. Also satisfy the minimum floor (see error `19`); positive alone is not enough if `set_min_interval` is high.
3. Resubmit `subscribe()` with a valid interval.

**Prevention:** Clamp interval inputs to `max(60, min_interval)` in the UI.

---

### 4 — `NoSubscriptionFound`

| Field               | Detail                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| **When it occurs**  | `charge()`, `pause()`, `resume()`, `cancel()`, getters, or related ops for a user with no stored subscription |
| **Immediate cause** | Persistent storage has no `Subscription` for that user                                                        |

**Recovery steps**

1. Call a read helper (e.g. subscription getter) to confirm the user/token pair.
2. Have the user call `subscribe()` (or `subscribe_with_metadata()`) first.
3. If transferring, ensure the source still has a subscription before operating on it.

**Prevention:** Indexers and keepers should skip addresses not present in the subscriber index.

---

### 5 — `SubscriptionInactive`

| Field               | Detail                                                         |
| ------------------- | -------------------------------------------------------------- |
| **When it occurs**  | Charging or paying against a cancelled / inactive subscription |
| **Immediate cause** | Subscription exists but `active == false`                      |

**Recovery steps**

1. Confirm status via read functions or events (`cancelled`).
2. Ask the user to re-subscribe if they still want service.
3. Remove inactive addresses from keeper charge queues to avoid repeated failures.

**Prevention:** Filter `batch_charge` inputs to active subscribers only.

---

### 6 — `IntervalNotElapsed`

| Field               | Detail                                                     |
| ------------------- | ---------------------------------------------------------- |
| **When it occurs**  | `charge()` / batch charge before `last_charged + interval` |
| **Immediate cause** | Billing interval has not completed                         |

**Recovery steps**

1. Read `last_charged` and `interval`; compute `next_eligible = last_charged + interval`.
2. Wait until ledger time ≥ `next_eligible`.
3. Retry the charge (or let the next keeper cycle pick it up).

**Prevention:** Keepers should treat this as `Skipped` / expected noise, not an alert-worthy failure.

---

### 7 — `NotInitialized`

| Field               | Detail                                                        |
| ------------------- | ------------------------------------------------------------- |
| **When it occurs**  | Any operational call before successful `initialize()`         |
| **Immediate cause** | Admin/token (or related) config missing from instance storage |

This is also the code every admin-gated entrypoint (`set_min_interval`, `set_max_batch_size`, `pause_contract`, whitelist and fee admin functions, …) returns when it is invoked before an admin has been stored, so clients can branch on `7` instead of matching a host panic string.

**Recovery steps**

1. Verify deployment completed and `initialize(token, admin, …)` succeeded.
2. Run post-deploy verification (`contract_health_check` and `npx tsx scripts/health-check.ts`; see [`DEPLOYMENT.md`](DEPLOYMENT.md#post-deployment-health-gates)).
3. Only then open the contract to users/keepers.

**Prevention:** Gate frontend and keeper startup on a successful health/schema check.

---

### 8 — `InsufficientAllowance`

| Field               | Detail                                                                             |
| ------------------- | ---------------------------------------------------------------------------------- |
| **When it occurs**  | Charge, subscribe, or pay-per-use path finds token allowance below required amount |
| **Immediate cause** | SAC `allowance(user → FlowPay)` is too low or spent down                           |

`charge()` and `pay_per_use*()` preflight the allowance against the **gross**
amount before any transfer runs. When a protocol fee is configured the charge
is pulled in two legs (fee → collector, net → merchant) against that same
allowance, so an allowance covering only the fee leg is rejected up front
rather than part-way through. Budget for `amount`, not `amount - fee`.

`batch_charge()` does **not** raise this error: it records
`ChargeResult::AllowanceInsufficient` for that subscriber and continues the
batch. See [`EVENTS.md`](EVENTS.md#batch_charge_skips).

**Recovery steps**

1. Query the token contract allowance for `(from=user, spender=FlowPay)`.
2. Have the user call `approve()` (or increase allowance) for at least one billing cycle — preferably several cycles for recurring plans.
3. Retry `subscribe()` / `charge()` / `pay_per_use()`.

**Prevention:** Prompt users to approve a buffer (e.g. N cycles). Surface low-allowance warnings in the UI before charge day.

---

### 9 — `GracePeriodElapsed`

| Field               | Detail                                                             |
| ------------------- | ------------------------------------------------------------------ |
| **When it occurs**  | Charge attempted after `last_charged + interval + grace_period`    |
| **Immediate cause** | Billing window closed; subscription treated as lapsed for charging |

**Recovery steps**

1. Confirm grace period via admin config / docs.
2. Inform the user the recurring charge window closed; they must **re-subscribe**.
3. For keepers: log the address, remove from retry-until-success loops, and alert if many lapse at once (missed cycles).

**Prevention:** Run keepers more frequently than the shortest interval; monitor cycle latency. See [docs/KEEPER.md](KEEPER.md).

---

### 10 — `MerchantNotWhitelisted`

| Field               | Detail                                                              |
| ------------------- | ------------------------------------------------------------------- |
| **When it occurs**  | Subscribe when whitelist mode is enabled and merchant is not listed |
| **Immediate cause** | `is_whitelist_enabled` and merchant missing from whitelist storage  |

**Recovery steps**

1. Admin: call `add_merchant(merchant)` or disable whitelist with `set_whitelist_enabled(false)` if policy allows.
2. User: retry subscribe after merchant is approved.
3. Confirm whitelist state with read helpers before marketing a merchant publicly.

**Prevention:** Onboard merchants through an admin checklist before listing them in the frontend.

---

### 11 — `SelfReferral`

| Field               | Detail                                    |
| ------------------- | ----------------------------------------- |
| **When it occurs**  | `subscribe()` with `referrer == user`     |
| **Immediate cause** | Referral validation rejects self-referral |

**Recovery steps**

1. Clear the referrer field or supply a different address.
2. Resubmit subscribe.

**Prevention:** Client-side check that referrer ≠ connected wallet.

---

### 12 — `InvalidTokenAddress`

| Field               | Detail                                                         |
| ------------------- | -------------------------------------------------------------- |
| **When it occurs**  | Initialize/subscribe with a non-contract / invalid SAC address |
| **Immediate cause** | Address fails contract/SAC validation                          |

**Recovery steps**

1. Confirm the address is the Stellar Asset Contract (SAC) for the asset, not a random account.
2. Use the network’s published SAC for the token.
3. Retry with the corrected address.

**Prevention:** Hard-code known SAC IDs per network in frontend config.

---

### 13 — `InvalidFeeBps`

| Field               | Detail                              |
| ------------------- | ----------------------------------- |
| **When it occurs**  | Fee proposal/set with `bps > 10000` |
| **Immediate cause** | Basis points outside `[0, 10000]`   |

**Recovery steps**

1. Recalculate fee: `10000` bps = 100%.
2. Propose/commit a value ≤ 10000.
3. Document the intended fee for operators.

**Prevention:** Admin UI max-value validation at 10000.

---

### 14 — `MetadataLabelTooLong`

| Field               | Detail                                                              |
| ------------------- | ------------------------------------------------------------------- |
| **When it occurs**  | `set_metadata` / subscribe-with-metadata label longer than 64 bytes |
| **Immediate cause** | Label byte length > 64                                              |

**Recovery steps**

1. Truncate or shorten the label to ≤ 64 bytes (UTF-8 aware).
2. Retry the metadata write.

**Prevention:** Enforce `label.length` / byte-length limits in the UI.

---

### 15 — `AmountExceedsMaximum`

| Field               | Detail                                         |
| ------------------- | ---------------------------------------------- |
| **When it occurs**  | Payment/subscription amount above protocol max |
| **Immediate cause** | Amount failed `require_valid_amount` max check |

**Recovery steps**

1. Read the configured maximum from docs/admin config.
2. Lower the amount, or (admin) raise the max if the product requires it.
3. Retry the call.

**Prevention:** Display max amount in subscribe/pay forms.

---

### 16 — `SubscriptionNotActive`

| Field               | Detail                                                               |
| ------------------- | -------------------------------------------------------------------- |
| **When it occurs**  | Lifecycle ops (e.g. pause flows) that require an active subscription |
| **Immediate cause** | Subscription state is not active                                     |

**Recovery steps**

1. Read current subscription state.
2. If cancelled, re-subscribe; if paused, use `resume()` where appropriate.
3. Retry the intended operation only when state matches the API contract.

**Prevention:** Disable UI actions that are invalid for the current status machine. See [SUBSCRIBER-LIFECYCLE.md](SUBSCRIBER-LIFECYCLE.md).

---

### 17 — `SubscriptionPaused`

| Field               | Detail                                                                  |
| ------------------- | ----------------------------------------------------------------------- |
| **When it occurs**  | `charge()` / `pay_per_use()` while the user has paused the subscription |
| **Immediate cause** | Pause flag / pause-until state blocks billing                           |

**Recovery steps**

1. User calls `resume()` (when pause expiry / policy allows).
2. Keeper: treat as skip — do not hammer retries.
3. After resume, wait until the next eligible interval before charging.

**Prevention:** Surface paused state clearly in the product UI; keepers map this to `Paused` / skip.

---

### 18 — `ContractPaused`

| Field               | Detail                                                     |
| ------------------- | ---------------------------------------------------------- |
| **When it occurs**  | Sensitive operations while the admin circuit breaker is on |
| **Immediate cause** | Instance `ContractPaused` flag is true                     |

**Recovery steps**

1. Confirm pause via health/status reads.
2. Contact protocol admin / follow incident runbook — only admin can `unpause_contract()`.
3. Keepers should stop cycling and alert (do not spam failed txs).

**Prevention:** Announce maintenance windows; use [keeper incident response](operations/KEEPER-RUNBOOK.md).

---

### 19 — `IntervalTooShort`

| Field               | Detail                                        |
| ------------------- | --------------------------------------------- |
| **When it occurs**  | Interval `< 60` or below admin `min_interval` |
| **Immediate cause** | Floor check in subscribe/validation           |

**Recovery steps**

1. Read `get_min_interval` (or equivalent) and use `interval >= max(60, min_interval)`.
2. Resubmit subscribe/update.

**Prevention:** Fetch min interval at app load and clamp inputs.

---

### 20 — `BatchTooLarge`

| Field               | Detail                                                       |
| ------------------- | ------------------------------------------------------------ |
| **When it occurs**  | `batch_charge` (or related batch APIs) with too many entries |
| **Immediate cause** | Batch length exceeds configured/hard max (typically 100)     |

**Recovery steps**

1. Reduce page size (e.g. `KEEPER_PAGE_SIZE=100` or lower).
2. Split the address list into multiple invocations.
3. Retry each smaller batch.

**Prevention:** Cap keeper page size in config; never exceed contract max.

---

### 21 — `ZeroBalanceAvailable`

| Field               | Detail                                                  |
| ------------------- | ------------------------------------------------------- |
| **When it occurs**  | A merchant calls `withdraw_merchant_revenue` with no accrued revenue. |
| **Immediate cause** | The available withdrawal amount is zero or negative. |

**Recovery steps**

1. Confirm the merchant has accrued revenue before retrying the withdrawal.

---

### 22 — `MerchantFrozen`

| Field               | Detail                                  |
| ------------------- | --------------------------------------- |
| **When it occurs**  | Subscribe to a merchant frozen by admin |
| **Immediate cause** | Merchant freeze flag set                |

**Recovery steps**

1. Choose a different merchant, or wait for admin `unfreeze_merchant()`.
2. Existing subscribers should follow admin guidance (charges may still be gated by other checks).

**Prevention:** Hide frozen merchants in discovery UI; poll freeze status.

---

### 23 — `NoPendingProposal`

| Field               | Detail                                                                    |
| ------------------- | ------------------------------------------------------------------------- |
| **When it occurs**  | Two-step commit (`accept_admin`, fee/grace commit, etc.) with no proposal |
| **Immediate cause** | Temporary proposal storage missing or expired                             |

**Recovery steps**

1. Re-run the propose step (`transfer_admin` / `propose_fee` / `propose_grace_period`, etc.).
2. Complete commit/accept before proposal TTL expires.
3. See [two-step auth](architecture/TWO-STEP-AUTH.md).

**Prevention:** Automate propose→commit within the same ops window; monitor proposal TTL.

---

### 24 — `SubscriptionAlreadyActive`

| Field               | Detail                                                                        |
| ------------------- | ----------------------------------------------------------------------------- |
| **When it occurs**  | `transfer_subscription` to an address that already has an active subscription |
| **Immediate cause** | Target user already holds an active sub                                       |

**Recovery steps**

1. Cancel or transfer away the target’s existing subscription first, **or** choose a different recipient.
2. Retry the transfer.

**Prevention:** Pre-check target subscription state in the UI.

---

### 25 — `DailyLimitExceeded`

| Field               | Detail                                                           |
| ------------------- | ---------------------------------------------------------------- |
| **When it occurs**  | `pay_per_use` would push `DailySpent + amount` over `DailyLimit` |
| **Immediate cause** | User-set daily spending cap                                      |

**Recovery steps**

1. Show remaining room: `DailyLimit - DailySpent`.
2. Wait for temporary storage TTL reset (~24h), or user raises/removes the limit via `set_daily_limit` / `remove_daily_limit`.
3. Retry with a smaller amount if appropriate.

**Prevention:** Display remaining daily budget before confirming pay-per-use. See [DAILY-LIMITS.md](DAILY-LIMITS.md).

---

### 26 — `InvalidFeeCollector`

| Field               | Detail                                                                 |
| ------------------- | ---------------------------------------------------------------------- |
| **When it occurs**  | Fee config uses an invalid collector (e.g. the contract’s own address) |
| **Immediate cause** | Fee module validation rejected collector                               |

**Recovery steps**

1. Set collector to a dedicated treasury/multisig account (not the contract ID).
2. Re-propose and commit the fee.

**Prevention:** Admin tooling blocklist of the contract address as collector.

---

### 27 — `InvalidPauseExpiry`

| Field               | Detail                                                            |
| ------------------- | ----------------------------------------------------------------- |
| **When it occurs**  | `pause_until` / pause APIs with expiry not strictly in the future |
| **Immediate cause** | `expiry_timestamp <= now`                                         |

**Recovery steps**

1. Choose an expiry timestamp strictly greater than current ledger time.
2. Retry the pause call.

**Prevention:** UI date picker minimum = now + 1 minute (or similar).

---

### 28 — `GlobalVolumeExceeded`

| Field               | Detail                                               |
| ------------------- | ---------------------------------------------------- |
| **When it occurs**  | A charge would exceed the protocol global volume cap |
| **Immediate cause** | Global volume accounting hit the configured ceiling  |

**Recovery steps**

1. Admin reviews volume limits and whether to raise or reset per governance.
2. Pause marketing of new high-volume flows until capacity is available.
3. Retry after admin adjustment (if approved).

**Prevention:** Monitor global volume metrics; alert before the ceiling.

---

### 29 — `InvalidBatchSize`

| Field               | Detail                                                                |
| ------------------- | --------------------------------------------------------------------- |
| **When it occurs**  | Admin/config sets an invalid batch size limit at initialize or update |
| **Immediate cause** | Configured batch limit fails validation                               |

**Recovery steps**

1. Use a positive batch size within the allowed range (respect hard max used by `BatchTooLarge`).
2. Re-run initialize/config with a valid value.

**Prevention:** Document allowed batch size range next to deploy scripts.

---

### 30 — `ContractPausedError` (deprecated)

| Field               | Detail                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **When it occurs**  | **Never emitted by the current WASM.** Retained as a deprecated Rust enum variant (code 30) only for source/wire compatibility with clients that published this discriminant before `ContractPaused` (code 18) was standardised as the sole canonical contract-paused error. |
| **Immediate cause** | N/A — all current pause-guarded paths emit `ContractPaused` (code 18).                                                             |

**Recovery steps**

1. If you receive code 30 in production, the WASM being executed is old — upgrade the contract.
2. Update frontend and keeper error maps to treat code 30 as equivalent to `ContractPaused` (18) for backward compatibility.
3. Use code 18 in all new integrations.

**Prevention:** Always use `ContractPaused` (code 18) in integrations; never introduce new callers of code 30.

---

### 32 — `InvalidRecipient`

| Field               | Detail                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| **When it occurs**  | Transfer/withdraw paths with an invalid recipient (e.g. contract address where an account is required) |
| **Immediate cause** | Recipient failed address-type validation                                                               |

**Recovery steps**

1. Use a valid account (or allowed) recipient address.
2. Retry the transfer/withdraw.

**Prevention:** Validate recipient type in the client before building the tx.

---

### 33 — `InvalidVolumeCap`

| Field               | Detail                                                 |
| ------------------- | ------------------------------------------------------ |
| **When it occurs**  | Admin `set_global_volume_cap` with `new_cap <= 0`      |
| **Immediate cause** | Configured hourly volume cap must be strictly positive |

**Recovery steps**

1. Choose a positive cap in stroops.
2. Retry `set_global_volume_cap` as admin.

**Prevention:** Validate `new_cap > 0` in admin tooling. See [`MAINNET-DEPLOYMENT.md`](./MAINNET-DEPLOYMENT.md#2-volume-cap).

---

### 34 — `InvalidFeeBounds`

| Field               | Detail                                                                |
| ------------------- | --------------------------------------------------------------------- |
| **When it occurs**  | Admin `set_fee_bounds` with `min_bps > max_bps` or `max_bps > 10_000` |
| **Immediate cause** | Fee bound range is empty or exceeds 100% (10_000 bps)                 |

**Recovery steps**

1. Choose `min_bps <= max_bps` with `max_bps <= 10000`.
2. Retry `set_fee_bounds` as admin.

**Prevention:** Validate bounds in admin UI before signing. See [`API.md`](./API.md#set_fee_bounds).

---

### 35 — `FeeOutOfBoundsAtCommit`

| Field               | Detail                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| **When it occurs**  | `commit_fee` when pending bps is outside current `[MinFeeBps, MaxFeeBps]`       |
| **Immediate cause** | Bounds were tightened (or never matched) between `propose_fee` and `commit_fee` |

**Recovery steps**

1. Call `get_fee_bounds` and `get_fee` / inspect pending proposal.
2. Either `set_fee_bounds` to include the pending bps, or `propose_fee` again with in-range bps, then `commit_fee`.

**Prevention:** Set bounds before proposing; do not tighten bounds under an in-flight proposal unless that is intended.

---

### 36 — `ArithmeticOverflow`

| Field               | Detail                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **When it occurs**  | A checked operation would leave range: trial extension, fee multiplication, protocol-fee accrual, or global volume accumulation |
| **Immediate cause** | Inputs or accumulated state near the type's limit (`u64::MAX`, `i128::MAX`)                                                     |

**Recovery steps**

1. Do not retry unchanged — the same inputs overflow deterministically.
2. Shrink the offending input (e.g. a smaller `additional_seconds` on `extend_trial`, a smaller amount).
3. If the overflow came from accumulated protocol state rather than the call's
   inputs, escalate: the counter, not the caller, is at its limit.

**Distinct from `28 GlobalVolumeExceeded`:** #28 means the protocol is at its
hourly volume cap (a policy decision, retry next window); #36 means the value
is not representable at all.

**Prevention:** Bound amounts and durations client-side against the documented caps.

---


### 37 — `Reserved37` (deprecated)

Code 37 was skipped when the catalog was extended and has never been emitted by a released WASM. It is now claimed by the deprecated `Reserved37` variant so that no future error can reuse the number and change what existing clients decode. Do not use code 37 in clients or forked contracts; new errors take the next free code. If you see code 37 from a contract, it comes from a custom fork, not the canonical PayFlow WASM.

---

### 38 — `RefundMerchantMismatch`

| Field               | Detail                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| **When it occurs**  | `refund_subscription` called by an address that is not the subscription's merchant              |
| **Immediate cause** | The caller's address does not match `sub.merchant`                                              |

**Recovery steps**

1. Confirm the calling address — only the merchant who received the original subscription payment can issue a refund.
2. Retry with the correct merchant account.

**Prevention:** Validate `caller == sub.merchant` in merchant tooling before signing the tx.

---

### 39 — `RefundAmountMustBePositive`

| Field               | Detail                                                                                |
| ------------------- | ------------------------------------------------------------------------------------- |
| **When it occurs**  | A prorated refund calculation produces a zero or negative amount                     |
| **Immediate cause** | The remaining unused portion of the billing interval rounds down to zero stroops      |

**Recovery steps**

1. Check how much time has elapsed since the last charge — if nearly the full interval has passed, a prorated refund may legitimately be zero.
2. Issue a manual goodwill payment instead if a refund is owed for business reasons.

**Prevention:** Compute the prorated amount off-chain before calling the contract; skip refund calls when the result would be zero.

---

### 40 — `InsufficientMerchantBalance`

| Field               | Detail                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| **When it occurs**  | Prorated refund amount exceeds the merchant's accrued revenue balance on-chain  |
| **Immediate cause** | `merchant_revenue < refund_amount`                                              |

**Recovery steps**

1. Read `get_merchant_revenue` to see the available balance.
2. If insufficient, the merchant should arrange a direct transfer for the difference; the contract refund path cannot pull from outside the accrued balance.
3. Alternatively, wait for additional charges to accumulate revenue before issuing the refund.

**Prevention:** Ensure the merchant has sufficient on-chain accrued revenue before calling the refund entrypoint.

---

### 41 — `CannotClearActiveSubscriber`

| Field               | Detail                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| **When it occurs**  | `clear_subscriber_index_entry` is called on a slot whose occupant still has an active subscription |
| **Immediate cause** | Admin repair refused: the index entry is not stale                                              |

**Recovery steps**

1. Confirm the occupant with `get_subscriber_at(index)` and `get_subscription(user)`.
2. If the subscription should remain live, do **not** clear the slot — keepers still need it.
3. If the subscriber should leave the index, cancel (or otherwise deactivate) first, then retry the repair only if the slot was left un-tombstoned.

**Prevention:** Use this repair only for stale/corrupt slots, never as a substitute for `cancel()`.

---

### 42 — `SchemaMigrationRequired`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `migration::require_current_version` panics because `get_schema_version() < CURRENT_VERSION` (3). Intended on **new subscription-blob writes** (`subscribe` / `subscribe_with_metadata` via `subscribe_inner`). |
| **Immediate cause** | On-chain schema has not finished catch-up after a WASM upgrade (or a fresh instance that has never been migrated). This is the **write-denial safety rail**, not a client validation bug. |
| **Invariant**       | Documented on `require_current_version` in [`contract/src/migration.rs`](../contract/src/migration.rs): mixed-version `Subscription` blobs must not be created while operators are still paging `migrate()`. |

**Recovery steps**

Follow the canonical operator procedure in [`DEPLOYMENT.md` — SchemaMigrationRequired (error 42)](DEPLOYMENT.md#schemamigrationrequired-error-42). In short:

1. Read `get_schema_version` (expect 0, 1, or 2 while blocked).
2. As **admin**, page `get_subscriber_page` and call `migrate --users '[...]'` until version is **3**.
3. Retry the subscribe call.

`migrate` itself is **not** blocked by this error (`require_admin` only). Other admin paths (pause, whitelist, two-step upgrade, fee propose/commit) also do not call `require_current_version`.

**Prevention:** After every layout-changing WASM commit, finish paged `migrate` and confirm `get_schema_version() == 3` before opening subscribe to users. See [`DEPLOYMENT.md` — State Migration](DEPLOYMENT.md#state-migration).

---


### 43 — `ResumeGraceLapsed`

| Field               | Detail                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| **When it occurs**  | `resume()` is called after the subscription's grace window has already closed                           |
| **Immediate cause** | The time elapsed since `last_charged + interval` exceeds the configured grace period                    |

If the grace window closes while a subscription is paused, the subscription is no longer chargeable. `resume()` is rejected to prevent false recoverability signals — the only valid exit is `cancel()` followed by a fresh `subscribe()`.

**Recovery steps**

1. Confirm grace period config via `get_grace_period()`.
2. Inform the user: the subscription has lapsed and cannot be resumed; they must re-subscribe.
3. Remove the address from keeper charge queues.

**Prevention:** Notify users before a paused subscription's grace window closes (use indexer events + `get_next_charge_at`).

---

### 44 — `AdminAlreadySet`

| Field               | Detail                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------- |
| **When it occurs**  | `set_initial_admin` is called after an admin address is already stored                        |
| **Immediate cause** | Instance storage already holds the `Admin` key                                                |

This is distinct from `AlreadyInitialized` (code 1), which guards the full `initialize()` entrypoint (token + admin together). Code 44 covers only the narrow `set_initial_admin` bootstrap path.

**Recovery steps**

1. Use `transfer_admin` / `accept_admin` to change admin after the contract is live.
2. Do not retry `set_initial_admin` on a live instance.

**Prevention:** Call `set_initial_admin` only once during bootstrapping; persist the admin address before calling.

---

### 45 — `NoPendingAdmin`

| Field               | Detail                                                                            |
| ------------------- | --------------------------------------------------------------------------------- |
| **When it occurs**  | `accept_admin` is called when no staged admin transfer is pending                 |
| **Immediate cause** | `PendingAdmin` instance key is absent — either expired or never set               |

**Recovery steps**

1. Re-run `transfer_admin(new_admin)` to stage a new transfer.
2. Call `accept_admin()` from the new admin address before the proposal TTL expires (~24 hours).

**Prevention:** Complete the `transfer_admin` → `accept_admin` flow within one window; automate in tooling. See [architecture/TWO-STEP-AUTH.md](architecture/TWO-STEP-AUTH.md).

---

### 46 — `IntervalExceedsMaximum`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe()` or `subscribe_with_metadata()` is called with an `interval` > `MAX_SUBSCRIPTION_INTERVAL` (12 623 040 000 s ≈ 400 years). |
| **Immediate cause** | `validate_interval` rejects the value before any state is written. |
| **Why it exists**   | Soroban timestamps are `u64` Unix seconds. Adding a near-`u64::MAX` interval to `last_charged` overflows, causing every charge call for that subscription to abort — and inside `batch_charge` that abort can skip the entire batch (a self-inflicted DoS / keeper hazard). The cap keeps all timestamp arithmetic safe. |

**Recovery steps**

1. Reduce the interval to at most `12_623_040_000` (about 400 years).
2. If you truly need a longer billing cycle (unusual), discuss protocol governance — the constant is a compile-time value in `lib.rs`.
3. For **legacy subscriptions** created before this cap was enforced (e.g. via direct storage injection in tests), the subscription can still be cancelled via `cancel(user)`; it cannot be charged. Re-subscribe with a valid interval to restore chargeability.

**Prevention:** Validate the interval on the client side before calling `subscribe`. The maximum is exported as `MAX_SUBSCRIPTION_INTERVAL` in the contract source and documented in [`docs/LIMITS.md`](LIMITS.md).

---

### 47 — `FreezeReasonTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `freeze_merchant()` receives a reason longer than 128 bytes for a merchant that is not already frozen. |
| **Immediate cause** | Freeze-reason validation rejects the input before writing freeze state or emitting an event. |

**Recovery steps**

1. Shorten the merchant freeze reason to at most 128 UTF-8 bytes.
2. Retry `freeze_merchant()` as the admin.

**Prevention:** Validate the UTF-8 byte length in admin tooling. Subscription labels have a separate 64-byte limit and continue to use code 14 (`MetadataLabelTooLong`). An already-frozen merchant remains an idempotent no-op.

---

### 48 — `TrialExtensionExceedsMaximum`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `extend_trial()` adds more than `MAX_TRIAL_EXTENSION` (90 days) in one call, or would push `last_charged` past `now + MAX_TOTAL_TRIAL` (365 days). |
| **Immediate cause** | The bounded trial policy rejects the extension before writing storage or emitting `trial_extended`. |

**Recovery steps**

1. Retry with `additional_seconds <= MAX_TRIAL_EXTENSION`.
2. If the total-trial cap is already reached, wait until the current trial elapses instead of chaining more extensions.

---

### 49 — `SkipCooldownActive`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `skip_next_charge()` is called again before one full billing interval has elapsed since the last skip. |
| **Immediate cause** | The per-subscriber `last_skip_at` cooldown guard in `BillingState` rejects the call. |

**Recovery steps**

1. Wait until `last_skip_at + interval`.
2. Retry `skip_next_charge()`; each accepted call advances the schedule by exactly one interval.

---

### 50 — `NoLastChargeToRefund`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `refund_last_charge()` is called when no scheduled `charge` has been recorded, or the recorded charge was already refunded. |
| **Immediate cause** | The `BillingState` last-charge snapshot is absent; the record is cleared after a successful refund to prevent double refunds. |

**Recovery steps**

1. Confirm a scheduled `charge` or `batch_charge` has succeeded for the subscriber.
2. Refund only once per charge; a new charge creates a new refundable snapshot.
### 51 — `TrialAlreadyUsed`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe` or `subscribe_with_referral` requests a trial for a (user, merchant) pair that already used its one trial. |
| **Immediate cause** | The `TrialUsed(user, merchant)` marker is written when a trial is granted and survives cancel and re-subscribe. |

**Recovery steps**

1. Re-subscribe with `trial_duration = 0` (no trial) to start paid billing immediately.
2. Pick a different merchant if a fresh trial is wanted.

### 52 — `MigrationIncomplete`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `finalize_migration` is called before `expected_total` accounts have been migrated. |
| **Immediate cause** | Fewer accounts have been processed by `migrate` than the operator-supplied total. |

**Recovery steps**

1. Call `migrate` with the remaining accounts until the migrated count reaches `expected_total`.
2. Retry `finalize_migration`; repeated calls after completion are no-ops.

### 53 — `InvalidKeeperTipBps`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_keeper_tip_bps` is called with a value above the 5000 bps cap (half of the protocol fee). |
| **Immediate cause** | The requested tip exceeds `MAX_KEEPER_TIP_BPS`; nothing is stored. |

**Recovery steps**

1. Choose a value from 0 to 5000.
2. Call `set_keeper_tip_bps` again.

### 54 — `InvalidAdminAddress`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `transfer_admin(new_admin)` targets the current admin or the contract itself. |
| **Immediate cause** | The proposed address would make the two-step handoff a no-op or leave no usable account to call `accept_admin()`. |

**Recovery steps**

1. Choose a reachable account or multisig that differs from both the current admin and the FlowPay contract address.
2. Call `transfer_admin(new_admin)` again, then have the proposed address call `accept_admin()`.

**Prevention:** Verify the proposed address during the admin-rotation preflight. See [the two-step admin playbooks](operations/TWO-STEP-ADMIN-PLAYBOOKS.md#playbook-c--admin-rotation).

### 55 — `InvalidMerchantFeeBps`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | A merchant fee override or referral reward policy is outside the configured protocol fee bounds. |
| **Immediate cause** | The requested basis points are below the minimum or above the maximum set by `set_fee_bounds`. |

**Recovery steps**

1. Read the bounds with `get_fee_bounds`.
2. Resubmit a value within them.

### 56 — `SubscriptionIdAlreadyExists`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | A live record already occupies the next allocated subscription ID. |
| **Immediate cause** | The per-user ID counter points at an ID that is already stored (for example after a partial migration). |

**Recovery steps**

1. Do not retry blindly; inspect `get_subscription_ids` for the user.
2. Contact the admin so the counter can be reconciled before subscribing again.

### 57 — `Unauthorized`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | An emergency entrypoint named an actor that is neither the operator nor the admin. |
| **Immediate cause** | The `actor` argument does not match the configured operator or the admin. |

**Recovery steps**

1. Call as the operator (or the admin).
2. Check the configured operator with `get_operator`.

### 58 — `NonceAlreadyUsed`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `pay_per_use_with_nonce` is replayed with a (user, nonce) pair that was already recorded. |
| **Immediate cause** | The nonce is stored in temporary storage; replaying it is rejected so the charge is not applied twice. |

**Recovery steps**

1. Treat the earlier call as the result; do not retry with the same nonce.
2. Use a fresh nonce for a genuinely new payment.

### 59 — `InvalidOperatorAddress`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_operator` is called with the contract's own address. |
| **Immediate cause** | An operator that is the contract itself could never authorize a call. |

**Recovery steps**

1. Choose an externally owned account or multisig.
2. Call `set_operator` again.

### 60 — `PauseExceedsMaxDuration`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `pause_until` is called with an expiry further away than the admin-configured `max_pause_seconds`. |
| **Immediate cause** | A non-zero cap is set and `expiry - now` exceeds it. |

**Recovery steps**

1. Read the cap with `get_max_pause_seconds`.
2. Choose an earlier expiry, or ask the admin to raise the cap.

### 61 — `InvalidEndCondition`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe_with_end_conditions` is called with `max_cycles = Some(0)` or an `end_at` that is not in the future. |
| **Immediate cause** | The terms would end the subscription before any charge could happen. |

**Recovery steps**

1. Use `max_cycles >= 1` and an `end_at` later than the current ledger time.
2. Call `subscribe_with_end_conditions` again.

### 64 — `PauseReasonTooLong`
### 62 — `PlanNotFound`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe_to_plan`, `update_plan`, or `deprecate_plan` is called for a `(merchant, plan_id)` with no stored plan. |
| **Immediate cause** | The plan ID is wrong, the merchant address is wrong, or the plan entry has archived. |

**Recovery steps**

1. Read the plan with `get_plan(merchant, plan_id)` to confirm the ID and merchant.
2. Ask the merchant to publish the plan, or subscribe with `subscribe`.

### 63 — `PlanAlreadyExists`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `create_plan` is called with a `(merchant, plan_id)` that already has a record, including a deprecated one. |
| **Immediate cause** | Plan IDs are unique per merchant and are never reused. |

**Recovery steps**

1. Read the existing plan with `get_plan`.
2. Choose a new `plan_id`, or update the existing plan with `update_plan` if it is active.

### 64 — `PlanDeprecated`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe_to_plan` or `update_plan` targets a plan that `deprecate_plan` has retired. |
| **Immediate cause** | The merchant stopped new subscribers or changes for this plan ID. Existing subscriptions keep their terms and keep charging. |

**Recovery steps**

1. Read the plan with `get_plan` and check `deprecated`.
2. Subscribe to a newer plan ID from the same merchant, or use `subscribe`.
### 62 — `AmountBelowMinimum`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | A recurring amount or pay-per-use payment is below the configured `get_min_amount()` floor. |
| **Immediate cause** | The amount is lower than the administrator-configured contract-wide minimum (default: 1 token base unit). |

**Recovery steps**

1. Read `get_min_amount()` and submit an amount at least that large.
2. For an existing subscription, ask the admin to update its recurring amount if it should meet a newly raised floor.

### 67 — `AdditionalSubscriptionLimitReached`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `subscribe_additional` is called when the subscriber already has `MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER` allocated additional subscription IDs. |
| **Immediate cause** | The per-user allocator would exceed the cap. Cancelled records still count because their storage entries remain. |

**Recovery steps**

1. Reuse or update an existing subscription instead of creating another one.
2. Use a different subscriber account if more independent subscriptions are needed.

### 65 — `MerchantNameTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_merchant_profile` receives a display name longer than `MAX_MERCHANT_NAME_LEN` (64 bytes). |
| **Immediate cause** | The profile name exceeds its byte cap. |

**Recovery steps**

1. Shorten the display name to at most 64 bytes.
2. Call `set_merchant_profile` again.

### 66 — `MerchantMetadataHashTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_merchant_profile` receives a metadata hash longer than `MAX_MERCHANT_METADATA_HASH_LEN` (128 bytes). |
| **Immediate cause** | The metadata hash exceeds its byte cap. |

**Recovery steps**

1. Shorten the metadata hash to at most 128 bytes.
2. Call `set_merchant_profile` again.

### 63 — `PendingProposalExpired`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `commit_fee` is called after the temporary `PendingFee` entry expired (`PENDING_PROPOSAL_TTL_LEDGERS` = 17,280 ledgers after `propose_fee`). |
| **Immediate cause** | The instance marker `PendingFeeExpiresAt` records that the proposal's commit window has passed. Distinct from `NoPendingProposal` (23), which means no proposal was staged. |

**Recovery steps**

1. Confirm with `get_fee` that the live fee is still the old value.
2. Re-run `propose_fee` with the intended collector and bps, then `commit_fee` promptly.
3. Budget the propose → verify → commit ceremony inside one ~24-hour window; see [two-step admin playbooks](operations/TWO-STEP-ADMIN-PLAYBOOKS.md).

**Prevention:** Do not stage a fee proposal until the collector, bps, and bounds review are ready. Re-proposing overwrites the marker and restarts the TTL window.

### 64 — `ReferralRewardAlreadyWithdrawn`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `refund_last_charge_by_id` targets a charge whose referral reward has already been withdrawn. |
| **Immediate cause** | Reversing the charge would leave the referrer with a paid reward while removing the corresponding protocol-fee accounting. |

**Recovery:** The merchant can issue a separate goodwill payment. The contract keeps the original charge and referral records intact.

---
### 64 — `PauseReasonTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `pause_contract_with_reason` or `set_paused_as_with_reason(..., paused = true)` receives a `Some(reason)` longer than `MAX_PAUSE_REASON_BYTES` (128 bytes). |
| **Immediate cause** | The optional operator reason would exceed the same byte length cap as a merchant freeze reason. |

**Recovery steps**

1. Shorten the reason to at most 128 bytes (UTF-8 byte length, not character count).
2. Resubmit the pause call, or pass `null` to omit the reason.

**Prevention:** Keep incident notes in the incident record and pass only a short summary on-chain; `get_pause_reason` returns the stored reason.

### 65 — `MerchantNameTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_merchant_profile` is called with a display name longer than 64 bytes. |
| **Immediate cause** | The profile name exceeds `MAX_MERCHANT_NAME_LEN`. |

**Recovery steps**

1. Shorten the display name to 64 bytes or fewer.
2. Call `set_merchant_profile` again.

### 66 — `MerchantMetadataHashTooLong`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_merchant_profile` is called with a metadata hash longer than 128 bytes. |
| **Immediate cause** | The metadata hash exceeds `MAX_MERCHANT_METADATA_HASH_LEN`. |

**Recovery steps**

1. Shorten the metadata pointer (for example, use a hash or short URL) to 128 bytes or fewer.
2. Call `set_merchant_profile` again.

### 64 — `InvalidGracePeriodBounds`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_grace_period_bounds` is called with `min_seconds > max_seconds` or a `max_seconds` above `u64::MAX / 2`. |
| **Immediate cause** | The admin-configured merchant override range is inverted or too large for overflow-safe grace math. |

**Recovery steps**

1. Read the current range with `get_grace_period_bounds`.
2. Pass an inclusive range with `min_seconds <= max_seconds <= u64::MAX / 2`.

### 65 — `MerchantGracePeriodOutOfBounds`

| Field               | Detail |
| ------------------- | ------ |
| **When it occurs**  | `set_merchant_grace_period` is called with `Some(seconds)` outside the admin-configured bounds. |
| **Immediate cause** | The merchant requested a grace period below the minimum or above the maximum allowed. |

**Recovery steps**

1. Read the allowed range with `get_grace_period_bounds`.
2. Retry with a value inside the range, or pass `None` to clear the override and inherit the contract-wide grace period.

---

## Error Categories

| Category       | Codes                                                        | Typical owners                |
| -------------- | ------------------------------------------------------------ | ----------------------------- |
| Auth / access  | 8, 10, 22, 57                                                | User + admin                  |
| State          | 1, 4, 5, 7, 16, 17, 18, 21, 23, 24, 30, 36, 41, 42, 44, 45, 50, 51, 52, 56, 58, 63 | Deployer, user, admin, keeper |
| Validation     | 2, 3, 11, 12, 13, 14, 19, 26, 27, 29, 32, 33, 34, 35, 38, 39, 46, 47, 48, 53, 54, 55, 59, 61, 62, 64, 65 | Client / admin tooling   |
| Validation     | 2, 3, 11, 12, 13, 14, 19, 26, 27, 29, 32, 33, 34, 35, 38, 39, 46, 47, 48, 53, 54, 55, 59, 61, 62, 64, 65, 66 | Client / admin tooling   |
| Limit / timing | 6, 9, 15, 20, 25, 28, 40, 49, 60                             | Keeper + user                 |

---

## Common Error Scenarios

### Scenario A — Subscription charge fails

**Symptoms:** Single `charge(user)` panics, or `batch_charge` returns non-`Charged` for a user.

**Walkthrough**

1. Decode the contract error code (or `ChargeResult` variant for batch).
2. Map with this playbook:
   - `6 IntervalNotElapsed` → wait; not a user bug.
   - `8 InsufficientAllowance` → user must re-approve.
   - `9 GracePeriodElapsed` → user must re-subscribe; investigate keeper lag.
   - `17 SubscriptionPaused` → user must resume.
   - `18` / `30` → protocol paused; stop retries.
   - `5` / `4` → inactive or missing; remove from queue.
3. Fix the root cause, then retry **once**.
4. If still failing, capture tx hash, user address, ledger time, and escalate.

### Scenario B — User can't subscribe

**Symptoms:** `subscribe()` / `subscribe_with_metadata()` fails in wallet.

**Walkthrough**

1. Check code:
   - `2` / `3` / `19` → fix amount/interval inputs.
   - `46` → interval above the 400-year cap; reduce interval.
   - `8` → approve token allowance first (and fund balance).
   - `10` / `22` → merchant not allowed / frozen.
   - `11` → bad referrer.
   - `12` → wrong SAC.
   - `7` / `18` / `30` → protocol not ready or paused.
2. Confirm network (testnet vs mainnet) and contract ID in frontend env.
3. Retry after the specific fix; avoid blind re-signs.

---

## Keeper Operators (`batch_charge`)

`batch_charge` is designed so **per-user failures should not abort the whole batch** when returned as `ChargeResult`. Full transaction panics (e.g. `BatchTooLarge`, `ContractPaused`) abort the invocation.

| Error / result                                 | Keeper action                               | Alert?              |
| ---------------------------------------------- | ------------------------------------------- | ------------------- |
| Interval not elapsed / Skipped                 | Continue; normal                            | No                  |
| InsufficientAllowance                          | Log user; optional user notify webhook      | Low                 |
| GracePeriodElapsed                             | Log + count; investigate cycle lag if spike | Yes if spike        |
| SubscriptionPaused / Inactive / None           | Skip; prune index cache                     | No                  |
| BatchTooLarge (20)                             | Lower page size; split batch                | Yes                 |
| ContractPaused (18) / ContractPausedError (30) | **Stop** the loop; page on-call             | Critical            |
| RPC / timeout                                  | Retry with backoff; failover RPC            | Yes after N retries |

**Recovery checklist for keepers**

1. Parse error code from logs / simulation.
2. Apply the table above — never infinite-retry grace or pause errors.
3. For DLQ / advanced failover, see [operations/KEEPER-RUNBOOK.md](operations/KEEPER-RUNBOOK.md) and [KEEPER.md](KEEPER.md).

---

## Frontend Developers

### Show to the user (user-facing copy)

| Codes        | Guidance                                                      |
| ------------ | ------------------------------------------------------------- |
| 8            | “Increase your token allowance and try again.”                |
| 9            | “This subscription lapsed. Please subscribe again.”           |
| 11           | “You cannot refer yourself.”                                  |
| 14           | “Label must be 64 bytes or fewer.”                            |
| 47           | “Merchant freeze reason must be 128 bytes or fewer.”          |
| 48           | “Trial extension exceeds the maximum allowed duration.”       |
| 49           | “You can only skip one billing cycle per interval.”           |
| 50           | “There is no charge available to refund.”                     |
| 52           | “Storage migration is not finished yet; process every account first.” |
| 53           | “Keeper tip must be at most 5000 bps (half of the protocol fee).” |
| 54           | “Choose an admin address different from the current admin and contract.” |
| 55           | “Merchant fee must be within the configured protocol fee bounds.” |
| 59           | “Operator cannot be the contract address.” |
| 17           | “Resume your subscription to continue.”                       |
| 22           | “This merchant is temporarily unavailable.”                   |
| 24           | “Destination already has an active subscription.”             |
| 25           | “Daily spending limit reached. Try a smaller amount or wait.” |
| 27           | “Pick a pause end time in the future.”                        |
| 2, 3, 15, 19 | Inline field validation messages                              |

### Handle silently or as soft status (no scary toast)

| Codes                           | Guidance                                              |
| ------------------------------- | ----------------------------------------------------- |
| 6                               | Expected when polling early — show “Next charge at …” |
| 4, 5                            | Reflect empty/cancelled state in UI                   |
| Keeper-only Skipped equivalents | Do not surface as errors                              |

### Escalate / maintenance banner (not “you did something wrong”)

| Codes     | Guidance                                                  |
| --------- | --------------------------------------------------------- |
| 7, 18, 42 | “Service temporarily unavailable.” (42 = schema migration in progress — operators: [`DEPLOYMENT.md`](DEPLOYMENT.md#schemamigrationrequired-error-42)) |
| 10        | “Merchant pending approval.”                              |
| 28        | “Protocol capacity reached; try later.”                   |
| 20, 29    | Operator/config bugs — log to telemetry, don’t blame user |

Always map numeric Soroban contract errors to this document before inventing new copy.

---

## Related

- Contract source: [`contract/src/errors.rs`](../contract/src/errors.rs)
- Schema write-denial invariant: [`docs/DEPLOYMENT.md` — SchemaMigrationRequired](DEPLOYMENT.md#schemamigrationrequired-error-42) (`contract/src/migration.rs`)
- Troubleshooting runbook: [`docs/operations/TROUBLESHOOTING.md`](operations/TROUBLESHOOTING.md)
- Keeper guide: [`docs/KEEPER.md`](KEEPER.md)
- API reference: [`docs/API.md`](API.md)
- Security model: [`docs/security/SECURITY-MODEL.md`](security/SECURITY-MODEL.md)
