#!/usr/bin/env node
/**
 * ops-extend-ttl.js — Extend TTL for subscriber storage entries.
 *
 * Reads a list of subscriber addresses and calls extend_subscription_ttl()
 * for each one to prevent their persistent storage entries from being
 * evicted by the Stellar network.
 *
 * Run this periodically (e.g. monthly) to maintain liveness for all
 * active subscribers.
 *
 * Usage:
 *   node scripts/ops-extend-ttl.js [--subscribers <file.json>]
 *
 * Environment variables:
 *   CONTRACT_ID     FlowPay contract ID
 *   RPC_URL         Soroban RPC endpoint
 *   KEEPER_SECRET   Stellar secret key for submitting transactions
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { loadSubscribers } = require("./lib/subscribers");
const { extendTtl } = require("./lib/stellar");

async function main() {
  const argv = process.argv;
  const fileIdx = argv.indexOf("--subscribers");
  const config = loadConfig();
  const file = fileIdx !== -1 ? argv[fileIdx + 1] : config.subscribersFile;

  const subscribers = await loadSubscribers(file);
  console.log(`Extending TTL for ${subscribers.length} subscribers...`);

  for (const address of subscribers) {
    await extendTtl(config, address);
    console.log(`  Extended TTL: ${address}`);
  }

  console.log("Done.");
}

main().catch((err) => {
  console.error("TTL extension error:", err);
  process.exit(1);
});
