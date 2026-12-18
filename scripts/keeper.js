#!/usr/bin/env node
/**
 * keeper.js — Keeper service entry point.
 *
 * Loads subscriber addresses from a local JSON file, filters those whose
 * billing interval has elapsed, and calls batch_charge() on the FlowPay
 * contract via the Soroban RPC.
 *
 * Usage:
 *   node scripts/keeper.js
 *
 * Environment variables (see .env.example):
 *   KEEPER_SECRET        Stellar secret key for the keeper account
 *   CONTRACT_ID          Deployed FlowPay contract ID
 *   RPC_URL              Soroban RPC endpoint
 *   NETWORK_PASSPHRASE   Stellar network passphrase
 *   SUBSCRIBERS_FILE     Path to JSON file with subscriber addresses
 *   BATCH_SIZE           Max subscribers per batch_charge call (default: 50)
 */

"use strict";

const { StellarSdk } = require("@stellar/stellar-sdk");
const { loadConfig } = require("./lib/config");
const { buildBatchChargeTx, submitTx } = require("./lib/stellar");
const { loadSubscribers } = require("./lib/subscribers");

async function main() {
  const config = loadConfig();
  const subscribers = await loadSubscribers(config.subscribersFile);

  if (subscribers.length === 0) {
    console.log("No subscribers to charge.");
    return;
  }

  const batchSize = config.batchSize ?? 50;
  for (let i = 0; i < subscribers.length; i += batchSize) {
    const batch = subscribers.slice(i, i + batchSize);
    console.log(
      `Charging batch ${Math.floor(i / batchSize) + 1}: ${batch.length} subscribers`
    );
    const xdr = await buildBatchChargeTx(config, batch);
    const result = await submitTx(config, xdr);
    console.log("Batch result:", result);
  }
}

main().catch((err) => {
  console.error("Keeper error:", err);
  process.exit(1);
});
