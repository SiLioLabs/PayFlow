#!/usr/bin/env tsx
/**
 * webhook.ts — Signed webhook delivery with retries and a dead-letter queue (DLQ).
 *
 * Sends an HMAC-SHA256–signed POST to a configured webhook endpoint.
 * On failure the attempt is retried with exponential back-off; payloads that
 * exhaust all retries are written to a local DLQ file for later inspection.
 *
 * Usage:
 *   WEBHOOK_URL=https://hooks.example.com/payflow \
 *   WEBHOOK_SECRET=mysecret \
 *   tsx scripts/webhook.ts
 *
 * Environment:
 *   WEBHOOK_URL     Required. Destination URL.
 *   WEBHOOK_SECRET  Required. HMAC signing secret.
 *   WEBHOOK_TIMEOUT Optional. Per-attempt timeout in ms (default: 10 000).
 *   DLQ_PATH        Optional. Path to the DLQ NDJSON file (default: dlq.ndjson).
 *   DLQ_BACKEND     Optional. Dead-letter queue storage backend: "file"
 *                   (default, NDJSON at DLQ_PATH) or "sqlite" (table in the
 *                   indexer database, shared across instances).
 *   DLQ_DB_PATH     Optional. SQLite database path when DLQ_BACKEND=sqlite
 *                   (default: indexer.db).
 *   MAX_RETRIES     Optional. Maximum delivery attempts (default: 3).
 *   WEBHOOK_LEGACY_SIGNATURE  Optional. "false" stops sending the legacy
 *                   body-only signature headers (default: sent).
 *
 * Signing (replay protection, #1486)
 *   Every attempt sends:
 *     X-PayFlow-Timestamp:    unix seconds at send time
 *     X-PayFlow-Signature-V2: hex HMAC-SHA256(secret, "<timestamp>.<raw body>")
 *   Receivers must recompute the V2 signature and reject requests whose
 *   timestamp is outside their tolerance window (default 300s); see
 *   verifyWebhookSignature() and docs/MERCHANT-INTEGRATION.md.
 *   The legacy body-only headers (X-PayFlow-Signature / X-Signature-SHA256)
 *   are still sent during the transition and can be replayed — receivers
 *   should migrate to V2.
 *
 * Multiple endpoints, event filters and secret rotation (#1485)
 *   WEBHOOK_ENDPOINTS_FILE points at a JSON list of endpoints, each with an
 *   optional event-type filter and up to two active secrets identified by key
 *   id. Deliveries using it also send:
 *     X-PayFlow-Key-Id:     id of the primary (first) secret
 *     X-PayFlow-Signatures: "<kid>=<v2 sig>[,<kid>=<v2 sig>]" — one V2 signature
 *                           per active secret, so receivers holding either the
 *                           old or the new secret keep verifying while you rotate.
 *   See loadWebhookEndpoints() and docs/MERCHANT-INTEGRATION.md.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchWithTimeout } from "./utils/fetchWithTimeout.js";
import { logger } from "./logger.js";
import { createDlqStore, type DlqStore } from "./dlq-store.js";
import { z } from "zod";
import { decodeEvent } from "./generated/contract-events.js";

// ── Configuration ────────────────────────────────────────────────────────────

const WEBHOOK_URL    = process.env.WEBHOOK_URL ?? "";
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "";
const TIMEOUT_MS     = parseInt(process.env.WEBHOOK_TIMEOUT ?? "10000", 10);
const DLQ_PATH       = process.env.DLQ_PATH ?? "dlq.ndjson";
const DLQ_BACKEND    = process.env.DLQ_BACKEND ?? "file";
const DLQ_DB_PATH    = process.env.DLQ_DB_PATH ?? "indexer.db";
const MAX_RETRIES    = parseInt(process.env.MAX_RETRIES ?? "3", 10);
const SEND_LEGACY_SIGNATURE = process.env.WEBHOOK_LEGACY_SIGNATURE !== "false";

/** Default receiver tolerance for X-PayFlow-Timestamp, in seconds. */
export const DEFAULT_SIGNATURE_TOLERANCE_SECONDS = 300;

// ── Timestamped signatures (#1486) ───────────────────────────────────────────

const hmacHex = (secret: string, data: string): string =>
  createHmac("sha256", secret).update(data).digest("hex");

/**
 * Headers proving `body` was sent by the secret holder at `timestamp`.
 * Signs "<timestamp>.<body>" so a captured request cannot be replayed
 * outside the receiver's tolerance window.
 */
export function signWebhookPayload(
  secret: string,
  body: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): { "X-PayFlow-Timestamp": string; "X-PayFlow-Signature-V2": string } {
  return {
    "X-PayFlow-Timestamp": String(timestamp),
    "X-PayFlow-Signature-V2": hmacHex(secret, `${timestamp}.${body}`),
  };
}

/**
 * Receiver-side check: valid V2 signature AND timestamp within
 * `toleranceSeconds` of `now` (both in unix seconds).
 */
export function verifyWebhookSignature(params: {
  /** One secret, or the receiver's active secrets during a rotation. */
  secret: string | string[];
  body: string;
  timestamp: string | undefined;
  /** X-PayFlow-Signature-V2 */
  signature: string | undefined;
  /** Optional X-PayFlow-Signatures ("kid=sig,kid=sig"); any entry may match. */
  signatures?: string;
  toleranceSeconds?: number;
  now?: number;
}): boolean {
  const { body, timestamp } = params;
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  const now = params.now ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? DEFAULT_SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(now - Number(timestamp)) > tolerance) return false;

  const candidates = [
    ...(params.signature ? [params.signature] : []),
    ...(params.signatures ?? "").split(",").map((e) => e.slice(e.indexOf("=") + 1).trim()).filter(Boolean),
  ];
  const secrets = Array.isArray(params.secret) ? params.secret : [params.secret];
  return secrets.some((secret) => {
    const expected = Buffer.from(hmacHex(secret, `${timestamp}.${body}`));
    return candidates.some((sig) => {
      const given = Buffer.from(sig);
      return expected.length === given.length && timingSafeEqual(expected, given);
    });
  });
}

// ── HMAC Signing ─────────────────────────────────────────────────────────────

/**
 * Computes the HMAC-SHA256 hex digest of `body` using `WEBHOOK_SECRET`.
 * Preserved from the original implementation.
 */
function signPayload(body: string): string {
  return createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
}

// ── Dead-Letter Queue ─────────────────────────────────────────────────────────

interface DlqEntry {
  url: string;
  payload: unknown;
  lastError: string;
  failedAt: string;
  attempts: number;
}

/** Default DLQ store, selected via DLQ_BACKEND / DLQ_PATH / DLQ_DB_PATH. */
let _defaultDlqStore: DlqStore | null = null;

function getDefaultDlqStore(): DlqStore {
  if (_defaultDlqStore === null) {
    _defaultDlqStore = createDlqStore({
      backend: DLQ_BACKEND,
      filePath: DLQ_PATH,
      dbPath: DLQ_DB_PATH,
    });
  }
  return _defaultDlqStore;
}

/** Override the DLQ store used by deliverWebhook (exported for tests). */
export function setDlqStore(store: DlqStore | null): void {
  _defaultDlqStore = store;
}

async function writeDlqEntry(entry: DlqEntry, store: DlqStore = getDefaultDlqStore()): Promise<void> {
  try {
    await store.append({
      url: entry.url,
      payload: entry.payload,
      lastError: entry.lastError,
      failedAt: entry.failedAt,
      attempts: entry.attempts,
    });
    logger.error("Payload written to DLQ", { backend: store.backend });
  } catch (err) {
    logger.error("CRITICAL: failed to write to DLQ", { error: String(err) });
  }
}

// ── Delivery ──────────────────────────────────────────────────────────────────

/**
 * Attempts to deliver `payload` to `url` with HMAC signing and a per-attempt
 * timeout. The `AbortController` timeout is always cleared in a `finally` block
 * (via `fetchWithTimeout`) so no timer leaks occur on network failures.
 *
 * @returns `true` on HTTP 2xx, `false` otherwise.
 */
async function attemptDelivery(url: string, body: string): Promise<boolean> {
  // Signed per attempt so retries carry a fresh timestamp.
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...signWebhookPayload(WEBHOOK_SECRET, body),
  };
  if (SEND_LEGACY_SIGNATURE) headers["X-Signature-SHA256"] = `sha256=${signPayload(body)}`;

  let response: Response;
  try {
    // fetchWithTimeout guarantees clearTimeout() in a finally block,
    // fixing the timer leak that occurred when fetch() itself threw.
    response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body,
      },
      TIMEOUT_MS
    );
  } catch (err) {
    // Network / DNS / abort errors — let the caller decide on retry.
    throw err;
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }

  return true;
}

/**
 * Delivers `payload` with exponential back-off retries.
 * Payloads that exhaust all retries are written to the DLQ.
 */
export async function deliverWebhook(url: string, payload: unknown): Promise<void> {
  const body = JSON.stringify(payload);
  let lastError = "unknown";

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      await attemptDelivery(url, body);
      logger.info("Delivered", { attempt });
      return;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      logger.error("Delivery attempt failed", { attempt, max_retries: MAX_RETRIES, error: String(lastError) });

      if (attempt < MAX_RETRIES) {
        // Exponential back-off: 1 s, 2 s, 4 s …
        const backoffMs = 1000 * Math.pow(2, attempt - 1);
        await new Promise<void>((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  await writeDlqEntry({
    url,
    payload,
    lastError,
    failedAt: new Date().toISOString(),
    attempts: MAX_RETRIES,
  });
  throw new Error(`[webhook] All ${MAX_RETRIES} attempts failed. Payload in DLQ.`);
}

// ── Config-based delivery (used by watch-events.ts) ──────────────────────────

// Exported to allow injecting a mock fetch during tests
export let _webhookFetch = global.fetch;
export function setWebhookFetch(mock: typeof global.fetch) {
  _webhookFetch = mock;
}

export interface WebhookConfig {
  url: string;
  /** Primary signing secret. */
  secret: string;
  dlqFile: string;
  maxRetries?: number;
  /** Key id of `secret`; when set, X-PayFlow-Key-Id / X-PayFlow-Signatures are sent (#1485). */
  keyId?: string;
  /** Second active secret during a rotation; also signs X-PayFlow-Signatures. */
  secondarySecret?: WebhookSecret;
  /**
   * Maximum number of in-flight deliveries to this endpoint at once.
   * Additional deliveries are queued; queue overflow goes to the DLQ.
   * Default: unlimited.
   */
  concurrency?: number;
  /**
   * Soft upper bound on the pending queue length (not counting in-flight slots).
   * When the queue is full the incoming delivery is routed to the DLQ immediately.
   * Default: unlimited.
   */
  maxQueueSize?: number;
  /**
   * Sustained rate limit in requests per second.
   * Uses a token-bucket; a delivery that cannot acquire a token within the
   * current attempt is retried after the normal backoff schedule.
   * Default: unlimited.
   */
  rateLimit?: number;
}

/** Key-id headers for a delivery signed with every active secret. */
function keyIdHeaders(config: WebhookConfig, body: string, timestamp: string): Record<string, string> {
  if (!config.keyId) return {};
  const keys = [{ id: config.keyId, secret: config.secret }, ...(config.secondarySecret ? [config.secondarySecret] : [])];
  return {
    "X-PayFlow-Key-Id": config.keyId,
    "X-PayFlow-Signatures": keys.map((k) => `${k.id}=${hmacHex(k.secret, `${timestamp}.${body}`)}`).join(","),
  };
}

// ── Per-endpoint queue and rate limiter (#1653) ───────────────────────────────

/**
 * Token-bucket rate limiter.  One token is added every `1000 / rps` ms up to a
 * burst ceiling of `rps` tokens.  `acquire()` resolves immediately when a token
 * is available, or waits until the next refill tick.
 */
export class TokenBucket {
  private tokens: number;
  private readonly intervalMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly rps: number) {
    this.tokens = rps;               // start full
    this.intervalMs = 1000 / rps;
  }

  /** Call once to start the background refill ticker. */
  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      if (this.tokens < this.rps) this.tokens++;
      this._drain();
    }, this.intervalMs);
    // Don't prevent the process from exiting
    if (typeof this.timer === "object" && this.timer !== null && "unref" in this.timer) {
      (this.timer as ReturnType<typeof setInterval>).unref?.();
    }
  }

  stop(): void {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
  }

  private waiters: Array<() => void> = [];

  /** Resolves when a token has been consumed. */
  async acquire(): Promise<void> {
    if (this.tokens > 0) { this.tokens--; return; }
    return new Promise<void>((resolve) => { this.waiters.push(resolve); });
  }

  private _drain(): void {
    while (this.tokens > 0 && this.waiters.length > 0) {
      this.tokens--;
      this.waiters.shift()!();
    }
  }
}

/**
 * Per-endpoint queue that enforces a concurrency cap and an optional bounded
 * size.  Work items are thunks returning a Promise; they are started in FIFO
 * order, so deliveries to a single endpoint are ordered by arrival time.
 */
export class EndpointQueue {
  private inFlight = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly concurrency: number,
    private readonly maxQueueSize: number,
    private readonly bucket: TokenBucket | null,
  ) {}

  /**
   * Enqueue a delivery thunk.  Returns `"overflow"` immediately when the
   * pending queue is full (the caller should write to the DLQ instead of
   * waiting), otherwise returns a Promise that resolves when the thunk
   * resolves.
   */
  run<T>(thunk: () => Promise<T>): Promise<T> | "overflow" {
    if (this.inFlight < this.concurrency) {
      return this._start(thunk);
    }
    if (this.queue.length >= this.maxQueueSize) {
      return "overflow";
    }
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        this._start(thunk).then(resolve, reject);
      });
    });
  }

  private async _start<T>(thunk: () => Promise<T>): Promise<T> {
    this.inFlight++;
    if (this.bucket) await this.bucket.acquire();
    try {
      return await thunk();
    } finally {
      this.inFlight--;
      if (this.queue.length > 0) {
        const next = this.queue.shift()!;
        next();
      }
    }
  }

  get pendingCount(): number { return this.queue.length; }
  get inFlightCount(): number { return this.inFlight; }
}

/** One queue + optional rate-limiter per endpoint URL. */
const _endpointQueues = new Map<string, EndpointQueue>();

/** Exported for tests to reset state between runs. */
export function _clearEndpointQueues(): void {
  _endpointQueues.clear();
}

function getOrCreateQueue(config: WebhookConfig): EndpointQueue | null {
  const concurrency = config.concurrency ?? Infinity;
  const maxQueueSize = config.maxQueueSize ?? Infinity;
  const rps = config.rateLimit;

  // No limits configured — skip queue overhead.
  if (!isFinite(concurrency) && !isFinite(maxQueueSize) && rps === undefined) return null;

  const key = config.url;
  if (!_endpointQueues.has(key)) {
    const bucket = rps !== undefined ? new TokenBucket(rps) : null;
    bucket?.start();
    _endpointQueues.set(
      key,
      new EndpointQueue(
        isFinite(concurrency) ? concurrency : Number.MAX_SAFE_INTEGER,
        isFinite(maxQueueSize) ? maxQueueSize : Number.MAX_SAFE_INTEGER,
        bucket,
      ),
    );
  }
  return _endpointQueues.get(key)!;
}

/**
 * Serializes the payload, signs it with HMAC-SHA256, and sends it to the webhook URL.
 * Retries on transient errors (network errors, 408, 429, 5xx) with exponential backoff.
 * Writes to a Dead Letter Queue file on permanent failure.
 */
export async function sendWebhook(payload: unknown, config: WebhookConfig): Promise<void> {
  // ── Per-endpoint queue (#1653) ──────────────────────────────────────────────
  const queue = getOrCreateQueue(config);
  if (queue !== null) {
    const result = queue.run(() => _sendWebhookCore(payload, config));
    if (result === "overflow") {
      // Queue is full — route directly to the DLQ.
      logger.error(`Webhook queue overflow for ${config.url}: writing to DLQ.`);
      await writeConfigDlq(payload, config, "queue overflow", 0);
      return;
    }
    return result;
  }
  return _sendWebhookCore(payload, config);
}

async function _sendWebhookCore(payload: unknown, config: WebhookConfig): Promise<void> {
  const body = JSON.stringify(payload);
  const legacySignature = createHmac("sha256", config.secret).update(body).digest("hex");
  const maxRetries = config.maxRetries ?? 5;
  const maxAttempts = 1 + maxRetries;

  let attempt = 1;
  let lastError: string | null = null;

  while (attempt <= maxAttempts) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      // Signed per attempt so retries carry a fresh timestamp.
      const signed = signWebhookPayload(config.secret, body);
      const response = await _webhookFetch(config.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed,
          ...keyIdHeaders(config, body, signed["X-PayFlow-Timestamp"]),
          ...(SEND_LEGACY_SIGNATURE ? { "X-PayFlow-Signature": legacySignature } : {}),
          "Connection": "close",
        },
        body,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        return; // Delivery success
      }

      const status = response.status;
      const isTransient = status === 408 || status === 429 || status >= 500;

      if (!isTransient) {
        lastError = `HTTP ${status}`;
        break; // Permanent client failure, do not retry
      }

      lastError = `HTTP ${status}`;

      // Respect Retry-After for 429 Responses
      if (status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        if (retryAfter) {
          const delay = parseInt(retryAfter, 10);
          if (!isNaN(delay)) {
            // Cap at 30 seconds
            await sleep(Math.min(delay * 1000, 30000));
            attempt++;
            continue;
          }
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      // Treat network errors or AbortError (timeout) as transient
    }

    if (attempt < maxAttempts) {
      // Exponential backoff: 1s, 2s, 4s, 8s... capped at 30s
      await sleep(Math.min(1000 * Math.pow(2, attempt - 1), 30000));
    }
    attempt++;
  }

  // Reached permanent failure or exhausted retries
  logger.error(`Webhook delivery failed permanently after ${attempt - 1} attempts. Writing to DLQ.`);
  await writeConfigDlq(payload, config, lastError, attempt - 1);
}

// ── Multiple endpoints with event filters (#1485) ────────────────────────────

export interface WebhookSecret {
  id: string;
  secret: string;
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  /** Event types to deliver (e.g. ["charged", "cancelled"]); omitted or ["*"] = all. */
  events?: string[];
  /** Active secrets, primary first. Two during a rotation, otherwise one. */
  secrets: WebhookSecret[];
  /**
   * Maximum in-flight deliveries to this endpoint at once (#1653).
   * Default: unlimited.
   */
  concurrency?: number;
  /**
   * Maximum pending deliveries waiting behind the concurrency cap (#1653).
   * Overflow goes to the DLQ.  Default: unlimited.
   */
  maxQueueSize?: number;
  /**
   * Sustained delivery rate limit in requests per second (#1653).
   * Default: unlimited.
   */
  rateLimit?: number;
}

const secretSchema = z
  .object({
    id: z.string().min(1),
    secret: z.string().min(1).optional(),
    /** Name of an env var holding the secret, to keep secrets out of the file. */
    secretEnv: z.string().min(1).optional(),
  })
  .refine((s) => Boolean(s.secret) !== Boolean(s.secretEnv), "set exactly one of secret / secretEnv");

const endpointsSchema = z
  .array(
    z.object({
      id: z.string().min(1),
      url: z.string().url().refine((u) => /^https?:\/\//.test(u), "url must be http(s)"),
      events: z.array(z.string().min(1)).min(1).optional(),
      secrets: z.array(secretSchema).min(1).max(2, "at most two active secrets (current + next)"),
      concurrency: z.number().int().positive().optional(),
      maxQueueSize: z.number().int().nonnegative().optional(),
      rateLimit: z.number().positive().optional(),
    }),
  )
  .min(1)
  .refine((eps) => new Set(eps.map((e) => e.id)).size === eps.length, "endpoint ids must be unique");

/**
 * Parse and validate an endpoints config (the contents of WEBHOOK_ENDPOINTS_FILE).
 * `env` resolves `secretEnv` references.
 */
export function parseWebhookEndpoints(json: string, env: NodeJS.ProcessEnv = process.env): WebhookEndpoint[] {
  const parsed = endpointsSchema.parse(JSON.parse(json));
  return parsed.map((ep) => ({
    id: ep.id,
    url: ep.url,
    events: ep.events,
    secrets: ep.secrets.map((s) => {
      const secret = s.secret ?? env[s.secretEnv!];
      if (!secret) throw new Error(`Webhook endpoint "${ep.id}": env var ${s.secretEnv} for key "${s.id}" is not set`);
      return { id: s.id, secret };
    }),
    concurrency: ep.concurrency,
    maxQueueSize: ep.maxQueueSize,
    rateLimit: ep.rateLimit,
  }));
}

export function loadWebhookEndpoints(path: string, env: NodeJS.ProcessEnv = process.env): WebhookEndpoint[] {
  return parseWebhookEndpoints(readFileSync(path, "utf-8"), env);
}

/** Endpoints whose filter accepts `eventType`. */
export function endpointsForEvent(endpoints: WebhookEndpoint[], eventType: string): WebhookEndpoint[] {
  return endpoints.filter((ep) => !ep.events || ep.events.includes("*") || ep.events.includes(eventType));
}

/** Deliver `payload` to every endpoint subscribed to `eventType`. Never rejects. */
export async function dispatchWebhookEvent(
  eventType: string,
  payload: unknown,
  endpoints: WebhookEndpoint[],
  dlqFile: string,
): Promise<void> {
  await Promise.all(
    endpointsForEvent(endpoints, eventType).map((ep) =>
      sendWebhook(payload, {
        url: ep.url,
        secret: ep.secrets[0].secret,
        keyId: ep.secrets[0].id,
        secondarySecret: ep.secrets[1],
        dlqFile,
        concurrency: ep.concurrency,
        maxQueueSize: ep.maxQueueSize,
        rateLimit: ep.rateLimit,
      }).catch((err) => logger.error(`Webhook endpoint "${ep.id}" failed: ${err}`)),
    ),
  );
}

// ── Typed contract event dispatch (#1651) ────────────────────────────────────

/** Raw contract event shape as emitted by Soroban RPC / the indexer. */
export interface RawContractEvent {
  /** Event name / type, when known (e.g. "charged"). */
  type?: string;
  /** XDR-decoded topic values. */
  topics?: unknown[];
  /** XDR-decoded event data value. */
  value?: unknown;
}

/**
 * Decode an incoming contract event with the generated `decodeEvent`
 * dispatcher and deliver the typed payload to subscribed endpoints.
 *
 * Known events are dispatched using the typed decoded payload. Unknown events
 * are logged with structured context (raw topics/value plus the event type if
 * available) and are never silently dropped.
 */
export async function dispatchContractEvent(
  raw: RawContractEvent,
  endpoints: WebhookEndpoint[],
  dlqFile: string,
): Promise<void> {
  const decoded = decodeEvent(raw);

  if (decoded.kind === "unknown") {
    logger.warn("Unknown contract event received", {
      eventType: raw.type ?? decoded.type ?? "unknown",
      topics: raw.topics ?? [],
      value: raw.value ?? null,
    });
    return;
  }

  await dispatchWebhookEvent(decoded.type, decoded.payload, endpoints, dlqFile);
}

// Exported for overriding in tests
export let sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
export function setSleep(mock: (ms: number) => Promise<void>) {
  sleep = mock;
}

async function writeConfigDlq(payload: unknown, config: WebhookConfig, error: string | null, attempts: number): Promise<void> {
  // Preserve existing WebhookConfig.dlqFile behaviour: always a file-backed store
  // at the configured path, regardless of DLQ_BACKEND.
  const store = createDlqStore({ backend: "file", filePath: config.dlqFile });
  try {
    await store.append({
      url: config.url, // Only save URL context, never the secret
      payload,
      lastError: error ?? "unknown",
      failedAt: new Date().toISOString(),
      attempts,
    });
  } catch (dlqErr) {
    logger.error(`Failed to write to DLQ (${config.dlqFile}): ${dlqErr}`);
  }
}

// ── CLI Entry-point ───────────────────────────────────────────────────────────

// Exact entry-point check: `endsWith("webhook.ts")` also matched test-webhook.ts.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!WEBHOOK_URL) {
    logger.error("WEBHOOK_URL environment variable is required");
    process.exit(1);
  }
  if (!WEBHOOK_SECRET) {
    logger.error("WEBHOOK_SECRET environment variable is required");
    process.exit(1);
  }

  const samplePayload = {
    event: "test",
    generated_at: new Date().toISOString(),
    message: "Webhook test from PayFlow scripts",
  };

  deliverWebhook(WEBHOOK_URL, samplePayload).catch((err) => {
    logger.error("Webhook delivery failed", { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
}
