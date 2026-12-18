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
import { initSchema, getMeta, setMeta, upsertEvents, openDatabase, type IndexedEvent } from "../indexer.js";
import { SCHEMA_VERSION } from "./migrations/index.js";

export interface IndexerStore {
  readonly kind: "sqlite" | "postgres";
  /** Create tables / apply pending migrations. Idempotent. */
  init(): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  /** Upsert in one transaction; returns rows written. */
  upsertEvents(events: IndexedEvent[]): Promise<number>;
  close(): Promise<void>;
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
  async getMeta(key: string): Promise<string | null> {
    return getMeta(this.db, key);
  }
  async setMeta(key: string, value: string): Promise<void> {
    setMeta(this.db, key, value);
  }
  async upsertEvents(events: IndexedEvent[]): Promise<number> {
    return upsertEvents(this.db, events);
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
      }
    });
    return events.length;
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
