#!/usr/bin/env node
/**
 * indexer-replay.js — Re-index events from a given ledger range.
 *
 * Useful after a database reset or when backfilling historical data.
 *
 * Usage:
 *   node scripts/indexer-replay.js --from-ledger <n> --to-ledger <m>
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { replayEvents } = require("./lib/events");

async function main() {
  const argv = process.argv;
  const fromIdx = argv.indexOf("--from-ledger");
  const toIdx = argv.indexOf("--to-ledger");

  if (fromIdx === -1 || toIdx === -1) {
    console.error("Usage: node scripts/indexer-replay.js --from-ledger <n> --to-ledger <m>");
    process.exit(1);
  }

  const from = parseInt(argv[fromIdx + 1], 10);
  const to = parseInt(argv[toIdx + 1], 10);
  const config = loadConfig();

  await replayEvents(config, from, to);
}

main().catch((err) => {
  console.error("Replay error:", err);
  process.exit(1);
});
