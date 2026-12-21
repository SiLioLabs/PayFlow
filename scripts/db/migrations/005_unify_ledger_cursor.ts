import type { Migration } from './types';

/**
 * Migration 005: Unify the indexer's two ledger cursors.
 *
 * Historically the indexer stored two cursor keys in the `meta` table:
 *   - `last_ledger`           — the highest ledger seen by the poller
 *   - `last_processed_ledger` — the highest ledger whose events were fully
 *                               committed to the database
 *
 * These were written in separate statements (and the cursor was saved outside
 * the transaction that upserted the events), so after a crash the two values
 * could disagree and it was unclear which one was authoritative.
 *
 * This migration consolidates them into a single authoritative cursor key,
 * `last_processed_ledger`, whose semantics are: "the last ledger that has been
 * fully processed and committed". When both keys exist we keep the safe
 * (minimum) value so that no events are skipped; the redundant `last_ledger`
 * key is then deleted.
 *
 * The migration is idempotent and forward-only.
 */
const migration: Migration = {
  version: 5,
  name: '005_unify_ledger_cursor',
  up: async (db) => {
    // Read both cursor values (if present). `meta` is a simple key/value table
    // with columns (key, value); values are stored as text.
    const rows = await db.all<{ key: string; value: string | null }>(
      `SELECT key, value FROM meta WHERE key IN ('last_ledger', 'last_processed_ledger')`
    );

    const values = new Map<string, string | null>();
    for (const row of rows) {
      values.set(row.key, row.value);
    }

    const hasLastLedger = values.has('last_ledger');
    const hasLastProcessed = values.has('last_processed_ledger');

    const parse = (raw: string | null | undefined): number | null => {
      if (raw === null || raw === undefined) return null;
      const trimmed = String(raw).trim();
      if (trimmed === '') return null;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    };

    const lastLedger = parse(values.get('last_ledger'));
    const lastProcessed = parse(values.get('last_processed_ledger'));

    // Choose the safe/minimum of the existing values so that no events are
    // skipped. If only one exists, use it. If neither exists, there is nothing
    // to consolidate.
    let consolidated: number | null = null;
    if (lastLedger !== null && lastProcessed !== null) {
      consolidated = Math.min(lastLedger, lastProcessed);
    } else if (lastLedger !== null) {
      consolidated = lastLedger;
    } else if (lastProcessed !== null) {
      consolidated = lastProcessed;
    }

    if (consolidated !== null) {
      // Upsert the single authoritative cursor key.
      await db.run(
        `INSERT INTO meta (key, value) VALUES ('last_processed_ledger', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [String(consolidated)]
      );
    }

    // Remove the redundant cursor key. Idempotent: no-op if already absent.
    if (hasLastLedger) {
      await db.run(`DELETE FROM meta WHERE key = 'last_ledger'`);
    }

    // Defensive: if `last_processed_ledger` existed but was unparseable and
    // `last_ledger` was valid, the upsert above already fixed it. If both were
    // unparseable, leave the existing row untouched rather than corrupting it.
    void hasLastProcessed;
  },
};

export default migration;