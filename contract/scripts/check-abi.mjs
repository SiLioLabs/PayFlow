#!/usr/bin/env node
// FlowPay public ABI snapshot drift check (issue #1605).
//
// `contract/abi/flowpay.abi.json` records the output of:
//   stellar contract info interface --wasm <release.wasm> --output json-formatted
//
// Checking this snapshot against a fresh release build catches silent changes
// to public function signatures, struct fields, enum variants, error numbers,
// and event schemas before they break off-chain clients or indexers.
//
// Usage:
//   node contract/scripts/check-abi.mjs             # rebuild, extract, diff against snapshot
//   node contract/scripts/check-abi.mjs --no-build  # skip `stellar contract build`
//   node contract/scripts/check-abi.mjs --update    # rebuild and rewrite snapshot file
//   node contract/scripts/check-abi.mjs --wasm <p>  # read interface from a specific WASM
//
// Exit codes:
//   0 — ABI matches committed snapshot (or snapshot updated via --update)
//   1 — snapshot missing, build/CLI failed, or ABI drifted from snapshot

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripSpecDocs } from "./strip-spec-docs.mjs";

const contractDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(contractDir, "..");
const abiDir = join(contractDir, "abi");
const abiPath = join(abiDir, "flowpay.abi.json");

const DEFAULT_WASM_CANDIDATES = [
  join(repoDir, "target", "wasm32v1-none", "release", "flowpay.wasm"),
  join(contractDir, "target", "wasm32v1-none", "release", "flowpay.wasm"),
  join(repoDir, "target", "wasm32-unknown-unknown", "release", "flowpay.wasm"),
  join(contractDir, "target", "wasm32-unknown-unknown", "release", "flowpay.wasm"),
];

function parseArgs(argv) {
  let update = false;
  let noBuild = false;
  let wasmOverride = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--update") {
      update = true;
    } else if (arg === "--no-build") {
      noBuild = true;
    } else if (arg === "--wasm") {
      wasmOverride = argv[++i];
      if (!wasmOverride || wasmOverride.startsWith("--")) {
        throw new Error("--wasm requires a file path argument");
      }
    } else if (arg.startsWith("--wasm=")) {
      wasmOverride = arg.slice("--wasm=".length);
      if (!wasmOverride) {
        throw new Error("--wasm= requires a non-empty file path");
      }
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }

  return { update, noBuild, wasmOverride };
}

function resolveWasmPath(wasmOverride) {
  if (wasmOverride) {
    const abs = resolve(process.cwd(), wasmOverride);
    if (!existsSync(abs)) {
      throw new Error(`WASM artifact not found at ${abs}`);
    }
    return abs;
  }

  for (const candidate of DEFAULT_WASM_CANDIDATES) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    "Release WASM artifact not found. Build it with `stellar contract build` " +
      `(expected ${relative(repoDir, DEFAULT_WASM_CANDIDATES[0])}) or pass --wasm <path>.`
  );
}

function runBuild() {
  console.log("check-abi: building release contract WASM (`stellar contract build`)...");
  execFileSync("stellar", ["contract", "build"], {
    cwd: contractDir,
    stdio: "inherit",
  });
}

function readInterfaceJson(wasmPath) {
  // The snapshot describes the deployable artifact, whose embedded spec has no
  // doc text (see strip-spec-docs.mjs), so doc edits never count as ABI drift.
  const tmp = mkdtempSync(join(tmpdir(), "flowpay-abi-"));
  let raw;
  try {
    const stripped = join(tmp, "flowpay.stripped.wasm");
    writeFileSync(stripped, stripSpecDocs(readFileSync(wasmPath)).wasm);
    raw = execFileSync(
      "stellar",
      ["contract", "info", "interface", "--wasm", stripped, "--output", "json-formatted"],
      {
        cwd: contractDir,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      }
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`stellar contract info interface returned invalid JSON: ${error.message}`);
  }
}

/**
 * Recursively sorts object keys for deterministic equality comparisons while
 * preserving array order (reordering enum cases, error codes, or struct fields
 * IS a breaking ABI change and must be flagged).
 */
function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function canonicalString(value) {
  return JSON.stringify(canonicalize(value));
}

/**
 * Indexes ABI entries into a Map<key, value> so drift reports can name every
 * added, removed, or changed function, struct, enum, error enum, union, or
 * event. Supports both Stellar CLI's tagged-object array output
 * (`[{ function: { name, ... } }, ...]`) and `{ type, name, ... }` entries.
 */
function indexAbiEntries(abi) {
  const entries = new Map();

  if (Array.isArray(abi)) {
    abi.forEach((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const keys = Object.keys(entry);
        if (keys.length === 1 && entry[keys[0]] && typeof entry[keys[0]] === "object") {
          const kind = keys[0];
          const inner = entry[kind];
          const name = inner.name ?? `[${index}]`;
          entries.set(`${kind}:${name}`, inner);
          return;
        }
        const kind = entry.type ?? entry.kind ?? "entry";
        const name = entry.name ?? `[${index}]`;
        entries.set(`${kind}:${name}`, entry);
        return;
      }
      entries.set(`entry:[${index}]`, entry);
    });
    return entries;
  }

  if (abi && typeof abi === "object") {
    for (const [key, value] of Object.entries(abi)) {
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          const name = item && typeof item === "object" && item.name ? item.name : `[${index}]`;
          entries.set(`${key}:${name}`, item);
        });
      } else {
        entries.set(key, value);
      }
    }
  }

  return entries;
}

function changedFields(expected, actual) {
  if (
    expected === null ||
    actual === null ||
    typeof expected !== "object" ||
    typeof actual !== "object" ||
    Array.isArray(expected) ||
    Array.isArray(actual)
  ) {
    return ["value"];
  }
  const fields = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const changed = [];
  for (const field of [...fields].sort()) {
    if (canonicalString(expected[field]) !== canonicalString(actual[field])) {
      changed.push(field);
    }
  }
  return changed;
}

function diffAbi(expectedAbi, actualAbi) {
  const expected = indexAbiEntries(expectedAbi);
  const actual = indexAbiEntries(actualAbi);

  const added = [];
  const removed = [];
  const changed = [];

  for (const [key, value] of expected.entries()) {
    if (!actual.has(key)) {
      removed.push(key);
    } else if (canonicalString(value) !== canonicalString(actual.get(key))) {
      changed.push({
        key,
        fields: changedFields(value, actual.get(key)),
      });
    }
  }

  for (const key of actual.keys()) {
    if (!expected.has(key)) {
      added.push(key);
    }
  }

  added.sort();
  removed.sort();
  changed.sort((a, b) => a.key.localeCompare(b.key));

  return { added, removed, changed, expectedCount: expected.size, actualCount: actual.size };
}

function main() {
  const { update, noBuild, wasmOverride } = parseArgs(process.argv.slice(2));

  if (!noBuild && !wasmOverride) {
    runBuild();
  }

  const wasmPath = resolveWasmPath(wasmOverride);
  const currentAbi = readInterfaceJson(wasmPath);
  const formatted = `${JSON.stringify(currentAbi, null, 2)}\n`;

  if (update) {
    mkdirSync(abiDir, { recursive: true });
    writeFileSync(abiPath, formatted, "utf8");
    const count = indexAbiEntries(currentAbi).size;
    console.log(`check-abi: wrote ${count} ABI entries to ${relative(repoDir, abiPath)}`);
    return;
  }

  if (!existsSync(abiPath)) {
    console.error(`check-abi: snapshot not found at ${relative(repoDir, abiPath)}`);
    console.error("  Generate and commit it with: node contract/scripts/check-abi.mjs --update");
    process.exit(1);
  }

  let committedAbi;
  try {
    committedAbi = JSON.parse(readFileSync(abiPath, "utf8"));
  } catch (error) {
    console.error(`check-abi: committed snapshot is invalid JSON: ${error.message}`);
    process.exit(1);
  }

  const diff = diffAbi(committedAbi, currentAbi);
  const hasDrift =
    diff.added.length > 0 ||
    diff.removed.length > 0 ||
    diff.changed.length > 0 ||
    canonicalString(committedAbi) !== canonicalString(currentAbi);

  console.log("");
  console.log("FlowPay contract ABI check");
  console.log(`  snapshot: ${relative(repoDir, abiPath)} (${diff.expectedCount} entries)`);
  console.log(`  current:  ${relative(repoDir, wasmPath)} (${diff.actualCount} entries)`);
  console.log(
    `  added: ${diff.added.length}  removed: ${diff.removed.length}  changed: ${diff.changed.length}`
  );
  console.log("");

  if (!hasDrift) {
    console.log("check-abi: OK — contract ABI matches committed snapshot.");
    return;
  }

  if (diff.added.length > 0) {
    console.error("check-abi: added ABI entries:");
    for (const key of diff.added) console.error(`  + ${key}`);
    console.error("");
  }
  if (diff.removed.length > 0) {
    console.error("check-abi: removed ABI entries:");
    for (const key of diff.removed) console.error(`  - ${key}`);
    console.error("");
  }
  if (diff.changed.length > 0) {
    console.error("check-abi: changed ABI entries:");
    for (const { key, fields } of diff.changed) {
      console.error(`  ~ ${key} (changed: ${fields.join(", ")})`);
    }
    console.error("");
  }

  if (diff.added.length === 0 && diff.removed.length === 0 && diff.changed.length === 0) {
    console.error("check-abi: FAIL — top-level ABI JSON differs from committed snapshot.");
    console.error("");
  }

  console.error("If this ABI change is intentional, update and commit the snapshot:");
  console.error("  node contract/scripts/check-abi.mjs --update");
  console.error("See docs/DOC-GUARDS.md for the ABI update workflow.");
  process.exit(1);
}

try {
  main();
} catch (error) {
  console.error(`check-abi: ${error.message}`);
  process.exit(1);
}
