#!/usr/bin/env tsx
/**
 * keeper.ts — PayFlow Keeper Bot
 *
 * Processes recurring payments on a regular interval. It uses batch_charge()
 * when keeper tips are disabled and charge_with_tip() for due legacy
 * subscriptions when the protocol tip is enabled.
 * Supports dry-run mode via DRY_RUN=true env var for simulation without state changes.
 *
 * Usage:
 *   CONTRACT_ID=... KEEPER_PUBLIC_KEY=... tsx keeper.ts
 *   CONTRACT_ID=... KEEPER_PUBLIC_KEY=... KEEPER_SECRET=... tsx keeper.ts
 *   CONTRACT_ID=... DRY_RUN=true KEEPER_PUBLIC_KEY=... tsx keeper.ts --once
 *   CONTRACT_ID=... KEEPER_PUBLIC_KEY=... tsx keeper.ts --dry-run --max-batches=2
 *
 * Environment Variables:
 *   CONTRACT_ID           Required. Deployed FlowPay contract ID.
 *   KEEPER_PUBLIC_KEY     Required. Source account public key (must be funded on network).
 *   KEEPER_SECRET         Required in live mode. Secret key to sign transactions.
 *   DRY_RUN               Set to "true" to run in dry-run simulation mode.
 *   RPC_URL               Optional. Soroban RPC endpoint (default: testnet).
 *   NETWORK_PASSPHRASE    Optional. Network passphrase (default: Testnet).
 *   BATCH_SIZE            Optional. Subscribers per page for legacy paging
 *                         (default: on-chain max via get_max_batch_size,
 *                         falling back to 50 if the RPC read fails). Always
 *                         clamped to the live on-chain max (see
 *                         get_max_batch_size) and to the hard ceiling of 200,
 *                         so a misconfigured value can never trigger the
 *                         contract's BatchTooLarge panic.
 *   INTERVAL_SECONDS      Optional. Loop interval, and the longest sleep between
 *                         cycles (default: 3600). The loop wakes earlier when a
 *                         subscription comes due sooner (get_charges_due_between).
 *   SCHEDULE_SCAN_MAX_PAGES Optional. Index pages scanned per scheduling decision
 *                         (default: 20, i.e. up to 1000 subscriber slots).
 *   REPORT_DIR            Optional. Directory for dry-run reports and live-cycle pointer
 *                         (default: <script_dir>/data/benchmarks).
 *   KEEPER_USE_LEGACY_PAGING  Optional. Set to "true" to use legacy sequential
 *                         offset-based paging instead of grace-urgency-ordered
 *                         optimized batches (default: false, i.e. optimized).
 *   SHUTDOWN_TIMEOUT_MS  Optional. Graceful-shutdown deadline in ms
 *                         (default: 50000). On SIGTERM/SIGINT the keeper stops
 *                         scheduling batches, drains the batch in flight,
 *                         flushes the DLQ and metrics, then exits. If the
 *                         drain exceeds this deadline the keeper logs the
 *                         timeout and exits non-zero instead of hanging.
 *
 * Flags:
 *   --once             Run a single cycle and exit.
 *   --dry-run          Same as DRY_RUN=true.
 *   --max-batches=N    Process at most N batches, then exit (implies --once).
 *   --help, -h         Show this help message.
 *
 * Graceful shutdown:
 *   SIGTERM and SIGINT are handled the same way (see docs/KEEPER.md,
 *   "Graceful shutdown"): no new batch is scheduled after the signal, the
 *   in-flight batch finishes submitting and recording, the DLQ is flushed and
 *   the metrics server is stopped — all within SHUTDOWN_TIMEOUT_MS. Repeated
 *   signals never duplicate the cleanup.
 *
 * Caveats:
 *   - Dry-run simulation results may differ from actual charges due to
 *     allowance changes, contract pause state, or timing between simulation
 *     and submission.
 *   - Unlike real batch_charge, get_batch_charge_estimate does not check
 *     contract pause state or token allowances — it only checks subscription
 *     state, interval, and grace period.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { MultiEndpointServer } from "./rpc-client.js";
import { buildOptimizedBatches } from "./batch-optimizer.js";
import {
  startMetricsServer,
  stopMetricsServer,
  incrementDlqSize,
  recordBatchCharge,
  recordChargeResults,
  recordTypedChargeResults,
  recordKeeperTip,
  recordIndividualCharge,
  incrementCycles,
  setActiveSubscribers,
} from "./metrics-server.js";
import { createContractVersionFetcher, startBuildInfoRefresh } from "./lib/build-info.js";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { logger as rootLogger } from "./logger.js";
import { log } from "./utils/log.js";
import {
  ConfigSchema,
  formatConfigErrors,
  logDeprecationWarnings,
  mainnetGateError,
  normalizeEnv,
  publicKeyMismatchError,
  redactSecret,
} from "./config.js";
import {
  addPageTally,
  tallyChargeResults,
  type CandidateRecord,
} from "./lib/dry-run-stats.js";
import {
  CHARGE_RESULT_NAMES as CHARGE_RESULT_NAMES_EXPORT,
  decodeChargeResults,
} from "./lib/charge-results.js";
import {
  ShutdownCoordinator,
  installShutdownSignals,
  registerCleanupHook,
  requestShutdown,
  EXIT_FAILURE,
  EXIT_OK,
  type CleanupResult,
} from "./lib/shutdown.js";
import { createCoordinator } from "./lib/keeper-coordinator.js";
import { calculateKeeperTip } from "./lib/keeper-tip.js";
import {
  selectDueByIdSubscriptions,
  type ByIdSubscriptionCandidate,
} from "./lib/subscription-scheduling.js";

// ── Configuration ────────────────────────────────────────────────────────────

const RPC_URL = process.env.RPC_URL || "https://soroban-testnet.stellar.org";
const CONTRACT_ID = process.env.CONTRACT_ID || "";
const NETWORK_PASSPHRASE = (process.env.NETWORK_PASSPHRASE ??
  Networks.TESTNET) as string;
const DRY_RUN =
  process.env.DRY_RUN === "true" || process.argv.slice(2).includes("--dry-run");
const KEEPER_PUBLIC_KEY = process.env.KEEPER_PUBLIC_KEY || "";
const KEEPER_SECRET = process.env.SECRET_KEY || process.env.KEEPER_SECRET || "";
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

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
const ENV_BATCH_SIZE = process.env.BATCH_SIZE ? Number(process.env.BATCH_SIZE) : undefined;
const DEFAULT_BATCH_SIZE = 50; // Mirrors the contract's own MAX_BATCH_SIZE default.
const BATCH_SIZE_CEILING = 200; // Mirrors the contract's MAX_BATCH_SIZE_CEILING.
let BATCH_SIZE =
  ENV_BATCH_SIZE && ENV_BATCH_SIZE > 0
    ? Math.min(BATCH_SIZE_CEILING, Math.max(1, ENV_BATCH_SIZE))
    : DEFAULT_BATCH_SIZE;

const INTERVAL_SECONDS = Math.max(Number(process.env.INTERVAL_SECONDS) || 3600, 1);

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
const SHUTDOWN_TIMEOUT_MS = (() => {
  const raw = process.env.SHUTDOWN_TIMEOUT_MS;
  if (!raw) return DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_SHUTDOWN_TIMEOUT_MS;
})();
const REPORT_DIR = process.env.REPORT_DIR ?? path.join(SCRIPT_DIR, "data", "benchmarks");
const USE_LEGACY_PAGING = process.env.KEEPER_USE_LEGACY_PAGING === "true";

/** `--max-batches=N`: process at most N batches in total, then exit. */
const MAX_BATCHES = (() => {
  const arg = process.argv.slice(2).find((a) => a.startsWith("--max-batches="));
  if (!arg) return undefined;
  const n = Number(arg.slice("--max-batches=".length));
  return Number.isInteger(n) && n > 0 ? n : undefined;
})();
let batchesProcessed = 0;

function batchBudgetExhausted(): boolean {
  return MAX_BATCHES !== undefined && batchesProcessed >= MAX_BATCHES;
}

const server = new MultiEndpointServer();

// ── Logger ────────────────────────────────────────────────────────────────────

/**
 * Child logger with required context fields bound. CONTRACT_ID and RPC_URL are
 * intentionally included; KEEPER_SECRET is never logged.
 * The `mode` field is set after DRY_RUN is known.
 */
const logger = rootLogger.child({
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
    void requestShutdown(EXIT_FAILURE, "shutdown timeout", logger);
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

function validateEnv(): boolean {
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
    logger.error("Invalid keeper configuration", { errors });
    logger.error(
      "Usage: CONTRACT_ID=... KEEPER_PUBLIC_KEY=... tsx keeper.ts [--once] (or DRY_RUN=true ... --once)",
    );
    return false;
  }
  return true;
}

async function showHelp(): Promise<void> {
  process.stdout.write(`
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
  KEEPER_USE_LEGACY_PAGING  Optional. Set to "true" to use legacy sequential
                        offset-based paging instead of grace-urgency-ordered
                        optimized batches (default: false).

Caveats:
  Dry-run results may differ from actual charges — allowance changes, contract
  pause state, or timing between simulation and submission can all cause
  discrepancies. The get_batch_charge_estimate function used in dry-run mode
  does not check token allowances or contract pause state.
  \n`);
  await requestShutdown(EXIT_OK, "help", logger);
}

// ── SDK Helpers ──────────────────────────────────────────────────────────────

function addressVal(addr: string): xdr.ScVal {
  return nativeToScVal(Address.fromString(addr), { type: "address" });
}

function stroopsToXlm(stroops: bigint | string): string {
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
function writeJsonFile(filePath: string, data: unknown): void {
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
function readJsonFile<T = unknown>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

interface DlqEntry {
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

function writeDlqEntry(entry: DlqEntry): void {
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
interface LatestLiveRecord {
  timestamp: string;
  contractId: string;
  totalChecked: number;
  totalCharged: number;
  totalVolume: string;
  totalTipStroops: string;
  totalSkips: number;
}

/** Shape written to REPORT_DIR/keeper-dryrun-report-<timestamp>.json */
interface DryRunReport {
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
    totalTipStroops: string;
    keeperTipBps: number;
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

// ── Contract Reads ───────────────────────────────────────────────────────────

async function getSubscriberCount(): Promise<number> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_subscriber_count"))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return 0;

  return Number(retval.u64());
}

/**
 * Read the contract's current `get_max_batch_size()` — the on-chain cap for
 * `batch_charge()` calls. Defaults to 50 on-chain but is admin-configurable
 * up to `MAX_BATCH_SIZE_CEILING` (200) via `set_max_batch_size`.
 *
 * Throws on any RPC/simulation failure so callers can fall back explicitly
 * rather than silently treating an unreadable value as "no limit".
 */
async function getMaxBatchSize(): Promise<number> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_max_batch_size"))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) throw new Error("get_max_batch_size returned no value");

  return retval.u32();
}

/**
 * Resolve the effective legacy-paging BATCH_SIZE for this run.
 *
 * Starts from the operator-supplied BATCH_SIZE (or the 50-subscriber
 * fallback default) and clamps it down to the live on-chain max reported by
 * `get_max_batch_size()`, so BATCH_SIZE can never exceed what the contract
 * will actually accept — regardless of what config.ts allowed through (up to
 * the shared 200 ceiling). If the RPC read fails (network issue, contract not
 * yet deployed, etc.), falls back to the env override / default value
 * un-narrowed, still bounded by BATCH_SIZE_CEILING.
 */
async function resolveBatchSize(): Promise<number> {
  let onChainMax: number | undefined;

  try {
    onChainMax = await getMaxBatchSize();
  } catch (err) {
    log(
      DRY_RUN,
      `WARNING: could not read on-chain get_max_batch_size (${err instanceof Error ? err.message : err}); ` +
        `using ${ENV_BATCH_SIZE ?? DEFAULT_BATCH_SIZE} as the clamp`,
    );
  }

  return resolveEffectiveBatchSize(ENV_BATCH_SIZE, onChainMax);
}

/**
 * The pure part of the batch-size resolution: narrow the operator-supplied
 * value to the live on-chain maximum, and clamp the result to the range the
 * contract accepts (1..200).
 *
 * An unknown on-chain maximum (`undefined`, 0, or a failed read) leaves the
 * operator value un-narrowed, still bounded by the ceiling.
 */
export function resolveEffectiveBatchSize(
  envBatchSize: number | undefined,
  onChainMax: number | undefined,
): number {
  let effective =
    envBatchSize && envBatchSize > 0 ? envBatchSize : DEFAULT_BATCH_SIZE;

  if (onChainMax && onChainMax > 0) {
    effective = Math.min(effective, onChainMax);
  }

  return Math.min(BATCH_SIZE_CEILING, Math.max(1, effective));
}

async function getSubscriberPage(offset: number, limit: number): Promise<string[]> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_subscriber_page",
        nativeToScVal(offset, { type: "u64" }),
        nativeToScVal(limit, { type: "u32" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];

  const vec =
    typeof (retval as any).vec === "function"
      ? ((retval as any).vec() as xdr.ScVal[])
      : ((retval as any)._value?.vec as xdr.ScVal[] | undefined);

  if (!Array.isArray(vec)) return [];

  return vec.map((item: xdr.ScVal) => Address.fromScVal(item).toString());
}

const SUBSCRIPTION_ID_PAGE_SIZE = 50;

async function getSubscriptionIds(user: string): Promise<number[]> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const ids: number[] = [];
  let from = 0;

  while (true) {
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call(
          "get_subscription_ids",
          addressVal(user),
          nativeToScVal(from, { type: "u64" }),
          nativeToScVal(SUBSCRIPTION_ID_PAGE_SIZE, { type: "u32" }),
        ),
      )
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) throw new Error(result.error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    const page =
      retval?.vec()?.map((value) => {
        const id = Number(value.u64());
        if (!Number.isSafeInteger(id)) {
          throw new Error("Subscription ID exceeds the keeper's safe integer range");
        }
        return id;
      }) ?? [];
    if (page.length === 0) break;

    ids.push(...page);
    from = page[page.length - 1] + 1;
    if (page.length < SUBSCRIPTION_ID_PAGE_SIZE) break;
  }

  return ids;
}

async function getNextChargeAtById(user: string, id: number): Promise<number | null> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "next_charge_at_by_id",
        addressVal(user),
        nativeToScVal(id, { type: "u64" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval || retval.switch().name === "scvVoid") return null;
  const dueAt = Number(retval.u64());
  if (!Number.isSafeInteger(dueAt)) {
    throw new Error(`Subscription ${user}#${id} due time exceeds the keeper's safe integer range`);
  }
  return dueAt;
}

async function getGracePeriod(): Promise<number> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_grace_period"))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) throw new Error("get_grace_period returned no value");
  return Number(retval.u64());
}

async function discoverDueByIdSubscriptions(nowSeconds: number): Promise<ByIdSubscriptionCandidate[]> {
  const count = await getSubscriberCount();
  const gracePeriod = await getGracePeriod();
  const candidates: ByIdSubscriptionCandidate[] = [];
  const seenUsers = new Set<string>();

  for (let offset = 0; offset < count; offset += SUBSCRIPTION_ID_PAGE_SIZE) {
    const users = await getSubscriberPage(offset, SUBSCRIPTION_ID_PAGE_SIZE);
    for (const user of users) {
      if (seenUsers.has(user)) continue;
      seenUsers.add(user);
      const ids = await getSubscriptionIds(user);
      for (const id of ids) {
        if (id === 0) continue;
        const dueAt = await getNextChargeAtById(user, id);
        if (dueAt !== null) candidates.push({ user, id, dueAt });
      }
    }
  }

  return selectDueByIdSubscriptions(candidates, nowSeconds, gracePeriod);
}

async function getSubscriptionAmountById(user: string, id: number): Promise<bigint | null> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_subscription_by_id",
        addressVal(user),
        nativeToScVal(id, { type: "u64" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval || retval.switch().name === "scvVoid") {
    return null;
  }

  const native = scValToNative(retval) as { amount?: unknown } | null;
  if (!native || native.amount === undefined) {
    return null;
  }
  return BigInt(String(native.amount));
}

/** Page size for `get_charges_due_between`. Matches the contract's cap (50). */
const WINDOW_PAGE_LIMIT = 50;

/** Index pages scanned per scheduling decision, so a huge index cannot stall the loop. */
const SCHEDULE_SCAN_MAX_PAGES = Math.max(Number(process.env.SCHEDULE_SCAN_MAX_PAGES) || 20, 1);

/**
 * One bounded page of `get_charges_due_between(from, to, offset, limit)`.
 * Returns the subscribers whose next charge falls in `[from, to]` (unix seconds),
 * each with that due timestamp.
 */
async function getChargesDueBetween(
  from: number,
  to: number,
  offset: number,
  limit: number,
): Promise<Array<{ user: string; dueAt: number }>> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_charges_due_between",
        nativeToScVal(from, { type: "u64" }),
        nativeToScVal(to, { type: "u64" }),
        nativeToScVal(offset, { type: "u64" }),
        nativeToScVal(limit, { type: "u32" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];

  const entries = retval.vec() ?? [];
  return entries.map((entry: xdr.ScVal) => {
    // Each entry is a `(Address, u64)` tuple, encoded as a two-element vec.
    const parts = entry.vec();
    if (!parts || parts.length !== 2) {
      throw new Error("Unexpected get_charges_due_between entry shape");
    }
    return {
      user: Address.fromScVal(parts[0]).toString(),
      dueAt: Number(parts[1].u64()),
    };
  });
}

/**
 * Seconds until the earliest subscription due inside the next `INTERVAL_SECONDS`
 * window, or `null` when nothing is due there (or the page budget ran out first).
 *
 * The loop uses this only to wake up sooner than the fixed interval. The interval
 * remains the ceiling, so the keeper still runs at least every `INTERVAL_SECONDS`.
 */
async function secondsUntilNextDue(nowSec: number): Promise<number | null> {
  const windowEnd = nowSec + INTERVAL_SECONDS;
  const slots = await getSubscriberCount();
  let earliest: number | null = null;
  let offset = 0;
  for (let page = 0; page < SCHEDULE_SCAN_MAX_PAGES && offset < slots; page++) {
    const due = await getChargesDueBetween(nowSec, windowEnd, offset, WINDOW_PAGE_LIMIT);
    for (const { dueAt } of due) {
      if (earliest === null || dueAt < earliest) earliest = dueAt;
    }
    offset += WINDOW_PAGE_LIMIT;
  }
  return earliest === null ? null : Math.max(earliest - nowSec, 1);
}

async function getSubscriptionAmount(user: string): Promise<bigint | null> {
  try {
    const contract = new Contract(CONTRACT_ID);
    const account = await server.getAccount(user).catch(() => null);
    if (!account) return null;

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_subscription", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) return null;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result
      ?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    for (const entry of retval.map() ?? []) {
      const key = entry.key().sym().toString();
      const val = entry.val();
      if (key === "amount") {
        return BigInt(val.i128().toString());
      }
    }

    return null;
  } catch {
    return null;
  }
}

async function readKeeperContract(method: string, ...args: xdr.ScVal[]): Promise<xdr.ScVal | null> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);
  return (result as { result?: { retval?: xdr.ScVal } }).result?.retval ?? null;
}

async function getKeeperTipBps(): Promise<number> {
  const retval = await readKeeperContract("get_keeper_tip_bps");
  if (!retval) throw new Error("get_keeper_tip_bps returned no value");
  return retval.u32();
}

async function estimateLegacyKeeperTip(
  user: string,
  keeperTipBps: number,
): Promise<{ amount: bigint; tip: bigint }> {
  const sub = await readKeeperContract("get_subscription", addressVal(user));
  if (!sub || sub.switch().name === "scvVoid") {
    throw new Error(`No legacy subscription found for ${user}`);
  }

  let amount: bigint | undefined;
  let merchant: string | undefined;
  for (const entry of sub.map() ?? []) {
    const key = entry.key().sym().toString();
    if (key === "amount") amount = BigInt(entry.val().i128().toString());
    if (key === "merchant") merchant = Address.fromScVal(entry.val()).toString();
  }
  if (amount === undefined || merchant === undefined) {
    throw new Error(`Incomplete legacy subscription details for ${user}`);
  }

  const merchantAddress = addressVal(merchant);
  const feeBpsValue = await readKeeperContract("get_effective_fee_bps", merchantAddress);
  if (!feeBpsValue) throw new Error("get_effective_fee_bps returned no value");

  const [globalRecipient, merchantRecipient] = await Promise.all([
    readKeeperContract("get_fee_collector"),
    readKeeperContract("get_merchant_fee_recipient", merchantAddress),
  ]);
  const hasFeeRecipient = Boolean(
    (globalRecipient && globalRecipient.switch().name !== "scvVoid") ||
    (merchantRecipient && merchantRecipient.switch().name !== "scvVoid"),
  );
  const tip = calculateKeeperTip(amount, feeBpsValue.u32(), keeperTipBps, hasFeeRecipient);
  return { amount, tip };
}

/**
 * Check whether the contract is paused.
 * In dry-run mode, the estimate function doesn't check pause state,
 * so we surface it separately.
 */
async function isContractPaused(): Promise<boolean> {
  try {
    const contract = new Contract(CONTRACT_ID);
    const account = await server.getAccount(KEEPER_PUBLIC_KEY);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("is_contract_paused"))
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) return false;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result
      ?.retval;
    return retval?.b() ?? false;
  } catch {
    return false;
  }
}

// ── Batch Charge Simulation (Dry-Run) ────────────────────────────────────────

interface DryRunPageResult {
  checked: number;
  wouldCharge: number;
  totalVolume: bigint;
  skipCounts: Record<string, number>;
  candidates: CandidateRecord[];
  errors: string[];
}

/**
 * Simulate a batch charge using get_batch_charge_estimate.
 * No transaction is submitted — no on-chain state changes.
 */
async function simulateBatchCharge(users: string[]): Promise<{
  results: string[];
  amounts: bigint[];
}> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const usersVec = xdr.ScVal.scvVec(users.map((u) => addressVal(u)));
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_batch_charge_estimate", usersVec))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return { results: users.map(() => "Unknown"), amounts: [] };

  const variants = decodeEnumVec(retval);

  // Fetch amounts for users that would be charged (for volume estimation).
  // The variants array is index-aligned with the users array.
  const amounts: bigint[] = [];
  for (let i = 0; i < Math.min(variants.length, users.length); i++) {
    if (variants[i] === "Charged") {
      const amt = await getSubscriptionAmount(users[i]);
      amounts.push(amt ?? 0n);
    }
  }

  return { results: variants, amounts };
}

// ── Live Batch Charge ────────────────────────────────────────────────────────

interface LivePageResult {
  charged: number;
  totalVolume: bigint;
  skipCounts: Record<string, number>;
  candidates: CandidateRecord[];
  txHash?: string;
  errors: string[];
}

/**
 * Build, sign, and submit a real batch_charge transaction.
 * Returns the preview results from simulation (before submission).
 * The variants array returned by decodeEnumVec is index-aligned with the users
 * array passed to batch_charge — the contract guarantees one result per input.
 */
async function submitBatchCharge(users: string[]): Promise<{
  results: string[];
  amounts: bigint[];
  txHash: string;
}> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const usersVec = xdr.ScVal.scvVec(users.map((u) => addressVal(u)));
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("batch_charge", usersVec))
    .setTimeout(30)
    .build();

  // Simulate to get fee estimation and preview results
  const simResult = await server.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  const retval = (simResult as { result?: { retval?: xdr.ScVal } }).result
    ?.retval;
  const previewResults = retval
    ? decodeEnumVec(retval)
    : users.map(() => "Unknown");

  // Pre-fetch amounts for charging users (preview).
  // previewResults is index-aligned with users.
  const amounts: bigint[] = [];
  for (let i = 0; i < Math.min(previewResults.length, users.length); i++) {
    if (previewResults[i] === "Charged") {
      const amt = await getSubscriptionAmount(users[i]);
      amounts.push(amt ?? 0n);
    }
  }

  // Assemble transaction with simulation results
  const prepared = assembleTransaction(tx, simResult) as any;

  // Sign with keeper secret
  const keypair = Keypair.fromSecret(KEEPER_SECRET);
  prepared.sign(keypair);

  // Submit
  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === "ERROR") {
    const errObj = sendResult.errorResult as unknown as {
      code?: { toString(): string };
    };
    const code = errObj?.code?.toString() ?? "unknown";
    throw new Error(`Transaction failed (${code})`);
  }

  const txHash = sendResult.hash;

  // Wait for confirmation
  const TIMEOUT_MS = 60_000;
  const POLL_MS = 1_000;
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    const txResult = await server.getTransaction(txHash);
    if (txResult.status === "SUCCESS") break;
    if (txResult.status === "FAILED") {
      throw new Error(`Transaction ${txHash} failed on chain`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  return { results: previewResults, amounts, txHash };
}

async function submitChargeWithTip(
  user: string,
  keeperTipBps: number,
  dryRun: boolean,
): Promise<{ amount: bigint; tip: bigint; txHash?: string }> {
  const estimate = await estimateLegacyKeeperTip(user, keeperTipBps);
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "charge_with_tip",
        addressVal(user),
        addressVal(KEEPER_PUBLIC_KEY),
      ),
    )
    .setTimeout(30)
    .build();

  const simResult = await server.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);
  if (dryRun) return estimate;

  const prepared = assembleTransaction(tx, simResult) as any;
  prepared.sign(Keypair.fromSecret(KEEPER_SECRET));
  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === "ERROR") {
    throw new Error(`charge_with_tip transaction failed for ${user}`);
  }

  const txHash = sendResult.hash;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const txResult = await server.getTransaction(txHash);
    if (txResult.status === "SUCCESS") return { ...estimate, txHash };
    if (txResult.status === "FAILED") {
      throw new Error(`Transaction ${txHash} failed on chain`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Timed out waiting for transaction ${txHash}`);
}

async function chargeByIdSubscription(
  user: string,
  id: number,
  dryRun: boolean,
): Promise<{ amount: bigint; txHash?: string }> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  let amount = 0n;
  try {
    const amountRead = await getSubscriptionAmountById(user, id);
    if (amountRead === null) {
      logger.warn("Could not read by-id subscription amount; recording zero volume", {
        user,
        subscription_id: id,
      });
    } else {
      amount = amountRead;
    }
  } catch (err) {
    logger.warn("Could not read by-id subscription amount; continuing charge", {
      user,
      subscription_id: id,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "charge_subscription",
        addressVal(user),
        nativeToScVal(id, { type: "u64" }),
      ),
    )
    .setTimeout(30)
    .build();

  const simResult = await server.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);
  if (dryRun) return { amount };

  const prepared = assembleTransaction(tx, simResult) as any;
  prepared.sign(Keypair.fromSecret(KEEPER_SECRET));
  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === "ERROR") {
    throw new Error(`Transaction failed for ${user}#${id}`);
  }

  const txHash = sendResult.hash;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const txResult = await server.getTransaction(txHash);
    if (txResult.status === "SUCCESS") return { amount, txHash };
    if (txResult.status === "FAILED") {
      throw new Error(`Transaction ${txHash} failed on chain`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Timed out waiting for transaction ${txHash}`);
}

// ── Page Processing ──────────────────────────────────────────────────────────

async function processPageDryRun(
  users: string[],
  pageOffset: number,
): Promise<DryRunPageResult> {
  const result: DryRunPageResult = {
    checked: users.length,
    wouldCharge: 0,
    totalVolume: 0n,
    skipCounts: {},
    candidates: [],
    errors: [],
  };

  if (users.length === 0) return result;

  const startMs = Date.now();
  try {
    const { results, amounts } = await simulateBatchCharge(users);

    // results is index-aligned with users (same order, one entry per input).
    const tally = tallyChargeResults(users, results, amounts);
    result.wouldCharge = tally.charged;
    result.totalVolume = tally.totalVolume;
    result.skipCounts = tally.skipCounts;
    result.candidates = tally.candidates;

    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "success",
      charged: result.wouldCharge,
      skipped: users.length - result.wouldCharge,
      durationMs,
    });
    recordChargeResults({ Charged: result.wouldCharge, ...result.skipCounts });
    recordTypedChargeResults("legacy", { Charged: result.wouldCharge, ...result.skipCounts });
  } catch (err) {
    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "failed",
      charged: 0,
      skipped: 0,
      durationMs,
      rpcError: true,
    });
    recordTypedChargeResults("legacy", { Failed: 1 });
    const errorStr = err instanceof Error ? err.message : String(err);
    result.errors.push(`Page ${pageOffset}: ${errorStr}`);
  }

  return result;
}

async function processPageLive(
  users: string[],
  pageOffset: number,
): Promise<LivePageResult> {
  const result: LivePageResult = {
    charged: 0,
    totalVolume: 0n,
    skipCounts: {},
    candidates: [],
    errors: [],
  };

  if (users.length === 0) return result;

  const startMs = Date.now();

  try {
    const { results, amounts, txHash } = await submitBatchCharge(users);
    result.txHash = txHash;

    // results is index-aligned with users.
    const tally = tallyChargeResults(users, results, amounts);
    result.charged = tally.charged;
    result.totalVolume = tally.totalVolume;
    result.skipCounts = tally.skipCounts;
    result.candidates = tally.candidates;

    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "success",
      charged: result.charged,
      skipped: users.length - result.charged,
      durationMs,
    });
    recordChargeResults({ Charged: result.charged, ...result.skipCounts });
    recordTypedChargeResults("legacy", { Charged: result.charged, ...result.skipCounts });

  } catch (err) {
    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "failed",
      charged: 0,
      skipped: 0,
      durationMs,
      rpcError: true,
    });
    recordTypedChargeResults("legacy", { Failed: 1 });

    const errorStr = err instanceof Error ? err.message : String(err);
    result.errors.push(`Page ${pageOffset}: ${errorStr}`);
    let ledgerSeq: number | undefined;
    try {
      const { latestLedger } = await server.getFeeStats();
      ledgerSeq = latestLedger;
    } catch {
      // ignore
    }
    writeDlqEntry({
      timestamp: new Date().toISOString(),
      offset: pageOffset,
      limit: users.length,
      users,
      error: errorStr,
      tx_xdr: null,
      attempts: 0,
      ledger: ledgerSeq,
    });
  }

  return result;
}

async function processByIdSubscriptions(
  report: CycleReport,
  isDryRun: boolean,
): Promise<void> {
  let candidates: ByIdSubscriptionCandidate[];
  try {
    candidates = await discoverDueByIdSubscriptions(Math.floor(Date.now() / 1000));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.errors.push(`By-id subscription discovery failed: ${message}`);
    logger.error("By-id subscription discovery failed", { error: message });
    return;
  }

  for (const candidate of candidates) {
    if (!canScheduleNextBatch(shutdown) || batchBudgetExhausted()) break;
    batchesProcessed++;
    report.totalChecked++;
    const label = `${candidate.user}#${candidate.id}`;

    try {
      const { amount, txHash } = await chargeByIdSubscription(
        candidate.user,
        candidate.id,
        isDryRun,
      );
      report.totalCharged++;
      report.totalVolume += amount;
      report.candidates.push({
        user: label,
        result: "Charged",
        amountStroops: amount.toString(),
      });
      if (txHash) report.txHashes.push(txHash);
      recordChargeResults({ Charged: 1 });
      recordTypedChargeResults("by_id", { Charged: 1 });
      logger.info(isDryRun ? "By-id subscription simulated" : "By-id subscription charged", {
        user: candidate.user,
        subscription_id: candidate.id,
        due_at: candidate.dueAt,
        tx_hash: txHash,
        amount_stroops: amount.toString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      report.totalSkips.Failed = (report.totalSkips.Failed ?? 0) + 1;
      report.candidates.push({
        user: label,
        result: "Failed",
        amountStroops: "0",
      });
      report.errors.push(`By-id subscription ${label}: ${message}`);
      recordChargeResults({ Failed: 1 });
      recordTypedChargeResults("by_id", { Failed: 1 });
      logger.error("By-id subscription charge failed", {
        user: candidate.user,
        subscription_id: candidate.id,
        error: message,
      });
    }
  }
}

async function runCycleWithTip(
  report: CycleReport,
  isDryRun: boolean,
  keeperTipBps: number,
): Promise<void> {
  process.env.CONTRACT_ID = CONTRACT_ID;
  process.env.RPC_URL = RPC_URL;
  process.env.NETWORK_PASSPHRASE = NETWORK_PASSPHRASE;

  const optimized = await buildOptimizedBatches();
  report.totalChecked = optimized.ready_count + optimized.deferred_count;

  for (const batch of optimized.batches) {
    if (!canScheduleNextBatch(shutdown) || batchBudgetExhausted()) break;
    batchesProcessed++;
    for (const user of batch.users) {
      if (!canScheduleNextBatch(shutdown)) break;
      const startMs = Date.now();
      try {
        const { amount, tip, txHash } = await submitChargeWithTip(
          user,
          keeperTipBps,
          isDryRun,
        );
        report.totalCharged++;
        report.totalVolume += amount;
        report.totalTipStroops += tip;
        report.candidates.push({
          user,
          result: "Charged",
          amountStroops: amount.toString(),
          tipAmountStroops: tip.toString(),
        });
        if (txHash) report.txHashes.push(txHash);
        recordChargeResults({ Charged: 1 });
        recordTypedChargeResults("legacy", { Charged: 1 });
        recordKeeperTip(tip, isDryRun ? "dry_run" : "live");
        recordIndividualCharge({
          status: "success",
          durationMs: Date.now() - startMs,
        });
        logger.info(isDryRun ? "Subscription tip simulated" : "Subscription charged with tip", {
          user,
          keeper_tip_bps: keeperTipBps,
          estimated_tip_stroops: tip.toString(),
          tx_hash: txHash,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        report.totalSkips.Failed = (report.totalSkips.Failed ?? 0) + 1;
        report.candidates.push({
          user,
          result: "Failed",
          amountStroops: "0",
          tipAmountStroops: "0",
        });
        report.errors.push(`charge_with_tip for ${user}: ${message}`);
        recordChargeResults({ Failed: 1 });
        recordTypedChargeResults("legacy", { Failed: 1 });
        recordIndividualCharge({
          status: "failed",
          durationMs: Date.now() - startMs,
          rpcError: true,
        });
        logger.error("charge_with_tip failed", { user, error: message });
      }
    }
  }
}

// ── Cycle ────────────────────────────────────────────────────────────────────

interface CycleReport {
  totalChecked: number;
  totalCharged: number;
  totalVolume: bigint;
  totalTipStroops: bigint;
  keeperTipBps: number;
  totalSkips: Record<string, number>;
  candidates: CandidateRecord[];
  errors: string[];
  txHashes: string[];
  /** Grace-period lapse metrics: charged vs lapsed by ordering rationale. */
  graceMetrics: {
    urgentCharged: number;
    urgentLapsed: number;
    normalCharged: number;
    normalLapsed: number;
  };
}

async function runCycle(): Promise<CycleReport> {
  const isDryRun = DRY_RUN;
  const report: CycleReport = {
    totalChecked: 0,
    totalCharged: 0,
    totalVolume: 0n,
    totalTipStroops: 0n,
    keeperTipBps: 0,
    totalSkips: {},
    candidates: [],
    errors: [],
    txHashes: [],
    graceMetrics: {
      urgentCharged: 0,
      urgentLapsed: 0,
      normalCharged: 0,
      normalLapsed: 0,
    },
  };

  const paused = await isContractPaused();
  if (paused) {
    logger.warn("Contract is PAUSED — skipping charge cycle", { mode: isDryRun ? "dry-run" : "live" });
    return report;
  }

  let keeperTipBps: number;
  try {
    keeperTipBps = await getKeeperTipBps();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.errors.push(`Failed to read keeper tip configuration: ${message}`);
    logger.error("Failed to read keeper tip configuration; skipping cycle", {
      error: message,
    });
    return report;
  }
  report.keeperTipBps = keeperTipBps;

  if (keeperTipBps > 0) {
    logger.info("Keeper tip enabled; using individual charge_with_tip calls", {
      keeper_tip_bps: keeperTipBps,
    });
    await runCycleWithTip(report, isDryRun, keeperTipBps);
  } else if (USE_LEGACY_PAGING) {
    log(isDryRun, "Using LEGACY sequential paging (KEEPER_USE_LEGACY_PAGING=true)");
    await runCycleLegacy(report, isDryRun);
  } else {
    log(isDryRun, "Using OPTIMIZED grace-urgency ordering (default)");
    await runCycleOptimized(report, isDryRun);
  }

  await processByIdSubscriptions(report, isDryRun);

  const skipDetails = Object.entries(report.totalSkips)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" | ");

  const summary = isDryRun
    ? `Cycle complete: checked=${report.totalChecked} wouldCharge=${report.totalCharged} totalVolume=${stroopsToXlm(report.totalVolume)} XLM`
    : `Cycle complete: charged=${report.totalCharged} totalVolume=${stroopsToXlm(report.totalVolume)} XLM${skipDetails ? ` | ${skipDetails}` : ""}`;

  log(isDryRun, summary);

  // Log lapsed-vs-charged grace metrics
  const gm = report.graceMetrics;
  const totalLapsed = gm.urgentLapsed + gm.normalLapsed;
  const totalUrgent = gm.urgentCharged + gm.urgentLapsed;
  if (totalLapsed > 0 || totalUrgent > 0) {
    log(
      isDryRun,
      `Grace metrics: urgentCharged=${gm.urgentCharged} urgentLapsed=${gm.urgentLapsed} normalCharged=${gm.normalCharged} normalLapsed=${gm.normalLapsed}`
    );
  }

  if (report.errors.length > 0) {
    for (const err of report.errors) log(isDryRun, `Error: ${err}`);
  }

  // ── Post-cycle reporting ───────────────────────────────────────────────────

  setActiveSubscribers(report.totalChecked);

  if (!isDryRun) {
    writeLatestLive(report);
  } else {
    writeDryRunReport(report, USE_LEGACY_PAGING);
  }

  return report;
}

// ── Cycle Executors ─────────────────────────────────────────────────────────

/**
 * Run a charge cycle using the optimized grace-urgency batch ordering.
 * Subscribers closest to grace-period expiry are charged first, reducing
 * grace lapses caused by unordered sequential paging.
 */
async function runCycleOptimized(report: CycleReport, isDryRun: boolean): Promise<void> {
  // Ensure optimizer sees the same contract/RPC configuration as this keeper.
  process.env.CONTRACT_ID = CONTRACT_ID;
  process.env.RPC_URL = RPC_URL;
  process.env.NETWORK_PASSPHRASE = NETWORK_PASSPHRASE;

  const optimized = await buildOptimizedBatches();
  report.totalChecked = optimized.ready_count + optimized.deferred_count;

  log(
    isDryRun,
    `Optimizer: grace_period=${optimized.grace_period}s max_batch_size=${optimized.max_batch_size} ready=${optimized.ready_count} deferred=${optimized.deferred_count} batches=${optimized.batches.length}`
  );

  // Debug-level: log per-subscriber ordering rationale
  if (optimized.batches.length > 0) {
    const allUsers = optimized.batches.flatMap((b) => b.users);
    log(
      isDryRun,
      `Ordering rationale: ${allUsers.length} user(s) in ${optimized.batches.length} batch(es) — grace-expiry-urgent users are in earlier batches`
    );
  }

  if (optimized.batches.length === 0) {
    logger.info("No ready subscribers", {
      mode: isDryRun ? "dry-run" : "live",
      ready: optimized.ready_count,
      deferred: optimized.deferred_count,
    });
    // Still write the live pointer so the "latest live" file is fresh.
    log(
      isDryRun,
      `No ready subscribers (ready=${optimized.ready_count} deferred=${optimized.deferred_count})`,
    );
    if (!isDryRun) {
      writeLatestLive(report);
    }
    return;
  }

  logger.info("Optimizer selected batches", {
    mode: isDryRun ? "dry-run" : "live",
    ready: optimized.ready_count,
    batches: optimized.batches.length,
    deferred: optimized.deferred_count,
  });
  log(
    isDryRun,
    `Optimizer selected ${optimized.ready_count} ready user(s) in ${optimized.batches.length} batch(es); deferred=${optimized.deferred_count}`,
  );

  for (const batch of optimized.batches) {
    if (!canScheduleNextBatch(shutdown)) {
      logger.info("Shutdown in progress — not scheduling further batches", {
        mode: isDryRun ? "dry-run" : "live",
        scheduled: batchesProcessed,
        remaining: optimized.batches.length - batchesProcessed,
      });
      break;
    }
    if (batchBudgetExhausted()) break;
    batchesProcessed++;
    const users = batch.users;
    const offset = batch.batch;

    if (isDryRun) {
      const pageResult = await processPageDryRun(users, offset);
      addPageTally(report, { ...pageResult, charged: pageResult.wouldCharge });
      report.errors.push(...pageResult.errors);

      logger.info("Batch simulated", {
        mode: "dry-run",
        batch: offset,
        checked: pageResult.checked,
        would_charge: pageResult.wouldCharge,
        volume_xlm: stroopsToXlm(pageResult.totalVolume),
        skips: pageResult.skipCounts,
      });
      // Track grace metrics for optimized path
      for (const c of pageResult.candidates) {
        if (c.result === "Charged") {
          report.graceMetrics.normalCharged++;
        } else if (c.result === "GracePeriodElapsed") {
          report.graceMetrics.normalLapsed++;
        }
      }

      const skipDetails = Object.entries(pageResult.skipCounts)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" | ");

      log(
        true,
        `Batch ${offset}: checked=${pageResult.checked} wouldCharge=${pageResult.wouldCharge} volume=${stroopsToXlm(pageResult.totalVolume)} XLM`,
      );
      if (skipDetails) log(true, `  ${skipDetails}`);
    } else {
      const pageResult = await processPageLive(users, offset);
      addPageTally(report, pageResult);

      // Track grace metrics for optimized path
      for (const c of pageResult.candidates) {
        if (c.result === "Charged") {
          report.graceMetrics.normalCharged++;
        } else if (c.result === "GracePeriodElapsed") {
          report.graceMetrics.normalLapsed++;
        }
      }

      report.errors.push(...pageResult.errors);
      if (pageResult.txHash) report.txHashes.push(pageResult.txHash);

      logger.info("Batch charged", {
        mode: "live",
        batch: offset,
        charged: pageResult.charged,
        volume_xlm: stroopsToXlm(pageResult.totalVolume),
        tx_hash: pageResult.txHash,
        skips: pageResult.skipCounts,
      });
      const skipDetails = Object.entries(pageResult.skipCounts)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" | ");

      log(
        false,
        `Batch ${offset}: charged=${pageResult.charged} volume=${stroopsToXlm(pageResult.totalVolume)} XLM${pageResult.txHash ? ` tx=${pageResult.txHash}` : ""}`,
      );
      if (skipDetails) log(false, `  ${skipDetails}`);
    }
  }
}

/**
 * Run a charge cycle using legacy sequential offset-based paging.
 * Pages through the subscriber index in insertion order (no urgency sorting).
 * This is the pre-optimized path — kept as a fallback via
 * KEEPER_USE_LEGACY_PAGING=true for A/B comparison.
 */
async function runCycleLegacy(report: CycleReport, isDryRun: boolean): Promise<void> {
  let totalSubscribers = 0;
  try {
    totalSubscribers = await getSubscriberCount();
  } catch (err) {
    log(isDryRun, `Failed to get subscriber count: ${err}`);
    report.errors.push(`getSubscriberCount failed: ${err}`);
    return;
  }

  report.totalChecked = totalSubscribers;

  if (totalSubscribers === 0) {
    log(isDryRun, "No subscribers found");
    if (!isDryRun) writeLatestLive(report);
    return;
  }

  log(isDryRun, `Legacy paging: ${totalSubscribers} subscriber(s), batch_size=${BATCH_SIZE}`);

  let offset = 0;
  while (offset < totalSubscribers && !batchBudgetExhausted()) {
    if (!canScheduleNextBatch(shutdown)) {
      logger.info("Shutdown in progress — not scheduling further pages", {
        mode: isDryRun ? "dry-run" : "live",
        scheduled: batchesProcessed,
        next_offset: offset,
      });
      break;
    }
    batchesProcessed++;
    const users = await getSubscriberPage(offset, BATCH_SIZE);
    if (users.length === 0) break;

    const batchNum = Math.floor(offset / BATCH_SIZE) + 1;

    if (isDryRun) {
      const pageResult = await processPageDryRun(users, batchNum);
      addPageTally(report, { ...pageResult, charged: pageResult.wouldCharge });
      report.errors.push(...pageResult.errors);

      // Track grace metrics for legacy path (urgent bucket = none in legacy)
      for (const c of pageResult.candidates) {
        if (c.result === "Charged") {
          report.graceMetrics.normalCharged++;
        } else if (c.result === "GracePeriodElapsed") {
          report.graceMetrics.normalLapsed++;
        }
      }

      const skipDetails = Object.entries(pageResult.skipCounts)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" | ");

      log(
        true,
        `Page ${batchNum} (offset=${offset}): checked=${pageResult.checked} wouldCharge=${pageResult.wouldCharge} volume=${stroopsToXlm(pageResult.totalVolume)} XLM`
      );
      if (skipDetails) log(true, `  ${skipDetails}`);
    } else {
      const pageResult = await processPageLive(users, batchNum);
      addPageTally(report, pageResult);

      // Track grace metrics for legacy path
      for (const c of pageResult.candidates) {
        if (c.result === "Charged") {
          report.graceMetrics.normalCharged++;
        } else if (c.result === "GracePeriodElapsed") {
          report.graceMetrics.normalLapsed++;
        }
      }

      report.errors.push(...pageResult.errors);
      if (pageResult.txHash) report.txHashes.push(pageResult.txHash);

      const skipDetails = Object.entries(pageResult.skipCounts)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" | ");

      log(
        false,
        `Page ${batchNum} (offset=${offset}): charged=${pageResult.charged} volume=${stroopsToXlm(pageResult.totalVolume)} XLM${pageResult.txHash ? ` tx=${pageResult.txHash}` : ""}`
      );
      if (skipDetails) log(false, `  ${skipDetails}`);
    }

    offset += BATCH_SIZE;
  }
}

// ── Report Writers ────────────────────────────────────────────────────────────

/**
 * Overwrite REPORT_DIR/keeper-latest-live.json with a compact summary of the
 * just-completed live cycle. This is the "pointer" used by dry-run comparison.
 */
function writeLatestLive(report: CycleReport): void {
  const totalSkips = Object.values(report.totalSkips).reduce(
    (a, b) => a + b,
    0,
  );
  const record: LatestLiveRecord = {
    timestamp: new Date().toISOString(),
    contractId: CONTRACT_ID,
    totalChecked: report.totalChecked,
    totalCharged: report.totalCharged,
    totalVolume: report.totalVolume.toString(),
    totalTipStroops: report.totalTipStroops.toString(),
    totalSkips,
  };
  const dest = path.join(REPORT_DIR, "keeper-latest-live.json");
  writeJsonFile(dest, record);
  logger.info("Live cycle pointer written", { path: dest });
}

/**
 * Build and write a timestamped dry-run report to REPORT_DIR.
 * Reads keeper-latest-live.json if available and computes a comparison delta.
 */
function writeDryRunReport(report: CycleReport, useLegacyPaging: boolean): void {
  const timestamp = new Date().toISOString();
  const safeTs = timestamp.replace(/:/g, "-");

  // Tally skip counts broken down by ChargeResult variant name.
  const skipCounts: Record<string, number> = {};
  for (const c of report.candidates) {
    if (c.result !== "Charged") {
      skipCounts[c.result] = (skipCounts[c.result] || 0) + 1;
    }
  }

  // Try to load the last live cycle pointer.
  const pointerPath = path.join(REPORT_DIR, "keeper-latest-live.json");
  const lastLive = readJsonFile<LatestLiveRecord>(pointerPath);

  let comparison: DryRunReport["comparison"] = null;
  if (lastLive !== null) {
    const ageMs = Date.now() - new Date(lastLive.timestamp).getTime();
    const ageHours = ageMs / (1000 * 60 * 60);
    const ageHuman =
      ageHours < 24
        ? `${ageHours.toFixed(1)} hours`
        : `${(ageHours / 24).toFixed(1)} days`;

    comparison = {
      checkedDelta: report.totalChecked - lastLive.totalChecked,
      chargedDelta: report.totalCharged - lastLive.totalCharged,
      volumeDelta: (
        report.totalVolume - BigInt(lastLive.totalVolume)
      ).toString(),
      lastLiveAgeMs: ageMs,
      lastLiveAgeHuman: ageHuman,
    };
  }

  const dryRunReport: DryRunReport = {
    timestamp,
    mode: "dry-run",
    contractId: CONTRACT_ID,
    rpcUrl: RPC_URL,
    pagingMode: useLegacyPaging ? "legacy" : "optimized",
    estimatedOutcomes: {
      totalChecked: report.totalChecked,
      totalCharged: report.totalCharged,
      totalVolumeStroops: report.totalVolume.toString(),
      totalTipStroops: report.totalTipStroops.toString(),
      keeperTipBps: report.keeperTipBps,
      skipCounts,
    },
    graceMetrics: { ...report.graceMetrics },
    candidates: report.candidates,
    lastLiveCycle: lastLive ?? null,
    comparison,
    errors: report.errors,
  };

  const filename = `keeper-dryrun-report-${safeTs}.json`;
  const dest = path.join(REPORT_DIR, filename);
  writeJsonFile(dest, dryRunReport);
  logger.info("Dry-run report written", { path: dest });
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      await showHelp();
      return;
    }
  }

  const once = argv.includes("--once") || MAX_BATCHES !== undefined;

  if (!validateEnv()) {
    await requestShutdown(EXIT_FAILURE, "invalid configuration", logger);
    return;
  }

  if (DRY_RUN) {
    logger.info("Keeper started in DRY-RUN mode — no transactions will be submitted", { mode: "dry-run" });
    log(
      true,
      "Keeper started in DRY-RUN mode — no transactions will be submitted",
    );
  } else {
    logger.info("Keeper started in LIVE mode", { mode: "live" });
  }

  // Startup configuration summary — the secret is always redacted
  // (redactSecret ported from the retired root keeper-config.ts).
  logger.info("Keeper configuration", {
    network: NETWORK_PASSPHRASE,
    allowMainnet: process.env.ALLOW_MAINNET === "true",
    secret: KEEPER_SECRET ? redactSecret(KEEPER_SECRET) : "(unset)",
    publicKey: KEEPER_PUBLIC_KEY,
  });

  startMetricsServer();
  // payflow_build_info: keeper + contract version labels, refreshed periodically (#1667).
  startBuildInfoRefresh({
    contractId: CONTRACT_ID,
    fetchVersions: createContractVersionFetcher({
      rpc: server,
      contractId: CONTRACT_ID,
      networkPassphrase: NETWORK_PASSPHRASE,
      sourceAccount: KEEPER_PUBLIC_KEY,
    }),
  });
  BATCH_SIZE = await resolveBatchSize();
  log(DRY_RUN, `Effective legacy page size (BATCH_SIZE): ${BATCH_SIZE}`);

  // Install signal handlers now: startup above is complete and everything
  // below can be mid-batch when SIGTERM/SIGINT arrives. Uninstalled again
  // after cleanup so a finished shutdown leaves no listeners behind.
  const uninstallSignals = installShutdownSignals(shutdown);

  /**
   * Flush the DLQ and stop the metrics server through the coordinator, so
   * the steps run at most once regardless of how shutdown is triggered.
   */
  const cleanup = (): Promise<CleanupResult> =>
    shutdown.runCleanup([
      { name: "dlq-flush", run: () => flushDlq() },
      { name: "metrics-flush", run: () => stopMetricsServer() },
    ]);

  // Every exit path runs these hooks (lock release first, then the flush
  // steps — runCleanup is idempotent) before the process actually exits.
  const coordinator = createCoordinator();
  registerCleanupHook("lock-release", () => coordinator.releaseLock());
  registerCleanupHook("shutdown-cleanup", async () => {
    await cleanup();
  });

  if (once) {
    let report: CycleReport;
    try {
      report = await shutdown.track(runCycle(), "charge-cycle");
    } catch (error) {
      logger.error("Charge cycle failed", {
        mode: DRY_RUN ? "dry-run" : "live",
        error: error instanceof Error ? error.message : String(error),
      });
      await cleanup();
      uninstallSignals();
      await requestShutdown(EXIT_FAILURE, "charge cycle failed", logger);
      return;
    }
    incrementCycles();
    // Exit 1 only when the cycle could not run at all (no subscribers were
    // even checked AND errors occurred).  A cycle that ran but charged nothing
    // because nothing was due is a normal, successful outcome (exit 0).
    // Per-subscriber failures are recorded in the DLQ and surfaced via
    // metrics — they do not change the exit code.
    const cycleFailure = report.errors.length > 0 && report.totalChecked === 0;
    const cleanupResult = await cleanup();
    uninstallSignals();
    await requestShutdown(
      cycleFailure || !cleanupResult.completed ? EXIT_FAILURE : EXIT_OK,
      cycleFailure ? "cycle checked no subscribers" : "once complete",
      logger,
    );
    return;
  }

  // Loop mode — a signal stops scheduling new work; the in-flight cycle
  // (submission + recording) is awaited to completion before draining.
  let cycleFailed = false;
  while (!shutdown.shutdownRequested) {
    let report: CycleReport;
    try {
      report = await shutdown.track(runCycle(), "charge-cycle");
    } catch (error) {
      // This used to escape to main().catch as a fatal error; keep the
      // non-zero exit but flush the DLQ/metrics on the way out.
      logger.error("Charge cycle failed", {
        mode: DRY_RUN ? "dry-run" : "live",
        error: error instanceof Error ? error.message : String(error),
      });
      cycleFailed = true;
      break;
    }
    incrementCycles();

    // Shutdown began mid-cycle: do not schedule or announce the next cycle.
    if (shutdown.shutdownRequested) break;

    // Wake for the next subscription due inside the window, if that is sooner than
    // the fixed interval. Any failure falls back to the plain interval.
    let delaySeconds = INTERVAL_SECONDS;
    try {
      const untilDue = await secondsUntilNextDue(Math.floor(Date.now() / 1000));
      if (untilDue !== null && untilDue < INTERVAL_SECONDS) delaySeconds = untilDue;
    } catch (error) {
      logger.warn("Could not read the due window; using the fixed interval", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const nextRun = new Date(Date.now() + delaySeconds * 1000);
    logger.info("Next cycle scheduled", {
      mode: DRY_RUN ? "dry-run" : "live",
      next_run: nextRun.toISOString(),
      delay_seconds: delaySeconds,
      interval_seconds: INTERVAL_SECONDS,
    });
    log(
      DRY_RUN,
      `Next cycle at ${nextRun.toISOString()} (in ${delaySeconds}s, interval ${INTERVAL_SECONDS}s)`,
    );

    if (report.errors.length > 0 && report.totalCharged === 0) {
      logger.warn("All pages errored — will retry next cycle", { mode: DRY_RUN ? "dry-run" : "live" });
    }

    // Sleep until the next interval; a shutdown signal cuts the wait short.
    await new Promise<void>((resolve) => {
      let done = false;
      let sleepTimer: NodeJS.Timeout | undefined;
      let unsubscribe: (() => void) | undefined;
      const wake = (): void => {
        if (done) return;
        done = true;
        if (sleepTimer) clearTimeout(sleepTimer);
        unsubscribe?.();
        resolve();
      };
      sleepTimer = setTimeout(wake, delaySeconds * 1000);
      unsubscribe = shutdown.onShutdownStart(wake);
    });
  }

  // Drain everything still in flight, then flush. The coordinator enforces
  // SHUTDOWN_TIMEOUT_MS: if it elapses first, onTimeout logs the pending
  // work and exits non-zero instead of this path claiming success.
  const drain = await shutdown.waitForDrain();
  for (const failure of drain.failures) {
    logger.error("In-flight work failed during drain", {
      label: failure.label,
      error:
        failure.error instanceof Error
          ? failure.error.message
          : String(failure.error),
    });
  }
  const cleanupResult = await cleanup();
  uninstallSignals();

  if (
    cycleFailed ||
    !drain.drained ||
    drain.failures.length > 0 ||
    !cleanupResult.completed
  ) {
    logger.error("Keeper stopped with an incomplete shutdown", {
      cycle_failed: cycleFailed,
      drained: drain.drained,
      pending: drain.pending,
      cleanup_completed: cleanupResult.completed,
    });
    await requestShutdown(EXIT_FAILURE, "incomplete shutdown", logger);
    return;
  }

  logger.info("Keeper stopped", { signal: shutdown.signal });
  await requestShutdown(EXIT_OK, "stopped", logger);
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(async (error) => {
    logger.error("Fatal error", {
      error: error instanceof Error ? error.message : String(error),
    });
    await requestShutdown(EXIT_FAILURE, "fatal error", logger);
  });
}
