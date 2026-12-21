/**
 * db/store.ts — Storage backends for the event indexer (#1484).
 *
 * The indexer talks to an `IndexerStore`. Two implementations share the same
 * schema (events + meta), the same `schema_version` migrations and the same
 * upsert semantics (`ON CONFLICT(id) DO UPDATE`):
 *
 *   - SqliteStore   — the embedded node:sqlite file (default, unchanged).
 *   - PostgresStore — selected when DATABASE_URL is a postgres:// URL.
 *
 * `openIndexerStore()` picks the backend from the environment.
 */
import type { DatabaseSync } from "node:sqlite";
import type { Pool, PoolClient } from "pg";
import {
  initSchema,
  getMeta,
  setMeta,
  upsertEvents,
  openDatabase,
  rebuildMaterialisedState as rebuildSqliteMaterialisedState,
  type IndexedEvent,
} from "../indexer.js";
import { SCHEMA_VERSION } from "./migrations/index.js";

export interface IndexerStore {
  readonly kind: "sqlite" | "postgres";
  /** Create tables / apply pending migrations. Idempotent. */
  init(): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  /** Upsert in one transaction; returns rows written. */
  upsertEvents(events: IndexedEvent[]): Promise<number>;
  /** Truncate and replay the materialised `subscriptions`/`merchants` tables from `events`. */
  rebuildMaterialisedState(): Promise<void>;
  close(): Promise<void>;
}

// ── Keyset (cursor) pagination ────────────────────────────────────────────────

/**
 * Stable ordering key for events: (ledger, index). `index` is the position of
 * the event within its ledger (0-based). Ordering is descending on both, so
 * newer events come first and the key is unique per event.
 */
export interface EventKey {
  ledger: number;
  index: number;
}

/** Optional direction tag carried in the cursor. */
export type CursorDirection = "desc" | "asc";

export interface DecodedCursor extends EventKey {
  direction: CursorDirection;
}

/**
 * Encode an event key as an opaque base64url cursor. The payload is
 * `<ledger>:<index>:<direction>`; the direction tag defaults to "desc".
 */
export function encodeCursor(key: EventKey, direction: CursorDirection = "desc"): string {
  if (!Number.isFinite(key.ledger) || !Number.isInteger(key.ledger) || key.ledger < 0) {
    throw new Error(`Invalid cursor ledger: ${key.ledger}`);
  }
  if (!Number.isFinite(key.index) || !Number.isInteger(key.index) || key.index < 0) {
    throw new Error(`Invalid cursor index: ${key.index}`);
  }
  if (direction !== "desc" && direction !== "asc") {
    throw new Error(`Invalid cursor direction: ${direction}`);
  }
  return Buffer.from(`${key.ledger}:${key.index}:${direction}`, "utf8").toString("base64url");
}

/**
 * Decode and validate a cursor produced by {@link encodeCursor}. Throws on
 * malformed input (bad base64, wrong shape, non-integer or negative parts).
 */
export function decodeCursor(cursor: string): DecodedCursor {
  if (typeof cursor !== "string" || cursor.length === 0) {
    throw new Error("Invalid cursor: empty");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new Error("Invalid cursor: not base64url");
  }
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const parts = raw.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid cursor: expected ledger:index:direction");
  }
  const [ledgerStr, indexStr, direction] = parts;
  if (!/^\d+$/.test(ledgerStr) || !/^\d+$/.test(indexStr)) {
    throw new Error("Invalid cursor: ledger and index must be non-negative integers");
  }
  const ledger = Number(ledgerStr);
  const index = Number(indexStr);
  if (!Number.isSafeInteger(ledger) || !Number.isSafeInteger(index)) {
    throw new Error("Invalid cursor: ledger or index out of range");
  }
  if (direction !== "desc" && direction !== "asc") {
    throw new Error(`Invalid cursor direction: ${direction}`);
  }
  return { ledger, index, direction };
}

/** Row shape returned by the keyset helpers (mirrors the events table). */
export interface EventRow {
  id: string;
  event_name: string;
  schema_version: number;
  address: string;
  amount: string | null;
  ledger: number;
  timestamp: number;
  tx_hash: string;
  raw_data: string;
  merchant: string | null;
  fee_amount: string | null;
  token: string | null;
  result_code: string | null;
  /** Position of the event within its ledger, derived from the row order. */
  index: number;
}

export interface KeysetQueryOptions {
  /** Existing WHERE predicate (without the leading `WHERE`), e.g. `address = ?`. */
  where?: string;
  /** Values bound to `where`, in order. */
  params?: unknown[];
  /** Optional event_name filter, ANDed with `where`. */
  eventName?: string;
  /** Opaque cursor from a previous page. */
  cursor?: string;
  /** Page size (rows returned). */
  limit: number;
  /** Only run COUNT(*) when the caller explicitly asks for a total. */
  includeTotal?: boolean;
}

export interface KeysetPage {
  rows: EventRow[];
  has_more: boolean;
  next_cursor: string | null;
  /** Present only when `includeTotal` was requested. */
  total?: number;
}

const EVENT_COLUMNS =
  "id, event_name, schema_version, address, amount, ledger, timestamp, tx_hash, raw_data, merchant, fee_amount, token, result_code";

/**
 * Keyset-paginated query against the events table on a SQLite connection.
 *
 * Orders by `ledger DESC, index DESC` (index derived from the row's position
 * within its ledger via `rowid`), applies a lexicographic `(ledger, index)`
 * comparison for the cursor, and fetches `limit + 1` rows to derive `has_more`
 * and `next_cursor` without any COUNT. A COUNT(*) is only executed when
 * `includeTotal` is true.
 */
export function queryEventsKeysetSqlite(db: DatabaseSync, opts: KeysetQueryOptions): KeysetPage {
  const limit = Math.max(1, Math.floor(opts.limit));
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (opts.where && opts.where.trim().length > 0) {
    clauses.push(`(${opts.where})`);
    if (opts.params) params.push(...opts.params);
  }
  if (opts.eventName !== undefined) {
    clauses.push("event_name = ?");
    params.push(opts.eventName);
  }

  let cursor: DecodedCursor | null = null;
  if (opts.cursor !== undefined && opts.cursor !== "") {
    cursor = decodeCursor(opts.cursor);
    if (cursor.direction === "desc") {
      clauses.push("(ledger < ? OR (ledger = ? AND rowid < ?))");
    } else {
      clauses.push("(ledger > ? OR (ledger = ? AND rowid > ?))");
    }
    params.push(cursor.ledger, cursor.ledger, cursor.index);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const orderSql = cursor && cursor.direction === "asc" ? "ORDER BY ledger ASC, rowid ASC" : "ORDER BY ledger DESC, rowid DESC";
  const sql = `SELECT ${EVENT_COLUMNS}, rowid AS rowid FROM events ${whereSql} ${orderSql} LIMIT ?`;

  const stmt = db.prepare(sql);
  const rawRows = stmt.all(...(params as never[]), limit + 1) as Array<Record<string, unknown>>;

  const has_more = rawRows.length > limit;
  const pageRows = has_more ? rawRows.slice(0, limit) : rawRows;

  const rows: EventRow[] = pageRows.map((r) => ({
    id: String(r.id),
    event_name: String(r.event_name),
    schema_version: Number(r.schema_version ?? 1),
    address: String(r.address),
    amount: r.amount === null || r.amount === undefined ? null : String(r.amount),
    ledger: Number(r.ledger),
    timestamp: Number(r.timestamp),
    tx_hash: String(r.tx_hash),
    raw_data: String(r.raw_data),
    merchant: r.merchant === null || r.merchant === undefined ? null : String(r.merchant),
    fee_amount: r.fee_amount === null || r.fee_amount === undefined ? null : String(r.fee_amount),
    token: r.token === null || r.token === undefined ? null : String(r.token),
    result_code: r.result_code === null || r.result_code === undefined ? null : String(r.result_code),
    index: Number(r.rowid),
  }));

  let next_cursor: string | null = null;
  if (has_more && rows.length > 0) {
    const last = rows[rows.length - 1];
    next_cursor = encodeCursor({ ledger: last.ledger, index: last.index }, cursor?.direction ?? "desc");
  }

  const page: KeysetPage = { rows, has_more, next_cursor };

  if (opts.includeTotal) {
    const countClauses = clauses.filter((c) => !c.startsWith("(ledger <") && !c.startsWith("(ledger >"));
    const countParams = params.slice(0, params.length - (cursor ? 3 : 0));
    const countWhere = countClauses.length > 0 ? `WHERE ${countClauses.join(" AND ")}` : "";
    const countRow = db.prepare(`SELECT COUNT(*) AS n FROM events ${countWhere}`).get(...(countParams as never[])) as
      | { n: number }
      | undefined;
    page.total = Number(countRow?.n ?? 0);
  }

  return page;
}
/**
 * Optional capability for stores that can persist webhook dead-letter queue
 * entries (#1652). Kept separate from `IndexerStore` so existing backends and
 * callers stay backward compatible.
 */
export interface DlqCapableStore {
  /** Append a failed delivery record; returns its row id. */
  appendDlq(entry: DlqEntry): Promise<number>;
  /** List entries, newest first. */
  listDlq(options?: { limit?: number; includeHandled?: boolean }): Promise<DlqEntry[]>;
  /** Mark an entry as handled (replayed); returns true if a row changed. */
  markDlqHandled(id: number): Promise<boolean>;
}

export interface DlqEntry {
  id?: number;
  event_id: string;
  url: string;
  payload: string;
  error: string;
  attempts: number;
  created_at: string;
  handled_at?: string | null;
}

export function isDlqCapable(store: IndexerStore): store is IndexerStore & DlqCapableStore {
  const s = store as unknown as Partial<DlqCapableStore>;
  return typeof s.appendDlq === "function" && typeof s.listDlq === "function" && typeof s.markDlqHandled === "function";
}

const SQLITE_DLQ_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS webhook_dlq (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id   TEXT    NOT NULL,
    url        TEXT    NOT NULL,
    payload    TEXT    NOT NULL,
    error      TEXT    NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    handled_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_webhook_dlq_created_at ON webhook_dlq(created_at);
`;

// ── SQLite ────────────────────────────────────────────────────────────────────

export class SqliteStore implements IndexerStore {
  readonly kind = "sqlite" as const;
  constructor(readonly db: DatabaseSync) {}

  static open(filePath: string): SqliteStore {
    return new SqliteStore(openDatabase(filePath));
  }

  async init(): Promise<void> {
    initSchema(this.db);
    this.db.exec(SQLITE_DLQ_SCHEMA_SQL);
  }
  /** Keyset-paginated events query (see {@link queryEventsKeysetSqlite}). */
  queryEventsKeyset(opts: KeysetQueryOptions): KeysetPage {
    return queryEventsKeysetSqlite(this.db, opts);
  }
  async getMeta(key: string): Promise<string | null> {
    return getMeta(this.db, key);
  }
  async setMeta(key: string, value: string): Promise<void> {
    setMeta(this.db, key, value);
  }
  async upsertEvents(events: IndexedEvent[]): Promise<number> {
    return upsertEvents(this.db, events);
  }
  async rebuildMaterialisedState(): Promise<void> {
    rebuildSqliteMaterialisedState(this.db);
  }
  async close(): Promise<void> {
    this.db.close();
  }

  // ── DLQ (#1652) ────────────────────────────────────────────────────────────

  async appendDlq(entry: DlqEntry): Promise<number> {
    this.db.exec(SQLITE_DLQ_SCHEMA_SQL);
    const stmt = this.db.prepare(
      `INSERT INTO webhook_dlq(event_id, url, payload, error, attempts, created_at, handled_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)`,
    );
    const res = stmt.run(
      entry.event_id,
      entry.url,
      entry.payload,
      entry.error,
      entry.attempts,
      entry.created_at,
      entry.handled_at ?? null,
    );
    return Number(res.lastInsertRowid);
  }

  async listDlq(options: { limit?: number; includeHandled?: boolean } = {}): Promise<DlqEntry[]> {
    this.db.exec(SQLITE_DLQ_SCHEMA_SQL);
    const limit = options.limit ?? 100;
    const where = options.includeHandled ? "" : "WHERE handled_at IS NULL";
    const stmt = this.db.prepare(
      `SELECT id, event_id, url, payload, error, attempts, created_at, handled_at
       FROM webhook_dlq ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    );
    return stmt.all(limit) as unknown as DlqEntry[];
  }

  async markDlqHandled(id: number): Promise<boolean> {
    this.db.exec(SQLITE_DLQ_SCHEMA_SQL);
    const stmt = this.db.prepare(
      `UPDATE webhook_dlq SET handled_at = ? WHERE id = ? AND handled_at IS NULL`,
    );
    const res = stmt.run(new Date().toISOString(), id);
    return Number(res.changes) > 0;
  }
}

/** Alias kept for callers that import the SQLite-specific helper directly. */
export const queryEventsKeysetOnSqlite = queryEventsKeysetSqlite;

// ── PostgreSQL ────────────────────────────────────────────────────────────────

/**
 * Same columns as the SQLite schema (db/migrations/). ledger/timestamp are
 * BIGINT (SQLite INTEGER is 64-bit); amounts stay TEXT because they are i128.
 */
const PG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id          TEXT   PRIMARY KEY,
    event_name  TEXT   NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1,
    address     TEXT   NOT NULL,
    amount      TEXT,
    ledger      BIGINT NOT NULL,
    timestamp   BIGINT NOT NULL,
    tx_hash     TEXT   NOT NULL,
    raw_data    TEXT   NOT NULL,
    merchant    TEXT,
    fee_amount  TEXT,
    token       TEXT,
    result_code TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_events_address    ON events(address);
  CREATE INDEX IF NOT EXISTS idx_events_event_name ON events(event_name);
  CREATE INDEX IF NOT EXISTS idx_events_ledger     ON events(ledger);
  CREATE INDEX IF NOT EXISTS idx_events_timestamp  ON events(timestamp);
  CREATE TABLE IF NOT EXISTS subscriptions (
    subscription_id TEXT   PRIMARY KEY,
    merchant        TEXT   NOT NULL,
    subscriber      TEXT   NOT NULL,
    amount          TEXT   NOT NULL,
    interval_seconds BIGINT NOT NULL,
    status          TEXT   NOT NULL,
    created_ledger  BIGINT NOT NULL,
    updated_ledger  BIGINT NOT NULL,
    last_payment_ledger BIGINT,
    cancelled_ledger BIGINT
  );
  CREATE INDEX IF NOT EXISTS idx_subscriptions_merchant   ON subscriptions(merchant);
  CREATE INDEX IF NOT EXISTS idx_subscriptions_subscriber ON subscriptions(subscriber);
  CREATE INDEX IF NOT EXISTS idx_subscriptions_status     ON subscriptions(status);
  CREATE TABLE IF NOT EXISTS merchants (
    merchant        TEXT   PRIMARY KEY,
    total_received  TEXT   NOT NULL DEFAULT '0',
    total_fees      TEXT   NOT NULL DEFAULT '0',
    subscription_count BIGINT NOT NULL DEFAULT 0,
    active_subscription_count BIGINT NOT NULL DEFAULT 0,
    first_ledger    BIGINT,
    last_ledger     BIGINT
  );
  CREATE INDEX IF NOT EXISTS idx_events_ledger_id  ON events(ledger DESC, id DESC);
  CREATE TABLE IF NOT EXISTS webhook_dlq (
    id         BIGSERIAL PRIMARY KEY,
    event_id   TEXT    NOT NULL,
    url        TEXT    NOT NULL,
    payload    TEXT    NOT NULL,
    error      TEXT    NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    handled_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_webhook_dlq_created_at ON webhook_dlq(created_at);
`;

/**
 * Postgres equivalents of the numbered SQLite migrations in db/migrations/,
 * applied from the stored schema_version. Keep in step with that list.
 */
const PG_MIGRATIONS: Record<number, string> = {
  // 002_add_event_columns
  2: `
    ALTER TABLE events ADD COLUMN IF NOT EXISTS merchant TEXT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS fee_amount TEXT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS token TEXT;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS result_code TEXT;
  `,
  // 003_ledger_gaps: not applicable. ledger_gaps is SQLite-only; on Postgres
  // gaps are detected and logged but not persisted (see ledger-gaps.ts).
  // 004_event_schema_version
  4: `ALTER TABLE events ADD COLUMN IF NOT EXISTS schema_version INTEGER NOT NULL DEFAULT 1;`,
  // 005_materialised_state: subscriptions + merchants current-state tables.
  5: `
    CREATE TABLE IF NOT EXISTS subscriptions (
      subscription_id TEXT   PRIMARY KEY,
      merchant        TEXT   NOT NULL,
      subscriber      TEXT   NOT NULL,
      amount          TEXT   NOT NULL,
      interval_seconds BIGINT NOT NULL,
      status          TEXT   NOT NULL,
      created_ledger  BIGINT NOT NULL,
      updated_ledger  BIGINT NOT NULL,
      last_payment_ledger BIGINT,
      cancelled_ledger BIGINT
    );
    CREATE INDEX IF NOT EXISTS idx_subscriptions_merchant   ON subscriptions(merchant);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_subscriber ON subscriptions(subscriber);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_status     ON subscriptions(status);
    CREATE TABLE IF NOT EXISTS merchants (
      merchant        TEXT   PRIMARY KEY,
      total_received  TEXT   NOT NULL DEFAULT '0',
      total_fees      TEXT   NOT NULL DEFAULT '0',
      subscription_count BIGINT NOT NULL DEFAULT 0,
      active_subscription_count BIGINT NOT NULL DEFAULT 0,
      first_ledger    BIGINT,
      last_ledger     BIGINT
    );
  `,
};

const PG_UPSERT_SQL = `
  INSERT INTO events(id, event_name, schema_version, address, amount, ledger, timestamp, tx_hash, raw_data, merchant, fee_amount, token, result_code)
  VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  ON CONFLICT(id) DO UPDATE SET
    address     = excluded.address,
    schema_version = excluded.schema_version,
    amount      = excluded.amount,
    ledger      = excluded.ledger,
    timestamp   = excluded.timestamp,
    tx_hash     = excluded.tx_hash,
    raw_data    = excluded.raw_data,
    merchant    = excluded.merchant,
    fee_amount  = excluded.fee_amount,
    token       = excluded.token,
    result_code = excluded.result_code
`;

/**
 * Apply the materialised-state upserts for a single event on Postgres. Mirrors
 * the SQLite `applyMaterialisedState` helper in indexer.ts so both backends
 * converge on the same `subscriptions` / `merchants` rows.
 */
async function applyMaterialisedStatePg(c: PoolClient, e: IndexedEvent): Promise<void> {
  const merchant = e.merchant ?? e.address;
  const amount = e.amount ?? "0";

  // Merchant aggregates: every event with a merchant contributes to totals.
  await c.query(
    `INSERT INTO merchants(merchant, total_received, total_fees, subscription_count,
                           active_subscription_count, first_ledger, last_ledger)
     VALUES($1, $2, $3, 0, 0, $4, $4)
     ON CONFLICT(merchant) DO UPDATE SET
       total_received = (CAST(merchants.total_received AS NUMERIC) + CAST(excluded.total_received AS NUMERIC))::TEXT,
       total_fees     = (CAST(merchants.total_fees AS NUMERIC) + CAST(excluded.total_fees AS NUMERIC))::TEXT,
       first_ledger   = LEAST(COALESCE(merchants.first_ledger, excluded.first_ledger), excluded.first_ledger),
       last_ledger    = GREATEST(COALESCE(merchants.last_ledger, excluded.last_ledger), excluded.last_ledger)`,
    [merchant, amount, e.fee_amount ?? "0", e.ledger],
  );

  switch (e.event_name) {
    case "subscription_created":
    case "subscription_updated":
    case "subscription_cancelled":
    case "subscription_payment": {
      const status =
        e.event_name === "subscription_cancelled"
          ? "cancelled"
          : e.event_name === "subscription_created"
            ? "active"
            : null;
      const intervalSeconds = parseIntervalSeconds(e.raw_data);
      await c.query(
        `INSERT INTO subscriptions(subscription_id, merchant, subscriber, amount, interval_seconds,
                                   status, created_ledger, updated_ledger, last_payment_ledger, cancelled_ledger)
         VALUES($1, $2, $3, $4, $5, $6, $7, $7, $8, $9)
         ON CONFLICT(subscription_id) DO UPDATE SET
           amount              = excluded.amount,
           interval_seconds    = COALESCE(NULLIF(excluded.interval_seconds, 0), subscriptions.interval_seconds),
           status              = COALESCE(excluded.status, subscriptions.status),
           updated_ledger      = GREATEST(subscriptions.updated_ledger, excluded.updated_ledger),
           last_payment_ledger = COALESCE(excluded.last_payment_ledger, subscriptions.last_payment_ledger),
           cancelled_ledger    = COALESCE(excluded.cancelled_ledger, subscriptions.cancelled_ledger)`,
        [
          e.id,
          merchant,
          e.address,
          amount,
          intervalSeconds,
          status ?? "active",
          e.ledger,
          e.event_name === "subscription_payment" ? e.ledger : null,
          e.event_name === "subscription_cancelled" ? e.ledger : null,
        ],
      );
      await c.query(
        `UPDATE merchants
            SET subscription_count = (SELECT COUNT(*) FROM subscriptions WHERE merchant = $1),
                active_subscription_count = (SELECT COUNT(*) FROM subscriptions WHERE merchant = $1 AND status = 'active')
          WHERE merchant = $1`,
        [merchant],
      );
      break;
    }
    default:
      break;
  }
}

function parseIntervalSeconds(rawData: string | null | undefined): number {
  if (!rawData) return 0;
  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>;
    const v = parsed.interval_seconds ?? parsed.intervalSeconds ?? parsed.interval;
    const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  } catch {
    return 0;
  }
}

export interface PostgresStoreOptions {
  /** Optional schema (search_path) to keep the tables in; created if missing. */
  schema?: string;
}

export class PostgresStore implements IndexerStore {
  readonly kind = "postgres" as const;

  private constructor(
    private readonly pool: Pool,
    private readonly schema?: string,
  ) {}

  static async connect(databaseUrl: string, options: PostgresStoreOptions = {}): Promise<PostgresStore> {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
    const schema = options.schema;
    if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`Invalid Postgres schema name: ${schema}`);
    return new PostgresStore(pool, schema);
  }

  private async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      if (this.schema) await client.query(`SET search_path TO ${this.schema}`);
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async init(): Promise<void> {
    await this.tx(async (c) => {
      // Serialise concurrent initialisers (e.g. two indexer replicas starting).
      await c.query("SELECT pg_advisory_xact_lock(hashtext('payflow_indexer_schema'))");
      if (this.schema) {
        await c.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
        await c.query(`SET LOCAL search_path TO ${this.schema}`);
      }
      await c.query(PG_SCHEMA_SQL);

      const row = await c.query<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
      const current = row.rows[0] ? parseInt(row.rows[0].value, 10) : null;
      if (current !== null) {
        for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
          if (PG_MIGRATIONS[v]) await c.query(PG_MIGRATIONS[v]);
        }
      }
      if (current === null || current < SCHEMA_VERSION) {
        await c.query(
          `INSERT INTO meta(key, value) VALUES('schema_version', $1)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [String(SCHEMA_VERSION)],
        );
      }
    });
  }

  async getMeta(key: string): Promise<string | null> {
    return this.tx(async (c) => {
      const r = await c.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [key]);
      return r.rows[0]?.value ?? null;
    });
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.tx((c) =>
      c.query("INSERT INTO meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]),
    );
  }

  async upsertEvents(events: IndexedEvent[]): Promise<number> {
    if (events.length === 0) return 0;
    await this.tx(async (c) => {
      for (const e of events) {
        await c.query(PG_UPSERT_SQL, [
          e.id, e.event_name, e.schema_version, e.address, e.amount, e.ledger, e.timestamp,
          e.tx_hash, e.raw_data, e.merchant, e.fee_amount, e.token, e.result_code,
        ]);
        await applyMaterialisedStatePg(c, e);
      }
    });
    return events.length;
  }

  async rebuildMaterialisedState(): Promise<void> {
    await this.tx(async (c) => {
      await c.query("TRUNCATE TABLE subscriptions, merchants");
      const r = await c.query<{
        id: string; event_name: string; schema_version: number; address: string;
        amount: string | null; ledger: string; timestamp: string; tx_hash: string;
        raw_data: string; merchant: string | null; fee_amount: string | null;
        token: string | null; result_code: string | null;
      }>(
        `SELECT id, event_name, schema_version, address, amount, ledger, timestamp,
                tx_hash, raw_data, merchant, fee_amount, token, result_code
           FROM events
          ORDER BY ledger ASC, timestamp ASC, id ASC`,
      );
      for (const row of r.rows) {
        const e: IndexedEvent = {
          id: row.id,
          event_name: row.event_name,
          schema_version: Number(row.schema_version),
          address: row.address,
          amount: row.amount,
          ledger: Number(row.ledger),
          timestamp: Number(row.timestamp),
          tx_hash: row.tx_hash,
          raw_data: row.raw_data,
          merchant: row.merchant,
          fee_amount: row.fee_amount,
          token: row.token,
          result_code: row.result_code,
        };
        await applyMaterialisedStatePg(c, e);
      }
    });
  /**
   * Keyset-paginated query against the events table on PostgreSQL. Mirrors
   * {@link queryEventsKeyset}: orders by `ledger DESC, id DESC`, applies a
   * lexicographic `(ledger, id)` comparison for the cursor, and fetches
   * `limit + 1` rows to derive `has_more` / `next_cursor` without a COUNT.
   * A COUNT(*) runs only when `includeTotal` is requested.
   */
  async queryEventsKeyset(opts: KeysetQueryOptions): Promise<KeysetPage> {
    const limit = Math.max(1, Math.floor(opts.limit));
    const clauses: string[] = [];
    const params: unknown[] = [];
    let p = 1;

    if (opts.where && opts.where.trim().length > 0) {
      // Callers pass `?` placeholders; translate them to Postgres `$n`.
      let translated = opts.where.replace(/\?/g, () => `$${p++}`);
      clauses.push(`(${translated})`);
      if (opts.params) params.push(...opts.params);
    }
    if (opts.eventName !== undefined) {
      clauses.push(`event_name = $${p++}`);
      params.push(opts.eventName);
    }

    let cursor: DecodedCursor | null = null;
    if (opts.cursor !== undefined && opts.cursor !== "") {
      cursor = decodeCursor(opts.cursor);
      if (cursor.direction === "desc") {
        clauses.push(`(ledger < $${p} OR (ledger = $${p + 1} AND id < $${p + 2}))`);
      } else {
        clauses.push(`(ledger > $${p} OR (ledger = $${p + 1} AND id > $${p + 2}))`);
      }
      params.push(cursor.ledger, cursor.ledger, String(cursor.index));
      p += 3;
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderSql = cursor && cursor.direction === "asc" ? "ORDER BY ledger ASC, id ASC" : "ORDER BY ledger DESC, id DESC";
    const sql = `SELECT ${EVENT_COLUMNS} FROM events ${whereSql} ${orderSql} LIMIT $${p}`;

    const result = await this.tx((c) => c.query(sql, [...params, limit + 1]));
    const rawRows = result.rows as Array<Record<string, unknown>>;
    const has_more = rawRows.length > limit;
    const pageRows = has_more ? rawRows.slice(0, limit) : rawRows;

    const rows: EventRow[] = pageRows.map((r) => ({
      id: String(r.id),
      event_name: String(r.event_name),
      schema_version: Number(r.schema_version ?? 1),
      address: String(r.address),
      amount: r.amount === null || r.amount === undefined ? null : String(r.amount),
      ledger: Number(r.ledger),
      timestamp: Number(r.timestamp),
      tx_hash: String(r.tx_hash),
      raw_data: String(r.raw_data),
      merchant: r.merchant === null || r.merchant === undefined ? null : String(r.merchant),
      fee_amount: r.fee_amount === null || r.fee_amount === undefined ? null : String(r.fee_amount),
      token: r.token === null || r.token === undefined ? null : String(r.token),
      result_code: r.result_code === null || r.result_code === undefined ? null : String(r.result_code),
      index: Number(r.id),
    }));

    let next_cursor: string | null = null;
    if (has_more && rows.length > 0) {
      const last = rows[rows.length - 1];
      next_cursor = encodeCursor({ ledger: last.ledger, index: last.index }, cursor?.direction ?? "desc");
    }

    const page: KeysetPage = { rows, has_more, next_cursor };

    if (opts.includeTotal) {
      const countClauses = clauses.filter((c) => !c.startsWith("(ledger <") && !c.startsWith("(ledger >"));
      const countParams = params.slice(0, params.length - (cursor ? 3 : 0));
      const countWhere = countClauses.length > 0 ? `WHERE ${countClauses.join(" AND ")}` : "";
      const countRow = await this.tx((c) => c.query(`SELECT COUNT(*) AS n FROM events ${countWhere}`, countParams));
      page.total = Number(countRow.rows[0]?.n ?? 0);
    }

    return page;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  // ── DLQ (#1652) ────────────────────────────────────────────────────────────

  async appendDlq(entry: DlqEntry): Promise<number> {
    return this.tx(async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO webhook_dlq(event_id, url, payload, error, attempts, created_at, handled_at)
         VALUES($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [entry.event_id, entry.url, entry.payload, entry.error, entry.attempts, entry.created_at, entry.handled_at ?? null],
      );
      return Number(r.rows[0]?.id);
    });
  }

  async listDlq(options: { limit?: number; includeHandled?: boolean } = {}): Promise<DlqEntry[]> {
    const limit = options.limit ?? 100;
    const where = options.includeHandled ? "" : "WHERE handled_at IS NULL";
    return this.tx(async (c) => {
      const r = await c.query<DlqEntry>(
        `SELECT id, event_id, url, payload, error, attempts, created_at, handled_at
         FROM webhook_dlq ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT $1`,
        [limit],
      );
      return r.rows;
    });
  }

  async markDlqHandled(id: number): Promise<boolean> {
    return this.tx(async (c) => {
      const r = await c.query(
        `UPDATE webhook_dlq SET handled_at = $1 WHERE id = $2 AND handled_at IS NULL`,
        [new Date().toISOString(), id],
      );
      return (r.rowCount ?? 0) > 0;
    });
  }
}

// ── Selection ─────────────────────────────────────────────────────────────────

export function isPostgresUrl(url: string | undefined): url is string {
  return !!url && /^postgres(ql)?:\/\//i.test(url);
}

/** Strip credentials from a connection URL for logging. */
export function redactDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "<invalid DATABASE_URL>";
  }
}

/**
 * DATABASE_URL=postgres://… selects PostgreSQL; otherwise the SQLite file at
 * `sqliteFile` is used.
 */
export async function openIndexerStore(
  sqliteFile: string,
  databaseUrl: string | undefined = process.env.DATABASE_URL,
): Promise<IndexerStore> {
  if (databaseUrl && !isPostgresUrl(databaseUrl)) {
    throw new Error("DATABASE_URL must be a postgres:// or postgresql:// URL (unset it to use SQLite)");
  }
  return isPostgresUrl(databaseUrl) ? PostgresStore.connect(databaseUrl) : SqliteStore.open(sqliteFile);
}

/**
 * Keyset-paginated query against the events table on either backend. Accepts a
 * SQLite `DatabaseSync` (as used by the read-only API connection) or a
 * `PostgresStore`.
 */
export function queryEventsKeyset(
  db: DatabaseSync,
  opts: KeysetQueryOptions,
): KeysetPage;
export function queryEventsKeyset(
  store: PostgresStore,
  opts: KeysetQueryOptions,
): Promise<KeysetPage>;
export function queryEventsKeyset(
  target: DatabaseSync | PostgresStore,
  opts: KeysetQueryOptions,
): KeysetPage | Promise<KeysetPage> {
  if (target instanceof PostgresStore) return target.queryEventsKeyset(opts);
  return queryEventsKeysetSqlite(target, opts);
}
