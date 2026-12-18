"use strict";
/**
 * lib/subscribers.js — Load subscriber addresses from a JSON file.
 */

const fs = require("fs");

/**
 * Load subscriber addresses from a JSON file.
 * @param {string} filePath  Path to a JSON array of Stellar addresses.
 * @param {string} [status]  Optional filter: "active" | "cancelled" | "paused" | "all"
 * @returns {Promise<string[]>}
 */
async function loadSubscribers(filePath, status = "all") {
  if (!fs.existsSync(filePath)) {
    console.warn(`Subscribers file not found: ${filePath}. Using empty list.`);
    return [];
  }

  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const list = Array.isArray(raw) ? raw : raw.subscribers ?? [];

  if (status === "all") return list.map((s) => (typeof s === "string" ? s : s.address));

  return list
    .filter((s) => typeof s === "object" && s.status === status)
    .map((s) => s.address);
}

module.exports = { loadSubscribers };
