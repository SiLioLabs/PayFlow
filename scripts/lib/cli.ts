/**
 * lib/cli.ts: shared flag parsing for the reporting scripts.
 *
 * Common flags:
 *   --db <path>             SQLite indexer database (optionally falling back to an env var)
 *   --from YYYY-MM-DD       Inclusive start of the range (UTC)
 *   --to   YYYY-MM-DD       Inclusive end of the range (UTC)
 *   --format <name>         Output format (each script lists what it supports)
 *   --out <path>            Write the report to a file instead of stdout
 *   --help, -h              Print usage and exit 0
 *
 * Exit codes: EXIT_OK (0) success, EXIT_ERROR (1) runtime or validation failure.
 * Scripts keep their existing messages; only the plumbing is shared.
 */

import { DatabaseSync } from "node:sqlite";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;

/** A user-facing failure. `runCli` prints the message and sets the exit code. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT_ERROR
  ) {
    super(message);
    this.name = "CliError";
  }
}

/** Value following `flag`, or undefined when the flag is absent or last. */
export function getFlag(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx !== -1 ? argv[idx + 1] : undefined;
}

export function hasFlag(argv: readonly string[], flag: string): boolean {
  return argv.includes(flag);
}

export interface CommonFlagSpec {
  /** Formats the script supports, in help order. */
  formats?: readonly string[];
  /** Default when --format is absent. */
  defaultFormat?: string;
  /** Environment variable consulted when --db is absent. */
  dbEnv?: string;
  /** Default database path when neither --db nor the env var is set. */
  dbDefault?: string;
  /** Fail with "--db <path> required" when no database can be resolved. */
  dbRequired?: boolean;
}

export interface CommonFlags {
  db?: string;
  /** Start of range, unix seconds (inclusive). */
  fromSec?: number;
  /** End of range, unix seconds (exclusive; the whole `--to` day is included). */
  toSecExclusive?: number;
  from?: string;
  to?: string;
  format: string;
  out?: string;
  help: boolean;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_SECONDS = 86_400;

/** Parse a YYYY-MM-DD UTC day to unix seconds at 00:00:00. */
export function parseDay(value: string, flag: string): number {
  if (!DAY_RE.test(value)) {
    throw new CliError(`Invalid ${flag} value: ${value}. Expected YYYY-MM-DD.`);
  }
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new CliError(`Invalid ${flag} value: ${value}. Not a real calendar date.`);
  }
  return Math.floor(ms / 1000);
}

/** Parse the common flags, validating each. Throws CliError on bad input. */
export function parseCommonFlags(argv: readonly string[], spec: CommonFlagSpec = {}): CommonFlags {
  const help = hasFlag(argv, "--help") || hasFlag(argv, "-h");

  const db =
    getFlag(argv, "--db") ??
    (spec.dbEnv ? process.env[spec.dbEnv] : undefined) ??
    spec.dbDefault;
  if (spec.dbRequired && !db && !help) throw new CliError("--db <path> required");

  const formats = spec.formats ?? [];
  const format = getFlag(argv, "--format") ?? spec.defaultFormat ?? "json";
  if (formats.length > 0 && !formats.includes(format)) {
    throw new CliError(`--format must be one of: ${formats.join(", ")}`);
  }

  const from = getFlag(argv, "--from");
  const to = getFlag(argv, "--to");
  const fromSec = from !== undefined ? parseDay(from, "--from") : undefined;
  const toSecExclusive = to !== undefined ? parseDay(to, "--to") + DAY_SECONDS : undefined;
  if (fromSec !== undefined && toSecExclusive !== undefined && fromSec >= toSecExclusive) {
    throw new CliError(`--from ${from} is after --to ${to}`);
  }

  return { db, from, to, fromSec, toSecExclusive, format, out: getFlag(argv, "--out"), help };
}

/**
 * SQL fragment and parameters restricting a `timestamp` column to the range.
 * Empty when no range was given, so default queries are unchanged.
 */
export function timestampRangeClause(
  flags: Pick<CommonFlags, "fromSec" | "toSecExclusive">,
  column = "timestamp"
): { sql: string; params: number[] } {
  const parts: string[] = [];
  const params: number[] = [];
  if (flags.fromSec !== undefined) {
    parts.push(`${column} >= ?`);
    params.push(flags.fromSec);
  }
  if (flags.toSecExclusive !== undefined) {
    parts.push(`${column} < ?`);
    params.push(flags.toSecExclusive);
  }
  return { sql: parts.map((p) => ` AND ${p}`).join(""), params };
}

/** Open the SQLite database, turning failures into a CliError. */
export function openDb(path: string): DatabaseSync {
  try {
    return new DatabaseSync(path, { open: true });
  } catch (err) {
    throw new CliError(`Failed to open database at ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Run a script's main(). CliError prints its message and sets the exit code;
 * other errors print the message and exit with EXIT_ERROR.
 */
export async function runCli(
  main: () => void | Promise<void>,
  log: (message: string) => void = (m) => console.error(m)
): Promise<void> {
  try {
    await main();
  } catch (err) {
    if (err instanceof CliError) {
      log(err.message);
      process.exitCode = err.exitCode;
    } else {
      log(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = EXIT_ERROR;
    }
  }
}
