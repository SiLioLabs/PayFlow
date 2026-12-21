/**
 * Pluggable dead-letter queue (DLQ) storage for failed webhook deliveries.
 *
 * Historically `scripts/webhook.ts` appended failed deliveries to a local
 * NDJSON file (`DLQ_PATH`). That works for a single long-lived host, but the
 * file disappears with ephemeral containers and cannot be shared between
 * instances.
 *
 * This module defines a small `DlqStore` interface with two implementations:
 *
 *  - `FileDlqStore`   (default) — NDJSON file at `DLQ_PATH`. Zero setup, good
 *    for local development and single-instance deployments.
 *  - `SqliteDlqStore` — a `webhook_dlq` table in the indexer SQLite database.
 *    Survives restarts of ephemeral instances and can be shared by several
 *    processes pointing at the same database file.
 *
 * The backend is selected with the `DLQ_BACKEND` environment variable
 * (`file` | `sqlite`, default `file`). `DLQ_PATH` configures the file backend
 * and `INDEXER_DB_PATH` (or `DB_PATH`) configures the SQLite backend.
 *
 * Both stores expose the same operations:
 *   - `append(entry)`        record a failed delivery
 *   - `list(options?)`       read entries (optionally only unhandled ones)
 *   - `markHandled(id)`      flag an entry as replayed/handled
 *   - `replay(handler, opts)` iterate unhandled entries, invoke the handler
 *                            and mark each entry handled on success
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export type DlqBackend = 'file' | 'sqlite';

export interface DlqEntry {
  /** Unique identifier for the entry. */
  id: string;
  /** ISO-8601 timestamp of when the failure was recorded. */
  timestamp: string;
  /** Webhook event type, when known. */
  event?: string;
  /** Delivery / event identifier, when known. */
  deliveryId?: string;
  /** Target URL the delivery was attempted against. */
  url?: string;
  /** HTTP status returned by the target, when a response was received. */
  status?: number;
  /** Error message describing why the delivery failed. */
  error?: string;
  /** Original payload that failed to deliver. */
  payload?: unknown;
  /** Number of replay attempts performed so far. */
  attempts?: number;
  /** Whether the entry has been successfully replayed/handled. */
  handled?: boolean;
  /** ISO-8601 timestamp of when the entry was marked handled. */
  handledAt?: string | null;
  /** Any additional backend-specific or caller-provided fields. */
  [key: string]: unknown;
}

/** Input accepted by `append`; `id` and `timestamp` are filled in if absent. */
export type DlqEntryInput = Partial<DlqEntry> & Record<string, unknown>;

export interface DlqListOptions {
  /** Only return entries that have not been marked handled. */
  onlyUnhandled?: boolean;
  /** Maximum number of entries to return. */
  limit?: number;
}

export interface DlqReplayOptions {
  /** Only replay unhandled entries (default: true). */
  onlyUnhandled?: boolean;
  /** Maximum number of entries to replay in one call. */
  limit?: number;
  /** Stop replaying after the first handler failure (default: false). */
  stopOnError?: boolean;
}

export interface DlqReplayResult {
  /** Number of entries successfully replayed and marked handled. */
  replayed: number;
  /** Number of entries whose handler threw. */
  failed: number;
  /** Entries that failed during replay, with the error message. */
  errors: Array<{ id: string; error: string }>;
}

export type DlqReplayHandler = (entry: DlqEntry) => void | Promise<void>;

export interface DlqStore {
  /** Human-readable backend name (`file` or `sqlite`). */
  readonly backend: DlqBackend;
  /** Append a failed delivery to the queue. Returns the stored entry. */
  append(entry: DlqEntryInput): Promise<DlqEntry>;
  /** List stored entries, oldest first. */
  list(options?: DlqListOptions): Promise<DlqEntry[]>;
  /** Mark an entry as handled. Returns true when an entry was updated. */
  markHandled(id: string): Promise<boolean>;
  /**
   * Replay entries through `handler`. Each entry is marked handled only when
   * the handler resolves successfully.
   */
  replay(handler: DlqReplayHandler, options?: DlqReplayOptions): Promise<DlqReplayResult>;
}

export const DEFAULT_DLQ_PATH = path.resolve(process.cwd(), 'webhook-dlq.ndjson');

function normalizeEntry(input: DlqEntryInput): DlqEntry {
  const entry: DlqEntry = {
    ...input,
    id: typeof input.id === 'string' && input.id.length > 0 ? input.id : randomUUID(),
    timestamp:
      typeof input.timestamp === 'string' && input.timestamp.length > 0
        ? input.timestamp
        : new Date().toISOString(),
  };
  if (entry.attempts === undefined) entry.attempts = 0;
  if (entry.handled === undefined) entry.handled = false;
  if (entry.handledAt === undefined) entry.handledAt = null;
  return entry;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/* -------------------------------------------------------------------------- */
/* File backend (NDJSON)                                                       */
/* -------------------------------------------------------------------------- */

export interface FileDlqStoreOptions {
  /** Path to the NDJSON file. Defaults to `DLQ_PATH` or `webhook-dlq.ndjson`. */
  filePath?: string;
}

export class FileDlqStore implements DlqStore {
  readonly backend: DlqBackend = 'file';
  readonly filePath: string;

  constructor(options: FileDlqStoreOptions = {}) {
    this.filePath = options.filePath ?? process.env.DLQ_PATH ?? DEFAULT_DLQ_PATH;
  }

  private readAll(): DlqEntry[] {
    if (!fs.existsSync(this.filePath)) return [];
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const entries: DlqEntry[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        entries.push(JSON.parse(trimmed) as DlqEntry);
      } catch {
        // Skip malformed lines rather than failing the whole read.
      }
    }
    return entries;
  }

  private writeAll(entries: DlqEntry[]): void {
    const dir = path.dirname(this.filePath);
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const body = entries.map((e) => JSON.stringify(e)).join('\n');
    fs.writeFileSync(this.filePath, body ? `${body}\n` : '', 'utf8');
  }

  async append(input: DlqEntryInput): Promise<DlqEntry> {
    const entry = normalizeEntry(input);
    const dir = path.dirname(this.filePath);
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  }

  async list(options: DlqListOptions = {}): Promise<DlqEntry[]> {
    let entries = this.readAll();
    if (options.onlyUnhandled) {
      entries = entries.filter((e) => !e.handled);
    }
    if (typeof options.limit === 'number' && options.limit >= 0) {
      entries = entries.slice(0, options.limit);
    }
    return entries;
  }

  async markHandled(id: string): Promise<boolean> {
    const entries = this.readAll();
    let updated = false;
    for (const entry of entries) {
      if (entry.id === id) {
        entry.handled = true;
        entry.handledAt = new Date().toISOString();
        updated = true;
      }
    }
    if (updated) this.writeAll(entries);
    return updated;
  }

  async replay(handler: DlqReplayHandler, options: DlqReplayOptions = {}): Promise<DlqReplayResult> {
    const onlyUnhandled = options.onlyUnhandled ?? true;
    const entries = await this.list({ onlyUnhandled, limit: options.limit });
    const result: DlqReplayResult = { replayed: 0, failed: 0, errors: [] };

    for (const entry of entries) {
      try {
        await handler(entry);
        await this.markHandled(entry.id);
        result.replayed += 1;
      } catch (err) {
        result.failed += 1;
        result.errors.push({ id: entry.id, error: errorMessage(err) });
        if (options.stopOnError) break;
      }
    }
    return result;
  }
}

/* -------------------------------------------------------------------------- */
/* SQLite backend                                                              */
/* -------------------------------------------------------------------------- */

export interface SqliteDlqStoreOptions {
  /** Path to the indexer SQLite database. Defaults to `INDEXER_DB_PATH` / `DB_PATH`. */
  dbPath?: string;
  /** Table name. Defaults to `webhook_dlq`. */
  table?: string;
}

interface SqliteStatement {
  run(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
}

interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): SqliteStatement;
  close?(): unknown;
}

function loadSqlite(): { Database: new (filename: string) => SqliteDatabase } {
  // Support both `better-sqlite3` and Node's built-in `node:sqlite`.
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('better-sqlite3');
    const Database = mod?.default ?? mod;
    return { Database };
  } catch {
    // Fall through to node:sqlite.
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('node:sqlite');
    return { Database: mod.DatabaseSync };
  } catch {
    throw new Error(
      'SqliteDlqStore requires either "better-sqlite3" or a Node.js runtime with "node:sqlite" available.',
    );
  }
}

export class SqliteDlqStore implements DlqStore {
  readonly backend: DlqBackend = 'sqlite';
  readonly dbPath: string;
  readonly table: string;
  private db: SqliteDatabase;

  constructor(options: SqliteDlqStoreOptions = {}) {
    this.dbPath =
      options.dbPath ?? process.env.INDEXER_DB_PATH ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'indexer.db');
    this.table = options.table ?? 'webhook_dlq';

    const { Database } = loadSqlite();
    const dir = path.dirname(this.dbPath);
    if (dir && dir !== '.' && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(this.dbPath);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ${this.table} (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        event TEXT,
        delivery_id TEXT,
        url TEXT,
        status INTEGER,
        error TEXT,
        payload TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        handled INTEGER NOT NULL DEFAULT 0,
        handled_at TEXT,
        extra TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_${this.table}_handled ON ${this.table} (handled);
    `);
  }

  private rowToEntry(row: Record<string, unknown>): DlqEntry {
    let payload: unknown = row.payload;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        // Keep raw string payload.
      }
    }
    let extra: Record<string, unknown> = {};
    if (typeof row.extra === 'string' && row.extra.length > 0) {
      try {
        extra = JSON.parse(row.extra) as Record<string, unknown>;
      } catch {
        extra = {};
      }
    }
    return {
      ...extra,
      id: String(row.id),
      timestamp: String(row.timestamp),
      event: row.event == null ? undefined : String(row.event),
      deliveryId: row.delivery_id == null ? undefined : String(row.delivery_id),
      url: row.url == null ? undefined : String(row.url),
      status: row.status == null ? undefined : Number(row.status),
      error: row.error == null ? undefined : String(row.error),
      payload,
      attempts: Number(row.attempts ?? 0),
      handled: Number(row.handled ?? 0) === 1,
      handledAt: row.handled_at == null ? null : String(row.handled_at),
    };
  }

  async append(input: DlqEntryInput): Promise<DlqEntry> {
    const entry = normalizeEntry(input);
    const { id, timestamp, event, deliveryId, url, status, error, payload, attempts, handled, handledAt, ...rest } =
      entry;
    const extra = Object.keys(rest).length > 0 ? JSON.stringify(rest) : null;

    this.db
      .prepare(
        `INSERT INTO ${this.table}
          (id, timestamp, event, delivery_id, url, status, error, payload, attempts, handled, handled_at, extra)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        timestamp,
        event ?? null,
        deliveryId ?? null,
        url ?? null,
        status ?? null,
        error ?? null,
        payload === undefined ? null : JSON.stringify(payload),
        attempts ?? 0,
        handled ? 1 : 0,
        handledAt ?? null,
        extra,
      );

    return entry;
  }

  async list(options: DlqListOptions = {}): Promise<DlqEntry[]> {
    const where = options.onlyUnhandled ? 'WHERE handled = 0' : '';
    const limit =
      typeof options.limit === 'number' && options.limit >= 0 ? `LIMIT ${Math.floor(options.limit)}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM ${this.table} ${where} ORDER BY timestamp ASC, rowid ASC ${limit}`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.rowToEntry(row));
  }

  async markHandled(id: string): Promise<boolean> {
    const info = this.db
      .prepare(`UPDATE ${this.table} SET handled = 1, handled_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id) as { changes?: number } | undefined;
    if (info && typeof info.changes === 'number') return info.changes > 0;
    // Fall back to checking existence when the driver does not report changes.
    const row = this.db.prepare(`SELECT id FROM ${this.table} WHERE id = ?`).get(id);
    return Boolean(row);
  }

  async replay(handler: DlqReplayHandler, options: DlqReplayOptions = {}): Promise<DlqReplayResult> {
    const onlyUnhandled = options.onlyUnhandled ?? true;
    const entries = await this.list({ onlyUnhandled, limit: options.limit });
    const result: DlqReplayResult = { replayed: 0, failed: 0, errors: [] };

    for (const entry of entries) {
      try {
        await handler(entry);
        await this.markHandled(entry.id);
        result.replayed += 1;
      } catch (err) {
        result.failed += 1;
        result.errors.push({ id: entry.id, error: errorMessage(err) });
        if (options.stopOnError) break;
      }
    }
    return result;
  }

  /** Close the underlying database handle. */
  close(): void {
    this.db.close?.();
  }
}

/* -------------------------------------------------------------------------- */
/* Factory                                                                     */
/* -------------------------------------------------------------------------- */

export interface CreateDlqStoreOptions {
  /** Explicit backend; overrides `DLQ_BACKEND`. */
  backend?: DlqBackend;
  /** File backend path; overrides `DLQ_PATH`. */
  filePath?: string;
  /** SQLite backend database path; overrides `INDEXER_DB_PATH` / `DB_PATH`. */
  dbPath?: string;
  /** SQLite table name. */
  table?: string;
}

export function resolveDlqBackend(value?: string): DlqBackend {
  const raw = (value ?? process.env.DLQ_BACKEND ?? 'file').trim().toLowerCase();
  if (raw === 'sqlite' || raw === 'db' || raw === 'database') return 'sqlite';
  if (raw === 'file' || raw === 'ndjson' || raw === '') return 'file';
  throw new Error(`Unknown DLQ_BACKEND "${value ?? process.env.DLQ_BACKEND}". Expected "file" or "sqlite".`);
}

/**
 * Create the DLQ store selected by configuration.
 *
 * Selection order: explicit `options.backend` → `DLQ_BACKEND` env var →
 * `file` (default).
 */
export function createDlqStore(options: CreateDlqStoreOptions = {}): DlqStore {
  const backend = resolveDlqBackend(options.backend);
  if (backend === 'sqlite') {
    return new SqliteDlqStore({ dbPath: options.dbPath, table: options.table });
  }
  return new FileDlqStore({ filePath: options.filePath });
}

export default createDlqStore;