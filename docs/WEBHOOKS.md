# Webhooks Reference

Reference for PayFlow webhook delivery: payloads, headers, signing, retries and the dead-letter queue (DLQ).

> **Building a receiver?** Start with the [Webhook Receiver Guide](WEBHOOK-RECEIVER-GUIDE.md): verify the signature, check the timestamp, deduplicate, and acknowledge quickly. It has tested Node.js and Python examples.

---

## Table of Contents

- [Delivery Pipeline](#delivery-pipeline)
- [Request Headers](#request-headers)
- [Signing Scheme](#signing-scheme)
- [Retries and Backoff](#retries-and-backoff)
- [Per-Endpoint Queue and Rate Limiting](#per-endpoint-queue-and-rate-limiting)
- [Dead-Letter Queue (DLQ)](#dead-letter-queue-dlq)
- [Payloads](#payloads)
- [Environment Configuration](#environment-configuration)
- [Related Documentation](#related-documentation)

---

## Delivery Pipeline

The contract cannot send HTTP requests itself, so events are forwarded off-chain:

1. The FlowPay contract publishes typed events (`contract/src/events.rs`).
2. `scripts/watch-events.ts` polls Soroban RPC `getEvents` and drops duplicates with an LRU cache (`scripts/event-dedup.ts`).
3. `scripts/webhook.ts` serializes each event to JSON, signs it, and POSTs it to every matching endpoint.
4. Transient failures are retried with exponential backoff. Deliveries that still fail are appended to a JSON Lines DLQ for replay.
5. Batch jobs (`alert-failed-charges.ts`, `alert-expiring-allowances.ts`, `daily-revenue-summary.ts`) post summary alerts.

```mermaid
flowchart LR
    A["FlowPay contract"] -->|"getEvents"| B["watch-events.ts"]
    B -->|"dedupe"| C["event-dedup.ts"]
    C -->|"sendWebhook()"| D["webhook.ts"]
    D -->|"POST + signature headers"| E["Merchant receiver"]
    D -.->|"retries exhausted / 4xx"| F["webhook-dlq.jsonl"]
```

The same events also feed the indexer; see [Indexer HTTP API](INDEXER-API.md) if you would rather query them than receive them.

---

## Request Headers

Every delivery is an HTTP `POST` with a JSON body. Respond with any `2xx` within the 10-second timeout.

| Header | When sent | Value |
| --- | --- | --- |
| `Content-Type` | Always | `application/json` |
| `X-PayFlow-Timestamp` | Always | Unix seconds when this attempt was sent. Each retry gets a fresh timestamp. |
| `X-PayFlow-Signature-V2` | Always | Hex HMAC-SHA256 of `"<timestamp>.<raw body>"` keyed with the endpoint secret. **Verify this one.** |
| `X-PayFlow-Key-Id` | Endpoints config with key ids | Id of the primary secret. |
| `X-PayFlow-Signatures` | Endpoints config with key ids | `"<kid>=<v2 sig>[,<kid>=<v2 sig>]"`, one V2 signature per active secret (at most two, during a rotation). |
| `X-PayFlow-Signature` | Legacy, `sendWebhook` | Hex HMAC-SHA256 of the raw body only. Has no timestamp, so it can be replayed. |
| `X-Signature-SHA256` | Legacy, `deliverWebhook` CLI | `sha256=` + the same body-only HMAC. |
| `Connection` | `sendWebhook` | `close` |

Legacy headers are sent until `WEBHOOK_LEGACY_SIGNATURE=false`. Receivers should verify `X-PayFlow-Signature-V2` and ignore them.

---

## Signing Scheme

```
signature_v2 = hex( HMAC-SHA256( secret, timestamp + "." + raw_body ) )
```

- `raw_body` is the exact bytes sent. Do not re-serialize parsed JSON before verifying.
- The default receiver tolerance is **300 seconds** (`DEFAULT_SIGNATURE_TOLERANCE_SECONDS` in `scripts/webhook.ts`).
- `verifyWebhookSignature()` in `scripts/webhook.ts` is the reference implementation. It accepts one secret or several (rotation) and checks both `X-PayFlow-Signature-V2` and every entry of `X-PayFlow-Signatures`.

Verification steps, timestamp handling and replay protection are covered in the [Receiver Guide](WEBHOOK-RECEIVER-GUIDE.md#verify-the-signature).

---

## Retries and Backoff

There are two senders with different defaults:

| | `sendWebhook` (used by `watch-events.ts`) | `deliverWebhook` (`tsx scripts/webhook.ts` CLI) |
| --- | --- | --- |
| Attempts | 1 + `maxRetries` (default 5 → 6 attempts) | `MAX_RETRIES` (default 3 attempts) |
| Per-attempt timeout | 10 s | `WEBHOOK_TIMEOUT` (default 10 000 ms) |
| Retried | Network errors, timeouts, `408`, `429`, `5xx` | Any failure |
| Not retried | Other `4xx` (go straight to the DLQ) | None |
| Backoff | `min(1000 × 2^(attempt−1), 30 000)` ms | `1000 × 2^(attempt−1)` ms |
| `Retry-After` on `429` | Honoured, capped at 30 s | Ignored |

`sendWebhook` schedule with defaults:

| Attempt | Wait before it | Elapsed (approx.) |
| --- | --- | --- |
| 1 | none | 0 s |
| 2 | 1 s | 1 s |
| 3 | 2 s | 3 s |
| 4 | 4 s | 7 s |
| 5 | 8 s | 15 s |
| 6 | 16 s | 31 s |

Because a delivery can be retried after your receiver already processed it (for example, your `2xx` was lost to a timeout), the same event can arrive more than once. Deduplicate on the payload `id`.

---

## Per-Endpoint Queue and Rate Limiting

Each endpoint in `WEBHOOK_ENDPOINTS_FILE` can carry three optional limits. These fields are also accepted in `WebhookConfig` when calling `sendWebhook` directly.

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `concurrency` | positive integer | unlimited | Maximum number of in-flight HTTP requests to this endpoint at any one time. Additional deliveries are held in the pending queue. |
| `maxQueueSize` | non-negative integer | unlimited | Maximum number of deliveries that may wait in the pending queue (not counting in-flight slots). When a delivery arrives and the queue is already at this limit, it is written to the DLQ immediately with `error: "queue overflow"`. |
| `rateLimit` | positive number | unlimited | Maximum sustained delivery rate in requests per second, enforced with a token bucket. The burst ceiling equals `rateLimit` tokens (the bucket starts full). |

### Ordering semantics

Deliveries to a single endpoint are processed in FIFO order: each delivery waits its turn behind any deliveries that arrived earlier. This provides **per-endpoint ordered delivery** as long as the queue has not overflowed.

When `concurrency` is greater than 1, multiple deliveries to the same endpoint can be in flight simultaneously. The receiver may still receive them out of order if network transit times differ. If strict ordering is required, set `concurrency: 1`.

Ordering is per-endpoint only. Deliveries to different endpoints are independent and run concurrently.

### Overflow

When both the in-flight slots and the pending queue are full, any further delivery for that endpoint is dropped to the DLQ immediately — it does not block the caller. The DLQ entry carries `error: "queue overflow"` and `attempts: 0`. Replay it once the receiver is healthy; see [Replaying webhook deliveries](#replaying-webhook-deliveries).

### Example endpoint config

```json
{
  "id": "billing",
  "url": "https://billing.example.com/payflow",
  "events": ["charged", "cancelled"],
  "secrets": [{ "id": "billing-2026-11", "secretEnv": "WEBHOOK_SECRET_BILLING" }],
  "concurrency": 4,
  "maxQueueSize": 100,
  "rateLimit": 10
}
```

This endpoint allows at most 4 simultaneous requests, queues up to 100 more, and sustains no more than 10 requests per second.

---

## Dead-Letter Queue (DLQ)

### Webhook DLQ (`sendWebhook`)

JSON Lines at `WEBHOOK_DLQ_FILE` (default `data/webhook-dlq.jsonl`), one failed delivery per line:

```json
{"timestamp":"2026-11-19T17:15:00.123Z","destination":"https://api.merchant.com/webhooks/payflow","error":"HTTP 500","attempts":6,"payload":{"id":"12345:a1b2c3...:charged:GABC...","type":"charged","user":"GABC...","merchant":"GDEF...","amount":"50000000","timestamp":1700000000,"ledger":12345,"txHash":"a1b2c3..."}}
```

| Field | Type | Description |
| --- | --- | --- |
| `timestamp` | string | ISO 8601 time of the final failure. |
| `destination` | string | Endpoint URL. Secrets are never written. |
| `error` | string | Last error, e.g. `HTTP 500` or a network error message. |
| `attempts` | number | Attempts made. |
| `payload` | object | The original payload, unmodified. |

### Standalone CLI DLQ (`deliverWebhook`)

NDJSON at `DLQ_PATH` (default `dlq.ndjson`) with fields `url`, `payload`, `lastError`, `failedAt`, `attempts`.

### Replaying webhook deliveries

Re-send each DLQ payload once the receiver is healthy. Replays are re-signed with a fresh timestamp, so receivers verify them like any other delivery and deduplicate on `id`.

```typescript
import { readFileSync, writeFileSync } from "node:fs";
import { sendWebhook, type WebhookConfig } from "./scripts/webhook.js";

async function replayWebhookDlq(dlqPath: string, config: WebhookConfig) {
  const lines = readFileSync(dlqPath, "utf-8").split("\n").filter(Boolean);
  // sendWebhook writes failures back to config.dlqFile; point it at a new file.
  for (const line of lines) await sendWebhook(JSON.parse(line).payload, config);
  writeFileSync(dlqPath, "");
}
```

### Keeper batch DLQ

Failed on-chain `batch_charge` transactions are a separate queue (`dlq/failed-batches.jsonl`), replayed with `scripts/replay-dlq.ts`. See the [Keeper Runbook](KEEPER.md) for its format and replay procedure.

### Redaction

`WEBHOOK_SECRET` and `KEEPER_SECRET` are never written to DLQ files. Logs go through `redactSecrets` in `scripts/logger.ts`.

---

## Payloads

### Envelope

`watch-events.ts` normalizes every contract event into the same envelope:

```typescript
interface ParsedEvent {
  id: string;          // "${ledger}:${txHash}:${type}:${user}" — use as idempotency key
  type: string;        // event topic, e.g. "charged"
  user: string;        // first topic address (see table); "" for protocol-wide events
  merchant?: string;   // see the table below
  amount?: string;     // stroops as a string (1 XLM = 10,000,000 stroops); see below
  timestamp: number;   // ledger close time, Unix seconds
  ledger: number;      // ledger sequence
  txHash: string;      // transaction hash
}
```

Example:

```json
{
  "id": "12352:8f9a0b1c2d...:charged:GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "type": "charged",
  "user": "GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "merchant": "GDEF1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "amount": "50000000",
  "timestamp": 1700000210,
  "ledger": 12352,
  "txHash": "8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a"
}
```

The full on-chain value (fees, intervals, old/new values) is not in the envelope. For each event's raw value and topics, see [Contract Events](EVENTS.md).

### Event types

`merchant` is copied from a `merchant` field of the event value, and `amount` from its `amount`, `gross` or `net` field (in that order). When the value has no such field, the key is an empty string or absent. In practice:

| Event | `merchant` | `amount` |
| --- | --- | --- |
| `subscribed` | merchant | billing amount |
| `charged` | merchant | gross amount |
| `pay_per_use` | merchant | amount |
| `merchant_withdrawal` | – | withdrawn amount |
| everything else | – | – |

`user` is the first address topic: the subscriber for subscription events, the merchant for merchant events, the new admin for `admin_transfer_proposed` / `admin_transferred`, and `""` for protocol-wide events.

| Group | `type` values |
| --- | --- |
| Lifecycle | `subscribed`, `paused`, `pause_until`, `resumed`, `cancelled`, `cancelled_with_refund`, `subscription_transferred` |
| Charging | `charged`, `pay_per_use`, `batch_charge_skips`, `merchant_withdrawal` |
| Subscription config | `sub_amount_updated`, `sub_interval_updated`, `trial_extended`, `metadata_set`, `metadata_cleared` |
| Daily limits | `daily_limit_set`, `daily_limit_removed`, `daily_window_started` |
| Merchants | `merchant_added`, `merchant_removed`, `merchant_frozen`, `merchant_unfrozen`, `merchant_fee_recipient_set`, `merchant_fee_recipient_cleared`, `merchant_revenue_reset`, `merchant_revenue_pruned`, `merch_hist_cleared` |
| Governance | `contract_paused`, `contract_unpaused`, `admin_transfer_proposed`, `admin_transferred`, `fee_bounds_set`, `fee_proposed`, `fee_committed`, `global_volume_cap_set`, `max_batch_size_set`, `max_wl_batch_size_set`, `whitelist_enabled`, `min_interval_set`, `upg_proposed`, `upg_cancelled`, `upgrade` |
| Grace / referral | `grace_period_proposed`, `grace_period_committed`, `referred` |
| Maintenance | `migration_completed`, `subscriber_index_ttl_extended`, `subscriber_index_cleared` |

With `WEBHOOK_ENDPOINTS_FILE`, each endpoint can filter on these `type` values (`"events": ["charged", "cancelled"]`; omitted or `["*"]` means all).

### Operational alerts

Alert jobs post their own JSON to `WEBHOOK_URL` (they do not use the envelope above):

| Script | Top-level fields |
| --- | --- |
| `alert-failed-charges.ts` | `generated_at`, `total_failed`, `failed_charges[]` (`user`, `merchant`, `gross_amount`, `ledger`, `timestamp`) |
| `alert-expiring-allowances.ts` | `generated_at`, `contract_id`, `ledger_sequence`, `warning_window_ledgers`, `total_checked`, `total_expiring`, `expiring_allowances[]` (`subscriber`, `remaining_amount`, `expiration_ledger`, `ledgers_remaining`) |
| `daily-revenue-summary.ts` | `date`, `generated_at`, `total_volume_stroops`, `total_volume_xlm`, `total_charges`, `total_fees_stroops`, `total_fees_xlm` |

---

## Environment Configuration

| Variable | Default | Used by | Description |
| --- | --- | --- | --- |
| `WEBHOOK_URL` | – | `watch-events.ts`, `webhook.ts`, alert scripts | Destination endpoint. |
| `WEBHOOK_SECRET` | – | `watch-events.ts`, `webhook.ts` | HMAC signing secret. Required when `WEBHOOK_URL` is set. |
| `WEBHOOK_ENDPOINTS_FILE` | – | `watch-events.ts` | JSON list of endpoints with event filters and up to two secrets each. Replaces `WEBHOOK_URL` / `WEBHOOK_SECRET`. See `scripts/webhook-endpoints.example.json`. Each entry may also include `concurrency`, `maxQueueSize` and `rateLimit` (see [Per-Endpoint Queue and Rate Limiting](#per-endpoint-queue-and-rate-limiting)). |
| `WEBHOOK_LEGACY_SIGNATURE` | sent | `webhook.ts` | `false` stops sending the body-only legacy headers. |
| `WEBHOOK_DLQ_FILE` | `data/webhook-dlq.jsonl` | `watch-events.ts` | Webhook DLQ path. |
| `WEBHOOK_TIMEOUT` | `10000` | `webhook.ts` CLI | Per-attempt timeout (ms). |
| `MAX_RETRIES` | `3` | `webhook.ts` CLI | Attempts before writing to the DLQ. |
| `DLQ_PATH` | `dlq.ndjson` | `webhook.ts` CLI | CLI DLQ path. |

Keeper DLQ settings (`DLQ_FILE` and retry tuning) are documented in the [Keeper Runbook](KEEPER.md).

---

## Related Documentation

| Document | Role |
| --- | --- |
| [Webhook Receiver Guide](WEBHOOK-RECEIVER-GUIDE.md) | Building and testing a receiver (Node.js, Python) |
| [Contract Events](EVENTS.md) | Canonical event topics and raw values |
| [Event-Driven Guide](EVENT-DRIVEN-GUIDE.md) | Polling, deduplication and reaction patterns |
| [Keeper Runbook](KEEPER.md) | Charging, batch DLQ and `replay-dlq.ts` |
| [Indexer HTTP API](INDEXER-API.md) | Querying indexed events instead of receiving them |
| [Merchant Integration](MERCHANT-INTEGRATION.md) | End-to-end merchant setup, including webhook configuration |
| [`scripts/README.md`](../scripts/README.md) | `webhook.ts`, `watch-events.ts` and `replay-dlq.ts` usage |
