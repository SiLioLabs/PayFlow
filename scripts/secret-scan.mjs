#!/usr/bin/env node
/**
 * secret-scan.mjs — offline fallback secret scanner (used when gitleaks is not
 * installed; see .husky/pre-commit-secret-scan and `npm run secrets:scan`).
 *
 * Usage:
 *   node scripts/secret-scan.mjs              scan files staged in git
 *   node scripts/secret-scan.mjs --all        scan every tracked file
 *   node scripts/secret-scan.mjs <file>...    scan the given files
 *
 * It mirrors the rules in .gitleaks.toml:
 *   - Stellar secret keys (S + 55 base32 characters)
 *   - committed credential files (.env, testnet-accounts.json, private keys)
 *   - generic API key assignments
 * Findings are always redacted: the secret value is never printed.
 * Suppress a reviewed false positive with a `gitleaks:allow` or
 * `secret-scan:allow` comment on the same line.
 *
 * Exit codes: 0 = clean, 1 = findings or scan error.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const STELLAR_SECRET = /\bS[A-Z2-7]{55}\b/g;
const API_KEY = /(api[_-]?key|apikey|access[_-]?key)\s*[:=]\s*['"][0-9a-zA-Z]{20,}['"]/gi;

/** Files that may legitimately contain example credentials (see .gitleaks.toml). */
const ALLOWED_PATHS = [/\.example\.json$/, /\.env\.example$/, /\.md$/, /\.sample$/, /\.template$/];
const SKIPPED_PATHS = [/(^|\/)(node_modules|dist|target|\.git)\//, /package-lock\.json$/, /Cargo\.lock$/];
const BLOCKED_NAMES = [
  { test: (n) => n === ".env" || (n.startsWith(".env.") && n !== ".env.example"), why: "environment file" },
  { test: (n) => n === "testnet-accounts.json", why: "testnet account secrets" },
  { test: (n) => /\.(pem|p12|pfx)$/.test(n) || n === "id_rsa" || n === "id_ed25519", why: "private key file" },
];

/** True for obvious placeholder values such as SXXXX… or YOUR_KEY_HERE. */
function isPlaceholder(value) {
  return /^S(X+)$/.test(value) || /^S(0+|1+)$/.test(value);
}

function redact(value) {
  return `${value.slice(0, 4)}…[redacted]`;
}

/**
 * Scan text content. Returns findings as { path, line, rule, preview }.
 * Exported for tests.
 */
export function scanText(path, text) {
  if (ALLOWED_PATHS.some((re) => re.test(path))) return [];
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/gitleaks:allow|secret-scan:allow/.test(line)) return;
    for (const m of line.matchAll(STELLAR_SECRET)) {
      if (isPlaceholder(m[0])) continue;
      findings.push({ path, line: i + 1, rule: "stellar-secret-key", preview: redact(m[0]) });
    }
    for (const m of line.matchAll(API_KEY)) {
      findings.push({ path, line: i + 1, rule: "generic-api-key", preview: redact(m[0]) });
    }
  });
  return findings;
}

/** Findings for files that must never be committed, based on the name alone. */
export function scanFileName(path) {
  const name = basename(path);
  if (ALLOWED_PATHS.some((re) => re.test(path))) return [];
  const hit = BLOCKED_NAMES.find((b) => b.test(name));
  return hit ? [{ path, line: 0, rule: "blocked-file", preview: hit.why }] : [];
}

function gitList(args) {
  return execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
}

function looksBinary(buf) {
  return buf.subarray(0, 4096).includes(0);
}

export function scanFiles(paths) {
  const findings = [];
  for (const path of paths) {
    if (SKIPPED_PATHS.some((re) => re.test(path))) continue;
    findings.push(...scanFileName(path));
    let buf;
    try {
      if (!statSync(path).isFile()) continue;
      buf = readFileSync(path);
    } catch {
      continue; // deleted or unreadable
    }
    if (looksBinary(buf)) continue;
    findings.push(...scanText(path, buf.toString("utf8")));
  }
  return findings;
}

function main(argv) {
  const args = argv.slice(2);
  let paths;
  if (args.includes("--all")) paths = gitList(["ls-files"]);
  else if (args.length > 0) paths = args;
  else paths = gitList(["diff", "--cached", "--name-only", "--diff-filter=ACM"]);

  const findings = scanFiles(paths);
  if (findings.length === 0) {
    process.stdout.write(`secret-scan: ${paths.length} file(s) scanned, no secrets found\n`);
    return 0;
  }
  for (const f of findings) {
    const where = f.line > 0 ? `${f.path}:${f.line}` : f.path;
    process.stderr.write(`secret-scan: ${where} [${f.rule}] ${f.preview}\n`);
  }
  process.stderr.write(`secret-scan: ${findings.length} potential secret(s) found\n`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv));
  } catch (err) {
    process.stderr.write(`secret-scan: scan failed: ${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  }
}
