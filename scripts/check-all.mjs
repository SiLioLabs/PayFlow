#!/usr/bin/env node
/**
 * check-all.mjs — run every local check in one command (there is no CI).
 *
 * Run it before merging a PR, or paste its summary into the PR:
 *   npm run check:all                 # everything
 *   npm run check:all -- --quick      # skip the slow contract tests and the wasm build
 *   npm run check:all -- --only frontend,docs
 *
 * Areas: contract, frontend, scripts, docs. Every step runs even if an earlier
 * one fails, so one run shows everything that is broken. Exit 0 = all passed,
 * 1 = at least one step failed. Tool output is hidden unless a step fails.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const quick = args.includes("--quick");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? new Set((args[onlyIdx + 1] ?? "").split(",").filter(Boolean)) : null;

const sh = (cmd, cwd = ".") => ({ cmd, cwd });
const STEPS = [
  { area: "contract", name: "fmt", ...sh("cargo fmt --all -- --check", "contract") },
  { area: "contract", name: "clippy -D warnings", ...sh("cargo clippy --workspace --all-targets -- -D warnings", "contract") },
  { area: "contract", name: "tests", slow: true, ...sh("cargo test --workspace", "contract") },
  { area: "contract", name: "snapshots", ...sh("node contract/scripts/snapshot-check.mjs") },
  { area: "contract", name: "wasm size (build:wasm)", slow: true, ...sh("node contract/scripts/check-wasm-size.mjs") },
  { area: "contract", name: "ABI snapshot", slow: true, ...sh("node contract/scripts/check-abi.mjs --no-build") },
  { area: "frontend", name: "typecheck", ...sh("npx tsc --noEmit", "frontend") },
  { area: "frontend", name: "lint", ...sh("npm run lint", "frontend") },
  { area: "frontend", name: "tests", ...sh("npx vitest run", "frontend") },
  { area: "frontend", name: "production build", slow: true, ...sh("npx vite build", "frontend") },
  { area: "scripts", name: "typecheck + strict lint", ...sh("npm run lint", "scripts") },
  { area: "scripts", name: "tests", ...sh("npx vitest run", "scripts") },
  { area: "docs", name: "links", ...sh("node check-doc-links.mjs") },
  { area: "docs", name: "error codes", ...sh("node scripts/check-error-codes.mjs") },
  { area: "docs", name: "contract API", ...sh("node scripts/check-contract-api.mjs") },
  { area: "docs", name: "events", ...sh("node scripts/check-events-doc.mjs") },
  { area: "docs", name: "storage keys", ...sh("node scripts/check-storage-key-table.mjs") },
  { area: "docs", name: "limits table", ...sh("node scripts/emit-caps-table.mjs --check") },
  { area: "docs", name: "scripts README", ...sh("node scripts/gen-undocumented-scripts.mjs --check") },
  { area: "docs", name: "root hygiene", ...sh("bash scripts/check-root-hygiene.sh") },
  { area: "docs", name: "secret scan", ...sh("node scripts/secret-scan.mjs --all") },
];

const env = { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--experimental-sqlite" };
const results = [];
for (const step of STEPS) {
  if (only && !only.has(step.area)) continue;
  if (quick && step.slow) continue;
  const label = `${step.area}: ${step.name}`;
  process.stdout.write(`… ${label}`);
  const started = Date.now();
  const r = spawnSync(step.cmd, { cwd: join(root, step.cwd), shell: true, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const ok = r.status === 0;
  process.stdout.write(`\r${ok ? "✓" : "✗"} ${label} (${secs}s)\n`);
  if (!ok) {
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
    process.stdout.write(out.replace(/^/gm, "    ") + "\n");
  }
  results.push({ label, ok });
}

const failed = results.filter((r) => !r.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
if (failed.length) {
  process.stdout.write(`FAILED:\n${failed.map((f) => `  - ${f.label}`).join("\n")}\n`);
  process.exit(1);
}
