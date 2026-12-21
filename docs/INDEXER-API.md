# Indexer HTTP API

A small, **read-only** HTTP API over the indexer's SQLite database
(`scripts/indexer-api.ts`). Dashboards and analytics can read indexed events and
merchant metrics without opening the database file or scanning the chain. Why the indexer defaults to SQLite: [ADR 0003](adr/0003-SQLITE-FOR-THE-INDEXER.md).

- Machine-readable spec: [`docs/openapi/indexer-api.json`](./openapi/indexer-api.json)
  (OpenAPI 3.0.3; also served live at `GET /openapi.json`).
- Metrics reuse `scripts/merchant-queries.ts`, so numbers match `merchant-analytics.ts` and
  `export-merchant-report.ts`.
- To be notified of events as they happen instead of querying, use webhooks:
  [Webhooks Reference](WEBHOOKS.md) and [Webhook Receiver Guide](WEBHOOK-RECEIVER-GUIDE.md).

## Running

```bash
cd scripts
DB_FILE=data/events.db npm run api          # http://127.0.0.1:3100
```

The indexer (`npm run indexer`) keeps writing to the same file; the API only reads it.
If the database file does not exist yet, endpoints answer `503 database_unavailable` and
start working as soon as the indexer creates it.

| Variable | Default | Description |
|---|---|---|
| `API_PORT` | `3100` | Listen port |
| `API_HOST` | `127.0.0.1` | Bind address. Set to `0.0.0.0` only behind a reverse proxy / firewall; authentication and rate limiting are off by default. |
| `API_CORS_ORIGINS` | *(empty)* | Comma-separated allowed origins, or `*`. Empty = no CORS headers (same-origin/server-side use only). |
| `API_KEYS` | *(empty)* | Comma-separated API keys. When set, every request must present a valid key (compared as a hash) in the `Authorization: Bearer <key>` header or the `X-API-Key` header; otherwise the request is rejected with `401`. Empty = authentication disabled. |
| `API_RATE_LIMIT_CAPACITY` | *(empty)* | Token-bucket capacity (maximum burst) per client. Empty/`0` = rate limiting disabled. |
| `API_RATE_LIMIT_REFILL_PER_SECOND` | *(empty)* | Token-bucket refill rate (requests per second) per client. Empty/`0` = rate limiting disabled. |
| `API_DEFAULT_LIMIT` | `50` | Page size when `limit` is omitted |
| `API_MAX_LIMIT` | `500` | Largest accepted `limit` (larger values are rejected with 400, not truncated) |
| `DATA_DIR` / `DB_FILE` | `data` / `data/events.db` | Same as `indexer.ts` |

## Authentication and rate limiting

Both features are **off by default** so local development and server-side use need no
configuration.

- **API keys** (`API_KEYS`): when one or more keys are configured, every request must
  include a valid key, either as `Authorization: Bearer <key>` or `X-API-Key: <key>`.
  Keys are compared as hashes (constant-time), so the plaintext key is never stored or
  logged. Missing or invalid keys get `401 unauthorized`. `/health` and `/openapi.json`
  remain reachable without a key so liveness probes and spec discovery keep working.
- **Rate limiting** (`API_RATE_LIMIT_CAPACITY`, `API_RATE_LIMIT_REFILL_PER_SECOND`): a
  token bucket per client, keyed by the API key when authentication is enabled and by
  client IP otherwise. Each request consumes one token; when the bucket is empty the
  request is rejected with `429 rate_limited` and a `Retry-After` header (seconds until
  the next token is available). Set both variables to enable it; leaving either empty
  or `0` disables limiting.
=======

## Endpoints

All endpoints are `GET` (plus `HEAD`, and `OPTIONS` for CORS preflight). Any other method
returns `405`. Amounts are strings in stroops. `address` must be a Stellar `G…`/`C…` address.

| Endpoint | Query parameters | Description |
|---|---|---|
| `/health` | – | `{"status":"ok"}` if the database can be read |
| `/openapi.json` | – | The OpenAPI document |
| `/v1/users/{address}/events` | `limit`, `offset`, `event_name` | Events where `address` is the actor/subscriber, newest first |
| `/v1/merchants/{address}/events` | `limit`, `offset`, `event_name` | Events with `merchant = address` (or by that address), newest first |
| `/v1/merchants/{address}/revenue` | – | Net revenue (charges − protocol fees), subscriber count, 30-day daily series, freshness |
| `/v1/merchants/{address}/churn` | `days` (1–365, default 30) | Churn %, growth %, revenue in window, freshness |

Event list responses:

```json
{
  "data": [{ "id": "…", "event_name": "charged", "address": "G…", "merchant": "G…",
             "amount": "1000", "fee_amount": "10", "token": null, "result_code": null,
             "ledger": 1234, "timestamp": 1760000000, "tx_hash": "…", "data": { } }],
  "pagination": { "limit": 50, "offset": 0, "total": 120, "has_more": true }
}
```

`churn_rate_percent` / `growth_rate_percent` are `null` when the merchant had no
subscribers at the start of the window. Revenue/churn read all analytics events, so cost
grows with database size; cache at the proxy if you poll frequently. Use `freshness.last_ledger`
to tell how current the data is.

## Errors

Every error uses the same body:

```json
{ "error": { "code": "invalid_request", "message": "limit must be between 1 and 500" } }
```

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_request` | Bad address, non-integer/out-of-range `limit`/`offset`/`days`, bad `event_name`, repeated or unknown query parameter, malformed URL encoding |
| 401 | `unauthorized` | `API_KEYS` is configured and the request has no valid key |
| 404 | `not_found` | Unknown path |
| 405 | `method_not_allowed` | Non-read method |
| 429 | `rate_limited` | Per-client token bucket exhausted; response includes a `Retry-After` header (seconds) |
| 500 | `internal_error` | Unexpected/database error (details are logged server-side only) |
| 503 | `database_unavailable` | Database file missing or cannot be opened |

## Read-only guarantees

- The connection is opened with `readOnly: true` and `PRAGMA query_only = ON`.

## Cookbook

All examples below assume the API is running locally on `http://127.0.0.1:3100` (`API_HOST=127.0.0.1`, `API_PORT=3100`). Response excerpts follow [`docs/openapi/indexer-api.json`](./openapi/indexer-api.json).

### 1. Health check

```bash
curl -s http://127.0.0.1:3100/health
```

```json
{ "status": "ok" }
```

### 2. Inspecting the OpenAPI spec

Fetch the live OpenAPI 3.0.3 document:

```bash
curl -s http://127.0.0.1:3100/openapi.json | jq .info
```

To browse [`docs/openapi/indexer-api.json`](./openapi/indexer-api.json) interactively:
- **Redocly CLI:** `npx @redocly/cli preview-docs docs/openapi/indexer-api.json`
- **Swagger Editor:** open <https://editor.swagger.io> and paste or import `docs/openapi/indexer-api.json`.

### 3. Listing a user's events and filtering by `event_name`

```bash
curl -s "http://127.0.0.1:3100/v1/users/GABC...XYZ/events?limit=2&event_name=charged"
```

```json
{
  "data": [
    {
      "id": "1234-1",
      "event_name": "charged",
      "address": "GABC...XYZ",
      "merchant": "GMER...123",
      "amount": "10000000",
      "fee_amount": "100000",
      "token": "C...",
      "result_code": null,
      "ledger": 1234,
      "timestamp": 1760000000,
      "tx_hash": "a1b2c3...",
      "data": {}
    }
  ],
  "pagination": {
    "limit": 2,
    "offset": 0,
    "total": 5,
    "has_more": true
  }
}
```

### 4. Paginating through results (`has_more` loop)

Use `pagination.has_more` to page through events until all pages are fetched:

```bash
offset=0
limit=50
while :; do
  resp=$(curl -s "http://127.0.0.1:3100/v1/users/GABC...XYZ/events?limit=${limit}&offset=${offset}")
  echo "$resp" | jq -c '.data[]'
  has_more=$(echo "$resp" | jq -r '.pagination.has_more')
  [ "$has_more" = "true" ] || break
  offset=$((offset + limit))
done
```

### 5. Listing a merchant's events

```bash
curl -s "http://127.0.0.1:3100/v1/merchants/GMER...123/events?limit=10"
```

Returns the same `{ "data": [...], "pagination": { ... } }` structure, filtered to events for `merchant = GMER...123`.

### 6. Fetching merchant revenue

```bash
curl -s "http://127.0.0.1:3100/v1/merchants/GMER...123/revenue"
```

```json
{
  "merchant": "GMER...123",
  "net_revenue": "99000000",
  "gross_revenue": "100000000",
  "total_fees": "1000000",
  "active_subscribers": 12,
  "daily_series": [
    { "date": "2026-12-01", "net_revenue": "5000000", "charges": 3 }
  ],
  "freshness": { "last_ledger": 1234, "last_timestamp": 1760000000 }
}
```

### 7. Fetching merchant churn

```bash
curl -s "http://127.0.0.1:3100/v1/merchants/GMER...123/churn?days=30"
```

```json
{
  "merchant": "GMER...123",
  "days": 30,
  "churn_rate_percent": 4.5,
  "growth_rate_percent": 12.0,
  "revenue_in_window": "45000000",
  "freshness": { "last_ledger": 1234, "last_timestamp": 1760000000 }
}
```

### 8. Error responses

- **400 `invalid_request`** (e.g. `limit` out of range or invalid Stellar address):
  ```bash
  curl -i -s "http://127.0.0.1:3100/v1/users/not-an-address/events?limit=999"
  ```
  ```json
  { "error": { "code": "invalid_request", "message": "limit must be between 1 and 500" } }
  ```
- **404 `not_found`** (unknown route):
  ```bash
  curl -i -s "http://127.0.0.1:3100/v1/unknown"
  ```
  ```json
  { "error": { "code": "not_found", "message": "Not found" } }
  ```
- **405 `method_not_allowed`** (non-read method such as `POST`):
  ```bash
  curl -i -s -X POST "http://127.0.0.1:3100/v1/users/GABC...XYZ/events"
  ```
  ```json
  { "error": { "code": "method_not_allowed", "message": "Method not allowed" } }
  ```
- **401 `unauthorized`** (only when `API_KEYS` is set; missing or invalid key):
  ```bash
  curl -i -s "http://127.0.0.1:3100/v1/users/GABC...XYZ/events"
  ```
  ```json
  { "error": { "code": "unauthorized", "message": "Missing or invalid API key" } }
  ```
  With a valid key:
  ```bash
  curl -s -H "Authorization: Bearer $API_KEY" "http://127.0.0.1:3100/v1/users/GABC...XYZ/events"
  # or
  curl -s -H "X-API-Key: $API_KEY" "http://127.0.0.1:3100/v1/users/GABC...XYZ/events"
  ```
- **429 `rate_limited`** (only when the limiter is enabled; bucket exhausted):
  ```bash
  curl -i -s "http://127.0.0.1:3100/v1/users/GABC...XYZ/events"
  ```
  ```http
  HTTP/1.1 429 Too Many Requests
  Retry-After: 2
  ```
  ```json
  { "error": { "code": "rate_limited", "message": "Rate limit exceeded" } }
  ```
- **503 `database_unavailable`** (SQLite file missing or unreadable):
  ```json
  { "error": { "code": "database_unavailable", "message": "Database unavailable" } }
  ```
- Only bound SQL parameters are used; `event_name` and addresses are validated first.
- Only read HTTP methods are routed.

## Maintaining the OpenAPI spec

The spec is generated from the same route table the server uses. After changing a route:

```bash
cd scripts && npm run api:openapi     # rewrites docs/openapi/indexer-api.json
```

A test fails if the committed file differs from the generated spec.
