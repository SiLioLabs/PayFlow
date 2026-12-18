"use strict";
/**
 * lib/config.js — Load and validate keeper/ops configuration from env vars.
 */

function loadConfig() {
  const required = ["CONTRACT_ID", "RPC_URL", "KEEPER_SECRET"];
  const missing = required.filter((k) => !process.env[k]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  return {
    contractId: process.env.CONTRACT_ID,
    rpcUrl: process.env.RPC_URL ?? "https://soroban-testnet.stellar.org",
    networkPassphrase:
      process.env.NETWORK_PASSPHRASE ??
      "Test SDF Network ; September 2015",
    keeperSecret: process.env.KEEPER_SECRET,
    adminSecret: process.env.ADMIN_SECRET,
    subscribersFile: process.env.SUBSCRIBERS_FILE ?? "subscribers.json",
    batchSize: process.env.BATCH_SIZE ? parseInt(process.env.BATCH_SIZE, 10) : 50,
    indexerDb: process.env.INDEXER_DB ?? "indexer.db",
    cursorFile: process.env.CURSOR_FILE ?? ".indexer-cursor",
  };
}

module.exports = { loadConfig };
