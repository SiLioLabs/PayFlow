/**
 * Restart-idempotency and convergence tests for scripts/indexer.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventDedupCache } from "../event-dedup.js";
import pg from "pg";
import {
  initSchema,
  indexEvents,
  openDatabase,
  parseEvent,
  pollOnce,
  rebuildMaterialisedState,
  stableEventKey,
  type EventSource,
} from "../indexer.js";
import { decodeContractEvent } from "../generated/contract-events.js";
import { SCHEMA_VERSION } from "../db/migrations/index.js";
import { SqliteStore, PostgresStore, type IndexerStore } from "../db/store.js";

interface FakeEvent extends Record<string, unknown> {
  id: string;
  pagingToken: string;
  txHash: string;
  ledger: number;
  topic: unknown[];
}

/** Build an RPC-shaped event. TOID = ledger << 32 | txOrder << 12 | opIndex. */
function rpcEvent(ledger: number, txOrder: number, opIndex: number, eventIndex: number, name = "charged"): FakeEvent {
  const toid = ((BigInt(ledger) << 32n) | (BigInt(txOrder) << 12n) | BigInt(opIndex)).toString().padStart(19, "0");
  const id = `${toid}-${String(eventIndex).padStart(10, "0")}`;
  return {
    id,
    pagingToken: id,
    txHash: `tx-${ledger}-${txOrder}`,
    ledger,
    ledgerClosedAt: new Date(ledger * 5000).toISOString(),
    topic: [name, `GUSER${ledger}${txOrder}${eventIndex}`],
    value: { amount: 100 },
  };
}

/** In-memory RPC honouring startLedger / cursor / limit like Soroban RPC. */
function fakeSource(events: FakeEvent[], latestLedger: number): EventSource & { calls: number } {
  const src = {
    calls: 0,
    async getEvents(req: { startLedger?: number; cursor?: string; limit?: number }) {
      src.calls++;
      if (req.startLedger !== undefined && req.startLedger > latestLedger) {
        throw new Error("startLedger must be <= latest ledger");
      }
      const from =
        req.cursor !== undefined
          ? events.findIndex((e) => e.pagingToken === req.cursor) + 1
          : events.findIndex((e) => e.ledger >= req.startLedger!);
      const page = from < 0 ? [] : events.slice(from, from + (req.limit ?? 100));
      return { latestLedger, events: page } as never;
    },
  };
  return src;
}

function rowIds(dbFile: string): string[] {
  const db = openDatabase(dbFile);
  const ids = (db.prepare("SELECT id FROM events ORDER BY id").all() as { id: string }[]).map((r) => r.id);
  db.close();
  return ids;
}

let dir: string;
let dbFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "payflow-indexer-"));
  dbFile = join(dir, "events.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("stableEventKey", () => {
  it("is derived from tx hash + op index + event index only", () => {
    const e = rpcEvent(1000, 3, 2, 7);
    expect(stableEventKey(e)).toBe("tx-1000-3:2:7");
    // Cursor / ordering bookkeeping does not affect the key.
    expect(stableEventKey({ ...e, pagingToken: "other", ledgerClosedAt: "2020-01-01T00:00:00Z" })).toBe("tx-1000-3:2:7");
  });

  it("keeps same-named events in one tx distinct", () => {
    expect(stableEventKey(rpcEvent(1000, 1, 0, 0))).not.toBe(stableEventKey(rpcEvent(1000, 1, 0, 1)));
    expect(stableEventKey(rpcEvent(1000, 1, 0, 0))).not.toBe(stableEventKey(rpcEvent(1000, 1, 1, 0)));
  });

  it("rejects events without a tx hash or well-formed id", () => {
    expect(stableEventKey({ id: "0-0" })).toBeNull();
    expect(stableEventKey({ txHash: "tx", id: "garbage" })).toBeNull();
    expect(parseEvent({ topic: ["charged"], txHash: "tx" })).toBeNull();
  });
});

describe("event schema versions", () => {
  it("keeps legacy v1 events and strips the trailing v2 marker without shifting actor topics", () => {
    const legacy = parseEvent(rpcEvent(900, 1, 0, 0, "charged"));
    const currentRaw = rpcEvent(901, 1, 0, 0, "charged");
    currentRaw.topic = [...currentRaw.topic, "v2"];
    const current = parseEvent(currentRaw);

    expect(legacy).toMatchObject({ event_name: "charged", address: "GUSER90010", schema_version: 1 });
    expect(current).toMatchObject({ event_name: "charged", address: "GUSER90110", schema_version: 2 });
  });

  it("decodes known events through the generated decoders", () => {
    const raw = rpcEvent(920, 1, 0, 0, "charged");
    const decoded = decodeContractEvent(raw);
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({ name: "charged", schemaVersion: 1 });
    expect(decoded!.fields).toMatchObject({ address: "GUSER92010", amount: "100" });

    const v2Raw = rpcEvent(921, 1, 0, 0, "charged");
    v2Raw.topic = [...v2Raw.topic, "v2"];
    const v2Decoded = decodeContractEvent(v2Raw);
    expect(v2Decoded).toMatchObject({ name: "charged", schemaVersion: 2 });
    expect(v2Decoded!.fields).toMatchObject({ address: "GUSER92110", amount: "100" });
  });

  it("routes unrecognized event names to the unknown branch and logs them", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const raw = rpcEvent(930, 1, 0, 0, "totally_new_event");
      expect(decodeContractEvent(raw)).toBeNull();

      const db = openDatabase(dbFile);
      initSchema(db);
      const result = indexEvents(db, new EventDedupCache(), [raw]);
      db.close();

      expect(result.unknown).toBe(1);
      expect(result.written).toBe(0);
      expect(warn).toHaveBeenCalled();
      const logged = warn.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(logged).toContain("totally_new_event");
      expect(logged).toContain("GUSER93010");
    } finally {
      warn.mockRestore();
    }
  });

  it("persists the wire version for legacy and versioned events", () => {
    const db = openDatabase(dbFile);
    initSchema(db);
    const legacy = rpcEvent(910, 1, 0, 0, "charged");
    const current = rpcEvent(911, 1, 0, 0, "charged");
    current.topic = [...current.topic, "v2"];
    const result = indexEvents(db, new EventDedupCache(), [legacy, current]);
    const rows = db.prepare("SELECT schema_version FROM events ORDER BY ledger").all() as { schema_version: number }[];
    db.close();

    expect(result.written).toBe(2);
    expect(rows.map((row) => row.schema_version)).toEqual([1, 2]);
  });
});

/**
 * Storage backends the pollOnce suite runs against (#1484). SQLite always;
 * PostgreSQL when TEST_DATABASE_URL is set (each test gets its own schema).
 */
interface Backend {
  /** Open a fresh store handle on the same underlying database. */
  open(): Promise<IndexerStore>;
  ids(): Promise<string[]>;
  cleanup(): Promise<void>;
}

const backends: Array<[string, () => Backend]> = [
  ["sqlite", () => ({
    open: async () => {
      const store = SqliteStore.open(dbFile);
      await store.init();
      return store;
    },
    ids: async () => rowIds(dbFile),
    cleanup: async () => undefined,
  })],
];

const PG_URL = process.env.TEST_DATABASE_URL;
if (PG_URL) {
  backends.push(["postgres", () => {
    const schema = `payflow_test_${process.pid}_${Math.random().toString(36).slice(2, 10)}`;
    return {
      open: async () => {
        const store = await PostgresStore.connect(PG_URL, { schema });
        await store.init();
        return store;
      },
      ids: async () => {
        const client = new pg.Client({ connectionString: PG_URL });
        await client.connect();
        try {
          const r = await client.query<{ id: string }>(`SELECT id FROM ${schema}.events ORDER BY id COLLATE "C"`);
          return r.rows.map((row) => row.id);
        } finally {
          await client.end();
        }
      },
      cleanup: async () => {
        const client = new pg.Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await client.end();
      },
    };
  }]);
}

describe.each(backends)("pollOnce (%s)", (_name, makeBackend) => {
  // Two same-named events per tx, spread over several ledgers, > one page.
  const source: FakeEvent[] = [];
  for (let ledger = 100; ledger < 100 + 150; ledger++) {
    source.push(rpcEvent(ledger, 1, 0, 0), rpcEvent(ledger, 1, 0, 1));
  }
  const expectedIds = source.map((e) => stableEventKey(e)!).sort();
  const latest = 300;
  let backend: Backend;

  beforeEach(() => {
    backend = makeBackend();
  });

  afterEach(async () => {
    await backend.cleanup();
  });

  it("indexes every source event exactly once across pages", async () => {
    const store = await backend.open();
    const next = await pollOnce(store, 100, new EventDedupCache(), fakeSource(source, latest));
    await store.close();

    expect(next).toBe(latest + 1);
    expect(await backend.ids()).toEqual(expectedIds);
  });

  it("is idempotent across a restart that re-ingests the same range", async () => {
    for (let run = 0; run < 2; run++) {
      // Fresh DB handle + cold in-memory cache each run, same stored cursor.
      const store = await backend.open();
      await pollOnce(store, 100, new EventDedupCache(), fakeSource(source, latest));
      await store.close();
    }
    expect(await backend.ids()).toEqual(expectedIds);
  });

  it("converges on the cursor alone", async () => {
    const store = await backend.open();
    const src = fakeSource(source, latest);

    const a = await pollOnce(store, 100, new EventDedupCache(), src);
    const b = await pollOnce(store, 100, new EventDedupCache(), src);
    expect(b).toBe(a);

    // Caught up: polling from the returned cursor is a fixed point.
    expect(await pollOnce(store, a, new EventDedupCache(), src)).toBe(a);
    expect(await pollOnce(store, a, new EventDedupCache(), src)).toBe(a);

    // RPC failure never moves the cursor.
    const failing: EventSource = { getEvents: async () => { throw new Error("boom"); } };
    expect(await pollOnce(store, 100, new EventDedupCache(), failing)).toBe(100);
    await store.close();

    expect(await backend.ids()).toEqual(expectedIds);
  });

  it("stores meta and the schema version, and re-init is a no-op", async () => {
    const store = await backend.open();
    expect(await store.getMeta("schema_version")).toBe(String(SCHEMA_VERSION));
    expect(await store.getMeta("last_ledger")).toBeNull();
    await store.setMeta("last_ledger", "123");
    await store.setMeta("last_ledger", "456");
    await store.init();
    expect(await store.getMeta("last_ledger")).toBe("456");
    await store.close();
  });

  it("upserts changed rows instead of duplicating them", async () => {
    const store = await backend.open();
    const event = parseEvent(rpcEvent(100, 1, 0, 0))!;
    await store.upsertEvents([event]);
    await store.upsertEvents([{ ...event, amount: "999" }]);
    await store.close();
    expect(await backend.ids()).toEqual([event.id]);
  });
});

describe("materialised current-state tables", () => {
  /** Build an RPC-shaped event with an explicit event name and actor address. */
  function namedEvent(
    ledger: number,
    name: string,
    address: string,
    value: Record<string, unknown> = {},
  ): FakeEvent {
    const e = rpcEvent(ledger, 1, 0, 0, name);
    e.topic = [name, address];
    e.value = value;
    return e;
  }

  function snapshot(dbFile: string, table: string): unknown[] {
    const db = openDatabase(dbFile);
    const rows = db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
    db.close();
    return rows;
  }

  const sequence: FakeEvent[] = [
    namedEvent(100, "subscribed", "GUSER1", { amount: 100, interval: 30 }),
    namedEvent(101, "charged", "GUSER1", { amount: 100 }),
    namedEvent(102, "paused", "GUSER1", {}),
    namedEvent(103, "resumed", "GUSER1", {}),
    namedEvent(104, "charged", "GUSER1", { amount: 100 }),
    namedEvent(105, "cancelled", "GUSER1", {}),
    namedEvent(106, "subscribed", "GUSER2", { amount: 250, interval: 7 }),
  ];

  it("keeps subscriptions and merchants consistent with the ingested events", () => {
    const db = openDatabase(dbFile);
    initSchema(db);
    const result = indexEvents(db, new EventDedupCache(), sequence);
    expect(result.written).toBe(sequence.length);

    const subs = db.prepare("SELECT * FROM subscriptions ORDER BY address").all() as Record<string, unknown>[];
    expect(subs).toHaveLength(2);
    const sub1 = subs.find((s) => s.address === "GUSER1")!;
    const sub2 = subs.find((s) => s.address === "GUSER2")!;
    expect(sub1.status).toBe("cancelled");
    expect(sub2.status).toBe("active");

    const merchants = db.prepare("SELECT * FROM merchants ORDER BY address").all() as Record<string, unknown>[];
    expect(merchants.map((m) => m.address)).toEqual(["GUSER1", "GUSER2"]);
    db.close();
  });

  it("rebuildMaterialisedState reproduces the same state as a fresh replay", () => {
    const db = openDatabase(dbFile);
    initSchema(db);
    indexEvents(db, new EventDedupCache(), sequence);
    const subsBefore = db.prepare("SELECT * FROM subscriptions ORDER BY address").all();
    const merchantsBefore = db.prepare("SELECT * FROM merchants ORDER BY address").all();
    db.close();

    // Rebuild from the stored events and compare against the incremental state.
    const rebuildDb = openDatabase(dbFile);
    rebuildMaterialisedState(rebuildDb);
    const subsAfter = rebuildDb.prepare("SELECT * FROM subscriptions ORDER BY address").all();
    const merchantsAfter = rebuildDb.prepare("SELECT * FROM merchants ORDER BY address").all();
    rebuildDb.close();

    expect(subsAfter).toEqual(subsBefore);
    expect(merchantsAfter).toEqual(merchantsBefore);

    // A fresh database replaying the same events yields identical tables.
    const freshFile = join(dir, "fresh.db");
    const freshDb = openDatabase(freshFile);
    initSchema(freshDb);
    indexEvents(freshDb, new EventDedupCache(), sequence);
    const freshSubs = freshDb.prepare("SELECT * FROM subscriptions ORDER BY address").all();
    const freshMerchants = freshDb.prepare("SELECT * FROM merchants ORDER BY address").all();
    freshDb.close();

    expect(subsAfter).toEqual(freshSubs);
    expect(merchantsAfter).toEqual(freshMerchants);
  });

  it("rolls back the event insert when state application fails", () => {
    const db = openDatabase(dbFile);
    initSchema(db);
    // Force state application to fail by making the subscriptions table read-only
    // via a trigger that aborts on insert.
    db.exec(`
      CREATE TRIGGER fail_subscriptions BEFORE INSERT ON subscriptions
      BEGIN
        SELECT RAISE(ABORT, 'simulated state failure');
      END;
    `);
    const event = namedEvent(200, "subscribed", "GUSER9", { amount: 10, interval: 1 });
    expect(() => indexEvents(db, new EventDedupCache(), [event])).toThrow();
    const count = (db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
    db.close();
    expect(count).toBe(0);
  });
});

describe("pollOnce with a raw DatabaseSync handle", () => {
  it("still accepts the SQLite handle directly (backwards compatible)", async () => {
    const db = openDatabase(dbFile);
    initSchema(db);
    const next = await pollOnce(db, 100, new EventDedupCache(), fakeSource([rpcEvent(100, 1, 0, 0)], 100));
    db.close();
    expect(next).toBe(101);
    expect(rowIds(dbFile)).toEqual([stableEventKey(rpcEvent(100, 1, 0, 0))]);
  });
});

describe("crash recovery between batches", () => {
  /** Source that throws after serving `failAfter` successful pages, simulating a killed process. */
  function crashingSource(events: FakeEvent[], latestLedger: number, failAfter: number): EventSource {
    const inner = fakeSource(events, latestLedger);
    let served = 0;
    return {
      async getEvents(req) {
        if (served >= failAfter) throw new Error("process killed");
        served++;
        return inner.getEvents(req);
      },
    };
  }

  it("commits the cursor atomically with each batch and resumes without gaps or duplicates", async () => {
    const source: FakeEvent[] = [];
    for (let ledger = 100; ledger < 100 + 150; ledger++) {
      source.push(rpcEvent(ledger, 1, 0, 0), rpcEvent(ledger, 1, 0, 1));
    }
    const expectedIds = source.map((e) => stableEventKey(e)!).sort();
    const latest = 300;

    // First run: crash after two committed pages.
    const store1 = SqliteStore.open(dbFile);
    await store1.init();
    await expect(pollOnce(store1, 100, new EventDedupCache(), crashingSource(source, latest, 2))).rejects.toThrow(
      "process killed",
    );
    const cursorAfterCrash = await store1.getMeta("last_ledger");
    await store1.close();

    // The cursor must point at the last fully processed ledger, and every event
    // up to that ledger must already be persisted (no partial batch).
    expect(cursorAfterCrash).not.toBeNull();
    const cursorLedger = Number(cursorAfterCrash);
    expect(cursorLedger).toBeGreaterThan(100);
    const persistedAfterCrash = rowIds(dbFile);
    const expectedUpToCursor = source
      .filter((e) => e.ledger < cursorLedger)
      .map((e) => stableEventKey(e)!)
      .sort();
    expect(persistedAfterCrash).toEqual(expectedUpToCursor);

    // Second run: restart from the stored cursor and finish the range.
    const store2 = SqliteStore.open(dbFile);
    await store2.init();
    const next = await pollOnce(store2, cursorLedger, new EventDedupCache(), fakeSource(source, latest));
    await store2.close();

    expect(next).toBe(latest + 1);
    expect(rowIds(dbFile)).toEqual(expectedIds);
  });

  it("never leaves the cursor ahead of the persisted events", async () => {
    const source = [rpcEvent(100, 1, 0, 0), rpcEvent(101, 1, 0, 0), rpcEvent(102, 1, 0, 0)];
    const store = SqliteStore.open(dbFile);
    await store.init();
    await expect(pollOnce(store, 100, new EventDedupCache(), crashingSource(source, 200, 1))).rejects.toThrow(
      "process killed",
    );
    const cursor = Number(await store.getMeta("last_ledger"));
    await store.close();

    const ids = rowIds(dbFile);
    const persistedLedgers = source.filter((e) => ids.includes(stableEventKey(e)!)).map((e) => e.ledger);
    for (const ledger of persistedLedgers) {
      expect(ledger).toBeLessThan(cursor);
    }
  });
});

describe("cursor migration", () => {
  it("consolidates legacy last_ledger and last_processed_ledger into a single cursor using the safe value", () => {
    const db = openDatabase(dbFile);
    // Simulate a legacy database that still carries both cursor keys.
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, event_name TEXT NOT NULL, address TEXT NOT NULL, amount TEXT,
        ledger INTEGER NOT NULL, timestamp INTEGER NOT NULL, tx_hash TEXT NOT NULL, raw_data TEXT NOT NULL
      );
      INSERT INTO meta (key, value) VALUES ('schema_version', '1');
      INSERT INTO meta (key, value) VALUES ('last_ledger', '150');
      INSERT INTO meta (key, value) VALUES ('last_processed_ledger', '120');
    `);
    db.close();

    // Re-open and run the migration path.
    const migrated = openDatabase(dbFile);
    initSchema(migrated);
    const rows = migrated.prepare("SELECT key, value FROM meta ORDER BY key").all() as { key: string; value: string }[];
    migrated.close();

    const keys = rows.map((r) => r.key);
    expect(keys).not.toContain("last_processed_ledger");
    expect(keys).toContain("last_ledger");
    // The safe value is the lower of the two cursors so no ledger is skipped.
    expect(rows.find((r) => r.key === "last_ledger")?.value).toBe("120");
  });
});

describe.runIf(PG_URL)("PostgresStore migrations", () => {
  it("upgrades a v1 schema to the current version", async () => {
    const schema = `payflow_test_mig_${process.pid}`;
    const client = new pg.Client({ connectionString: PG_URL });
    await client.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
      await client.query(`
        CREATE TABLE ${schema}.meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE ${schema}.events (
          id TEXT PRIMARY KEY, event_name TEXT NOT NULL, address TEXT NOT NULL, amount TEXT,
          ledger BIGINT NOT NULL, timestamp BIGINT NOT NULL, tx_hash TEXT NOT NULL, raw_data TEXT NOT NULL
        );
        INSERT INTO ${schema}.meta VALUES ('schema_version', '1');
      `);

      const store = await PostgresStore.connect(PG_URL!, { schema });
      await store.init();
      expect(await store.getMeta("schema_version")).toBe(String(SCHEMA_VERSION));
      await store.upsertEvents([parseEvent(rpcEvent(100, 1, 0, 0))!]); // needs the v2 columns
      await store.close();

      const cols = await client.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'events'", [schema]);
      expect(cols.rows.map((r) => r.column_name)).toEqual(expect.arrayContaining(["merchant", "fee_amount", "token", "result_code"]));
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await client.end();
    }
  });
});
