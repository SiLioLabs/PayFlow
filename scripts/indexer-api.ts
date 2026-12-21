#!/usr/bin/env tsx
/**
 * indexer-api.ts — Read-only HTTP API on top of the indexer SQLite database.
 *
 * Lets merchant dashboards and analytics read indexed data without opening the
 * SQLite file themselves or scanning the chain. It reuses the query helpers in
 * merchant-queries.ts so numbers match the CLI reports.
 *
 * Endpoints (all GET; see /openapi.json or docs/openapi/indexer-api.json):
 *   GET /health
 *   GET /openapi.json
 *   GET /v1/users/{address}/events        ?limit&cursor&event_name&include_total
 *   GET /v1/merchants/{address}/events    ?limit&cursor&event_name&include_total
 *   GET /v1/merchants/{address}/revenue
 *   GET /v1/merchants/{address}/churn     ?days
 *
 * Pagination:
 *   List endpoints use keyset (cursor) pagination over the stable event key
 *   (ledger, id). Pass the `next_cursor` from one page as `cursor` to fetch the
 *   next page; results stay stable while new events are inserted. `offset` is
 *   still accepted for backwards compatibility but is deprecated and mutually
 *   exclusive with `cursor`. `total` is only computed when `include_total=true`
 *   (or `count=true`) is passed; otherwise it is null.
 *
 * Safety:
 *   - The database is opened with { readOnly: true } and PRAGMA query_only=ON,
 *     so no request can modify indexer data. Non-GET/HEAD/OPTIONS → 405.
 *   - All parameters are validated; SQL only ever uses bound parameters.
 *   - Page size is bounded by API_MAX_LIMIT; larger requests are rejected (400).
 *   - Internal/database errors return a generic 500/503 body; details are logged.
 *
 * Environment variables:
 *   API_PORT           Listen port (default: 3100)
 *   API_HOST           Bind address (default: 127.0.0.1)
 *   API_CORS_ORIGINS   Comma-separated allowed origins, or "*" (default: none → no CORS headers)
 *   API_DEFAULT_LIMIT  Default page size (default: 50)
 *   API_MAX_LIMIT      Maximum page size (default: 500)
 *   HEALTH_MAX_LAG_LEDGERS  Ledger lag above which /health reports degraded (default: 100)
 *   HEALTH_MAX_LAG_SECONDS  Time lag above which /health reports degraded (default: 300)
 *   HEALTH_RPC_CACHE_MS     How long to cache the latest ledger from the RPC (default: 5000)
 *   STELLAR_RPC_URL / RPC_URL  Stellar RPC endpoint used for the latest ledger.
 *   DATA_DIR / DB_FILE Same as indexer.ts.
 *
 * Usage:
 *   tsx indexer-api.ts            # start the server
 *   tsx indexer-api.ts --openapi  # print the OpenAPI document and exit
 */
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { logger as rootLogger } from "./logger.js";
import {
  checkFreshness,
  computeMerchantMetrics,
  computeMerchantReport,
  type EventRow,
} from "./merchant-queries.js";
import { decodeCursor, encodeCursor } from "./db/store.js";

const logger = rootLogger.child({ script: "indexer-api" });

// ── Configuration ────────────────────────────────────────────────────────────

export interface ApiConfig {
  dbFile: string;
  port: number;
  host: string;
  /** Allowed CORS origins; ["*"] allows any. Empty disables CORS headers. */
  corsOrigins: string[];
  defaultLimit: number;
  maxLimit: number;
  /** Ledger lag above which /health reports degraded. */
  maxLagLedgers: number;
  /** Time lag (seconds) above which /health reports degraded. */
  maxLagSeconds: number;
  /** TTL for the cached latest ledger fetched from the RPC. */
  rpcCacheMs: number;
  /** Stellar RPC endpoint used to read the latest ledger. */
  rpcUrl: string;
  /** Configured API keys (plaintext, from API_KEYS). Empty disables authentication. */
  apiKeys: string[];
  /** Token-bucket capacity per client. 0 disables rate limiting. */
  rateLimitCapacity: number;
  /** Tokens refilled per second per client. 0 disables rate limiting. */
  rateLimitRefillPerSecond: number;
}

function intEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive integer (got "${raw}")`);
  return n;
}

function nonNegativeNumberEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number (got "${raw}")`);
  return n;
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const config: ApiConfig = {
    dbFile: env.DB_FILE ?? resolve(env.DATA_DIR ?? "data", "events.db"),
    port: intEnv(env, "API_PORT", 3100),
    host: env.API_HOST ?? "127.0.0.1",
    corsOrigins: (env.API_CORS_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    defaultLimit: intEnv(env, "API_DEFAULT_LIMIT", 50),
    maxLimit: intEnv(env, "API_MAX_LIMIT", 500),
    maxLagLedgers: intEnv(env, "HEALTH_MAX_LAG_LEDGERS", 100),
    maxLagSeconds: intEnv(env, "HEALTH_MAX_LAG_SECONDS", 300),
    rpcCacheMs: intEnv(env, "HEALTH_RPC_CACHE_MS", 5000),
    rpcUrl: env.STELLAR_RPC_URL ?? env.RPC_URL ?? "https://soroban-testnet.stellar.org",
    apiKeys: (env.API_KEYS ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    rateLimitCapacity: nonNegativeNumberEnv(env, "API_RATE_LIMIT_CAPACITY", 0),
    rateLimitRefillPerSecond: nonNegativeNumberEnv(env, "API_RATE_LIMIT_REFILL_PER_SECOND", 0),
  };
  if (config.defaultLimit > config.maxLimit) {
    throw new Error("API_DEFAULT_LIMIT must not exceed API_MAX_LIMIT");
  }
  return config;
}

// ── Authentication & rate limiting ───────────────────────────────────────────

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time comparison of a presented key against the configured keys. */
export function isAuthorizedKey(presented: string | undefined, configuredKeys: string[]): boolean {
  if (configuredKeys.length === 0) return true;
  if (!presented) return false;
  const presentedHash = sha256(presented);
  let matched = false;
  for (const key of configuredKeys) {
    const expectedHash = sha256(key);
    if (timingSafeEqual(presentedHash, expectedHash)) matched = true;
  }
  return matched;
}

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export interface RateLimiter {
  /** Consume one token for `clientId`. Returns 0 if allowed, else seconds to wait. */
  consume(clientId: string): number;
}

export function createRateLimiter(capacity: number, refillPerSecond: number): RateLimiter {
  const buckets = new Map<string, Bucket>();
  const enabled = capacity > 0 && refillPerSecond > 0;
  return {
    consume(clientId: string): number {
      if (!enabled) return 0;
      const now = Date.now();
      let bucket = buckets.get(clientId);
      if (!bucket) {
        bucket = { tokens: capacity, lastRefillMs: now };
        buckets.set(clientId, bucket);
      } else {
        const elapsedSec = (now - bucket.lastRefillMs) / 1000;
        if (elapsedSec > 0) {
          bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * refillPerSecond);
          bucket.lastRefillMs = now;
        }
      }
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return 0;
      }
      const deficit = 1 - bucket.tokens;
      return Math.max(1, Math.ceil(deficit / refillPerSecond));
    },
  };
}

function extractApiKey(req: http.IncomingMessage): string | undefined {
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.trim() !== "") return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token !== "") return token;
  }
  return undefined;
}

function clientIdentifier(req: http.IncomingMessage, apiKey: string | undefined): string {
  if (apiKey) return `key:${sha256(apiKey).toString("hex")}`;
  return `ip:${req.socket.remoteAddress ?? "unknown"}`;
}

// ── Errors ───────────────────────────────────────────────────────────────────

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const badRequest = (message: string): ApiError => new ApiError(400, "invalid_request", message);

// ── Validation ───────────────────────────────────────────────────────────────

/** Stellar account (G…) or contract (C…) strkey shape. */
const ADDRESS_RE = /^[GC][A-Z2-7]{55}$/;
const EVENT_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

function parseAddress(raw: string): string {
  if (!ADDRESS_RE.test(raw)) throw badRequest("address must be a valid Stellar address (56 characters, starting with G or C)");
  return raw;
}

function parseIntParam(
  params: URLSearchParams,
  name: string,
  opts: { min: number; max: number; fallback: number },
): number {
  const all = params.getAll(name);
  if (all.length === 0) return opts.fallback;
  if (all.length > 1) throw badRequest(`${name} must be provided at most once`);
  if (!/^\d{1,9}$/.test(all[0])) throw badRequest(`${name} must be a non-negative integer`);
  const n = parseInt(all[0], 10);
  if (n < opts.min || n > opts.max) throw badRequest(`${name} must be between ${opts.min} and ${opts.max}`);
  return n;
}

function rejectUnknownParams(params: URLSearchParams, allowed: string[]): void {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) throw badRequest(`Unknown query parameter: ${key}`);
  }
}

// ── Database ─────────────────────────────────────────────────────────────────

/** Open the indexer DB read-only. Throws if the file does not exist. */
export function openReadOnlyDb(dbFile: string): DatabaseSync {
  const db = new DatabaseSync(dbFile, { open: true, readOnly: true });
  db.exec("PRAGMA query_only = ON");
  return db;
}

interface Page<T> {
  data: T[];
  pagination: {
    limit: number;
    offset: number;
    total: number | null;
    has_more: boolean;
    next_cursor: string | null;
  };
}

const EVENT_COLUMNS =
  "id, event_name, address, amount, ledger, timestamp, tx_hash, raw_data, merchant, fee_amount, token, result_code";

function serializeEvent(row: EventRow): Record<string, unknown> {
  let data: unknown = null;
  try {
    data = JSON.parse(row.raw_data);
  } catch {
    /* keep null: a malformed raw_data must not fail the whole page */
  }
  return {
    id: row.id,
    event_name: row.event_name,
    address: row.address,
    merchant: row.merchant,
    amount: row.amount,
    fee_amount: row.fee_amount,
    token: row.token,
    result_code: row.result_code,
    ledger: Number(row.ledger),
    timestamp: Number(row.timestamp),
    tx_hash: row.tx_hash,
    data,
  };
}

interface QueryEventsOptions {
  eventName: string | undefined;
  limit: number;
  /** Keyset cursor (decoded ledger/id) — preferred over offset. */
  cursor?: { ledger: number; id: number };
  /** Deprecated offset fallback, used only when no cursor is given. */
  offset: number;
  /** Compute the total row count (expensive; opt-in). */
  includeTotal: boolean;
}

function queryEvents(
  db: DatabaseSync,
  where: string,
  whereArgs: string[],
  opts: QueryEventsOptions,
): Page<Record<string, unknown>> {
  const { eventName, limit, cursor, offset, includeTotal } = opts;
  let clause = eventName ? `${where} AND event_name = ?` : where;
  const args: Array<string | number> = eventName ? [...whereArgs, eventName] : [...whereArgs];
  if (cursor) {
    // Keyset predicate over the stable (ledger, id) key, ordered DESC.
    clause += " AND (ledger < ? OR (ledger = ? AND id < ?))";
    args.push(cursor.ledger, cursor.ledger, cursor.id);
  }
  const total = includeTotal
    ? Number((db.prepare(`SELECT COUNT(*) AS c FROM events WHERE ${clause}`).get(...args) as { c: number }).c)
    : null;
  // Fetch limit+1 to derive has_more without a COUNT.
  const fetchLimit = limit + 1;
  const rows = (
    cursor
      ? db
          .prepare(
            `SELECT ${EVENT_COLUMNS} FROM events WHERE ${clause} ORDER BY ledger DESC, id DESC LIMIT ?`,
          )
          .all(...args, fetchLimit)
      : db
          .prepare(
            `SELECT ${EVENT_COLUMNS} FROM events WHERE ${clause} ORDER BY ledger DESC, id DESC LIMIT ? OFFSET ?`,
          )
          .all(...args, fetchLimit, offset)
  ) as unknown as EventRow[];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor({ ledger: Number(last.ledger), id: Number(last.id) }) : null;
  return {
    data: pageRows.map(serializeEvent),
    pagination: { limit, offset, total, has_more: hasMore, next_cursor: nextCursor },
  };
}

// ── Routes ───────────────────────────────────────────────────────────────────

interface RouteContext {
  db: DatabaseSync;
  config: ApiConfig;
  params: Record<string, string>;
  query: URLSearchParams;
  /** Deprecation notes collected while handling the request (sent as headers). */
  deprecationNotes: string[];
}

interface Route {
  path: string;
  summary: string;
  parameters: Array<Record<string, unknown>>;
  /** Name of the OpenAPI schema describing the 200 body. */
  schema: string;
  handler: (ctx: RouteContext) => unknown;
}

const addressParam = (description: string): Record<string, unknown> => ({
  name: "address",
  in: "path",
  required: true,
  description,
  schema: { type: "string", pattern: ADDRESS_RE.source },
});

const pagingParams = (config: Pick<ApiConfig, "defaultLimit" | "maxLimit">): Array<Record<string, unknown>> => [
  {
    name: "limit",
    in: "query",
    description: "Page size.",
    schema: { type: "integer", minimum: 1, maximum: config.maxLimit, default: config.defaultLimit },
  },
  {
    name: "cursor",
    in: "query",
    description:
      "Opaque keyset cursor from a previous page's pagination.next_cursor. Preferred over offset; results stay stable while new events are inserted.",
    schema: { type: "string" },
  },
  {
    name: "offset",
    in: "query",
    deprecated: true,
    description:
      "Deprecated: rows to skip. Use `cursor` instead. Mutually exclusive with `cursor`.",
    schema: { type: "integer", minimum: 0, default: 0 },
  },
  {
    name: "include_total",
    in: "query",
    description: "When true, compute pagination.total (requires a COUNT). Defaults to false.",
    schema: { type: "boolean", default: false },
  },
  {
    name: "event_name",
    in: "query",
    description: "Only return events with this name (e.g. charged).",
    schema: { type: "string", pattern: EVENT_NAME_RE.source },
  },
];

function parseBoolParam(params: URLSearchParams, name: string): boolean {
  const all = params.getAll(name);
  if (all.length === 0) return false;
  if (all.length > 1) throw badRequest(`${name} must be provided at most once`);
  if (all[0] === "true" || all[0] === "1") return true;
  if (all[0] === "false" || all[0] === "0") return false;
  throw badRequest(`${name} must be true or false`);
}

function pagedEvents(ctx: RouteContext, where: string, addressArgs: 1 | 2): Page<Record<string, unknown>> {
  const { config, query } = ctx;
  rejectUnknownParams(query, ["limit", "cursor", "offset", "include_total", "count", "event_name"]);
  const limit = parseIntParam(query, "limit", { min: 1, max: config.maxLimit, fallback: config.defaultLimit });
  const rawCursor = query.get("cursor");
  const hasOffset = query.has("offset");
  if (rawCursor !== null && hasOffset) {
    throw badRequest("cursor and offset are mutually exclusive");
  }
  let cursor: { ledger: number; id: number } | undefined;
  if (rawCursor !== null) {
    const decoded = decodeCursor(rawCursor);
    if (!decoded) throw badRequest("cursor is invalid or malformed");
    cursor = decoded;
  }
  const offset = hasOffset
    ? parseIntParam(query, "offset", { min: 0, max: 100_000_000, fallback: 0 })
    : 0;
  if (hasOffset) {
    ctx.deprecationNotes.push("The `offset` parameter is deprecated; use `cursor` pagination instead.");
  }
  const includeTotal = parseBoolParam(query, "include_total") || parseBoolParam(query, "count");
  const eventName = query.get("event_name") ?? undefined;
  if (eventName !== undefined && !EVENT_NAME_RE.test(eventName)) {
    throw badRequest("event_name must be lowercase letters, digits or underscores");
  }
  const address = parseAddress(ctx.params.address);
  const args = addressArgs === 2 ? [address, address] : [address];
  return queryEvents(ctx.db, where, args, { eventName, limit, cursor, offset, includeTotal });
}

function freshness(db: DatabaseSync): Record<string, unknown> {
  const f = checkFreshness(db);
  return { last_ledger: f.lastLedger, is_fresh: f.isFresh, staleness_seconds: f.stalenessSeconds };
}

// ── Health / indexer lag ─────────────────────────────────────────────────────

/** Latest ledger as reported by the RPC. */
export interface LatestLedger {
  sequence: number;
  /** Close time of the latest ledger, in unix seconds. */
  closeTime: number;
}

/** Fetches the latest ledger from the network. Injectable for tests. */
export type LatestLedgerFetcher = () => Promise<LatestLedger>;

/** Default fetcher: calls the Stellar RPC `getLatestLedger` JSON-RPC method. */
export function createRpcLatestLedgerFetcher(rpcUrl: string, timeoutMs = 3000): LatestLedgerFetcher {
  return async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`RPC responded with HTTP ${res.status}`);
      const body = (await res.json()) as {
        result?: { sequence?: number; closeTime?: number };
        error?: { message?: string };
      };
      if (body.error) throw new Error(body.error.message ?? "RPC error");
      const sequence = Number(body.result?.sequence);
      if (!Number.isFinite(sequence)) throw new Error("RPC response missing latest ledger sequence");
      const closeTime = Number(body.result?.closeTime);
      return {
        sequence,
        closeTime: Number.isFinite(closeTime) && closeTime > 0 ? closeTime : Math.floor(Date.now() / 1000),
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Read the stored indexer cursor (last indexed ledger + its timestamp). */
function readCursor(db: DatabaseSync): { ledger: number | null; timestamp: number | null } {
  try {
    const row = db
      .prepare("SELECT ledger, timestamp FROM events ORDER BY ledger DESC, id DESC LIMIT 1")
      .get() as { ledger?: number; timestamp?: number } | undefined;
    if (!row || row.ledger === undefined) return { ledger: null, timestamp: null };
    return {
      ledger: Number(row.ledger),
      timestamp: row.timestamp === undefined ? null : Number(row.timestamp),
    };
  } catch {
    return { ledger: null, timestamp: null };
  }
}

export interface HealthReport {
  status: "ok" | "degraded";
  last_ledger: number | null;
  latest_ledger: number | null;
  lag_ledgers: number | null;
  lag_seconds: number | null;
  max_lag_ledgers: number;
  max_lag_seconds: number;
  rpc_error?: string;
}

export interface HealthDeps {
  fetchLatestLedger?: LatestLedgerFetcher;
  now?: () => number;
}

/**
 * Build the /health payload, including indexer lag against the network.
 * The RPC result is cached for `config.rpcCacheMs`; RPC failures degrade the
 * response instead of throwing.
 */
export function createHealthReporter(
  config: Pick<ApiConfig, "maxLagLedgers" | "maxLagSeconds" | "rpcCacheMs" | "rpcUrl">,
  deps: HealthDeps = {},
): (db: DatabaseSync) => Promise<HealthReport> {
  const fetchLatest = deps.fetchLatestLedger ?? createRpcLatestLedgerFetcher(config.rpcUrl);
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  let cached: { value: LatestLedger; expiresAt: number } | null = null;
  let inflight: Promise<LatestLedger> | null = null;

  async function getLatest(): Promise<LatestLedger> {
    const nowMs = Date.now();
    if (cached && cached.expiresAt > nowMs) return cached.value;
    if (!inflight) {
      inflight = fetchLatest()
        .then((value) => {
          cached = { value, expiresAt: Date.now() + config.rpcCacheMs };
          return value;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  return async (db: DatabaseSync): Promise<HealthReport> => {
    const cursor = readCursor(db);
    let latest: LatestLedger | null = null;
    let rpcError: string | undefined;
    try {
      latest = await getLatest();
    } catch (err) {
      rpcError = err instanceof Error ? err.message : String(err);
      logger.warn("Failed to fetch latest ledger for /health", { error: rpcError });
    }

    const lagLedgers =
      latest !== null && cursor.ledger !== null ? Math.max(0, latest.sequence - cursor.ledger) : null;
    const lagSeconds =
      latest !== null && cursor.timestamp !== null ? Math.max(0, now() - cursor.timestamp) : null;

    const degraded =
      rpcError !== undefined ||
      (lagLedgers !== null && lagLedgers > config.maxLagLedgers) ||
      (lagSeconds !== null && lagSeconds > config.maxLagSeconds);

    const report: HealthReport = {
      status: degraded ? "degraded" : "ok",
      last_ledger: cursor.ledger,
      latest_ledger: latest?.sequence ?? null,
      lag_ledgers: lagLedgers,
      lag_seconds: lagSeconds,
      max_lag_ledgers: config.maxLagLedgers,
      max_lag_seconds: config.maxLagSeconds,
    };
    if (rpcError !== undefined) report.rpc_error = rpcError;
    return report;
  };
}

export function buildRoutes(config: Pick<ApiConfig, "defaultLimit" | "maxLimit">): Route[] {
  return [
    {
      path: "/v1/users/{address}/events",
      summary: "Events for a subscriber/actor address, newest first.",
      parameters: [addressParam("Subscriber (user) address."), ...pagingParams(config)],
      schema: "EventPage",
      handler: (ctx) => pagedEvents(ctx, "address = ?", 1),
    },
    {
      path: "/v1/merchants/{address}/events",
      summary: "Events involving a merchant, newest first.",
      parameters: [addressParam("Merchant address."), ...pagingParams(config)],
      schema: "EventPage",
      // Same predicate as merchant-queries.fetchMerchantEvents.
      handler: (ctx) => pagedEvents(ctx, "(merchant = ? OR address = ?)", 2),
    },
    {
      path: "/v1/merchants/{address}/revenue",
      summary: "Net revenue (charges minus protocol fees) for a merchant.",
      parameters: [addressParam("Merchant address.")],
      schema: "Revenue",
      handler: (ctx) => {
        rejectUnknownParams(ctx.query, []);
        const merchant = parseAddress(ctx.params.address);
        const report = computeMerchantReport(ctx.db, merchant);
        const today = Math.floor(Date.now() / 1000);
        const daily = report.dailyRevenueLast30Days.map((amount, i) => ({
          date: new Date((today - (29 - i) * 86400) * 1000).toISOString().slice(0, 10),
          net_revenue: amount.toString(),
        }));
        return {
          merchant,
          total_net_revenue: report.totalRevenue.toString(),
          subscriber_count: report.subscriberCount,
          daily_revenue_last_30_days: daily,
          freshness: freshness(ctx.db),
        };
      },
    },
    {
      path: "/v1/merchants/{address}/churn",
      summary: "Subscriber churn and growth for a merchant over a window.",
      parameters: [
        addressParam("Merchant address."),
        {
          name: "days",
          in: "query",
          description: "Comparison window in days.",
          schema: { type: "integer", minimum: 1, maximum: 365, default: 30 },
        },
      ],
      schema: "Churn",
      handler: (ctx) => {
        rejectUnknownParams(ctx.query, ["days"]);
        const merchant = parseAddress(ctx.params.address);
        const days = parseIntParam(ctx.query, "days", { min: 1, max: 365, fallback: 30 });
        const m = computeMerchantMetrics(ctx.db, days).get(merchant);
        return {
          merchant,
          window_days: days,
          found: m !== undefined,
          subscriber_count: m?.subscriberCount ?? 0,
          churn_rate_percent: m?.churnRate ?? null,
          growth_rate_percent: m?.growthRate ?? null,
          revenue_in_window: (m?.revenueInWindow ?? 0n).toString(),
          is_new: m?.isNew ?? null,
          freshness: freshness(ctx.db),
        };
      },
    },
  ];
}

// ── OpenAPI ──────────────────────────────────────────────────────────────────

const errorRef = { $ref: "#/components/schemas/Error" };
const errorResponses = (codes: Array<[string, string]>): Record<string, unknown> =>
  Object.fromEntries(
    codes.map(([code, description]) => [
      code,
      { description, content: { "application/json": { schema: errorRef } } },
    ]),
  );

/** Headers every JSON response from this API carries. */
const responseHeaders = {
  "Content-Type": {
    description: "Always application/json; charset=utf-8.",
    schema: { type: "string", enum: ["application/json; charset=utf-8"] },
  },
  "Cache-Control": {
    description: "Responses are never cached.",
    schema: { type: "string", enum: ["no-store"] },
  },
  "X-Content-Type-Options": {
    description: "Prevents MIME sniffing.",
    schema: { type: "string", enum: ["nosniff"] },
  },
};

const jsonResponse = (description: string, schema: Record<string, unknown>): Record<string, unknown> => ({
  description,
  headers: responseHeaders,
  content: { "application/json": { schema } },
});

const rateLimitResponse = {
  description: "Rate limit exceeded.",
  headers: {
    "Retry-After": {
      description: "Seconds until the next request may be attempted.",
      schema: { type: "integer", minimum: 1 },
    },
  },
  content: { "application/json": { schema: errorRef } },
};

/** Build the OpenAPI 3.0 document from the route table (so it cannot drift). */
export function buildOpenApiSpec(
  config: Pick<ApiConfig, "defaultLimit" | "maxLimit"> = { defaultLimit: 50, maxLimit: 500 },
): Record<string, unknown> {
  const paths: Record<string, unknown> = {
    "/health": {
      get: {
        summary: "Liveness and database availability.",
        responses: {
          "200": jsonResponse("Database reachable.", { $ref: "#/components/schemas/Health" }),
          ...errorResponses([["503", "Database unavailable."]]),
        },
      },
    },
  };
  for (const r of buildRoutes(config)) {
    paths[r.path] = {
      get: {
        summary: r.summary,
        security: [{ ApiKeyAuth: [] }],
        parameters: r.parameters,
        responses: {
          "200": jsonResponse("OK", { $ref: `#/components/schemas/${r.schema}` }),
          ...errorResponses([
            ["400", "Invalid path or query parameter."],
            ["401", "Missing or invalid API key."],
            ["500", "Internal error."],
            ["503", "Database unavailable."],
          ]),
          "429": rateLimitResponse,
        },
      },
    };
  }
  const str = { type: "string" };
  const nstr = { type: "string", nullable: true };
  const int = { type: "integer" };
  const freshness = {
    type: "object",
    required: ["last_ledger", "is_fresh", "staleness_seconds"],
    properties: {
      last_ledger: { type: "integer", nullable: true },
      is_fresh: { type: "boolean" },
      staleness_seconds: { type: "number", nullable: true },
    },
  };
  return {
    openapi: "3.0.3",
    info: {
      title: "FlowPay Indexer API",
      version: "1.0.0",
      description:
        "Read-only HTTP API over the FlowPay event indexer database. All amounts are stroop strings. " +
        "List endpoints use keyset (cursor) pagination: pass pagination.next_cursor as `cursor` to fetch the next page. " +
        "`offset` is deprecated and mutually exclusive with `cursor`; `total` is only computed when include_total=true.",
    },
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "X-API-Key",
          description:
            "Optional API key. Required only when API_KEYS is configured on the server. A Bearer token in the Authorization header is also accepted.",
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: { code: str, message: str },
            },
          },
        },
        Health: {
          type: "object",
          required: ["status"],
          properties: { status: { type: "string", enum: ["ok"] } },
          properties: {
            status: { type: "string", enum: ["ok", "degraded"] },
            last_ledger: { type: "integer", nullable: true },
            latest_ledger: { type: "integer", nullable: true },
            lag_ledgers: { type: "integer", nullable: true },
            lag_seconds: { type: "number", nullable: true },
            max_lag_ledgers: int,
            max_lag_seconds: int,
            rpc_error: str,
          },
        },
        Event: {
          type: "object",
          required: [
            "id",
            "event_name",
            "address",
            "merchant",
            "amount",
            "fee_amount",
            "token",
            "result_code",
            "ledger",
            "timestamp",
            "tx_hash",
            "data",
          ],
          properties: {
            id: str, event_name: str, address: str, merchant: nstr, amount: nstr, fee_amount: nstr,
            token: nstr, result_code: nstr, ledger: int, timestamp: int, tx_hash: str,
            data: { description: "Decoded event value (JSON), or null.", nullable: true },
          },
        },
        EventPage: {
          type: "object",
          required: ["data", "pagination"],
          properties: {
            data: { type: "array", items: { $ref: "#/components/schemas/Event" } },
            pagination: {
              type: "object",
              required: ["limit", "offset", "total", "has_more"],
              properties: { limit: int, offset: int, total: int, has_more: { type: "boolean" } },
              description:
                "Keyset pagination metadata. Pass next_cursor as the `cursor` query parameter to fetch the next page.",
              properties: {
                limit: { type: "integer", description: "Page size used for this response." },
                offset: { type: "integer", description: "Offset used for this response (0 when cursor pagination is used)." },
                total: {
                  type: "integer",
                  nullable: true,
                  description: "Total matching rows, or null unless include_total=true was requested.",
                },
                has_more: { type: "boolean", description: "True when another page is available." },
                next_cursor: {
                  type: "string",
                  nullable: true,
                  description: "Opaque cursor for the next page, or null on the last page.",
                },
              },
            },
          },
        },
        Revenue: {
          type: "object",
          required: [
            "merchant",
            "total_net_revenue",
            "subscriber_count",
            "daily_revenue_last_30_days",
            "freshness",
          ],
          properties: {
            merchant: str,
            total_net_revenue: str,
            subscriber_count: int,
            daily_revenue_last_30_days: {
              type: "array",
              items: {
                type: "object",
                required: ["date", "net_revenue"],
                properties: { date: str, net_revenue: str },
              },
            },
            freshness,
          },
        },
        Churn: {
          type: "object",
          required: [
            "merchant",
            "window_days",
            "found",
            "subscriber_count",
            "churn_rate_percent",
            "growth_rate_percent",
            "revenue_in_window",
            "is_new",
            "freshness",
          ],
          properties: {
            merchant: str,
            window_days: int,
            found: { type: "boolean" },
            subscriber_count: int,
            churn_rate_percent: { type: "number", nullable: true },
            growth_rate_percent: { type: "number", nullable: true },
            revenue_in_window: str,
            is_new: { type: "boolean", nullable: true },
            freshness,
          },
        },
      },
    },
  };
}

// ── Server ───────────────────────────────────────────────────────────────────

function matchRoute(routes: Route[], pathname: string): { route: Route; params: Record<string, string> } | null {
  for (const route of routes) {
    const names: string[] = [];
    const re = new RegExp(
      "^" + route.path.replace(/\{(\w+)\}/g, (_m, n: string) => (names.push(n), "([^/]+)")) + "$",
    );
    const m = re.exec(pathname);
    if (m) return { route, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

function corsHeaders(config: ApiConfig, origin: string | undefined): Record<string, string> {
  if (config.corsOrigins.length === 0) return {};
  if (config.corsOrigins.includes("*")) return { "Access-Control-Allow-Origin": "*" };
  if (origin && config.corsOrigins.includes(origin)) {
    return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
  }
  return { Vary: "Origin" };
}

export interface IndexerApi {
  server: http.Server;
  /** Close the HTTP server and the database handle. */
  close(): Promise<void>;
}

export interface CreateApiServerOptions {
  /** Override the latest-ledger fetcher used by /health (tests). */
  fetchLatestLedger?: LatestLedgerFetcher;
  /** Override the clock used by /health (tests). */
  now?: () => number;
}

export function createApiServer(config: ApiConfig, options: CreateApiServerOptions = {}): IndexerApi {
  const routes = buildRoutes(config);
  const openapi = JSON.stringify(buildOpenApiSpec(config));
  const healthReporter = createHealthReporter(config, {
    fetchLatestLedger: options.fetchLatestLedger,
    now: options.now,
  });
  const limiter = createRateLimiter(config.rateLimitCapacity, config.rateLimitRefillPerSecond);
  let db: DatabaseSync | null = null;

  /** Lazily open (and re-open after failure) the read-only connection. */
  function getDb(): DatabaseSync {
    if (db) return db;
    if (!existsSync(config.dbFile)) {
      throw new ApiError(503, "database_unavailable", "Indexer database is not available");
    }
    try {
      db = openReadOnlyDb(config.dbFile);
    } catch (err) {
      logger.error("Failed to open indexer database", { error: String(err) });
      throw new ApiError(503, "database_unavailable", "Indexer database is not available");
    }
    return db;
  }

  function send(
    res: http.ServerResponse,
    status: number,
    body: unknown,
    headers: Record<string, string>,
    rawBody?: string,
  ): void {
    const payload = rawBody ?? JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    res.end(payload);
  }

  const server = http.createServer((req, res) => {
    const headers = corsHeaders(config, req.headers.origin);
    try {
      const method = req.method ?? "GET";
      if (method === "OPTIONS") {
        res.writeHead(204, {
          ...headers,
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        });
        res.end();
        return;
      }
      if (method !== "GET" && method !== "HEAD") {
        throw new ApiError(405, "method_not_allowed", "This API is read-only");
      }

      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/openapi.json") return send(res, 200, null, headers, openapi);
      if (url.pathname === "/health") {
        const conn = getDb();
        conn.prepare("SELECT 1").get();
        void healthReporter(conn)
          .then((report) => send(res, report.status === "ok" ? 200 : 503, report, headers))
          .catch((err: unknown) => {
            logger.error("Health check failed", { error: err instanceof Error ? err.message : String(err) });
            send(res, 503, { error: { code: "database_unavailable", message: "Indexer database is not available" } }, headers);
          });
        return;
      }

      const apiKey = extractApiKey(req);
      if (!isAuthorizedKey(apiKey, config.apiKeys)) {
        throw new ApiError(401, "unauthorized", "Missing or invalid API key");
      }

      const retryAfter = limiter.consume(clientIdentifier(req, apiKey));
      if (retryAfter > 0) {
        return send(
          res,
          429,
          { error: { code: "rate_limited", message: "Rate limit exceeded" } },
          { ...headers, "Retry-After": String(retryAfter) },
        );
      }

      let matched: ReturnType<typeof matchRoute>;
      try {
        matched = matchRoute(routes, url.pathname);
      } catch {
        throw badRequest("Malformed URL encoding in path");
      }
      if (!matched) throw new ApiError(404, "not_found", "No such endpoint");

      const deprecationNotes: string[] = [];
      const result = matched.route.handler({
        db: getDb(),
        config,
        params: matched.params,
        query: url.searchParams,
        deprecationNotes,
      });
      const responseHeaders = { ...headers };
      if (deprecationNotes.length > 0) {
        responseHeaders["Deprecation"] = "true";
        responseHeaders["Warning"] = deprecationNotes.map((n) => `299 - "${n}"`).join(", ");
      }
      send(res, 200, result, responseHeaders);
    } catch (err) {
      if (err instanceof ApiError) {
        return send(res, err.status, { error: { code: err.code, message: err.message } }, headers);
      }
      // Database or programming error: log details, return a generic body.
      logger.error("Unhandled API error", { error: err instanceof Error ? err.message : String(err), url: req.url });
      send(res, 500, { error: { code: "internal_error", message: "Internal server error" } }, headers);
    }
  });

  return {
    server,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => {
          db?.close();
          db = null;
          resolveClose();
        });
        server.closeAllConnections?.();
      }),
  };
}

// ── CLI ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const config = loadApiConfig();
  if (process.argv.includes("--openapi")) {
    process.stdout.write(JSON.stringify(buildOpenApiSpec(config), null, 2) + "\n");
    return;
  }
  const api = createApiServer(config);
  await new Promise<void>((ok, fail) => {
    api.server.once("error", fail);
    api.server.listen(config.port, config.host, ok);
  });
  logger.info("Indexer API listening", {
    host: config.host,
    port: config.port,
    db: config.dbFile,
    cors_origins: config.corsOrigins,
    max_limit: config.maxLimit,
    max_lag_ledgers: config.maxLagLedgers,
    max_lag_seconds: config.maxLagSeconds,
    auth_enabled: config.apiKeys.length > 0,
    rate_limit_capacity: config.rateLimitCapacity,
    rate_limit_refill_per_second: config.rateLimitRefillPerSecond,
  });
  const stop = (): void => {
    void api.close().then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}