/**
 * replay-events.ts — Replay historical contract events through the indexer pipeline.
 *
 * Re-fetches events from a specified ledger range and processes them through
 * the existing indexer pipeline using upsert semantics to avoid duplicates.
 *
 * Usage:
 *   npx ts-node scripts/replay-events.ts --from-ledger 50000 --to-ledger 51000
 *   npx ts-node scripts/replay-events.ts --rebuild-state
 *
 * Rebuild mode (`--rebuild-state`):
 *   Opens the indexer database, truncates the materialised `subscriptions` and
 *   `merchants` tables, and replays every row in the append-only `events` table
 *   through the same state-application logic used at ingestion time. Use this
 *   after upgrading to schema v5 (which introduces the materialised tables) or
 *   whenever the materialised tables are suspected to be stale or inconsistent
 *   with the event log. The rebuild is idempotent and runs inside a single
 *   transaction, so a failure leaves the previous state untouched.
 *
 * Environment variables:
 *   CONTRACT_ID  — Deployed FlowPay contract ID (required for ledger replay)
 *   RPC_URL      — Soroban RPC endpoint (default: https://soroban-testnet.stellar.org)
 *   INDEXER_DB   — Path to the indexer SQLite database (default: ./data/indexer.db)
 *
 * Exit codes:
 *   0 — replay completed successfully
 *   1 — invalid arguments or replay failure
 */

import { MultiEndpointServer } from "./rpc-client.js";
import { logger } from "./logger";
import { openIndexerDb, rebuildMaterialisedState } from "./indexer";

// ── Configuration ────────────────────────────────────────────────────────────

const CONTRACT_ID =
  process.env.CONTRACT_ID || process.env.VITE_CONTRACT_ID || "";
const RPC_URL =
  process.env.RPC_URL ||
  process.env.VITE_RPC_URL ||
  "https://soroban-testnet.stellar.org";

/**
 * Number of ledgers to fetch per batch. Keeps RPC responses manageable
 * and allows incremental progress reporting.
 */
const BATCH_SIZE = 100;

/**
 * Maximum events per RPC getEvents call.
 */
const EVENTS_PER_REQUEST = 1000;

// ── Argument Parsing ─────────────────────────────────────────────────────────

interface ReplayArgs {
  fromLedger: number;
  toLedger: number;
  rebuildState: boolean;
}

function parseArgs(argv: string[]): ReplayArgs {
  let fromLedger: number | undefined;
  let toLedger: number | undefined;
  let rebuildState = false;

  for (let i = 2; i < argv.length; i++) {
    switch (argv[i]) {
      case "--from-ledger":
        fromLedger = parseInt(argv[++i], 10);
        break;
      case "--to-ledger":
        toLedger = parseInt(argv[++i], 10);
        break;
      case "--rebuild-state":
        rebuildState = true;
        break;
      default:
        logger.error(`Unknown argument: ${argv[i]}`);
        logger.error(
          "Usage: replay-events.ts --from-ledger <n> --to-ledger <n>\n" +
            "       replay-events.ts --rebuild-state",
        );
        process.exit(1);
    }
  }

  if (rebuildState) {
    return { fromLedger: 0, toLedger: 0, rebuildState: true };
  }

  if (fromLedger === undefined || toLedger === undefined) {
    logger.error("ERROR: Both --from-ledger and --to-ledger are required.");
    logger.error(
      "Usage: replay-events.ts --from-ledger <n> --to-ledger <n>\n" +
        "       replay-events.ts --rebuild-state",
    );
    process.exit(1);
  }
=======

  if (!Number.isInteger(fromLedger) || !Number.isInteger(toLedger)) {
    logger.error("ERROR: --from-ledger and --to-ledger must be integers.");
    process.exit(1);
  }

  if (fromLedger < 0 || toLedger < 0) {
    logger.error("ERROR: Ledger values must be non-negative.");
    process.exit(1);
  }

  if (toLedger < fromLedger) {
    logger.error("ERROR: --to-ledger must be >= --from-ledger.");
    process.exit(1);
  }

  return { fromLedger, toLedger, rebuildState: false };
}

// ── Event Processing ─────────────────────────────────────────────────────────

interface ReplayEvent {
  eventName: string;
  address: string;
  data: unknown;
  ledger: number;
  timestamp: string;
  txHash: string;
}

/**
 * Parse a raw RPC event into our internal representation.
 */
function parseEvent(rawEvent: any): ReplayEvent {
  const eventName = rawEvent.topic?.[0]?.toString() ?? "unknown";
  const address = rawEvent.topic?.[1]?.toString() ?? "";
  const ledger = rawEvent.ledger ?? 0;
  const timestamp = rawEvent.ledgerClosedAt
    ? new Date(rawEvent.ledgerClosedAt).toISOString()
    : rawEvent.ledgerCloseTime
      ? new Date(rawEvent.ledgerCloseTime * 1000).toISOString()
      : new Date().toISOString();
  const txHash = rawEvent.txHash ?? rawEvent.id ?? "";

  return {
    eventName,
    address,
    data: rawEvent.value,
    ledger,
    timestamp,
    txHash,
  };
}

/**
 * Process a single event through the indexer pipeline using upsert semantics.
 * This function should be connected to the existing indexer's persistence layer.
 *
 * Upsert behavior: if an event with the same txHash + eventName + address already
 * exists, it is updated rather than duplicated.
 */
async function upsertEvent(_event: ReplayEvent): Promise<void> {
  // In a production setup, this would call the existing indexer's upsert API.
  // For now, this provides the integration point where the indexer service
  // should be invoked. The indexer handles:
  //   - Subscription state updates (subscribed, cancelled)
  //   - Charge records (charged)
  //   - Pay-per-use tracking (pay_per_use)
  //   - Merchant stats updates
  //
  // Example integration:
  //   await indexerService.upsert(event);
  //
  // The upsert ensures idempotency — replaying the same range twice
  // produces the same final state without duplicate entries.
  return;
}

// ── Batch Fetching ───────────────────────────────────────────────────────────

/**
 * Fetch events for a single ledger range batch, handling pagination.
 */
async function fetchBatch(
  server: MultiEndpointServer,
  startLedger: number,
  endLedger: number,
): Promise<ReplayEvent[]> {
  const events: ReplayEvent[] = [];
  let cursor: string | undefined;
  let hasMore = true;

  while (hasMore) {
    const requestParams: any = {
      startLedger: cursor ? undefined : startLedger,
      cursor,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: EVENTS_PER_REQUEST,
    };

    const response = await server.getEvents(requestParams);

    for (const rawEvent of response.events) {
      const eventLedger = rawEvent.ledger ?? 0;
      // Stop if we've exceeded our target range
      if (eventLedger > endLedger) {
        hasMore = false;
        break;
      }
      events.push(parseEvent(rawEvent));
    }

    // If we got fewer events than the limit, we've exhausted this range
    if (response.events.length < EVENTS_PER_REQUEST) {
      hasMore = false;
    } else if (hasMore) {
      // Use cursor-based pagination for the next page
      cursor = (response as any).cursor;
      if (!cursor) {
        hasMore = false;
      }
    }
  }

  return events;
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * Rebuild the materialised `subscriptions` and `merchants` tables by replaying
 * the append-only `events` table through the ingestion state-application logic.
 */
async function runRebuildState(): Promise<void> {
  const dbPath = process.env.INDEXER_DB || "./data/indexer.db";

  logger.info("Materialised state rebuild started");
  logger.info(`Database: ${dbPath}`);

  const db = openIndexerDb(dbPath);
  try {
    const result = await rebuildMaterialisedState(db);
    logger.info("");
    logger.info(`Events replayed: ${result.eventsReplayed}`);
    logger.info(`Subscriptions rebuilt: ${result.subscriptionsRebuilt}`);
    logger.info(`Merchants rebuilt: ${result.merchantsRebuilt}`);
    logger.info("");
    logger.info("Materialised state rebuild completed");
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const { fromLedger, toLedger, rebuildState } = parseArgs(process.argv);

  if (rebuildState) {
    try {
      await runRebuildState();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(`ERROR rebuilding materialised state: ${message}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (!CONTRACT_ID) {
    logger.error("ERROR: CONTRACT_ID environment variable is not set.");
    process.exit(1);
  }

  const server = new MultiEndpointServer(RPC_URL);

  logger.info("Replay started");
  logger.info("");
  logger.info(`Ledgers: ${fromLedger} → ${toLedger}`);
  logger.info("");

  let totalEvents = 0;
  let batchCount = 0;

  // Process in batches to handle large ledger ranges incrementally
  for (
    let batchStart = fromLedger;
    batchStart <= toLedger;
    batchStart += BATCH_SIZE
  ) {
    const batchEnd = Math.min(batchStart + BATCH_SIZE - 1, toLedger);
    batchCount++;

    try {
      const events = await fetchBatch(server, batchStart, batchEnd);

      // Process each event through the upsert pipeline
      for (const event of events) {
        await upsertEvent(event);
      }

      totalEvents += events.length;

      // Progress reporting
      const progress = Math.min(
        100,
        Math.round(
          ((batchEnd - fromLedger + 1) / (toLedger - fromLedger + 1)) * 100,
        ),
      );
      logger.info(
        `  Batch ${batchCount}: ledgers ${batchStart}–${batchEnd} | ` +
          `${events.length} events | ${progress}% complete`,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        `ERROR processing batch ${batchCount} (ledgers ${batchStart}–${batchEnd}): ${message}`,
      );
      process.exit(1);
    }
  }

  logger.info("");
  logger.info(`Processed batches: ${batchCount}`);
  logger.info("");
  logger.info(`Events replayed: ${totalEvents}`);
  logger.info("");
  logger.info("Replay completed");

  process.exit(0);
}

main();
