# Subscriber Lifecycle Guide

This guide walks through every stage of a subscriber's journey in FlowPay —
from first subscription through pay-per-use, skipping charges, managing
multiple subscriptions, and cancellation.

For raw function signatures, parameter types, and return values see
[API.md](API.md).

---

## Table of Contents

1. [Creating a subscription](#1-creating-a-subscription)
2. [Adding a second subscription (subscribe_additional)](#2-adding-a-second-subscription-subscribe_additional)
3. [Per-ID subscriptions](#3-per-id-subscriptions)
4. [Instant pay-per-use](#4-instant-pay-per-use)
5. [Pay-per-use with idempotency nonce (pay_per_use_with_nonce)](#5-pay-per-use-with-idempotency-nonce-pay_per_use_with_nonce)
6. [Skipping the next charge (skip_next_charge)](#6-skipping-the-next-charge-skip_next_charge)
7. [Refunding the last charge (refund_last_charge)](#7-refunding-the-last-charge-refund_last_charge)
8. [Pausing and resuming](#8-pausing-and-resuming)
9. [Cancellation](#9-cancellation)

---

## 1. Creating a subscription

Before subscribing, the user must approve the FlowPay contract to spend tokens
on their behalf.

```bash
# 1. Grant the contract an allowance (12 months of payments)
soroban contract invoke \
  --id <TOKEN_CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- approve \
  --from <USER_ADDRESS> \
  --spender <FLOWPAY_CONTRACT_ID> \
  --amount 600000000 \
  --expiration_ledger 999999

# 2. Subscribe
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- subscribe \
  --user <USER_ADDRESS> \
  --merchant <MERCHANT_ADDRESS> \
  --amount 50000000 \
  --interval 2592000 \
  --token <TOKEN_ADDRESS> \
  --trial_period null \
  --referrer null
```

**Events emitted:**
```
topic: ("subscribed", user)
data:  (merchant, amount, interval)
```

**Errors:**
| Condition | Message |
| --- | --- |
| `amount <= 0` | `"amount must be positive"` |
| `interval == 0` | `"interval must be positive"` |
| Merchant not whitelisted | `MerchantNotWhitelisted` |

**Frontend support:** The `SubscribeForm` component handles this flow. It calls
`buildSubscribeTx()` in `stellar.ts` and signs through Freighter.

---

## 2. Adding a second subscription (`subscribe_additional`)

**When to use it:** A subscriber already has an active subscription with
merchant A and wants to add a concurrent subscription with merchant B — without
overwriting the first one. `subscribe()` overwrites the existing record;
`subscribe_additional` appends to it.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- subscribe_additional \
  --user <USER_ADDRESS> \
  --merchant <MERCHANT_B_ADDRESS> \
  --amount 20000000 \
  --interval 604800 \
  --token <TOKEN_ADDRESS>
```

**Events emitted:**
```
topic: ("subscribed", user)
data:  (merchant_b, amount, interval)
```

**Errors:**
| Condition | Message |
| --- | --- |
| No existing active subscription | `"no active subscription to extend"` |
| `amount <= 0` | `"amount must be positive"` |
| `interval == 0` | `"interval must be positive"` |

**Frontend support:** Planned. Expose via an "Add another plan" button on the
Dashboard component once multi-subscription UI is designed.

**Cross-link:** See [API.md — subscribe_additional](API.md#subscribe_additional).

---

## 3. Per-ID subscriptions

**When to use it:** When a subscriber needs isolated billing records per
resource or plan tier — for example, subscribing to two different SaaS plans
from the same merchant, each with its own billing cycle.

A per-ID subscription is created with a `subscription_id` parameter. This
key-scopes the storage entry so the records do not conflict.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- subscribe \
  --user <USER_ADDRESS> \
  --merchant <MERCHANT_ADDRESS> \
  --amount 10000000 \
  --interval 86400 \
  --token <TOKEN_ADDRESS> \
  --subscription_id "plan-pro" \
  --trial_period null \
  --referrer null
```

Each unique `subscription_id` is an independent subscription. Charge, pause,
resume, and cancel operations accept the same `subscription_id` to target the
correct record.

**Retrieve a specific subscription by ID:**
```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_subscription \
  --user <USER_ADDRESS> \
  --subscription_id "plan-pro"
```

**Frontend support:** Planned. The subscription ID can be surfaced as a "Plan"
selector in the subscribe form.

**Cross-link:** See [API.md — subscribe](API.md#subscribe).

---

## 4. Instant pay-per-use

**When to use it:** Metered or usage-based billing — charge an arbitrary amount
against an active subscription without waiting for the next billing cycle.
Useful for API calls, one-off purchases, or top-up flows.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- pay_per_use \
  --user <USER_ADDRESS> \
  --amount 1000000
```

`pay_per_use` does **not** reset `last_charged`. The recurring billing cycle
continues unaffected.

**Events emitted:**
```
topic: ("pay_per_use", user)
data:  (merchant, amount)
```

**Errors:**
| Condition | Message |
| --- | --- |
| `amount <= 0` | `"amount must be positive"` |
| No subscription | `"no subscription found"` |
| Subscription cancelled | `"subscription is not active"` |
| Subscription paused | `"subscription is paused"` |
| Daily limit exceeded | `"daily spending limit exceeded"` |

To cap daily `pay_per_use` spending, call `set_daily_limit` first — see
[API.md — set_daily_limit](API.md#set_daily_limit).

**Frontend support:** Available on the Dashboard component via the
"Pay Now" button.

**Cross-link:** See [API.md — pay_per_use](API.md#pay_per_use).

---

## 5. Pay-per-use with idempotency nonce (`pay_per_use_with_nonce`)

**When to use it:** When the caller cannot guarantee at-most-once delivery —
for example, a backend that retries failed transactions. Providing a `nonce`
string makes the charge idempotent: a second call with the same nonce for the
same user is a no-op and returns the original result.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- pay_per_use_with_nonce \
  --user <USER_ADDRESS> \
  --amount 5000000 \
  --nonce "invoice-2024-001"
```

The nonce is stored in temporary storage with a TTL of ~1 day. After expiry
the same nonce can be reused (if that is acceptable for your use case, use a
timestamp-prefixed nonce to ensure global uniqueness).

**Events emitted:**
```
topic: ("pay_per_use", user)
data:  (merchant, amount)
```
No event is emitted when the nonce is a duplicate — the call returns silently.

**Errors:**
| Condition | Message |
| --- | --- |
| All `pay_per_use` errors apply | (see above) |
| Nonce is empty string | `"nonce must not be empty"` |

**Frontend support:** Use this variant in backend-initiated payment flows.
The standard `pay_per_use` is preferred for user-initiated flows.

**Cross-link:** See [API.md — pay_per_use_with_nonce](API.md#pay_per_use_with_nonce).

---

## 6. Skipping the next charge (`skip_next_charge`)

**When to use it:** A subscriber wants to pause billing for exactly one cycle —
for example, skipping a monthly charge while on holiday — without fully pausing
the subscription. The subscription remains active; only the immediately upcoming
charge is skipped by advancing `last_charged` by one interval.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- skip_next_charge \
  --user <USER_ADDRESS>
```

Under the hood, `skip_next_charge` sets `last_charged = last_charged + interval`,
pushing the next eligible charge time one full period forward.

**Events emitted:**
```
topic: ("skip_next_charge", user)
data:  (new_next_charge_at)
```

**Errors:**
| Condition | Message |
| --- | --- |
| No subscription | `"no subscription found"` |
| Subscription cancelled | `"subscription is not active"` |
| Subscription paused | `"subscription is paused"` |

**Frontend support:** Planned. Surface as "Skip next payment" on the Dashboard.

**Cross-link:** See [API.md — skip_next_charge](API.md#skip_next_charge).

---

## 7. Refunding the last charge (`refund_last_charge`)

**When to use it:** A merchant wants to issue a full refund for the most recent
recurring charge — for example, after a service outage. The contract reverses
the last recorded `charge()` amount by transferring it back from the merchant
to the subscriber, and resets `last_charged` so the cycle effectively restarts.

**Auth: merchant.** The refund is initiated by the merchant, not the subscriber.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <MERCHANT_KEY> \
  --network testnet \
  -- refund_last_charge \
  --user <USER_ADDRESS>
```

The merchant must hold sufficient token balance to cover the refund amount.
The contract calls `transfer_from` using the merchant's allowance granted to
the FlowPay contract, or directly if the merchant is the caller.

**Events emitted:**
```
topic: ("refunded", user)
data:  (merchant, amount, timestamp)
```

**Errors:**
| Condition | Message |
| --- | --- |
| No subscription | `"no subscription found"` |
| No charge history | `"no charge to refund"` |
| Merchant balance insufficient | Host error from token contract |

**Frontend support:** Planned for the Merchant Dashboard component.

**Cross-link:** See [API.md — refund_last_charge](API.md#refund_last_charge).

---

## 8. Pausing and resuming

Pause halts all charges without destroying the subscription record.

```bash
# Pause
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet \
  -- pause --user <USER_ADDRESS>

# Resume
soroban contract invoke --id <CONTRACT_ID> --source <USER_KEY> --network testnet \
  -- resume --user <USER_ADDRESS>
```

Both `charge()` and `pay_per_use()` will return `"subscription is paused"` while
paused. `skip_next_charge` and `refund_last_charge` also require an active,
unpaused subscription.

**Cross-link:** See [API.md — pause](API.md#pause) and [API.md — resume](API.md#resume).

---

## 9. Cancellation

Cancellation is permanent. The subscription record is preserved on-chain with
`active = false` for historical reference but no further charges can be made.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- cancel \
  --user <USER_ADDRESS>
```

To start billing again after cancellation, call `subscribe()` again — this
creates a fresh subscription record.

**Events emitted:**
```
topic: ("cancelled", user)
data:  ()
```

**Cross-link:** See [API.md — cancel](API.md#cancel).
