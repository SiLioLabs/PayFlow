#!/usr/bin/env node
/**
 * report-subscribers.js — Print active subscriber report.
 *
 * Reads the subscriber list from the indexer database and prints active,
 * cancelled, and paused counts along with next-charge timestamps.
 *
 * Usage:
 *   node scripts/report-subscribers.js [--status active|cancelled|paused|all]
 *
 * Environment variables:
 *   INDEXER_DB   Path to indexer SQLite database (default: indexer.db)
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { loadSubscribers } = require("./lib/subscribers");

async function main() {
  const argv = process.argv;
  const statusIdx = argv.indexOf("--status");
  const status = statusIdx !== -1 ? argv[statusIdx + 1] : "all";

  const config = loadConfig();
  const subscribers = await loadSubscribers(config.subscribersFile, status);

  console.log(`Subscribers (${status}):`);
  console.table(subscribers);
}

main().catch((err) => {
  console.error("Report error:", err);
  process.exit(1);
});
