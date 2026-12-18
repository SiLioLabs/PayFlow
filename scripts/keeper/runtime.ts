import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Networks, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { MultiEndpointServer } from "../rpc-client.js";
import { stopMetricsServer, incrementDlqSize } from "../metrics-server.js";
import { logger as rootLogger } from "../logger.js";
import { log } from "../utils/log.js";
import {
  ConfigSchema, formatConfigErrors, logDeprecationWarnings, mainnetGateError,
  normalizeEnv, publicKeyMismatchError, redactSecret,
} from "../config.js";
import type { CandidateRecord } from "../lib/dry-run-stats.js";
import { CHARGE_RESULT_NAMES as CHARGE_RESULT_NAMES_EXPORT, decodeChargeResults } from "../lib/charge-results.js";
import { ShutdownCoordinator } from "../lib/shutdown.js";
export { installShutdownSignals } from "../lib/shutdown.js";
export type { CleanupResult } from "../lib/shutdown.js";
export { redactSecret };

// ── Configuration ────────────────────────────────────────────────────────────

export const RPC_URL = process.env.RPC_URL || "https://soroban-testnet.stellar.org";
export const CONTRACT_ID = process.env.CONTRACT_ID || "";
export const NETWORK_PASSPHRASE = (process.env.NETWORK_PASSPHRASE ??
  Networks.TESTNET) as string;
export const DRY_RUN =
  process.env.DRY_RUN === "true" || process.argv.slice(2).includes("--dry-run");
export const KEEPER_PUBLIC_KEY = process.env.KEEPER_PUBLIC_KEY || "";
export const KEEPER_SECRET = process.env.SECRET_KEY || process.env.KEEPER_SECRET || "";
export const SCRIPT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

/**
 * BATCH_SIZE resolution — kept in sync with the on-chain `get_max_batch_size`
 * value (and with batch-optimizer.ts's MAX_BATCH_SIZE handling) so the legacy
 * paging path can never request a page larger than the contract will accept.
 *
 * `ENV_BATCH_SIZE` is the raw operator-supplied override, if any.
 * `BATCH_SIZE` starts as the env override (or the fallback default) and is
 * narrowed down to the live on-chain max once `resolveBatchSize()` runs at
 * startup. It is intentionally `let`, not `const`, so `main()` can tighten it
 * before any charge cycle begins.
 */
export const ENV_BATCH_SIZE = process.env.BATCH_SIZE ? Number(process.env.BATCH_SIZE) : undefined;
export const DEFAULT_BATCH_SIZE = 50; // Mirrors the contract's own MAX_BATCH_SIZE default.
export const BATCH_SIZE_CEILING = 200; // Mirrors the contract's MAX_BATCH_SIZE_CEILING.
export let BATCH_SIZE =
  ENV_BATCH_SIZE && ENV_BATCH_SIZE > 0
    ? Math.min(BATCH_SIZE_CEILING, Math.max(1, ENV_BATCH_SIZE))
    : DEFAULT_BATCH_SIZE;

export const INTERVAL_SECONDS = Math.max(Number(process.env.INTERVAL_SECONDS) || 3600, 1);

/**
 * Graceful-shutdown deadline (ms): the maximum time SIGTERM/SIGINT handling
 * may spend draining in-flight batches and flushing the DLQ + metrics before
 * the keeper logs the timeout and exits non-zero. The default (50s) is
 * deliberately below the 60s `stop_grace_period` in scripts/docker-compose.yml
 * so the keeper reports its own timeout instead of being SIGKILLed first.
 * Invalid or non-positive values fall back to the default — parsed locally,
 * like INTERVAL_SECONDS, rather than via the config.ts zod schema (the keeper
 * does its own config clamping, see docs/KEEPER.md).
 */
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 50_000;
export const SHUTDOWN_TIMEOUT_MS = (() => {
  const raw = process.env.SHUTDOWN_TIMEOUT_MS;
  if (!raw) return DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_SHUTDOWN_TIMEOUT_MS;
})();
export const REPORT_DIR = process.env.REPORT_DIR ?? path.join(SCRIPT_DIR, "data", "benchmarks");
export const INDEXER_DB_PATH = path.resolve(
  process.env.INDEXER_DB_PATH ?? "data/events.db",
);
export const USE_LEGACY_PAGING = process.env.KEEPER_USE_LEGACY_PAGING === "true";

/** `--max-batches=N`: process at most N batches in total, then exit. */
export const MAX_BATCHES = (() => {
  const arg = process.argv.slice(2).find((a) => a.startsWith("--max-batches="));
  if (!arg) return undefined;
  const n = Number(arg.slice("--max-batches=".length));
  return Number.isInteger(n) && n > 0 ? n : undefined;
})();
export let batchesProcessed = 0;
export function markBatchProcessed(): void { batchesProcessed++; }
export function setBatchSize(size: number): void { BATCH_SIZE = size; }

export function batchBudgetExhausted(): boolean {
  return MAX_BATCHES !== undefined && batchesProcessed >= MAX_BATCHES;
}

export const server = new MultiEndpointServer();

// ── Logger ────────────────────────────────────────────────────────────────────

/**
 * Child logger with required context fields bound. CONTRACT_ID and RPC_URL are
 * intentionally included; KEEPER_SECRET is never logged.
 * The `mode` field is set after DRY_RUN is known.
 */
export const logger = rootLogger.child({
  script: "keeper",
  contract: CONTRACT_ID,
  rpc: RPC_URL,
});

// ── Graceful shutdown ────────────────────────────────────────────────────────

/**
 * Module-level shutdown coordinator so both paging loops can consult
 * `shutdown.shutdownRequested` without threading state through every call.
 * The deadline timer only starts once a signal arrives; importing this file
 * (e.g. from tests) schedules nothing.
 *
 * On timeout the keeper logs what is still pending, flushes the DLQ one last
 * time and exits non-zero — unfinished work is never reported as completed.
 */
export const shutdown = new ShutdownCoordinator({
  timeoutMs: SHUTDOWN_TIMEOUT_MS,
  logger,
  onTimeout: (info) => {
    logger.error("Forcing exit after shutdown timeout", info);
    flushDlq();
    // Best-effort metrics stop, then exit regardless so the shutdown stays
    // bounded even if the metrics server refuses to close.
    void stopMetricsServer().finally(() => process.exit(1));
  },
});

/**
 * Batch-scheduling gate consulted before every batch/page in both paging
 * paths. Once a shutdown signal has been received the keeper must not start
 * another batch; the batch already in flight runs to completion because the
 * cycle is awaited during the drain (submission + recording stay paired).
 */
export function canScheduleNextBatch(
  coordinator: Pick<ShutdownCoordinator, "shutdownRequested">,
): boolean {
  return !coordinator.shutdownRequested;
}

// ── Validation ───────────────────────────────────────────────────────────────

export function validateEnv(): void {
  const normalizedEnv = normalizeEnv(process.env);
  const schema = DRY_RUN
    ? ConfigSchema.extend({
        SECRET_KEY: ConfigSchema.shape.SECRET_KEY.optional(),
      })
    : ConfigSchema;
  const result = schema.safeParse({
    ...normalizedEnv,
    RPC_URL: normalizedEnv.RPC_URL || RPC_URL,
    BATCH_SIZE: normalizedEnv.BATCH_SIZE || String(DEFAULT_BATCH_SIZE),
    INTERVAL_SECONDS: normalizedEnv.INTERVAL_SECONDS || "3600",
  });
  logDeprecationWarnings();

  const errors = result.success
    ? []
    : formatConfigErrors(result.error).map((error) =>
        error.replace(/^✗ SECRET_KEY:/, "✗ SECRET_KEY (or KEEPER_SECRET):"),
      );
  if (!KEEPER_PUBLIC_KEY) {
    errors.push("✗ KEEPER_PUBLIC_KEY: KEEPER_PUBLIC_KEY is required");
  }

  // Signer sanity check (ported from the retired root keeper-config.ts):
  // a KEEPER_PUBLIC_KEY that does not match the signing secret is caught at
  // startup instead of at transaction signing time.
  const mismatch = publicKeyMismatchError(
    normalizedEnv.SECRET_KEY,
    KEEPER_PUBLIC_KEY,
  );
  if (mismatch) {
    errors.push(`✗ KEEPER_PUBLIC_KEY: ${mismatch}`);
  }

  // Mainnet safeguard (ported from the retired root keeper-config.ts):
  // the public-network passphrase requires an explicit ALLOW_MAINNET=true.
  // The normalized env is used so the deprecated NETWORK_PASSTHRASE alias is
  // covered by the gate too.
  const gateError = mainnetGateError(
    normalizedEnv.NETWORK_PASSPHRASE ?? NETWORK_PASSPHRASE,
    normalizedEnv.ALLOW_MAINNET === "true",
  );
  if (gateError) {
    errors.push(`✗ ALLOW_MAINNET: ${gateError}`);
  }

  if (errors.length > 0) {
    console.error("Error: Invalid keeper configuration:");
    for (const err of errors) console.error(`  - ${err}`);
    console.error(
      "\nUsage: CONTRACT_ID=... KEEPER_PUBLIC_KEY=... tsx keeper.ts [--once]",
    );
    console.error(
      "   or: CONTRACT_ID=... DRY_RUN=true KEEPER_PUBLIC_KEY=... tsx keeper.ts --once\n",
    );
    process.exit(1);
  }
}

export function showHelp(): void {
  console.log(`
PayFlow Keeper Bot

Usage:
  CONTRACT_ID=... KEEPER_PUBLIC_KEY=... tsx keeper.ts [options]
  CONTRACT_ID=... DRY_RUN=true KEEPER_PUBLIC_KEY=... tsx keeper.ts [options]

Options:
  --once             Run a single charge cycle and exit.
  --dry-run          Same as DRY_RUN=true.
  --max-batches=N    Process at most N batches, then exit (implies --once).
  --help, -h         Show this help message.

Environment Variables:
  CONTRACT_ID           Required. Deployed FlowPay contract ID.
  KEEPER_PUBLIC_KEY     Required. Source account public key (must be funded on the network).
  KEEPER_SECRET         Required for live mode. Secret key to sign transactions.
  DRY_RUN               Set to "true" for dry-run simulation mode (no transactions submitted).
  RPC_URL               Optional. Soroban RPC endpoint (default: testnet).
  NETWORK_PASSPHRASE    Optional. Network passphrase (default: Testnet).
  ALLOW_MAINNET         Set to "true" to confirm mainnet use. Startup fails if
                        NETWORK_PASSPHRASE is the mainnet passphrase and this
                        is not "true".
  BATCH_SIZE            Optional. Subscribers per page for legacy paging
                        (default: on-chain max via get_max_batch_size,
                        falling back to 50). Always clamped to the live
                        on-chain max and to the 200 hard ceiling.
  INTERVAL_SECONDS      Optional. Seconds between cycles (default: 3600).
  LOG_LEVEL             Optional. Minimum log level: debug|info|warn|error (default: info).
  REPORT_DIR            Optional. Directory where dry-run reports and the live-cycle
                        pointer file are written (default: <script_dir>/data/benchmarks).
  INDEXER_DB_PATH       Optional. Indexer SQLite database used to discover
                        additional subscriptions (default: data/events.db).
  KEEPER_USE_LEGACY_PAGING  Optional. Set to "true" to use legacy sequential
                        offset-based paging instead of grace-urgency-ordered
                        optimized batches (default: false).

Caveats:
  Dry-run results may differ from actual charges — allowance changes, contract
  pause state, or timing between simulation and submission can all cause
  discrepancies. The get_batch_charge_estimate function used in dry-run mode
  does not check token allowances or contract pause state.
  `);
  process.exit(0);
}

// ── SDK Helpers ──────────────────────────────────────────────────────────────

export function addressVal(addr: string): xdr.ScVal {
  return nativeToScVal(Address.fromString(addr), { type: "address" });
}

export function stroopsToXlm(stroops: bigint | string): string {
  const value = typeof stroops === "bigint" ? Number(stroops) : Number(stroops);
  return (value / 10_000_000).toFixed(7);
}

/**
 * `ChargeResult` variant names, in the declaration order of
 * `contract/src/batch.rs`.
 *
 * The table itself lives in `lib/charge-results.ts` so the keeper, the DLQ
 * replayer and the tests all decode the same way.
 */
export const CHARGE_RESULT_NAMES = CHARGE_RESULT_NAMES_EXPORT;

/**
 * Decode a `Vec<ChargeResult>` (or `Vec<ChargeSimResult>`) from an ScVal
 * return value.
 *
 * Each enum variant is encoded as an `scvU32` discriminant, so the discriminant
 * is mapped back to its variant name here. See `lib/charge-results.ts` and
 * `docs/CHARGE-RESULTS.md`.
 */
export function decodeEnumVec(retval: xdr.ScVal): string[] {
  return decodeChargeResults(retval);
}

// ── File I/O Helpers ─────────────────────────────────────────────────────────

/**
 * Write JSON to filePath, creating parent directories as needed.
 * Wraps all I/O in try/catch — a write failure logs a warning but never crashes
 * the keeper.
 */
export function writeJsonFile(filePath: string, data: unknown): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (err) {
    logger.warn(`Failed to write ${filePath}`, {
      path: filePath,
      error: err instanceof Error ? err.message : String(err),
    });
    log(
      DRY_RUN,
      `WARNING: failed to write ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Read and JSON-parse a file. Returns null on any error (missing, invalid JSON, etc.). */
export function readJsonFile<T = unknown>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export interface DlqEntry {
  timestamp: string;
  offset: number;
  limit: number;
  users: string[];
  error: string;
  tx_xdr: string | null;
  attempts: number;
  ledger?: number;
}

/** Resolve the DLQ path once so writes and the shutdown flush agree. */
function dlqFilePath(): string {
  return path.resolve(
    process.cwd(),
    process.env.DLQ_FILE || "dlq/failed-batches.jsonl",
  );
}

export function writeDlqEntry(entry: DlqEntry): void {
  const dlqFile = dlqFilePath();
  try {
    fs.mkdirSync(path.dirname(dlqFile), { recursive: true });
    fs.appendFileSync(dlqFile, JSON.stringify(entry) + "\n", "utf8");
    incrementDlqSize();
  } catch (err) {
    log(DRY_RUN, `WARNING: failed to write DLQ: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Flush the DLQ to durable storage before the process exits.
 *
 * Rows are written synchronously by `writeDlqEntry`, so this fsyncs the file
 * (via the same `DLQ_FILE` path resolution) to guarantee the bytes reach the
 * OS before shutdown completes. A missing file means nothing to flush; a
 * flush failure is logged as a warning, matching the write path — it never
 * crashes the keeper.
 */
export function flushDlq(): void {
  const dlqFile = dlqFilePath();
  try {
    if (!fs.existsSync(dlqFile)) return;
    const fd = fs.openSync(dlqFile, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    logger.info("DLQ flushed", { path: dlqFile });
  } catch (err) {
    logger.warn("Failed to flush DLQ", {
      path: dlqFile,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ── Report types ─────────────────────────────────────────────────────────────

/**
 * Small pointer file overwritten after every successful live cycle.
 * Path: REPORT_DIR/keeper-latest-live.json
 */
export interface LatestLiveRecord {
  timestamp: string;
  contractId: string;
  totalChecked: number;
  totalCharged: number;
  totalVolume: string;
  totalSkips: number;
}

/** Shape written to REPORT_DIR/keeper-dryrun-report-<timestamp>.json */
export interface DryRunReport {
  timestamp: string;
  mode: "dry-run";
  contractId: string;
  rpcUrl: string;
  /** Which batch-formation path was used: optimized (grace-urgency) or legacy (sequential). */
  pagingMode: "optimized" | "legacy";
  estimatedOutcomes: {
    totalChecked: number;
    totalCharged: number;
    totalVolumeStroops: string;
    skipCounts: Record<string, number>;
  };
  /** Lapsed-vs-charged metrics by urgency bucket. */
  graceMetrics: {
    urgentCharged: number;
    urgentLapsed: number;
    normalCharged: number;
    normalLapsed: number;
  };
  candidates: CandidateRecord[];
  lastLiveCycle: LatestLiveRecord | null;
  comparison: {
    checkedDelta: number;
    chargedDelta: number;
    volumeDelta: string;
    lastLiveAgeMs: number;
    lastLiveAgeHuman: string;
  } | null;
  errors: string[];
}

