/**
 * fee-revenue-report.ts
 *
 * Queries charged events from the indexer SQLite DB and outputs daily/cumulative
 * fee revenue as JSON.
 *
 * Usage:
 *   node --experimental-sqlite scripts/fee-revenue-report.ts \
 *     --db <path-to-indexer.db> [--out report.json] [--format json|csv|table] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *
 * Expected table: events(event_name TEXT, raw_data TEXT, timestamp INTEGER)
 * Charged event data JSON: { fee: "123", ... }
 */

import { logger } from "./logger";
import { openDb, parseCommonFlags, runCli, timestampRangeClause } from "./lib/cli.js";
import { emitReport, renderReport, type Row } from "./lib/report.js";
import { fileURLToPath } from "node:url";

interface EventRow {
  raw_data: string;
  timestamp: number;
}

interface DayRevenue {
  date: string;
  fee_revenue: string;
  charge_count: number;
}

interface Report {
  generated_at: string;
  db: string;
  total_fee_revenue: string;
  days: DayRevenue[];
}

/**
 * Parsed shape of a `charged` event's raw_data payload.
 * Shared with renewal-forecast.ts so both scripts read the same fields.
 */
export interface ChargedEventData {
  user: string;
  amount: string;
  fee: string;
}

/**
 * Parse a `charged` event's raw_data JSON into a normalized shape.
 * Returns null for malformed rows so callers can skip them.
 */
export function parseChargedEvent(rawData: string): ChargedEventData | null {
  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>;
    return {
      user: String(parsed.user ?? ""),
      amount: String(parsed.amount ?? "0"),
      fee: String(parsed.fee ?? "0"),
    };
  } catch {
    return null;
  }
}

function toDateStr(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function main() {
  const flags = parseCommonFlags(process.argv.slice(2), {
    formats: ["json", "csv", "table"],
    defaultFormat: "json",
    dbRequired: true,
  });
  const dbPath = flags.db!;
  const db = openDb(dbPath);

  const range = timestampRangeClause(flags);
  const rows = db
    .prepare(
      `SELECT raw_data, timestamp FROM events WHERE event_name = 'charged'${range.sql} ORDER BY timestamp ASC`,
    )
    .all(...range.params) as unknown as EventRow[];

  db.close();

  const byDay = new Map<string, { fee: bigint; count: number }>();

  for (const row of rows) {
    const parsed = parseChargedEvent(row.raw_data);
    let fee = 0n;
    if (parsed) {
      try {
        fee = BigInt(parsed.fee);
      } catch {
        /* skip malformed fee values */
      }
    }

    const date = toDateStr(row.timestamp);
    const entry = byDay.get(date) ?? { fee: 0n, count: 0 };
    entry.fee += fee;
    entry.count += 1;
    byDay.set(date, entry);
  }

  let cumulative = 0n;
  const days: DayRevenue[] = [];
  for (const [date, { fee, count }] of [...byDay.entries()].sort()) {
    cumulative += fee;
    days.push({ date, fee_revenue: fee.toString(), charge_count: count });
  }

  const report: Report = {
    generated_at: new Date().toISOString(),
    db: dbPath,
    total_fee_revenue: cumulative.toString(),
    days,
  };

  emitReport(
    renderReport(
      {
        json: report,
        columns: [{ key: "date" }, { key: "fee_revenue" }, { key: "charge_count" }],
        rows: days as unknown as Row[],
      },
      flags.format,
    ),
    flags.out,
  );
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) void runCli(main, (m) => logger.error(m));
