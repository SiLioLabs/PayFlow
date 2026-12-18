# Keeper

The keeper service watches active subscribers and triggers recurring charges by
calling `batch_charge()` on the FlowPay contract whenever a subscriber's billing
interval has elapsed.

Soroban has no native cron mechanism, so charges must be triggered externally.
The keeper is the recommended solution.

---

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/keeper.js` | Main keeper loop — loads subscribers and fires `batch_charge()`. |
| `scripts/keeper-config.js` | Validates and prints resolved configuration (secrets redacted). |

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CONTRACT_ID` | Yes | — | Deployed FlowPay contract ID. |
| `RPC_URL` | Yes | — | Soroban RPC endpoint URL. |
| `KEEPER_SECRET` | Yes | — | Stellar secret key for the keeper account. |
| `NETWORK_PASSPHRASE` | No | Testnet | Stellar network passphrase. |
| `SUBSCRIBERS_FILE` | No | `subscribers.json` | JSON file of subscriber addresses. |
| `BATCH_SIZE` | No | `50` | Maximum addresses per `batch_charge()` call. |

Create a `.env` file from the example before running:

```bash
cp scripts/.env.example .env
# Edit .env and fill in values
source .env
```

---

## Subscriber File Format

The keeper reads subscriber addresses from a JSON file. Two formats are accepted:

**Simple array:**
```json
["GABC...1", "GDEF...2", "GHIJ...3"]
```

**Array of objects (with status filtering):**
```json
[
  { "address": "GABC...1", "status": "active" },
  { "address": "GDEF...2", "status": "cancelled" }
]
```

Populate this file from the indexer database or export it manually.

---

## Running the Keeper

**One-shot (useful for cron):**
```bash
node scripts/keeper.js
```

**Validate config first:**
```bash
node scripts/keeper-config.js
node scripts/keeper.js
```

**As a cron job (every hour):**
```
0 * * * * cd /path/to/payflow && source .env && node scripts/keeper.js >> keeper.log 2>&1
```

**As an AWS Lambda:** Package `scripts/` with its `lib/` dependencies and set
the handler to `keeper.main`. Schedule with EventBridge at your desired interval.

---

## How Batch Charging Works

1. The keeper reads all subscriber addresses from `SUBSCRIBERS_FILE`.
2. It slices the list into batches of `BATCH_SIZE`.
3. For each batch it calls `batch_charge(users)` on the contract.
4. The contract processes each address independently:
   - **Charged** — interval elapsed, funds transferred.
   - **Skipped** — interval has not elapsed yet.
   - **Inactive / Paused / NoSubscription** — skipped silently.
5. Results are logged per batch.

Individual failures do not abort the batch. The contract never double-charges.

---

## Security Notes

- The keeper account needs no special permissions — `batch_charge()` is permissionless.
- The keeper account only needs enough XLM to cover transaction fees.
- Never grant the keeper account token allowances; it does not hold or move funds.
- Store `KEEPER_SECRET` in a secrets manager, not in source code.
