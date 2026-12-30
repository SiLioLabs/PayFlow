// Fail when a public FlowPay contract entrypoint has no API reference entry,
// or when the first-paragraph summary in docs/API.md no longer matches the
// short `///` summary in contract/src/lib.rs.
//
// docs/API.md is the source of truth for long-form docs; source `///` stays
// short because it is embedded in the on-chain contract spec. Each documented
// function section starts with `> Summary: ...` so the drift check has one
// unambiguous paragraph to compare. Function rows in the supplemental
// inventory table have no prose section, so only their presence is checked.
//
// Extract public function names, signatures and first `///` paragraphs from
// contract/src/lib.rs.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "contract/src");
const sourceFiles = readdirSync(srcDir)
  .filter((file) => file.endsWith(".rs"))
  .filter(
    (file) =>
      file === "lib.rs" || readFileSync(join(srcDir, file), "utf8").includes("#[contractimpl]")
  );
function contractImplSource(text) {
  return [...text.matchAll(/^#\[contractimpl\][^\n]*\n[\s\S]*?^\}/gm)]
    .map((match) => match[0])
    .join("\n");
}
const source = sourceFiles
  .map((file) => contractImplSource(readFileSync(join(srcDir, file), "utf8")))
  .filter(Boolean)
  .join("\n");
const api = readFileSync(join(root, "docs/API.md"), "utf8");
const functionsStart = api.indexOf("## Functions");
const functionsEnd = api.indexOf("## Units & Conversions", functionsStart);

if (functionsStart === -1 || functionsEnd === -1) {
  console.error("STALE: docs/API.md is missing the Functions section boundaries");
  process.exit(1);
}

const functionDocs = api.slice(functionsStart, functionsEnd);

const TEST_ONLY_CFG = /#\[cfg\(any\(test, feature = "testutils"\)\)\]\s*$/;

// Functions compiled only for tests/testutils are not part of the deployed
// interface, so they need no API entry.
const declarations = [...source.matchAll(
  /^\s*pub fn\s+([A-Za-z0-9_]+)\s*\(([\s\S]*?)\)\s*(?:->\s*[^\n{]+)?\s*\{/gm,
)]
  .filter((match) => !TEST_ONLY_CFG.test(source.slice(Math.max(0, match.index - 160), match.index)))
  .map((match) => ({
  name: match[1],
  signature: `pub fn ${match[1]}(${match[2].replace(/\s+/g, " ").trim()})`,
}));

const names = declarations
  .map(({ name }) => name)
  .filter((name, index, all) => all.indexOf(name) === index);

const missing = names.filter((name) => {
  const heading = new RegExp(`^###\\s+\`${name}\`\\s*$`, "m");
  const inventoryEntry = new RegExp(`^\\|\\s*\`${name}\`\\s*\\|`, "m");
  return !heading.test(functionDocs) && !inventoryEntry.test(functionDocs);
});

if (missing.length) {
  console.error(`STALE: ${missing.length} public contract function(s) lack an API entry in docs/API.md:`);
  for (const name of missing) console.error(`  ${name}`);
  process.exit(1);
}

console.log(`OK: docs/API.md references all ${names.length} public contract functions`);

// ── First-paragraph summary drift ────────────────────────────────────────────

/** First `///` paragraph (up to a blank doc line or a plain `//` note). */
function sourceSummaries(text) {
  const lines = text.split(/\r?\n/);
  const summaries = new Map();
  lines.forEach((line, index) => {
    const match = line.match(/^\s*pub fn\s+([A-Za-z0-9_]+)/);
    if (!match || summaries.has(match[1])) return;
    const parts = [];
    for (let i = index - 1; i >= 0; i -= 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith("///")) {
        const doc = trimmed.slice(3).trim();
        if (!doc) break;
        parts.unshift(doc);
      } else if (trimmed.startsWith("//") || trimmed === "") {
        if (parts.length) break;
      } else {
        break;
      }
    }
    if (parts.length) summaries.set(match[1], parts.join(" "));
  });
  return summaries;
}

/** First prose block of each `### \`name\`` section in the Functions part. */
function apiSummaries(text) {
  const headings = [...text.matchAll(/^###[^\n]*$/gm)];
  const sections = new Map();
  headings.forEach((heading, index) => {
    const name = heading[0].match(/^###\s+`([^`]+)`/)?.[1];
    if (!name || sections.has(name)) return;
    const end = index + 1 < headings.length ? headings[index + 1].index : text.length;
    const section = text.slice(heading.index + heading[0].length, end);
    const firstBlock = section.split(/\n\s*\n/).map((block) => block.trim()).find(Boolean) ?? "";
    sections.set(name, firstBlock);
  });
  return sections;
}

function normalizeSummary(text) {
  return text
    .toLowerCase()
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const summaries = sourceSummaries(source);
const apiSections = apiSummaries(functionDocs);
const drift = [];
let checked = 0;

for (const [name, firstBlock] of apiSections) {
  const expected = summaries.get(name);
  if (!expected) continue; // undocumented function: no summary to compare
  checked += 1;
  const actual = firstBlock.match(/^>\s*Summary:\s*([\s\S]+)$/)?.[1]?.trim();
  if (!actual) {
    drift.push(`${name}: API section has no first-paragraph \`> Summary:\` line`);
    continue;
  }
  if (normalizeSummary(actual) !== normalizeSummary(expected)) {
    drift.push(`${name}: source says "${expected}", docs/API.md says "${actual}"`);
  }
}

if (drift.length) {
  console.error(`STALE: ${drift.length} first-paragraph summary drift(s) in docs/API.md:`);
  for (const line of drift) console.error(`  ${line}`);
  process.exit(1);
}

console.log(`OK: first-paragraph summaries match for ${checked} documented function(s)`);
