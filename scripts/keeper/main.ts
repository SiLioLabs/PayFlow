import {
  BATCH_SIZE, DRY_RUN, INTERVAL_SECONDS, KEEPER_PUBLIC_KEY, KEEPER_SECRET,
  NETWORK_PASSPHRASE, MAX_BATCHES, logger, log, shutdown, validateEnv, showHelp,
  redactSecret, setBatchSize, installShutdownSignals, flushDlq,
} from "./runtime.js";
import type { CleanupResult } from "./runtime.js";
import { resolveBatchSize, secondsUntilNextDue } from "./discovery.js";
import { runCycle } from "./cycle.js";
import type { CycleReport } from "./cycle.js";
import { startMetricsServer, incrementCycles, stopMetricsServer } from "../metrics-server.js";

// ── Main ─────────────────────────────────────────────────────────────────────

export async function runMain(): Promise<void> {
  const argv = process.argv.slice(2);

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") showHelp();
  }

  const once = argv.includes("--once") || MAX_BATCHES !== undefined;

  validateEnv();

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
  setBatchSize(await resolveBatchSize());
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
      process.exit(1);
    }
    incrementCycles();
    // Exit 1 only when the cycle could not run at all (no subscribers were
    // even checked AND errors occurred).  A cycle that ran but charged nothing
    // because nothing was due is a normal, successful outcome (exit 0).
    // Per-subscriber failures are surfaced in the report and metrics; legacy
    // batch failures also go to the DLQ. They do not change the exit code.
    const cycleFailure = report.errors.length > 0 && report.totalChecked === 0;
    const cleanupResult = await cleanup();
    uninstallSignals();
    process.exit(cycleFailure || !cleanupResult.completed ? 1 : 0);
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
    if (report.nextByIdDueAt !== null) {
      const byIdUntilDue = Math.max(
        report.nextByIdDueAt - Math.floor(Date.now() / 1000),
        1,
      );
      if (byIdUntilDue < delaySeconds) delaySeconds = byIdUntilDue;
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
    process.exit(1);
  }

  logger.info("Keeper stopped", { signal: shutdown.signal });
  process.exit(0);
}
