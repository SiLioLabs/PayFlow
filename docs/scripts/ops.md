# Ops

Operational scripts for ongoing contract maintenance. These require admin
credentials or the keeper key depending on the operation.

---

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/ops-extend-ttl.js` | Extend persistent storage TTL for all subscriber records. |
| `scripts/ops-whitelist.js` | Add or remove merchants from the contract whitelist. |
| `scripts/ops-set-fee.js` | Set the protocol fee collector address and basis-point rate. |

---

## ops-extend-ttl.js

Subscriber data is stored in Stellar's persistent storage tier, which has a
TTL (time-to-live). If a subscriber record expires it is evicted from the
network ledger. Run this script periodically (at minimum once per ledger TTL
period, typically every few months) to prevent eviction.

**Environment variables:**

| Variable | Required | Description |
| --- | --- | --- |
| `CONTRACT_ID` | Yes | FlowPay contract ID. |
| `RPC_URL` | Yes | Soroban RPC endpoint. |
| `KEEPER_SECRET` | Yes | Stellar secret key to sign the transactions. |
| `SUBSCRIBERS_FILE` | No | Path to JSON subscriber list. |

**Usage:**
```bash
node scripts/ops-extend-ttl.js
# Or specify a different subscribers file:
node scripts/ops-extend-ttl.js --subscribers /path/to/subscribers.json
```

The script iterates through every subscriber and calls
`extend_subscription_ttl(user)` for each one. Add this to a monthly cron job.

---

## ops-whitelist.js

Manages the merchant whitelist. The whitelist is optional — when disabled
(default), any merchant address can receive subscriptions. When enabled,
only whitelisted merchants are accepted.

**Environment variables:**

| Variable | Required | Description |
| --- | --- | --- |
| `CONTRACT_ID` | Yes | FlowPay contract ID. |
| `RPC_URL` | Yes | Soroban RPC endpoint. |
| `ADMIN_SECRET` | Yes | Stellar secret key for the admin account. |

**Add a merchant:**
```bash
node scripts/ops-whitelist.js add GABC...1
```

**Remove a merchant:**
```bash
node scripts/ops-whitelist.js remove GABC...1
```

**Enable the whitelist:**
```bash
node scripts/ops-whitelist.js enable
```

**Disable the whitelist:**
```bash
node scripts/ops-whitelist.js disable
```

---

## ops-set-fee.js

Sets the protocol fee that is deducted from each charge before forwarding
to the merchant. Fees are specified in basis points (100 bps = 1%).

**Environment variables:**

| Variable | Required | Description |
| --- | --- | --- |
| `CONTRACT_ID` | Yes | FlowPay contract ID. |
| `RPC_URL` | Yes | Soroban RPC endpoint. |
| `ADMIN_SECRET` | Yes | Stellar secret key for the admin account. |

**Set a 1% fee (100 bps):**
```bash
node scripts/ops-set-fee.js --collector GCOLL...1 --bps 100
```

**Remove the fee (0 bps):**
```bash
node scripts/ops-set-fee.js --collector GCOLL...1 --bps 0
```

The fee applies to all subsequent `charge()` and `pay_per_use()` calls.
Existing subscription amounts are not modified; the fee is split at charge
time.
