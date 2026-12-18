# Indexer

The indexer watches the Stellar network for FlowPay contract events and
persists them in a local SQLite database (or JSON log). This gives the
keeper and report scripts a queryable record of every subscription lifecycle
event without hitting the RPC on every request.

---

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/indexer.js` | Live polling — continuously ingests new events. |
| `scripts/indexer-replay.js` | Backfill — re-indexes a specified ledger range. |

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CONTRACT_ID` | Yes | — | FlowPay contract ID to watch. |
| `RPC_URL` | Yes | — | Soroban RPC endpoint. |
| `INDEXER_DB` | No | `indexer.db` | Path to SQLite database file. |
| `CURSOR_FILE` | No | `.indexer-cursor` | Stores the last indexed ledger sequence number between runs. |

---

## Running the Indexer

**Start from the latest cursor position:**
```bash
node scripts/indexer.js
```

**Start from a specific ledger:**
```bash
node scripts/indexer.js --from-ledger 5000000
```

**Backfill a ledger range:**
```bash
node scripts/indexer-replay.js --from-ledger 4900000 --to-ledger 5000000
```

---

## Indexed Events

The indexer captures all FlowPay contract events:

| Event | Topic | Data |
| --- | --- | --- |
| `subscribed` | `("subscribed", user)` | `(merchant, amount, interval)` |
| `charged` | `("charged", user)` | `(merchant, amount, timestamp)` |
| `cancelled` | `("cancelled", user)` | `()` |
| `pay_per_use` | `("pay_per_use", user)` | `(merchant, amount)` |
| `paused` | `("paused", user)` | `()` |
| `resumed` | `("resumed", user)` | `()` |
| `referred` | `("referred", user)` | `referrer_address` |

---

## Cursor Management

The indexer writes the last successfully processed ledger sequence to
`CURSOR_FILE` after each polling cycle. On restart it resumes from this
cursor, ensuring no events are skipped across process restarts.

Delete the cursor file to re-index from ledger 0 (expensive — use
`indexer-replay.js` with explicit bounds instead).

---

## Database Schema (SQLite)

```sql
CREATE TABLE events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger      INTEGER NOT NULL,
  event_type  TEXT NOT NULL,
  user        TEXT NOT NULL,
  merchant    TEXT,
  amount      INTEGER,
  timestamp   INTEGER,
  raw         TEXT NOT NULL
);

CREATE INDEX idx_events_user    ON events (user);
CREATE INDEX idx_events_ledger  ON events (ledger);
CREATE INDEX idx_events_type    ON events (event_type);
```
