# Scripts

This index covers every script in `scripts/`. Each entry links to its full
documentation in `docs/scripts/`.

For detailed setup, configuration, and examples see the per-tool pages below.

---

## Tool Groups

| Group | Documentation |
| --- | --- |
| Keeper | [docs/scripts/keeper.md](../docs/scripts/keeper.md) |
| Indexer | [docs/scripts/indexer.md](../docs/scripts/indexer.md) |
| Reports | [docs/scripts/reports.md](../docs/scripts/reports.md) |
| Ops | [docs/scripts/ops.md](../docs/scripts/ops.md) |
| Deployment | [docs/scripts/deployment.md](../docs/scripts/deployment.md) |

---

## Script Index

### Keeper

| Script | Description |
| --- | --- |
| `keeper.js` | Main keeper entry point — loads subscribers and calls `batch_charge()` on a schedule. |
| `keeper-config.js` | Validates and prints the resolved keeper configuration. |

### Indexer

| Script | Description |
| --- | --- |
| `indexer.js` | Polls Soroban RPC for FlowPay contract events and persists them locally. |
| `indexer-replay.js` | Re-indexes events across a specified ledger range. |

### Reports

| Script | Description |
| --- | --- |
| `report-revenue.js` | Prints or exports a merchant revenue report from on-chain data. |
| `report-subscribers.js` | Prints active, cancelled, and paused subscriber counts. |

### Ops

| Script | Description |
| --- | --- |
| `ops-extend-ttl.js` | Extends persistent storage TTL for all active subscriber records. |
| `ops-whitelist.js` | Adds or removes merchants from the contract whitelist. |
| `ops-set-fee.js` | Sets the protocol fee collector address and basis-point rate. |

### Deployment

| Script | Description |
| --- | --- |
| `deploy.sh` | Builds the WASM and deploys the contract to Testnet or Mainnet. |
| `migrate.sh` | Runs the contract storage migration after a WASM upgrade. |

### Utilities

| Script | Description |
| --- | --- |
| `gen-undocumented-scripts.mjs` | CI check — fails if any script is missing from this index or lacks a docs page. |
| `lib/config.js` | Shared config loader used by all scripts. |
| `lib/stellar.js` | Soroban RPC helpers used by all scripts. |
| `lib/subscribers.js` | Loads subscriber address lists from JSON files. |
| `lib/events.js` | Contract event polling and replay helpers. |

---

## Quick Start

```bash
# 1. Copy and fill in environment variables
cp scripts/.env.example .env
source .env

# 2. Validate configuration
node scripts/keeper-config.js

# 3. Run the keeper once
node scripts/keeper.js

# 4. Start the indexer
node scripts/indexer.js
```

See [docs/scripts/keeper.md](../docs/scripts/keeper.md) for a full setup walkthrough.
