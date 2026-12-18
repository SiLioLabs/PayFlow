import path from "node:path";
import { buildOptimizedBatches } from "../batch-optimizer.js";
import {
  recordChargeResults,
  recordSubscriptionChargeResults,
  setActiveSubscribers,
} from "../metrics-server.js";
import { addCandidateOutcome, addPageTally } from "../lib/dry-run-stats.js";
import {
  BATCH_SIZE, CONTRACT_ID, DRY_RUN, NETWORK_PASSPHRASE, REPORT_DIR, RPC_URL, USE_LEGACY_PAGING,
  batchBudgetExhausted, batchesProcessed, markBatchProcessed, canScheduleNextBatch, shutdown,
  logger, log, stroopsToXlm, writeJsonFile, readJsonFile,
} from "./runtime.js";
import type { CandidateRecord } from "../lib/dry-run-stats.js";
import type { LatestLiveRecord, DryRunReport } from "./runtime.js";
import {
  discoverAdditionalSubscriptions,
  getSubscriberCount,
  getSubscriberPage,
  isContractPaused,
} from "./discovery.js";
import type { AdditionalSubscriptionDiscovery } from "./discovery.js";
import { processByIdCharge, processPageDryRun, processPageLive } from "./submit.js";

// ── Cycle ────────────────────────────────────────────────────────────────────

export interface CycleReport {
  totalChecked: number;
  totalCharged: number;
  totalVolume: bigint;
  totalSkips: Record<string, number>;
  candidates: CandidateRecord[];
  errors: string[];
  txHashes: string[];
  nextByIdDueAt: number | null;
  /** Grace-period lapse metrics: charged vs lapsed by ordering rationale. */
  graceMetrics: {
    urgentCharged: number;
    urgentLapsed: number;
    normalCharged: number;
    normalLapsed: number;
  };
}

export async function runCycle(): Promise<CycleReport> {
  const isDryRun = DRY_RUN;
  const report: CycleReport = {
    totalChecked: 0,
    totalCharged: 0,
    totalVolume: 0n,
    totalSkips: {},
    candidates: [],
    errors: [],
    txHashes: [],
    nextByIdDueAt: null,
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

  if (USE_LEGACY_PAGING) {
    log(isDryRun, "Using LEGACY sequential paging (KEEPER_USE_LEGACY_PAGING=true)");
    await runCycleLegacy(report, isDryRun);
  } else {
    log(isDryRun, "Using OPTIMIZED grace-urgency ordering (default)");
    await runCycleOptimized(report, isDryRun);
  }

  await runAdditionalSubscriptionCycle(report, isDryRun);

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

async function runAdditionalSubscriptionCycle(
  report: CycleReport,
  isDryRun: boolean,
): Promise<void> {
  let discovery: AdditionalSubscriptionDiscovery;
  try {
    discovery = await discoverAdditionalSubscriptions(
      Math.floor(Date.now() / 1000),
    );
  } catch (error) {
    const message = `By-ID subscription discovery failed: ${error instanceof Error ? error.message : String(error)}`;
    logger.error(message);
    report.errors.push(message);
    return;
  }

  report.totalChecked += discovery.checked;
  report.nextByIdDueAt = discovery.nextDueAt;
  const skippedResults: Record<string, number> = {};
  for (const candidate of discovery.outcomes) {
    addCandidateOutcome(report, candidate);
    skippedResults[candidate.result] =
      (skippedResults[candidate.result] ?? 0) + 1;
  }
  if (Object.keys(skippedResults).length > 0) {
    recordChargeResults(skippedResults);
    recordSubscriptionChargeResults("by_id", skippedResults);
  }
  for (const error of discovery.errors) {
    logger.error(error);
    report.errors.push(error);
  }

  for (const subscription of discovery.ready) {
    if (!canScheduleNextBatch(shutdown)) {
      logger.info("Shutdown in progress — not scheduling further by-ID charges", {
        mode: isDryRun ? "dry-run" : "live",
        scheduled: batchesProcessed,
        remaining: discovery.ready.length,
      });
      break;
    }
    if (batchBudgetExhausted()) break;

    markBatchProcessed();
    const outcome = await processByIdCharge(subscription, isDryRun);
    const candidate: CandidateRecord = {
      user: subscription.user,
      subscriptionId: subscription.id.toString(),
      result: outcome.result,
      amountStroops:
        outcome.result === "Charged" ? outcome.amount.toString() : "0",
    };
    addCandidateOutcome(report, candidate);
    if (outcome.txHash) report.txHashes.push(outcome.txHash);
    if (outcome.error) {
      const message = `By-ID charge failed for ${subscription.user}/${subscription.id}: ${outcome.error}`;
      logger.error(message);
      report.errors.push(message);
    }

    logger.info("By-ID subscription processed", {
      mode: isDryRun ? "dry-run" : "live",
      user: subscription.user,
      subscription_id: subscription.id.toString(),
      result: outcome.result,
      next_charge_at: subscription.nextChargeAt,
      volume_xlm: stroopsToXlm(outcome.amount),
      tx_hash: outcome.txHash,
    });
  }
}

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
    markBatchProcessed();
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
    markBatchProcessed();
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

