#!/usr/bin/env tsx
/**
 * indexer.ts — Persistent event indexer for FlowPay
 *
 * Polls the Soroban RPC for contract events every POLL_INTERVAL_MS (default 10s)
 * and upserts them into a local SQLite database. On restart the indexer resumes
 * from the last indexed ledger stored in the `meta` table — no events are
 * re-fetched or duplicated.
 *
 * Database file: DATA_DIR/events.db  (default: data/events.db)
 *
 * Schema
 * ──────
 *   events     — one row per event occurrence (upsert on tx_hash + op/event index)
 *   meta       — key/value store for indexer state (last_processed_ledger, schema_version)
 *   Defined solely by the numbered migrations in db/migrations/ (see db/migrate.ts).
 *
 * Cursor semantics
 * ────────────────
 * The indexer keeps a single cursor in `meta` under the key
 * `last_processed_ledger`: the highest ledger that has been *fully* processed
 * (all of its events fetched and committed). It is written in the same
 * transaction as the event batch upsert, so the cursor and the events it
 * describes always commit atomically — after a crash the cursor never points
 * past events that were not persisted, and events are never persisted without
 * the cursor advancing. The next poll resumes from `last_processed_ledger + 1`.
 * (Legacy databases may still carry a `last_ledger` key; migration 007 folds it
 * into `last_processed_ledger` and removes it.)
=======
 *
 * Event Topics (mapped from contract/src/events.rs)
 * ───────────────────────────────────────────────
 *   - batch_charge_skips: Aggregated outcomes of a single batch_charge call.
 *     When allowance_insufficient > 0, it indicates subscriptions that failed
 *     to charge due to insufficient subscriber allowance. This is the primary
 *     signal for charge failures that should trigger alerts (see
 *     scripts/alert-failed-charges.ts).
 *   - charged: Successful charge (topic[0]='charged', topic[1]=user_address).
 *     Carries merchant, gross, fee, net, charged_at, ledger_sequence, and
 *     paid_to (Option<Address> fee destination), preserved in raw_data.
 *   - subscribed, cancelled, paused, resumed: Subscription lifecycle events
 *   - trial_extended, grace_period_*: Policy management events
 *   - Current contract events append `v2` after their legacy topics. Events
 *     without a marker are v1; the parsed version is stored in schema_version.
 *
 * Usage:
 *   CONTRACT_ID=<id> tsx indexer.ts
 *
 * Environment variables:
 *   CONTRACT_ID        Required. Deployed FlowPay contract ID.
 *   RPC_URL            Optional. Soroban RPC endpoint (default: testnet).
 *   NETWORK_PASSPHRASE Optional. Network passphrase (default: testnet).
 *   DATA_DIR           Optional. Directory for the SQLite DB file (default: data).
 *   DB_FILE            Optional. Full path override for the SQLite DB file.
 *   DATABASE_URL       Optional. postgres:// URL — index into PostgreSQL instead
 *                      of SQLite (same schema/migrations; see db/store.ts).
 *   POLL_INTERVAL_MS   Optional. Polling interval in ms (default: 10000).
 *   START_LEDGER       Optional. Ledger to start from on first run (default: latest).
 *   LOG_LEVEL          Optional. "debug" | "info" | "error" (default: info).
 *   EVENT_DEDUP_CACHE_SIZE  Optional. Max EventDedupCache entries (default: 1000).
 *   EVENT_DEDUP_TTL_MS      Optional. EventDedupCache entry TTL in ms (default: 0 = no TTL).
 *   INDEXER_METRICS_ENABLED Optional. "true" to serve Prometheus metrics (incl. ledger-gap metrics).
 *
 * Ledger gaps
 * ───────────
 * Before each poll the indexer compares its cursor with the RPC's oldest
 * available ledger (getHealth). If the RPC has pruned ledgers the indexer never
 * read, the range is stored in `ledger_gaps`, logged, exported as metrics, and
 * indexing resumes from the oldest available ledger. See horizon-backfill.ts.
 *
 * Deduplication
 * ─────────────
 * Events are deduplicated with a two-layer strategy (see event-dedup.ts):
 *   1. In-memory EventDedupCache — skips redundant DB writes for events seen
 *      earlier in the same process's uptime (cheap, but lost on restart).
 *   2. SQLite `ON CONFLICT(id)` upsert, keyed on the event's native position
 *      (tx_hash + operation index + event index, see stableEventKey) — the
 *      durable guarantee. Restart safety comes from this layer plus the
 *      `last_processed_ledger` cursor in the `meta` table, not from the
 *      in-memory cache.
 * Dedup stats (hits/misses/evictions) are logged periodically and, when
 * metrics-server.ts is wired in by the caller, exported as Prometheus counters.
 *
 * Exit codes:
 *   0 — graceful shutdown (SIGINT / SIGTERM)
 *   1 — fatal error (bad config, DB failure)
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { rpc } from "@stellar/stellar-sdk";
import { logger as rootLogger } from "./logger.js";
import { fileURLToPath } from "node:url";
import { MultiEndpointServer } from "./rpc-client.js";
import { EventDedupCache, type DedupStats } from "./event-dedup.js";
import {
  recordIndexerDedupStats,
  setIndexerLedgerPosition,
  startMetricsServer,
} from "./metrics-server.js";
import { checkForGap, refreshOpenGapMetric } from "./ledger-gaps.js";
import { runMigrations, readSchemaVersion } from "./db/migrate.js";
import { SCHEMA_VERSION } from "./db/migrations/index.js";
import { SqliteStore, openIndexerStore, isPostgresUrl, redactDatabaseUrl, type IndexerStore } from "./db/store.js";
import { decodeEvent } from "./generated/events.js";

// ── Configuration ─────────────────────────────────────────────────────────────

const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS ?? "10000", 10);

const DATA_DIR = process.env.DATA_DIR ?? "data";
const DB_FILE = process.env.DB_FILE ?? resolve(DATA_DIR, "events.db");

/** Max events requested per getEvents page. */
const EVENTS_PAGE_LIMIT = 200;

/**
 * Number of unique events processed between periodic dedup-stats log lines
 * and metrics-server snapshots.
 */
const DEDUP_STATS_LOG_INTERVAL = 100;

// CONTRACT_ID is read here but only validated inside main() — this lets the
// module be imported (e.g. by tests) without requiring the env var or
// exiting the process.
const CONTRACT_ID = process.env.CONTRACT_ID ?? "";

// ── Logger ────────────────────────────────────────────────────────────────────

/**
 * Child logger with required context fields bound. Respects LOG_LEVEL env var
 * (debug|info|warn|error) via the shared logger implementation.
 */
const logger = rootLogger.child({
  script: "indexer",
  contract: CONTRACT_ID,
  rpc: RPC_URL,
});

// ── Types ─────────────────────────────────────────────────────────────────────

/** A fully parsed event ready for database insertion. */
export interface IndexedEvent {
  /** Stable dedup key: "<tx_hash>:<op_index>:<event_index>" (see stableEventKey). */
  id: string;
  event_name: string;
  /** Contract event wire schema version; legacy events without a marker are v1. */
  schema_version: 1 | 2;
  /** Primary address from topic[1] (subscriber or actor). */
  address: string;
  /** Numeric amount in stroops, if present in the event value. */
  amount: string | null;
  ledger: number;
  /** Unix seconds from ledgerClosedAt. */
  timestamp: number;
  tx_hash: string;
  /** Full JSON-serialised raw event value for ad-hoc queries. */
  raw_data: string;
  merchant: string | null;
  fee_amount: string | null;
  token: string | null;
  result_code: string | null;
}

// ── Database Setup ────────────────────────────────────────────────────────────

export function openDatabase(filePath: string): DatabaseSync {
  // Ensure the parent directory exists.
  mkdirSync(dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);

  // WAL mode: safe for concurrent readers while the indexer writes.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");

  return db;
}

/**
 * Bring the database up to the latest schema. The schema itself is defined
 * only by the numbered migrations in `db/migrations/`; see db/migrate.ts.
 */
export function initSchema(db: DatabaseSync): void {
  const before = readSchemaVersion(db);
  const applied = runMigrations(db);
  if (applied.length > 0) {
    logger.info(before === 0 ? "Database schema initialised" : "Database schema migrated", {
      schema_version: SCHEMA_VERSION,
      from_version: before,
    });
  }
}

// ── Meta Key/Value Helpers ────────────────────────────────────────────────────

/**
 * The single indexer cursor key in `meta`: the last ledger that was fully
 * processed (all events fetched and committed). Written atomically with the
 * event batch it describes — see `upsertEvents` / `commitBatch`.
 */
export const CURSOR_META_KEY = "last_processed_ledger";

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

// ── Event Parsing ─────────────────────────────────────────────────────────────

/**
 * Extract a string field from a raw event value object, trying common field
 * names used by the FlowPay contract events.
 */
function extractField(value: unknown, fields: string[]): string | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  for (const field of fields) {
    const candidate =
      v[field] ?? (v["_value"] as Record<string, unknown> | undefined)?.[field];
    if (candidate !== undefined && candidate !== null) {
      return String(candidate);
    }
  }
  return null;
}

/**
 * Extract a numeric string from a raw event value object, trying common field
 * names used by the FlowPay contract events.
 */
function extractAmount(value: unknown): string | null {
  return extractField(value, ["amount", "gross", "net", "fee"]);
}

/**
 * Parse the ledger close timestamp from a raw RPC event.
 * The SDK field is `ledgerClosedAt` (ISO string) as of @stellar/stellar-sdk ^12.
 */
function parseTimestamp(event: Record<string, unknown>): number {
  const raw = event["ledgerClosedAt"];
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    if (!isNaN(ms)) return Math.floor(ms / 1000);
  }
  // Fallback for older SDK shapes
  const legacy = event["ledgerCloseTime"];
  if (typeof legacy === "number") return legacy;
  if (typeof legacy === "string") return parseInt(legacy, 10) || 0;
  return 0;
}

/**
 * Build a dedup key from the event's native, chain-assigned position:
 * `<tx_hash>:<op_index>:<event_index>`.
 *
 * Soroban RPC event ids are `<TOID>-<event index>`, where the TOID packs
 * (ledger << 32 | tx order << 12 | op index). The key therefore only depends on
 * where the event sits on chain — never on cursor, page or poll ordering — so
 * re-ingesting the same ledger range (e.g. after a restart) always maps to the
 * same rows, and two same-named events in one tx never collapse into one row.
 *
 * Returns null when the event lacks a tx hash or a well-formed id.
 */
export function stableEventKey(raw: Record<string, unknown>): string | null {
  const txHash = raw["txHash"];
  const id = raw["id"];
  if (typeof txHash !== "string" || !txHash || typeof id !== "string") return null;
  const match = /^(\d+)-(\d+)$/.exec(id);
  if (!match) return null;
  const opIndex = BigInt(match[1]) & 0xfffn;
  const eventIndex = BigInt(match[2]);
  return `${txHash}:${opIndex}:${eventIndex}`;
}

/**
 * Convert a raw RPC event object into an IndexedEvent using the generated
 * typed event decoders (see scripts/generated/events.ts).
 *
 * Returns null if the event cannot be meaningfully parsed (malformed topic or
 * missing stable id). Unknown event names are NOT dropped here: they are
 * decoded to the `unknown` variant and logged by the caller (parseAndDedup).
 */
export function parseEvent(raw: Record<string, unknown>): IndexedEvent | null {
  const topic = raw["topic"] as unknown[] | undefined;
  if (!Array.isArray(topic) || topic.length < 1) return null;

  const hasV2Marker = topic[topic.length - 1]?.toString() === "v2";
  const schema_version: 1 | 2 = hasV2Marker ? 2 : 1;
  // V2 appends its marker after all legacy topics, so actor/topic positions
  // remain stable. Strip the marker before interpreting the event's topics.
  const eventTopics = schema_version === 2 ? topic.slice(0, -1) : topic;
  const event_name = eventTopics[0]?.toString() ?? "";
  if (!event_name) return null;

  const id = stableEventKey(raw);
  if (!id) return null;

  const ledger = typeof raw["ledger"] === "number" ? raw["ledger"] : 0;
  const tx_hash = raw["txHash"] as string;
  const timestamp = parseTimestamp(raw);

  const decoded = decodeEvent(eventTopics, raw["value"]);

  let address = eventTopics[1]?.toString() ?? "";
  let amount: string | null = null;
  let merchant: string | null = null;
  let fee_amount: string | null = null;
  let token: string | null = null;
  let result_code: string | null = null;

  if (decoded.kind !== "unknown") {
    const data = decoded.data as Record<string, unknown>;
    const pick = (fields: string[]): string | null => {
      for (const field of fields) {
        const candidate = data[field];
        if (candidate !== undefined && candidate !== null) return String(candidate);
      }
      return null;
    };
    address = pick(["address", "user", "subscriber", "actor"]) ?? address;
    amount = pick(["amount", "gross", "net", "fee"]);
    merchant = pick(["merchant", "merchant_id"]);
    fee_amount = pick(["fee_amount", "fee"]);
    token = pick(["token", "asset"]);
    result_code = pick(["result_code", "error", "error_code", "status"]);
  } else {
    // Unknown event: fall back to best-effort field extraction so the row is
    // still persisted and observable rather than silently dropped.
    amount = extractAmount(raw["value"]);
    merchant = extractField(raw["value"], ["merchant", "merchant_id"]);
    fee_amount = extractField(raw["value"], ["fee_amount", "fee"]);
    token = extractField(raw["value"], ["token", "asset"]);
    result_code = extractField(raw["value"], ["result_code", "error", "error_code", "status"]);
  }

  let raw_data: string;
  try {
    raw_data = JSON.stringify(raw["value"] ?? null);
  } catch {
    raw_data = "null";
  }

  return {
    id,
    event_name,
    schema_version,
    address,
    amount,
    ledger,
    timestamp,
    tx_hash,
    raw_data,
    merchant,
    fee_amount,
    token,
    result_code,
  };
}

// ── Database Writes ───────────────────────────────────────────────────────────

const INSERT_SQL = `
  INSERT INTO events(id, event_name, schema_version, address, amount, ledger, timestamp, tx_hash, raw_data, merchant, fee_amount, token, result_code)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    address   = excluded.address,
    schema_version = excluded.schema_version,
    amount    = excluded.amount,
    ledger    = excluded.ledger,
    timestamp = excluded.timestamp,
    tx_hash   = excluded.tx_hash,
    raw_data  = excluded.raw_data,
    merchant  = excluded.merchant,
    fee_amount = excluded.fee_amount,
    token     = excluded.token,
    result_code = excluded.result_code
`;

/**
 * Upsert a batch of events inside a single transaction for throughput.
 * Returns the number of rows actually written (new inserts + updates).
 *
 * When `cursorLedger` is provided, the indexer cursor
 * (`meta.last_processed_ledger`) is written inside the *same* transaction, so
 * the events and the cursor commit atomically: on any failure neither is
 * persisted. This is the only place the cursor is advanced.
 */
export function upsertEvents(
  db: DatabaseSync,
  events: IndexedEvent[],
  cursorLedger?: number,
): number {
  if (events.length === 0 && cursorLedger === undefined) return 0;
  const stmt = db.prepare(INSERT_SQL);
  db.exec("BEGIN");
  try {
    for (const e of events) {
      stmt.run(
        e.id,
        e.event_name,
        e.schema_version,
        e.address,
        e.amount,
        e.ledger,
        e.timestamp,
        e.tx_hash,
        e.raw_data,
        e.merchant,
        e.fee_amount,
        e.token,
        e.result_code,
      );
    }
    if (cursorLedger !== undefined) {
      setMeta(db, CURSOR_META_KEY, String(cursorLedger));
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return events.length;
}

// ── Deduplication ────────────────────────────────────────────────────────────

/** Result of running a batch of raw events through the layered dedup pipeline. */
export interface DedupIndexResult {
  /** Rows actually written to the DB (new inserts + updates to changed rows). */
  written: number;
  /** Events skipped because the in-memory EventDedupCache had already seen them. */
  duplicatesSkipped: number;
  /** Events that failed to parse (malformed topic or id) and were dropped. */
  unparsed: number;
}

/**
 * Parse raw RPC events, filter out duplicates via the in-memory
 * EventDedupCache, and upsert the remaining unique events into the DB.
 *
 * This is the layered dedup strategy from issue #078:
 *   - Layer 1 (in-memory): `dedup.checkAndRecord` skips a DB write entirely
 *     for events already seen earlier in this process's uptime.
 *   - Layer 2 (DB): `upsertEvents`'s `ON CONFLICT(id)` still guards against
 *     duplicates that layer 1 misses — e.g. right after a restart, when the
 *     in-memory cache is empty but the DB already has the row.
 *
 * Kept separate from `pollOnce` so it can be exercised directly in tests
 * without going through the RPC client.
 */
export function indexEvents(
  db: DatabaseSync,
  dedup: EventDedupCache,
  rawEvents: Record<string, unknown>[],
  cursorLedger?: number,
): DedupIndexResult {
  const { parsed, duplicatesSkipped, unparsed } = parseAndDedup(dedup, rawEvents);
  const written = upsertEvents(db, parsed, cursorLedger);
  return { written, duplicatesSkipped, unparsed };
}

/**
 * Backend-agnostic variant of indexEvents for any IndexerStore (#1484).
 * When `cursorLedger` is provided the store commits the events and the
 * `last_processed_ledger` cursor in a single transaction.
 */
export async function indexEventsInto(
  store: IndexerStore,
  dedup: EventDedupCache,
  rawEvents: Record<string, unknown>[],
  cursorLedger?: number,
): Promise<DedupIndexResult> {
  const { parsed, duplicatesSkipped, unparsed } = parseAndDedup(dedup, rawEvents);
  const written = await store.upsertEvents(parsed, cursorLedger);
  return { written, duplicatesSkipped, unparsed };
}

function parseAndDedup(
  dedup: EventDedupCache,
  rawEvents: Record<string, unknown>[],
): { parsed: IndexedEvent[]; duplicatesSkipped: number; unparsed: number } {
  const parsed: IndexedEvent[] = [];
  let duplicatesSkipped = 0;
  let unparsed = 0;

  for (const raw of rawEvents) {
    const event = parseEvent(raw);
    if (!event) {
      unparsed++;
      continue;
    }

    // Log unknown events (decoder returned the `unknown` variant) so new or
    // renamed contract events are observable instead of silently dropped.
    const topic = raw["topic"] as unknown[] | undefined;
    if (Array.isArray(topic) && topic.length > 0) {
      const hasV2Marker = topic[topic.length - 1]?.toString() === "v2";
      const eventTopics = hasV2Marker ? topic.slice(0, -1) : topic;
      const decoded = decodeEvent(eventTopics, raw["value"]);
      if (decoded.kind === "unknown") {
        unparsed++;
        logger.warn("Unknown contract event", {
          event_name: event.event_name,
          topics: topic,
          value: raw["value"],
          tx_hash: raw["txHash"],
          ledger: raw["ledger"],
          event_id: raw["id"],
        });
      }
    }

    // checkAndRecord returns true when this event (keyed by its stable id)
    // is already in the cache — skip the redundant DB write.
    if (dedup.checkAndRecord(event.id, event.event_name, event.ledger)) {
      duplicatesSkipped++;
      continue;
    }

    parsed.push(event);
  }

  return { parsed, duplicatesSkipped, unparsed };
}

// ── Polling Loop ──────────────────────────────────────────────────────────────

const server = new MultiEndpointServer();

/** Unique events processed since the last dedup-stats log/metrics snapshot. */
let eventsSinceLastStatsLog = 0;

/**
 * Log a periodic dedup-stats line and push a snapshot to metrics-server,
 * throttled to roughly every `DEDUP_STATS_LOG_INTERVAL` unique events.
 */
function maybeReportDedupStats(dedup: EventDedupCache, forceLog = false): void {
  const stats: DedupStats = dedup.stats;

  // metrics-server counters are cheap in-memory updates — safe to call
  // every poll regardless of the log throttle below.
  recordIndexerDedupStats(stats);

  if (!forceLog && eventsSinceLastStatsLog < DEDUP_STATS_LOG_INTERVAL) return;
  eventsSinceLastStatsLog = 0;

  logger.info("Dedup stats", {
    duplicates_skipped: stats.deduplicatedTotal,
    unique_processed: stats.totalProcessed,
    cache_size: stats.size,
    cache_max_size: stats.maxSize,
    evictions: stats.evictions,
  });
}

/** The subset of the RPC client pollOnce needs (injectable for tests). */
export interface EventSource {
  getEvents(request: rpc.Server.GetEventsRequest): Promise<rpc.Api.GetEventsResponse>;
}

/**
 * Fetch every event from `fromLedger` up to the RPC's latest ledger (following
 * the paging cursor across full pages), deduplicate and upsert them into the
 * DB, and return the ledger to resume from next time.
 *
 * The result depends only on `fromLedger` and what the RPC returns: on success
 * it is `latestLedger + 1`; on any RPC failure, or when there is no new ledger
 * yet, it is `fromLedger` unchanged, so the cursor never skips ahead or moves
 * back. Re-polling the same range is safe because rows are keyed by
 * stableEventKey.
 *
 * Cursor commit: the single cursor (`meta.last_processed_ledger`, the last
 * fully processed ledger) is written in the same transaction as the final
 * event batch of this poll, so events and cursor commit atomically. If the
 * batch write fails, neither is persisted and the cursor stays at
 * `fromLedger - 1` (i.e. the poll is retried from `fromLedger`).
 */
export async function pollOnce(
  db: DatabaseSync | IndexerStore,
  fromLedger: number,
  dedup: EventDedupCache,
  source: EventSource = server,
): Promise<number> {
  const store: IndexerStore = "kind" in db ? db : new SqliteStore(db);
  logger.debug("Polling for events", { from_ledger: fromLedger });

  const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [CONTRACT_ID] }];
  let latestLedger = 0;
  let cursor: string | undefined;
  let pendingEvents: Record<string, unknown>[] = [];

  try {
    for (;;) {
      const response = await source.getEvents(
        cursor === undefined
          ? { startLedger: fromLedger, filters, limit: EVENTS_PAGE_LIMIT }
          : { cursor, filters, limit: EVENTS_PAGE_LIMIT },
      );
      latestLedger = Math.max(latestLedger, response.latestLedger);

      const rawEvents = response.events as unknown as Record<string, unknown>[];
      pendingEvents = pendingEvents.concat(rawEvents);

      if (rawEvents.length < EVENTS_PAGE_LIMIT) break;
      const next = rawEvents[rawEvents.length - 1]["pagingToken"];
      if (typeof next !== "string" || !next || next === cursor) break;
      cursor = next;
    }
  } catch (err) {
    logger.error("RPC getEvents failed", {
      from_ledger: fromLedger,
      error: err instanceof Error ? err.message : String(err),
    });
    // Return the same ledger so we retry next tick rather than skipping ahead.
    return fromLedger;
  }

  // Only advance past ledgers the RPC has confirmed it covered.
  const nextLedger = latestLedger >= fromLedger ? latestLedger + 1 : fromLedger;
  // The cursor records the last *fully processed* ledger, i.e. nextLedger - 1.
  const cursorLedger = nextLedger > fromLedger ? nextLedger - 1 : undefined;

  try {
    const { written, duplicatesSkipped, unparsed } = await indexEventsInto(
      store,
      dedup,
      pendingEvents,
      cursorLedger,
    );

    if (written > 0 || duplicatesSkipped > 0) {
      logger.info("Events upserted", {
        ledger: fromLedger,
        count: written,
        duplicates_skipped: duplicatesSkipped,
        unparsed,
      });
    }
    eventsSinceLastStatsLog += written + duplicatesSkipped;
  } catch (err) {
    logger.error("Failed to commit event batch", {
      from_ledger: fromLedger,
      error: err instanceof Error ? err.message : String(err),
    });
    // The transaction rolled back: neither events nor cursor were persisted.
    return fromLedger;
  }

  maybeReportDedupStats(dedup);

  return nextLedger;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function resolveStartLedger(): Promise<number> {
  // If the env var is set, use it directly (useful for backfill).
  if (process.env.START_LEDGER) {
    const n = parseInt(process.env.START_LEDGER, 10);
    if (n > 0) return n;
  }
  // Default: start from the current tip so we don't replay the entire chain.
  const latest = await server.getLatestLedger();
  return latest.sequence;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  logger.info("FlowPay Event Indexer starting", {
    backend: isPostgresUrl(databaseUrl) ? "postgres" : "sqlite",
    db: isPostgresUrl(databaseUrl) ? redactDatabaseUrl(databaseUrl) : DB_FILE,
    poll_interval_ms: POLL_INTERVAL_MS,
  });
  if (!CONTRACT_ID) {
    logger.error("CONTRACT_ID environment variable is required", {
      usage: "CONTRACT_ID=<id> tsx indexer.ts",
    });
    process.exit(1);
  }

  // DATABASE_URL=postgres://… selects PostgreSQL; otherwise the SQLite file.
  const db = await openIndexerStore(DB_FILE, databaseUrl);
  await db.init();

  if (process.env.INDEXER_METRICS_ENABLED === "true") startMetricsServer();
  // ledger_gaps lives in the SQLite database only (horizon-backfill.ts reads it).
  const gapDb = db instanceof SqliteStore ? db.db : null;
  if (gapDb) refreshOpenGapMetric(gapDb);

  const dedup = new EventDedupCache();
  logger.info("Dedup cache ready", {
    max_size: dedup.stats.maxSize,
    ttl_ms: process.env.EVENT_DEDUP_TTL_MS ?? 0,
  });

  // Determine the ledger to resume from. The single cursor
  // (`last_processed_ledger`) is the last fully processed ledger, so the next
  // ledger to fetch is cursor + 1.
  const savedCursor = await db.getMeta(CURSOR_META_KEY);
  let currentLedger: number;
  if (savedCursor !== null) {
    currentLedger = parseInt(savedCursor, 10) + 1;
    logger.info("Resuming from stored cursor", {
      last_processed_ledger: parseInt(savedCursor, 10),
      from_ledger: currentLedger,
    });
  } else {
    currentLedger = await resolveStartLedger();
    logger.info("First run — starting from ledger", { start_ledger: currentLedger });
  }

  // Graceful shutdown on SIGINT (Ctrl-C) and SIGTERM.
  let shutdown = false;
  const handleSignal = (): void => {
    logger.info("Shutdown signal received. Finishing current poll then exiting.");
    shutdown = true;
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  logger.info("Indexer running. Press Ctrl-C to stop.");

  while (!shutdown) {
    // If we were down longer than RPC retention, record the gap and resume
    // from the oldest ledger RPC still serves instead of failing forever.
    const resumeFrom = await checkForGap(gapDb, currentLedger, server);
    if (resumeFrom !== currentLedger) {
      currentLedger = resumeFrom;
      // The cursor is only advanced together with an event batch; record the
      // skip here so a restart does not re-scan the pruned range.
      await db.setMeta(CURSOR_META_KEY, String(currentLedger - 1));
    }

    // pollOnce commits the event batch and the cursor atomically.
    const nextLedger = await pollOnce(db, currentLedger, dedup);

    if (nextLedger !== currentLedger) {
      currentLedger = nextLedger;
      setIndexerLedgerPosition({ lastProcessed: currentLedger - 1 });
    }

    if (!shutdown) {
      await new Promise<void>((resolve) =>
        setTimeout(resolve, POLL_INTERVAL_MS),
      );
    }
  }

  // Final stats line so the last stretch of activity (< DEDUP_STATS_LOG_INTERVAL
  // events) still gets reported before the process exits.
  maybeReportDedupStats(dedup, /* forceLog */ true);

  await db.close();
  logger.info("Indexer stopped", { last_processed_ledger: currentLedger - 1 });
  process.exit(0);
}

// ESM entrypoint guard: only auto-run main() when this file is executed
// directly (`tsx indexer.ts`), not when it's imported — e.g. by tests, which
// import parseEvent/upsertEvents/indexEvents/etc. without wanting a live
// RPC-polling process or a CONTRACT_ID requirement.
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err: unknown) => {
    logger.error("Fatal error", {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
