# Merchant Integration Guide

This guide covers everything a merchant needs to integrate with FlowPay —
from getting whitelisted through setting spending caps, querying upcoming
charges, and processing refunds.

For raw function signatures, parameter types, and return values see
[API.md](API.md).

---

## Table of Contents

1. [Getting whitelisted](#1-getting-whitelisted)
2. [Receiving recurring charges](#2-receiving-recurring-charges)
3. [Setting a max per-use cap (set_merchant_max_per_use)](#3-setting-a-max-per-use-cap-set_merchant_max_per_use)
4. [Querying upcoming charges (get_charges_due_between)](#4-querying-upcoming-charges-get_charges_due_between)
5. [Viewing revenue](#5-viewing-revenue)
6. [Issuing refunds (refund_last_charge)](#6-issuing-refunds-refund_last_charge)
7. [Frontend support status](#7-frontend-support-status)

---

## 1. Getting whitelisted

By default the merchant whitelist is disabled — any Stellar address can
receive subscriptions. When a contract admin enables the whitelist, only
pre-approved merchant addresses are accepted.

Contact the contract admin to have your address added:

```bash
# Admin runs:
node scripts/ops-whitelist.js add <YOUR_MERCHANT_ADDRESS>
```

Check whether the whitelist is currently active by reading contract state or
asking the admin. If the whitelist is disabled you can receive subscriptions
immediately.

**Cross-link:** See [docs/scripts/ops.md](scripts/ops.md) for admin commands.

---

## 2. Receiving recurring charges

You do not need to do anything to receive recurring charges. The keeper service
calls `batch_charge()` on a schedule; the contract transfers the subscription
amount directly to your account.

To confirm a charge was received, watch for `charged` events:

```
topic: ("charged", user_address)
data:  (merchant, amount, timestamp)
```

Query your cumulative on-chain revenue at any time:

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_merchant_revenue \
  --merchant <YOUR_MERCHANT_ADDRESS>
```

Returns total stroops received. Divide by 10,000,000 for XLM equivalent.

**Cross-link:** See [API.md — get_merchant_revenue](API.md#get_merchant_revenue).

---

## 3. Setting a max per-use cap (`set_merchant_max_per_use`)

**When to use it:** You want to protect your subscribers from accidentally
issuing a `pay_per_use` charge larger than a sensible per-transaction ceiling —
for example, capping metered API charges at 10 XLM per call regardless of what
the subscriber requests.

This is a merchant-side protection set at the contract level. It applies to
all `pay_per_use` and `pay_per_use_with_nonce` calls made against your merchant
address.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <MERCHANT_KEY> \
  --network testnet \
  -- set_merchant_max_per_use \
  --merchant <YOUR_MERCHANT_ADDRESS> \
  --max_amount 100000000
```

Here `100000000` stroops = 10 XLM. Any `pay_per_use` call requesting more than
this amount will be rejected with `"exceeds merchant max per use"`.

**Events emitted:**
```
topic: ("merchant_max_per_use_set", merchant)
data:  (max_amount)
```

**Errors:**
| Condition | Message |
| --- | --- |
| `max_amount <= 0` | `"max_amount must be positive"` |
| Caller is not the merchant | `require_auth` failure |

**Remove the cap** by setting `max_amount` to `i128::MAX` (effectively
unlimited):

```bash
# i128::MAX as a string — removes the practical limit
soroban contract invoke ... -- set_merchant_max_per_use \
  --merchant <YOUR_MERCHANT_ADDRESS> \
  --max_amount 170141183460469231731687303715884105727
```

**Frontend support:** Planned for the Merchant Dashboard settings panel.

**Cross-link:** See [API.md — set_merchant_max_per_use](API.md#set_merchant_max_per_use).

---

## 4. Querying upcoming charges (`get_charges_due_between`)

**When to use it:** Before running the keeper, preview which subscribers are due
for a charge within a given time window — useful for cashflow forecasting,
pre-charge notifications, or keeper scheduling.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_charges_due_between \
  --merchant <YOUR_MERCHANT_ADDRESS> \
  --from_ts 1700000000 \
  --to_ts   1702592000
```

**Parameters:**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | Filter to subscribers of this merchant. |
| `from_ts` | `u64` | Start of window — Unix timestamp (inclusive). |
| `to_ts` | `u64` | End of window — Unix timestamp (inclusive). |

**Returns:** `Vec<Address>` — subscriber addresses whose `last_charged + interval`
falls within `[from_ts, to_ts]`.

**Example — find everyone due in the next 24 hours:**

```bash
NOW=$(date +%s)
TOMORROW=$((NOW + 86400))
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_charges_due_between \
  --merchant <MERCHANT> \
  --from_ts $NOW \
  --to_ts $TOMORROW
```

**Frontend support:** Used internally by the Merchant Dashboard to populate the
"Charge Due" subscriber table and enable the "Charge due subscribers" button.

**Cross-link:** See [API.md — get_charges_due_between](API.md#get_charges_due_between).

---

## 5. Viewing revenue

**Cumulative all-time revenue:**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_merchant_revenue \
  --merchant <YOUR_MERCHANT_ADDRESS>
```

**Daily revenue history (last N days):**

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_merchant_revenue_history \
  --merchant <YOUR_MERCHANT_ADDRESS> \
  --days 30
```

Returns a `Vec<i128>` with one entry per day, oldest first, in stroops.

**Via report script:**

```bash
node scripts/report-revenue.js --merchant <YOUR_MERCHANT_ADDRESS>
```

**Cross-link:** See [API.md — get_merchant_revenue](API.md#get_merchant_revenue)
and [API.md — get_merchant_revenue_history](API.md#get_merchant_revenue_history).

---

## 6. Issuing refunds (`refund_last_charge`)

**When to use it:** A service outage, billing error, or customer dispute
requires a full refund of the most recent recurring charge. This reverses the
last `charge()` for the given subscriber, returning funds from your account
back to theirs, and resets `last_charged` so their billing cycle restarts from
the refund date.

**Auth: merchant.** You initiate the refund from your own keypair.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <MERCHANT_KEY> \
  --network testnet \
  -- refund_last_charge \
  --user <SUBSCRIBER_ADDRESS>
```

Your account must hold sufficient token balance to cover the refund. The
contract transfers the original charge amount back to the subscriber.

**Events emitted:**
```
topic: ("refunded", user)
data:  (merchant, amount, original_charge_timestamp)
```

**Errors:**
| Condition | Message |
| --- | --- |
| No subscription found | `"no subscription found"` |
| No charge history | `"no charge to refund"` |
| Merchant balance insufficient | Host error from token contract |

**Frontend support:** Planned for the Merchant Dashboard — "Refund last charge"
action per subscriber row.

**Cross-link:** See [API.md — refund_last_charge](API.md#refund_last_charge).
Also see [SUBSCRIBER-LIFECYCLE.md — Refunding the last charge](SUBSCRIBER-LIFECYCLE.md#7-refunding-the-last-charge-refund_last_charge).

---

## 7. Frontend support status

| Function | Frontend component | Status |
| --- | --- | --- |
| Receive charges | MerchantDashboard | In progress |
| `get_merchant_revenue` | MerchantDashboard | In progress |
| `get_charges_due_between` | MerchantDashboard | In progress |
| `set_merchant_max_per_use` | MerchantDashboard settings | Planned |
| `refund_last_charge` | MerchantDashboard subscriber row | Planned |
| `get_merchant_revenue_history` | MerchantDashboard chart | Planned |
