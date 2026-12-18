"use strict";
/**
 * lib/stellar.js — Low-level Soroban RPC helpers used by all scripts.
 *
 * All contract invocations funnel through here so the RPC URL and
 * network passphrase are configured in a single place.
 */

// NOTE: This module requires @stellar/stellar-sdk to be installed.
// Run `npm install` in the scripts/ directory before using.

async function buildBatchChargeTx(config, users) {
  // Stub: build and simulate a batch_charge transaction, return XDR string.
  // Replace with real SDK calls when deploying.
  throw new Error("buildBatchChargeTx: not yet implemented — see docs/scripts/keeper.md");
}

async function submitTx(config, xdr) {
  // Stub: sign with keeper secret and submit the XDR transaction.
  throw new Error("submitTx: not yet implemented — see docs/scripts/keeper.md");
}

async function getMerchantRevenue(config, merchantAddress) {
  throw new Error("getMerchantRevenue: not yet implemented — see docs/scripts/reports.md");
}

async function extendTtl(config, subscriberAddress) {
  throw new Error("extendTtl: not yet implemented — see docs/scripts/ops.md");
}

async function whitelistMerchant(config, merchantAddress, add) {
  throw new Error("whitelistMerchant: not yet implemented — see docs/scripts/ops.md");
}

async function setWhitelistEnabled(config, enabled) {
  throw new Error("setWhitelistEnabled: not yet implemented — see docs/scripts/ops.md");
}

async function setFee(config, collector, bps) {
  throw new Error("setFee: not yet implemented — see docs/scripts/ops.md");
}

module.exports = {
  buildBatchChargeTx,
  submitTx,
  getMerchantRevenue,
  extendTtl,
  whitelistMerchant,
  setWhitelistEnabled,
  setFee,
};
