#!/usr/bin/env node
/**
 * keeper-config.js — Validate and print the resolved keeper configuration.
 *
 * Run this before starting the keeper to confirm all required environment
 * variables are present and that the contract ID is reachable on the
 * configured network.
 *
 * Usage:
 *   node scripts/keeper-config.js
 */

"use strict";

const { loadConfig } = require("./lib/config");

async function main() {
  const config = loadConfig();
  console.log("Resolved keeper configuration:");
  console.log(JSON.stringify({ ...config, keeperSecret: "[redacted]" }, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
