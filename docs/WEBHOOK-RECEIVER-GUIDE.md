# Webhook Receiver Guide

How to build an endpoint that accepts PayFlow webhooks safely. For header, payload, retry and DLQ details, see the [Webhooks Reference](WEBHOOKS.md).

A receiver does five things, in this order:

1. Read the **raw** request body.
2. Check `X-PayFlow-Timestamp` is within your tolerance.
3. Verify `X-PayFlow-Signature-V2` (and `X-PayFlow-Signatures` if you rotate secrets).
4. Skip the event if you have already seen its `id`.
5. Respond `2xx` quickly and do the real work afterwards.

---

## Verify the signature

PayFlow signs the timestamp together with the body:

```
expected = hex( HMAC-SHA256( secret, X-PayFlow-Timestamp + "." + raw_body ) )
```

- Compute it over the bytes you received. Parsing and re-serializing JSON changes whitespace and key order and breaks the signature.
- Compare with a constant-time function (`timingSafeEqual`, `hmac.compare_digest`).
- During a secret rotation the sender includes `X-PayFlow-Signatures: kid1=<sig>,kid2=<sig>`, signed with each active secret. Accept the request if any of your active secrets matches any signature.
- Ignore the legacy `X-PayFlow-Signature` / `X-Signature-SHA256` headers. They sign the body without a timestamp, so a captured request stays valid forever.

## Timestamps and replay protection

The signed timestamp stops an attacker from re-sending a request they captured:

- **Reject stale or future timestamps.** Allow `|now − timestamp| ≤ 300` seconds (the default in `scripts/webhook.ts`). Use the absolute value, because clocks drift both ways.
- **Keep your clock synced** (NTP). A skewed clock makes every delivery fail. The sender treats `401` as permanent and writes the delivery to its DLQ without retrying. After fixing the clock, ask the operator to replay the DLQ.
- **Deduplicate on `id`.** The tolerance window still allows a replay within 5 minutes, and PayFlow itself re-sends after a timeout or a DLQ replay. Each retry is re-signed with a new timestamp, so the signature differs but `id` (`ledger:txHash:type:user`) does not. Store processed ids with a unique constraint and treat a repeat as success (`200`), not an error.
- Do not use the timestamp to order events. It is the send time of the attempt. Use `ledger` and `timestamp` from the payload.

## Acknowledge quickly

PayFlow waits 10 seconds per attempt. Verify, record the `id`, return `200` or `204`, then hand the event to a queue or background job. Response codes:

| Response | Sender behaviour |
| --- | --- |
| `2xx` | Delivered. |
| `408`, `429` (with optional `Retry-After`), `5xx`, timeout | Retried with backoff. |
| Other `4xx` (e.g. `401` for a bad signature) | Not retried; written to the DLQ. |

---

## Node.js example

No dependencies (Node 18+). The body is read as a `Buffer`; with Express, use `express.raw({ type: "application/json" })` on this route so `req.body` stays raw.

```javascript
// receiver.mjs — node receiver.mjs
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

// Active secrets: one normally, two while rotating.
const SECRETS = (process.env.WEBHOOK_SECRETS ?? process.env.WEBHOOK_SECRET ?? "").split(",").filter(Boolean);
const TOLERANCE_SECONDS = 300;
const seen = new Set(); // use a table with a unique key on event id in production

export function verify(rawBody, headers, now = Math.floor(Date.now() / 1000)) {
  const ts = headers["x-payflow-timestamp"];
  if (typeof ts !== "string" || !/^\d+$/.test(ts)) return false;
  if (Math.abs(now - Number(ts)) > TOLERANCE_SECONDS) return false;

  const given = [headers["x-payflow-signature-v2"]];
  for (const entry of String(headers["x-payflow-signatures"] ?? "").split(",")) {
    given.push(entry.slice(entry.indexOf("=") + 1).trim());
  }
  const signed = Buffer.concat([Buffer.from(`${ts}.`), rawBody]);

  return SECRETS.some((secret) => {
    const expected = Buffer.from(createHmac("sha256", secret).update(signed).digest("hex"));
    return given.some((sig) => {
      if (!sig) return false;
      const buf = Buffer.from(sig);
      return buf.length === expected.length && timingSafeEqual(buf, expected);
    });
  });
}

createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const rawBody = Buffer.concat(chunks);
    if (req.method !== "POST" || !verify(rawBody, req.headers)) {
      res.writeHead(401).end();
      return;
    }
    const event = JSON.parse(rawBody.toString("utf8"));
    if (seen.has(event.id)) {
      res.writeHead(200).end(); // duplicate: already handled
      return;
    }
    seen.add(event.id);
    res.writeHead(204).end();
    setImmediate(() => handle(event)); // do slow work after acknowledging
  });
}).listen(Number(process.env.PORT ?? 8080));

function handle(event) {
  console.log(`processed ${event.type} ${event.id}`);
}
```

## Python example

Standard library only (Python 3.9+). With Flask use `request.get_data()`; with Django use `request.body`. Both give you the raw bytes.

```python
# receiver.py — python3 receiver.py
import hashlib
import hmac
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

# Active secrets: one normally, two while rotating.
SECRETS = [s for s in (os.environ.get("WEBHOOK_SECRETS") or os.environ.get("WEBHOOK_SECRET", "")).split(",") if s]
TOLERANCE_SECONDS = 300
seen = set()  # use a table with a unique key on event id in production


def verify(raw_body, headers, now=None):
    ts = headers.get("X-PayFlow-Timestamp")
    if not ts or not ts.isdigit():
        return False
    now = int(time.time()) if now is None else now
    if abs(now - int(ts)) > TOLERANCE_SECONDS:
        return False

    given = [headers.get("X-PayFlow-Signature-V2") or ""]
    for entry in (headers.get("X-PayFlow-Signatures") or "").split(","):
        given.append(entry.split("=", 1)[-1].strip())
    signed = ts.encode() + b"." + raw_body

    for secret in SECRETS:
        expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
        if any(sig and hmac.compare_digest(sig, expected) for sig in given):
            return True
    return False


def handle(event):
    print(f"processed {event['type']} {event['id']}", flush=True)


class Receiver(BaseHTTPRequestHandler):
    def do_POST(self):
        raw_body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if not verify(raw_body, self.headers):
            self.send_response(401)
            self.end_headers()
            return
        event = json.loads(raw_body)
        if event["id"] in seen:
            self.send_response(200)  # duplicate: already handled
            self.end_headers()
            return
        seen.add(event["id"])
        self.send_response(204)
        self.end_headers()
        threading.Thread(target=handle, args=(event,)).start()  # slow work after acknowledging

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    HTTPServer(("", int(os.environ.get("PORT", "8080"))), Receiver).serve_forever()
```

---

## Testing your receiver

Sign a sample payload with the sender's own code and post it. Save this as `scripts/send-sample.ts` (don't commit it) and run it from `scripts/` while your receiver is listening:

```typescript
// WEBHOOK_SECRET=... npx tsx send-sample.ts
import { signWebhookPayload } from "./webhook.js";

const body = JSON.stringify({
  id: "12352:8f9a0b1c2d:charged:GABC", type: "charged", user: "GABC", merchant: "GDEF",
  amount: "50000000", timestamp: 1700000210, ledger: 12352, txHash: "8f9a0b1c2d",
});
const res = await fetch(process.env.RECEIVER_URL ?? "http://localhost:8080", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...signWebhookPayload(process.env.WEBHOOK_SECRET!, body) },
  body,
});
console.log(res.status); // 204 the first time, 200 on a repeat
```

Check each case:

| Case | Expected |
| --- | --- |
| Valid signature, fresh timestamp | `204` |
| Same request again | `200`, handled once |
| One byte of the body changed | `401` |
| Timestamp older than 300 s | `401` |
| Signed with the next secret, sent in `X-PayFlow-Signatures` | `204` while both secrets are active |
| Only legacy `X-PayFlow-Signature` header | `401` |

For an end-to-end run, point `watch-events.ts` at your receiver on testnet (`WEBHOOK_URL`, `WEBHOOK_SECRET`) and subscribe or charge through the [Testnet Quickstart](TESTNET-QUICKSTART.md).

---

## Related Documentation

- [Webhooks Reference](WEBHOOKS.md): headers, payloads, retries, DLQ
- [Contract Events](EVENTS.md): raw event values behind each `type`
- [Keeper Runbook](KEEPER.md): the charges that produce `charged` and `batch_charge_skips`
- [Indexer HTTP API](INDEXER-API.md): query events instead of receiving them
- [Merchant Integration](MERCHANT-INTEGRATION.md): end-to-end merchant setup
