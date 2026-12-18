#!/usr/bin/env node
/**
 * report-revenue.js — Print merchant revenue report.
 *
 * Queries the FlowPay contract for cumulative revenue per merchant and
 * prints a formatted table to stdout. Optionally write JSON to a file.
 *
 * Usage:
 *   node scripts/report-revenue.js [--merchant <address>] [--out <file.json>]
 *
 * Options:
 *   --merchant   Filter to a single merchant address.
 *   --out        Write JSON output to this file path instead of stdout.
 *
 * Environment variables:
 *   CONTRACT_ID   FlowPay contract ID
 *   RPC_URL       Soroban RPC endpoint
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { getMerchantRevenue } = require("./lib/stellar");

async function main() {
  const argv = process.argv;
  const merchantIdx = argv.indexOf("--merchant");
  const outIdx = argv.indexOf("--out");

  const merchant = merchantIdx !== -1 ? argv[merchantIdx + 1] : null;
  const outFile = outIdx !== -1 ? argv[outIdx + 1] : null;

  const config = loadConfig();
  const revenue = await getMerchantRevenue(config, merchant);

  if (outFile) {
    const fs = require("fs");
    fs.writeFileSync(outFile, JSON.stringify(revenue, null, 2));
    console.log(`Revenue report written to ${outFile}`);
  } else {
    console.table(revenue);
  }
}

main().catch((err) => {
  console.error("Report error:", err);
  process.exit(1);
});
