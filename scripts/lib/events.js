"use strict";
/**
 * lib/events.js — Contract event polling and replay helpers.
 */

async function pollEvents(config, fromLedger) {
  // Stub: continuously poll RPC for new FlowPay events and persist them.
  throw new Error("pollEvents: not yet implemented — see docs/scripts/indexer.md");
}

async function replayEvents(config, fromLedger, toLedger) {
  // Stub: fetch and persist all events in [fromLedger, toLedger].
  throw new Error("replayEvents: not yet implemented — see docs/scripts/indexer.md");
}

module.exports = { pollEvents, replayEvents };
