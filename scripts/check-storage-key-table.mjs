#!/usr/bin/env node
/**
 * check-storage-key-table.mjs
 *
 * Lightweight documentation guard (not a test): every DataKey variant declared
 * in contract/src/types.rs must appear in the exhaustive table in
 * docs/architecture/STORAGE-AND-TTL.md with an explicit storage class, and no
 * table row may invent a variant that is not in the enum.
 *
 * Usage:
 *   node scripts/check-storage-key-table.mjs
 *
 * Exit codes:
 *   0 — every variant is documented exactly once with instance/persistent/temporary
 *   1 — missing, duplicated, or unknown variants (or unreadable files)
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const enumPath = join(ROOT, 'contract', 'src', 'types.rs');
const docPath = join(ROOT, 'docs', 'architecture', 'STORAGE-AND-TTL.md');

let enumSource;
let docSource;
try {
  enumSource = readFileSync(enumPath, 'utf8');
  docSource = readFileSync(docPath, 'utf8');
} catch (e) {
  console.error(`[check-storage-key-table] Cannot read input files: ${e.message}`);
  process.exit(1);
}

const enumMatch = enumSource.match(/pub enum DataKey \{([\s\S]*?)\n\}/);
if (!enumMatch) {
  console.error('[check-storage-key-table] DataKey enum not found in contract/src/types.rs');
  process.exit(1);
}

const variants = [];
for (const line of enumMatch[1].split('\n')) {
  const match = line.match(/^\s{4}([A-Z][A-Za-z0-9]*)/);
  if (match) variants.push(match[1]);
}

const classByVariant = new Map();
for (const line of docSource.split('\n')) {
  if (!line.startsWith('|')) continue;
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim().replace(/`/g, ''));
  if (cells.length < 3) continue;
  const storageClass = cells[2].toLowerCase();
  if (!['instance', 'persistent', 'temporary'].includes(storageClass)) continue;

  // The first cell names exactly one variant, optionally followed by its
  // tuple fields (e.g. `SubscriptionById(Address, u64)`).
  const name = cells[0].match(/^([A-Z][A-Za-z0-9]*)/)?.[1];
  if (!name) continue;
  if (classByVariant.has(name)) {
    console.error(`[check-storage-key-table] Duplicate table row for ${name}`);
    process.exit(1);
  }
  classByVariant.set(name, storageClass);
}

const missing = variants.filter((variant) => !classByVariant.has(variant));
const unknown = [...classByVariant.keys()].filter(
  (name) => !variants.includes(name),
);

let failures = 0;
if (missing.length > 0) {
  failures++;
  console.error(
    `[check-storage-key-table] Missing storage class for: ${missing.join(', ')}`,
  );
}
if (unknown.length > 0) {
  failures++;
  console.error(
    `[check-storage-key-table] Unknown DataKey variants in table: ${unknown.join(', ')}`,
  );
}

if (failures > 0) process.exit(1);
console.log(
  `[check-storage-key-table] OK — ${variants.length} DataKey variants documented with a storage class.`,
);
