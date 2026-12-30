#!/usr/bin/env node
// FlowPay WASM upload-size guard (issue #1607).
//
// Builds the release contract with `stellar contract build`, strips the doc text
// from the embedded spec (strip-spec-docs.mjs), then checks the artifact against Soroban's 128 KiB (131,072-byte) upload limit:
//
//   - prints the artifact size, the limit and the remaining headroom;
//   - warns when the artifact is above 90% of the limit;
//   - exits non-zero when the artifact is over the limit (or the build fails).
//
// This is a pre-deploy guard, not a profiler. See
// docs/development/PERFORMANCE-BENCHMARKING.md for how to find what occupies
// the WASM.
//
// Usage: node contract/scripts/check-wasm-size.mjs
// Exit codes: 0 = within the limit, 1 = build failed / missing artifact / too large.

import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const wasmPath = join(root, "target", "wasm32v1-none", "release", "flowpay.wasm");
const LIMIT_BYTES = 131_072;
const WARN_AT = 0.9;
const KIB = 1024;
const kib = (bytes) => (bytes / KIB).toFixed(2);

const build = spawnSync("stellar", ["contract", "build"], { cwd: root, stdio: "inherit" });
if (build.error) {
  console.error(`[check-wasm-size] Cannot run stellar contract build: ${build.error.message}`);
  process.exit(1);
}
if (build.status !== 0) {
  console.error(`[check-wasm-size] stellar contract build failed (exit ${build.status})`);
  process.exit(1);
}

// Docs embedded in the contract spec are stripped from the deployable artifact
// (see strip-spec-docs.mjs); this is what actually has to fit in 128 KiB.
const strip = spawnSync(process.execPath, [join(root, "contract", "scripts", "strip-spec-docs.mjs"), wasmPath], {
  cwd: root,
  stdio: "inherit",
});
if (strip.status !== 0) {
  console.error("[check-wasm-size] strip-spec-docs failed");
  process.exit(1);
}

let bytes;
try {
  bytes = statSync(wasmPath).size;
} catch (error) {
  console.error(`[check-wasm-size] Cannot stat ${wasmPath}: ${error.message}`);
  process.exit(1);
}

const headroom = LIMIT_BYTES - bytes;
const percent = ((bytes / LIMIT_BYTES) * 100).toFixed(1);
console.log(
  `[check-wasm-size] WASM is ${kib(bytes)} KiB of ${kib(LIMIT_BYTES)} KiB ` +
    `(${percent}% of the limit); headroom ${kib(Math.max(headroom, 0))} KiB`,
);

if (bytes > LIMIT_BYTES) {
  console.error(
    `[check-wasm-size] FAIL: artifact exceeds the ${LIMIT_BYTES}-byte upload limit by ` +
      `${bytes - LIMIT_BYTES} bytes; shrink it before deploying`,
  );
  process.exit(1);
}
if (bytes >= LIMIT_BYTES * WARN_AT) {
  console.warn(
    `[check-wasm-size] WARNING: artifact is at ${percent}% of the upload limit ` +
      `(less than 10% headroom); see docs/development/PERFORMANCE-BENCHMARKING.md`,
  );
}
console.log("[check-wasm-size] OK: artifact is within the 128 KiB upload limit");
