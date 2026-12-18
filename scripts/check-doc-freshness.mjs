/**
 * Documentation freshness check (issue #1696).
 *
 * A page under docs/ can declare which contract version it was last checked
 * against with a `verified_against` field in YAML front matter:
 *
 *   ---
 *   verified_against: 0.1.0
 *   ---
 *
 * The current version is the one `get_version` returns, which is the
 * `[package] version` of contract/Cargo.toml (CONTRACT_VERSION is
 * `env!("CARGO_PKG_VERSION")`).
 *
 * Reports, as warnings:
 *   - stale pages: marker older than the current contract version,
 *   - pages whose marker is not a valid `MAJOR.MINOR.PATCH` version,
 *   - pages with no marker.
 *
 * Always exits 0: freshness is advisory, it does not block a PR.
 *
 * Usage: node scripts/check-doc-freshness.mjs
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(ROOT, "docs");

function contractVersion() {
  const toml = readFileSync(join(ROOT, "contract", "Cargo.toml"), "utf8");
  const pkg = toml.split(/^\[/m).find((s) => s.startsWith("package]"));
  const m = pkg && pkg.match(/^version\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error("could not read [package] version from contract/Cargo.toml");
  return m[1];
}

function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Returns the `verified_against` value, or null if there is none. */
function readMarker(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!fm) return null;
  const m = /^verified_against:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/m.exec(fm[1]);
  return m ? m[1] : null;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

const current = contractVersion();
const currentParsed = parseVersion(current);
const stale = [];
const invalid = [];
const missing = [];
let verified = 0;

for (const file of walk(DOCS).sort()) {
  const rel = relative(ROOT, file);
  const marker = readMarker(readFileSync(file, "utf8"));
  if (marker === null) {
    missing.push(rel);
    continue;
  }
  const parsed = parseVersion(marker);
  if (!parsed) invalid.push(`${rel} (verified_against: ${marker})`);
  else if (currentParsed && compare(parsed, currentParsed) < 0) stale.push(`${rel} (verified against ${marker})`);
  else verified++;
}

console.log(`Contract version (get_version): ${current}`);
console.log(`${verified} page(s) verified against the current version.`);

if (stale.length) {
  console.log(`\n⚠️  STALE (${stale.length}): marker older than ${current}`);
  for (const s of stale) console.log(`  ${s}`);
}
if (invalid.length) {
  console.log(`\n⚠️  INVALID MARKER (${invalid.length}): expected MAJOR.MINOR.PATCH`);
  for (const s of invalid) console.log(`  ${s}`);
}
if (missing.length) {
  console.log(`\n⚠️  NO MARKER (${missing.length}):`);
  for (const s of missing) console.log(`  ${s}`);
}
