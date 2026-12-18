# Keeper Guide

The keeper is the off-chain component that triggers recurring charges. Because
Soroban has no native cron mechanism, `charge()` must be called externally
whenever a subscriber's billing interval elapses.

This guide covers operating the keeper, understanding `get_charges_due_between`,
batch charging, and deploying the keeper as a scheduled cloud function.

For the keeper scripts reference see [docs/scripts/keeper.md](scripts/keeper.md).

---

## Table of Contents

1. [How the keeper works](#1-how-the-keeper-works)
2. [Querying subscribers due for a charge (get_charges_due_between)](#2-querying-subscribers-due-for-a-charge-get_charges_due_between)
3. [Batch charging](#3-batch-charging)
4. [Skipping and grace periods](#4-skipping-and-grace-periods)
5. [Deployment patterns](#5-deployment-patterns)
6. [Security model](#6-security-model)
7. [Monitoring and alerting](#7-monitoring-and-alerting)

---

## 1. How the keeper works

```
1. Keeper wakes up on schedule (cron / Lambda / Cloud Run)
2. Calls get_charges_due_between(merchant, now, now + window)
   → returns list of addresses whose interval has elapsed
3. Splits addresses into batches of BATCH_SIZE (default 50)
4. Calls batch_charge(batch) for each batch
   → contract processes each address independently
5. Logs Charged / Skipped / Inactive results per address
6. Sleeps until next scheduled run
```

The contract is the ultimate authority. If the keeper calls too early, users
are returned as `Skipped` and no funds move. There is no risk of double-charging.

---

## 2. Querying subscribers due for a charge (`get_charges_due_between`)

**When to use it:** Before running `batch_charge`, query which subscribers
actually have an elapsed interval. This avoids sending addresses that will only
be skipped, reducing transaction fees and RPC load.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_charges_due_between \
  --merchant <MERCHANT_ADDRESS> \
  --from_ts <UNIX_NOW> \
  --to_ts   <UNIX_NOW_PLUS_WINDOW>
```

**Parameters:**

| Name | Type | Description |
| --- | --- | --- |
| `merchant` | `Address` | The merchant whose subscribers to filter. |
| `from_ts` | `u64` | Window start — Unix timestamp (inclusive). |
| `to_ts` | `u64` | Window end — Unix timestamp (inclusive). |

**Returns:** `Vec<Address>` — subscriber addresses whose next charge timestamp
(`last_charged + interval`) falls within `[from_ts, to_ts]`.

**Example — all subscribers due in the next 10 minutes:**
```bash
NOW=$(date +%s)
WINDOW=$((NOW + 600))
soroban contract invoke \
  --id $CONTRACT_ID --network testnet \
  -- get_charges_due_between \
  --merchant $MERCHANT --from_ts $NOW --to_ts $WINDOW
```

**Events emitted:** None — this is a read-only view function.

**Errors:**
| Condition | Message |
| --- | --- |
| `from_ts > to_ts` | `"invalid time range"` |

**Frontend support:** The Merchant Dashboard uses this to populate the
"Subscribers due" table and enable the "Charge due subscribers" button.

**Cross-link:** See [API.md — get_charges_due_between](API.md#get_charges_due_between)
and [MERCHANT-INTEGRATION.md — Querying upcoming charges](MERCHANT-INTEGRATION.md#4-querying-upcoming-charges-get_charges_due_between).

---

## 3. Batch charging

`batch_charge` processes multiple subscribers in a single transaction. Each
address is handled independently — a failure for one user does not abort the
rest.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <KEEPER_KEY> \
  --network testnet \
  -- batch_charge \
  --users '["<USER_A>","<USER_B>","<USER_C>"]'
```

**Return value — `Vec<ChargeResult>`:**

| Variant | Meaning |
| --- | --- |
| `Charged` | Funds transferred successfully. |
| `Skipped` | Interval has not elapsed — try again later. |
| `NoSubscription` | No subscription record for this address. |
| `Inactive` | Subscription was cancelled. |
| `Paused` | Subscription is paused. |
| `GracePeriodElapsed` | Charge window closed before keeper arrived. |

**Recommended batch size:** 50 addresses. Larger batches increase transaction
fees and may hit the Soroban instruction limit.

**Using the keeper script:**
```bash
# Set env vars, then:
node scripts/keeper.js
```

The script automatically reads `SUBSCRIBERS_FILE`, filters due addresses via
`get_charges_due_between`, and fires batch transactions. See
[docs/scripts/keeper.md](scripts/keeper.md) for full setup.

**Cross-link:** See [API.md — batch_charge](API.md#batch_charge).

---

## 4. Skipping and grace periods

### Grace periods

A grace period gives the keeper a window after the interval elapses to deliver
the charge. If the keeper arrives after `last_charged + interval + grace_period`,
the subscriber receives a `GracePeriodElapsed` result and is not charged.

This protects subscribers from being charged long after their intended billing
date if the keeper was down.

The admin sets the grace period:

```bash
node scripts/ops-set-fee.js  # (see ops for set_grace_period)
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <ADMIN_KEY> \
  --network testnet \
  -- set_grace_period \
  --seconds 86400   # 24-hour grace window
```

### Subscriber-initiated skip (`skip_next_charge`)

A subscriber can skip exactly one upcoming charge. The keeper will see this
subscriber's next charge time pushed one interval forward and will return
`Skipped` for the current cycle.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <USER_KEY> \
  --network testnet \
  -- skip_next_charge \
  --user <USER_ADDRESS>
```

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

**Frontend support:** Planned — "Skip next payment" on the subscriber Dashboard.

**Cross-link:** See [SUBSCRIBER-LIFECYCLE.md — Skipping the next charge](SUBSCRIBER-LIFECYCLE.md#6-skipping-the-next-charge-skip_next_charge).

---

## 5. Deployment patterns

### Cron job (simplest)

```cron
*/5 * * * * cd /srv/payflow && source .env && node scripts/keeper.js >> /var/log/keeper.log 2>&1
```

Runs every 5 minutes. Appropriate for subscriptions with daily or longer
intervals; finer intervals require more frequent polling.

### AWS Lambda + EventBridge

1. Package `scripts/` and `scripts/lib/` as a Lambda zip deployment.
2. Set the handler to the keeper's `main` export.
3. Add required env vars as Lambda environment variables (use Secrets Manager
   for `KEEPER_SECRET`).
4. Create an EventBridge rule with a `rate(5 minutes)` or `cron(...)` schedule.

### Docker + Kubernetes CronJob

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: flowpay-keeper
spec:
  schedule: "*/5 * * * *"
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: keeper
            image: your-registry/flowpay-keeper:latest
            command: ["node", "scripts/keeper.js"]
            envFrom:
            - secretRef:
                name: flowpay-keeper-secrets
          restartPolicy: OnFailure
```

---

## 6. Security model

- `batch_charge` and `charge` are **permissionless** — the keeper does not need
  special access, only enough XLM for transaction fees.
- The keeper never holds user tokens or keys. It can only trigger charges that
  users already consented to when subscribing.
- Store `KEEPER_SECRET` in a secrets manager (AWS Secrets Manager, Vault, etc.).
  Rotate it periodically.
- A compromised keeper can submit extra `batch_charge` calls, but the contract
  will return `Skipped` for any user whose interval has not elapsed. No
  double-charging is possible.

---

## 7. Monitoring and alerting

Log and alert on these conditions:

| Condition | Action |
| --- | --- |
| All results `Skipped` for a known due subscriber | Investigate interval mismatch |
| `GracePeriodElapsed` results appearing | Keeper is running too infrequently |
| Keeper process exits with non-zero code | Page on-call, check RPC connectivity |
| `NoSubscription` for a known subscriber | Subscriber may have re-subscribed with a new ID |

Feed keeper logs into your observability stack (Datadog, Grafana, CloudWatch)
and set an alert if zero `Charged` results appear for more than 2× the expected
billing interval.
