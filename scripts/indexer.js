#!/usr/bin/env node
/**
 * indexer.js — Contract event indexer.
 *
 * Polls the Soroban RPC for FlowPay contract events (subscribed, charged,
 * cancelled, pay_per_use, paused, resumed) and writes them to a local
 * SQLite database or JSON log.
 *
 * Usage:
 *   node scripts/indexer.js [--from-ledger <n>]
 *
 * Options:
 *   --from-ledger   Start indexing from this ledger sequence number.
 *                   Defaults to the value stored in the cursor file, or 0.
 *
 * Environment variables:
 *   CONTRACT_ID          FlowPay contract ID
 *   RPC_URL              Soroban RPC endpoint
 *   INDEXER_DB           Path to SQLite database file (default: indexer.db)
 *   CURSOR_FILE          Path to cursor file (default: .indexer-cursor)
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { pollEvents } = require("./lib/events");

async function main() {
  const fromLedger = parseFromLedger(process.argv);
  const config = loadConfig();
  await pollEvents(config, fromLedger);
}

function parseFromLedger(argv) {
  const idx = argv.indexOf("--from-ledger");
  if (idx !== -1 && argv[idx + 1]) {
    return parseInt(argv[idx + 1], 10);
  }
  return null;
}

main().catch((err) => {
  console.error("Indexer error:", err);
  process.exit(1);
});
