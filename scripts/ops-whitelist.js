#!/usr/bin/env node
/**
 * ops-whitelist.js — Manage the merchant whitelist.
 *
 * Calls add_merchant() or remove_merchant() on the FlowPay contract.
 * Requires admin credentials.
 *
 * Usage:
 *   node scripts/ops-whitelist.js add <merchant-address>
 *   node scripts/ops-whitelist.js remove <merchant-address>
 *   node scripts/ops-whitelist.js enable
 *   node scripts/ops-whitelist.js disable
 *
 * Environment variables:
 *   CONTRACT_ID    FlowPay contract ID
 *   RPC_URL        Soroban RPC endpoint
 *   ADMIN_SECRET   Stellar secret key for the admin account
 */

"use strict";

const { loadConfig } = require("./lib/config");
const { whitelistMerchant, setWhitelistEnabled } = require("./lib/stellar");

async function main() {
  const [, , action, address] = process.argv;

  if (!action) {
    console.error("Usage: node scripts/ops-whitelist.js <add|remove|enable|disable> [address]");
    process.exit(1);
  }

  const config = loadConfig();

  switch (action) {
    case "add":
      await whitelistMerchant(config, address, true);
      console.log(`Merchant ${address} added to whitelist.`);
      break;
    case "remove":
      await whitelistMerchant(config, address, false);
      console.log(`Merchant ${address} removed from whitelist.`);
      break;
    case "enable":
      await setWhitelistEnabled(config, true);
      console.log("Merchant whitelist enabled.");
      break;
    case "disable":
      await setWhitelistEnabled(config, false);
      console.log("Merchant whitelist disabled.");
      break;
    default:
      console.error(`Unknown action: ${action}`);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("Whitelist error:", err);
  process.exit(1);
});
