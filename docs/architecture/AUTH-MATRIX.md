# Authorisation Matrix

This table lists every state-changing public entrypoint of `FlowPay` and the
address that must authorise it. It mirrors `contract/src/test/test_auth_matrix.rs`.

The matrix test runs each row with:

1. only a wrong signer (a stranger) authorised — the call must fail at the host
   authorisation check;
2. each required signer omitted in turn, with the other required signers and a
   stranger authorised — the call must fail;
3. all expected signers authorised — the call must succeed.

Permissionless rows (`None`) are checked to succeed with no auth and with an
unrelated signer's auth present. `*_as` rows show the operator; the
contract also accepts the admin for those rows.

Read-only getters, `is_*` queries, `simulate_*` dry runs and
`contract_health_check` are not in this matrix; they require no auth.
`get_batch_charge_estimate` is included as permissionless because it can write
subscription state on auto-resume.

The test also reads the public functions from `contract/src/lib.rs` and fails
when a new entrypoint is missing from the matrix or the explicit read-only list.

## Signers

| Signer | Address that must authorise |
| --- | --- |
| `None` | No auth required (permissionless). |
| `Admin` | Current contract admin (`get_admin`). |
| `User` | The `user` argument (the subscriber). |
| `Merchant` | The `merchant` argument. |
| `Keeper` | The `keeper` argument of `charge_with_tip`. |
| `Referrer` | The `referrer` argument of `withdraw_referral_rewards`. |
| `PendingAdmin` | The pending admin created by `transfer_admin`. |
| `Operator or Admin` | The `actor` argument, which must equal the configured operator or admin. |
| `User + Merchant` | Both the `user` and `merchant` arguments. |
| `User + New user` | Both the `user` and `new_user` arguments. |

## State-changing entrypoints

| Function | Expected signer |
| --- | --- |
| `initialize` | `Admin` (the `admin` argument being stored) |
| `bump_instance_ttl` | `None` |
| `set_max_batch_size` | `Admin` |
| `set_max_whitelist_batch_size` | `Admin` |
| `get_batch_charge_estimate` | `None` |
| `subscribe` | `User` |
| `subscribe_with_metadata` | `User` |
| `subscribe_with_end_conditions` | `User` |
| `charge` | `None` |
| `subscribe_additional` | `User` |
| `charge_subscription` | `None` |
| `pay_per_use_subscription` | `User` |
| `cancel_subscription` | `User` |
| `bump_subscription_by_id` | `None` |
| `charge_with_tip` | `Keeper` |
| `set_keeper_tip_bps` | `Admin` |
| `extend_subscription_ttl` | `None` |
| `bump_subscription` | `None` |
| `batch_extend_subscription_ttl` | `None` |
| `pay_per_use` | `User` |
| `pay_per_use_to` | `User` |
| `pay_per_use_with_nonce` | `User` |
| `cancel` | `User` |
| `extend_trial` | `User` |
| `cancel_and_refund_prorated` | `User + Merchant` |
| `refund_last_charge` | `Merchant` |
| `skip_next_charge` | `User` |
| `pause` | `User` |
| `pause_until` | `User` |
| `resume` | `User` |
| `batch_pause_subscriptions` | `Admin` |
| `batch_cancel` | `Admin` |
| `transfer_admin` | `Admin` |
| `accept_admin` | `PendingAdmin` |
| `propose_upgrade` | `Admin` |
| `cancel_pending_upgrade` | `Admin` |
| `commit_upgrade` | `Admin` |
| `clear_fee` | `Admin` |
| `propose_grace_period` | `Admin` |
| `commit_grace_period` | `Admin` |
| `set_subscription_amount` | `Admin` |
| `set_subscription_interval` | `Admin` |
| `set_min_interval` | `Admin` |
| `add_merchant` | `Admin` |
| `remove_merchant` | `Admin` |
| `whitelist_batch_add` | `Admin` |
| `whitelist_batch_remove` | `Admin` |
| `set_whitelist_enabled` | `Admin` |
| `set_merchant_fee_recipient` | `Merchant` |
| `set_merchant_fee_bps` | `Admin` |
| `set_merchant_max_per_use` | `Merchant` |
| `freeze_merchant` | `Admin` |
| `unfreeze_merchant` | `Admin` |
| `freeze_merchant_as` | `Operator or Admin` |
| `unfreeze_merchant_as` | `Operator or Admin` |
| `bump_merchant_revenue_day` | `None` |
| `prune_merchant_revenue_days` | `Admin` |
| `propose_fee` | `Admin` |
| `commit_fee` | `Admin` |
| `batch_charge` | `None` |
| `extend_subscriber_index_ttl` | `Admin` |
| `extend_merchant_state_ttl` | `Admin` |
| `clear_subscriber_index_entry` | `Admin` |
| `withdraw_merchant_revenue` | `Merchant` |
| `clear_merchant_revenue_history` | `Admin` |
| `reset_merchant_revenue` | `Admin` |
| `set_daily_limit` | `User` |
| `remove_daily_limit` | `User` |
| `set_referral_reward_policy` | `Admin` |
| `withdraw_referral_rewards` | `Referrer` |
| `migrate` | `Admin` |
| `finalize_migration` | `Admin` |
| `set_metadata` | `User` |
| `clear_metadata` | `User` |
| `pause_contract` | `Admin` |
| `unpause_contract` | `Admin` |
| `set_contract_paused_as` | `Operator or Admin` |
| `set_operator` | `Admin` |
| `set_initial_admin` | `Admin` (the `admin` argument being stored) |
| `clear_charge_history` | `Admin` |
| `prune_charge_history` | `Admin` |
| `transfer_subscription` | `User + New user` |
| `set_global_volume_cap` | `Admin` |
| `set_max_pause_seconds` | `Admin` |
| `set_fee_bounds` | `Admin` |
| `subscribe_with_params` | `User` |
| `set_min_amount` | `Admin` |
| `set_merchant_profile` | `Merchant` |
| `pause_contract_with_reason` | `Admin` |
| `set_paused_as_with_reason` | `Operator or Admin` |
