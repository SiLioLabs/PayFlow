#!/usr/bin/env node
/**
 * gen-undocumented-scripts.mjs
 *
 * CI check: finds every *.js and *.sh file in scripts/ and verifies that:
 *   1. The script appears in scripts/README.md (the index).
 *   2. Its tool-group page exists in docs/scripts/.
 *
 * Exits with code 1 and prints missing entries if either check fails.
 * Exits with code 0 when every script is accounted for.
 *
 * Usage:
 *   node scripts/gen-undocumented-scripts.mjs
 */

import { readFileSync, readdirSync, existsSync } from "fs";
import { join, basename, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

// ── Collect all script files (excluding lib/ helpers and this file itself) ──
const SCRIPTS_DIR = join(ROOT, "scripts");
const allFiles = readdirSync(SCRIPTS_DIR);

const scriptFiles = allFiles.filter((f) => {
  if (f === "gen-undocumented-scripts.mjs") return false;
  if (f.startsWith("lib")) return false; // skip lib/
  return f.endsWith(".js") || f.endsWith(".sh") || f.endsWith(".mjs");
});

// ── Read scripts/README.md ───────────────────────────────────────────────────
const indexPath = join(SCRIPTS_DIR, "README.md");
if (!existsSync(indexPath)) {
  console.error("FAIL: scripts/README.md does not exist.");
  process.exit(1);
}
const indexContent = readFileSync(indexPath, "utf8");

// ── Check scripts/README.md line count ──────────────────────────────────────
const lineCount = indexContent.split("\n").length;
if (lineCount > 200) {
  console.error(`FAIL: scripts/README.md is ${lineCount} lines (must be <= 200).`);
  process.exit(1);
}

// ── Verify every script appears in the index ────────────────────────────────
const missing_index = scriptFiles.filter((f) => !indexContent.includes(f));

// ── Verify docs/scripts/ pages exist for each tool group ────────────────────
const DOCS_SCRIPTS_DIR = join(ROOT, "docs", "scripts");
const requiredPages = ["keeper.md", "indexer.md", "reports.md", "ops.md", "deployment.md"];
const missing_pages = requiredPages.filter((p) => !existsSync(join(DOCS_SCRIPTS_DIR, p)));

// ── Report ───────────────────────────────────────────────────────────────────
let failed = false;

if (missing_index.length > 0) {
  console.error("FAIL: The following scripts are not listed in scripts/README.md:");
  missing_index.forEach((f) => console.error(`  - ${f}`));
  failed = true;
}

if (missing_pages.length > 0) {
  console.error("FAIL: The following docs/scripts/ pages are missing:");
  missing_pages.forEach((p) => console.error(`  - docs/scripts/${p}`));
  failed = true;
}

if (failed) {
  process.exit(1);
}

console.log(`OK: All ${scriptFiles.length} scripts are documented and all tool-group pages exist.`);
console.log(`    scripts/README.md: ${lineCount} lines (limit: 200)`);
process.exit(0);
