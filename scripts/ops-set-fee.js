#!/usr/bin/env node
/**
 * ops-set-fee.js — Set the protocol fee collector and basis points.
 *
 * Calls set_fee(collector, bps) on the FlowPay contract. Requires admin
 * credentials. 100 bps = 1%.
 *
 * Usage:
 *   node scripts/ops-set-fee.js --collector <address> --bps <number>
 *
 * Environment variables:
 *   CONTRACT_ID    FlowPay contract ID
 *   RPC_URL        Soroban RPC endpoint
 *   ADMIN_SECRET   Stellar secret key for the admin account
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { setFee } = require("./lib/stellar");

async function main() {
  const argv = process.argv;
  const collectorIdx = argv.indexOf("--collector");
  const bpsIdx = argv.indexOf("--bps");

  if (collectorIdx === -1 || bpsIdx === -1) {
    console.error("Usage: node scripts/ops-set-fee.js --collector <address> --bps <number>");
    process.exit(1);
  }

  const collector = argv[collectorIdx + 1];
  const bps = parseInt(argv[bpsIdx + 1], 10);
  const config = loadConfig();

  await setFee(config, collector, bps);
  console.log(`Protocol fee set: collector=${collector}, bps=${bps}`);
}

main().catch((err) => {
  console.error("Set fee error:", err);
  process.exit(1);
});
