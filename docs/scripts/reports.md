# Reports

Report scripts query on-chain contract state or the local indexer database
and format the results for human review or downstream processing.

---

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/report-revenue.js` | Per-merchant cumulative revenue, optionally filtered by address. |
| `scripts/report-subscribers.js` | Subscriber counts broken down by status (active, cancelled, paused). |

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CONTRACT_ID` | Yes | — | FlowPay contract ID. |
| `RPC_URL` | Yes | — | Soroban RPC endpoint. |
| `INDEXER_DB` | No | `indexer.db` | Indexer database (used by subscriber report). |

---

## report-revenue.js

Calls `get_merchant_revenue(merchant)` on the contract and prints a formatted
table. Accepts an optional merchant filter and an optional JSON output path.

**Print all merchant revenue:**
```bash
node scripts/report-revenue.js
```

**Filter to one merchant:**
```bash
node scripts/report-revenue.js --merchant GABC...1
```

**Export to JSON:**
```bash
node scripts/report-revenue.js --out revenue.json
```

**Sample output:**
```
┌─────────┬────────────────────────────────────────────────────────┬──────────────────┐
│ (index) │ merchant                                               │ revenue_stroops  │
├─────────┼────────────────────────────────────────────────────────┼──────────────────┤
│ 0       │ 'GABC...1'                                             │ 150000000        │
│ 1       │ 'GDEF...2'                                             │ 75000000         │
└─────────┴────────────────────────────────────────────────────────┴──────────────────┘
```

Revenue is reported in **stroops** (1 XLM = 10,000,000 stroops).

---

## report-subscribers.js

Reads subscriber data from the indexer database and prints counts by status.

**All subscribers:**
```bash
node scripts/report-subscribers.js
```

**Filter by status:**
```bash
node scripts/report-subscribers.js --status active
node scripts/report-subscribers.js --status cancelled
node scripts/report-subscribers.js --status paused
```
