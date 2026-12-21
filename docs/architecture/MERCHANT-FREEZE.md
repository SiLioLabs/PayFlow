# Merchant Freeze Behaviour

A frozen merchant cannot accept **new** subscriptions. Existing subscribers keep
their normal lifecycle: charges, pay-per-use payments, pauses, cancellations,
and refunds still work. The merchant can still withdraw revenue and change its
own settings. Freeze is per merchant and independent of the global contract
pause.

- State: `DataKey::MerchantFrozen(merchant)` plus optional freeze reason in
  `contract/src/whitelist.rs`.
- Control: admin `freeze_merchant` / `unfreeze_merchant`.
- Enforcement: `prepare_subscription` in `contract/src/lib.rs` checks
  `whitelist::is_frozen` and panics with `ContractError::MerchantFrozen` (22).
  No other entrypoint checks the frozen flag.
- Matrix test: `contract/src/test/test_freeze_matrix.rs`.

## Freeze matrix

Every row below has a matching row in `contract/src/test/test_freeze_matrix.rs`. A
failing test row names its function in the assertion message. Read-only
getters are never blocked; the table lists the read and preflight entrypoints
covered by the matrix.

| Entrypoint | While merchant frozen | Notes |
| --- | --- | --- |
| `subscribe` | **Blocked** (`MerchantFrozen`, 22) | New subscriptions are refused. |
| `subscribe_with_metadata` | **Blocked** (`MerchantFrozen`, 22) | Same as `subscribe`. |
| `subscribe_with_end_conditions` | **Blocked** (`MerchantFrozen`, 22) | Same as `subscribe`. |
| `subscribe_additional` | **Blocked** (`MerchantFrozen`, 22) | No new additional subscription for a frozen merchant. |
| `charge` | Allowed | Existing subscribers keep being billed. |
| `charge_with_tip` | Allowed | Same as `charge`. |
| `charge_subscription` | Allowed | Existing additional subscriptions keep being billed. |
| `batch_charge` | Allowed | Per-user results are unchanged; freeze does not block charges. |
| `pay_per_use` | Allowed | Existing subscribers can keep paying per use. |
| `pay_per_use_to` | Allowed | Explicit recipient, including the frozen merchant. |
| `pay_per_use_with_nonce` | Allowed | Replay protection still applies. |
| `pay_per_use_subscription` | Allowed | Existing additional subscriptions can pay per use. |
| `cancel` | Allowed | **Exit path.** Always available to the subscriber. |
| `cancel_subscription` | Allowed | **Exit path** for additional subscriptions. |
| `batch_cancel` | Allowed | Cancels the subscription and returns `CancelResult::MerchantFrozen` (4) for the frozen merchant. |
| `pause` | Allowed | Subscriber-owned state. |
| `pause_until` | Allowed | Subscriber-owned state. |
| `resume` | Allowed | Subscriber-owned state. |
| `batch_pause_subscriptions` | Allowed | Admin batch action; not guarded by freeze. |
| `extend_trial` | Allowed | Subscriber schedule change. |
| `skip_next_charge` | Allowed | Subscriber schedule change. |
| `refund_last_charge` | Allowed | Merchant can refund the last charge. |
| `cancel_and_refund_prorated` | Allowed | **Exit path.** Cancels and refunds the unused portion. |
| `set_subscription_amount` | Allowed | Admin edit; not guarded by freeze. |
| `set_subscription_interval` | Allowed | Admin edit; not guarded by freeze. |
| `transfer_subscription` | Allowed | Subscriber can move the subscription to another owner. |
| `set_metadata` | Allowed | Subscriber-owned label. |
| `withdraw_merchant_revenue` | Allowed | Merchant can withdraw accrued revenue. |
| `set_merchant_fee_recipient` | Allowed | `freeze_merchant` clears the recipient; the merchant can set it again. |
| `set_merchant_max_per_use` | Allowed | Merchant configuration still works. |
| `extend_subscription_ttl` | Allowed | Maintenance only. |
| `bump_subscription` | Allowed | Maintenance only. |
| `batch_extend_subscription_ttl` | Allowed | Maintenance only. |
| `freeze_merchant` | Allowed | Idempotent for an already frozen merchant. |
| `unfreeze_merchant` | Allowed | Clears the freeze; `subscribe` works again. |
| `simulate_charge` | Allowed (would succeed when due) | Dry run; freeze does not change the result. |
| `get_batch_charge_estimate` | Allowed (`Charged` when due) | Dry run; freeze does not change the result. |
| `get_subscription_health` | Allowed | Reports the subscription as active and funded. |
| `get_merchant_statuses` | Allowed | Reports `frozen = true`. |
| `get_next_charge_batch` | Allowed | Frozen merchants' due subscribers stay in the batch. |
| `get_merchant_revenue` | Allowed | Revenue accrued before the freeze is still readable. |
| `get_subscription` | Allowed | Read-only. |
| `get_subscription_by_id` | Allowed | Read-only. |
| `is_merchant_frozen` | Allowed | Returns `true`. |

Admin and configuration entrypoints outside this table (fees, whitelist,
upgrade, TTL and batch maintenance, pause controls) have no frozen check either;
they behave as documented in the pause matrix in
[`docs/spec/LIFECYCLE-SPEC.md`](../spec/LIFECYCLE-SPEC.md#pause-matrix) when
the contract is not paused.

## Design rule

Freeze is a **new-business gate**, not a payment kill switch. It prevents a
merchant from taking new subscribers while letting existing subscribers and
the merchant finish or exit their existing relationship. It also does not trap
funds: the merchant can still withdraw revenue and subscribers can still cancel
or refund.
