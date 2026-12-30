/**
 * check-no-console.mjs — forbid console.* in non-test scripts.
 *
 * Output must go through the shared logger (logger.ts) so levels, secret
 * redaction and --json/LOG_FORMAT=json apply. Files in LEGACY_ALLOWLIST are
 * pre-existing report/CLI tools whose stdout is their product; they are
 * exempt until migrated. Remove an entry once the file is clean — never add
 * new ones. keeper.ts, indexer.ts and webhook.ts are enforced.
 *
 * Exit 0 = clean, 1 = violations.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const LEGACY_ALLOWLIST = new Set([
  "alert-expiring-allowances.ts",
  "alert-failed-charges.ts",
  "audit-trail.ts",
  "backup-indexer-db.ts",
  "batch-optimizer.ts",
  "churn-analysis.ts",
  "config.ts",
  "deploy-pipeline.ts",
  "event-dedup.ts",
  "export-merchant-report.ts",
  "fee-revenue-report.ts",
  "generate-env-reference.ts",
  "grace-period-monitor.ts",
  "horizon-backfill.ts",
  "indexer-api.ts",
  "lint-duplicates.ts",
  "merchant-analytics.ts",
  "onboard-merchant.ts",
  "pre-upgrade-check.ts",
  "query-events.ts",
  "renewal-forecast.ts",
  "replay-dlq.ts",
  "restore-indexer-db.ts",
  "rpc-client.ts",
  "snapshot-diff.ts",
  "soroban-admin.ts",
  "subscriber-health-dashboard.ts",
  "subscription-snapshot.ts",
  "testnet-setup.ts",
  "top-merchants.ts",
  "watch-events.ts",
  "lib/keeper-coordinator.ts",
  // Shared CLI/report framework: their default sinks are stdout/stderr by design.
  "lib/cli.ts",
  "lib/report.ts",
]);
const SKIP_DIRS = new Set(["node_modules", "__tests__", "test", "tests", "examples"]);

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

const violations = [];
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).split("\\").join("/");
  if (LEGACY_ALLOWLIST.has(rel)) continue;
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    if (/\bconsole\.(log|error|warn|info|debug)\b/.test(line)) violations.push(`${rel}:${i + 1}: ${line.trim()}`);
  });
}
if (violations.length) {
  console.error("console.* is forbidden in non-test scripts; use logger.ts:\n" + violations.join("\n"));
  process.exit(1);
}
console.log("check-no-console: OK");
