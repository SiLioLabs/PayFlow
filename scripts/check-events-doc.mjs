#!/usr/bin/env node
/**
 * check-events-doc.mjs
 *
 * Guard (issue #1606): verifies that every contract event emitted from
 * `contract/src` (both `events.rs` publish helpers and `#[contractevent]`
 * structs in other non-test modules) has a matching `### <topic>` entry in
 * `docs/EVENTS.md`, that no documented event heading is stale or duplicated,
 * and that every structured event payload/topic field name appears in its
 * documented section.
 *
 * Usage:
 *   node scripts/check-events-doc.mjs
 *
 * Exit codes:
 *   0 — docs/EVENTS.md matches all contract events and struct field names
 *   1 — missing, stale, or duplicated events, missing field names, or unreadable files
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const CONTRACT_SRC = join(ROOT, "contract", "src");
const EVENTS_RS = join(CONTRACT_SRC, "events.rs");
const EVENTS_MD = join(ROOT, "docs", "EVENTS.md");

// Test-only and benchmark files never emit production ABI events.
const NON_PRODUCTION_FILE = /^(test[\w-]*|bench)\.rs$|^scenario\.rs$/;

// Wire-schema version markers appended after event topics (e.g. "v2", "v3").
const SCHEMA_MARKER = /^v\d+$/;

function readRequired(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`[check-events-doc] Cannot read ${path}: ${error.message}`);
    process.exit(1);
  }
}

/**
 * Strips line comments (`// ...`) outside string literals without altering
 * line boundaries, so commented-out examples cannot satisfy or trigger checks.
 */
function stripLineComments(src) {
  return src
    .split(/\r?\n/)
    .map((line) => {
      let inString = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"' && line[i - 1] !== "\\") {
          inString = !inString;
        } else if (!inString && ch === "/" && line[i + 1] === "/") {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

/**
 * Finds the matching closing brace index for the `{` at `openIndex`.
 */
function findMatchingBrace(src, openIndex) {
  let depth = 0;
  let inString = false;
  for (let i = openIndex; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' && src[i - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extracts `pub <field>:` names from a Rust struct body.
 */
function extractPubFields(structBody) {
  const fields = [];
  const fieldRe = /\bpub(?:\s*\([^)]*\))?\s+([A-Za-z0-9_]+)\s*:/g;
  let match;
  while ((match = fieldRe.exec(structBody)) !== null) {
    if (!fields.includes(match[1])) {
      fields.push(match[1]);
    }
  }
  return fields;
}

/**
 * Extracts all event definitions from `contract/src/events.rs`:
 *   - `*EventData` structs and their public field names
 *   - `pub fn publish_*` helpers and the Symbol topic literal(s) they emit
 */
function parseEventsRs(rawSrc) {
  const src = stripLineComments(rawSrc);

  // 1. Collect EventData structs: structName -> string[]
  const eventStructs = new Map();
  const structRe = /pub\s+struct\s+(\w+EventData)\s*\{/g;
  let sm;
  while ((sm = structRe.exec(src)) !== null) {
    const openIdx = sm.index + sm[0].length - 1;
    const closeIdx = findMatchingBrace(src, openIdx);
    if (closeIdx === -1) continue;
    eventStructs.set(sm[1], extractPubFields(src.slice(openIdx + 1, closeIdx)));
  }

  // 2. Collect publish_* functions and their topics + referenced EventData fields.
  const events = new Map(); // topic -> { source, fields: Set<string> }
  const fnRe = /pub\s+fn\s+(publish_\w+)\s*\(/g;
  let fm;
  while ((fm = fnRe.exec(src)) !== null) {
    const braceIdx = src.indexOf("{", fm.index);
    if (braceIdx === -1) continue;
    const closeIdx = findMatchingBrace(src, braceIdx);
    if (closeIdx === -1) continue;
    const body = src.slice(braceIdx + 1, closeIdx);

    const topics = [];
    const symRe = /Symbol::new\s*\(\s*[^,]+,\s*"([^"]+)"\s*\)/g;
    let tm;
    while ((tm = symRe.exec(body)) !== null) {
      const topic = tm[1];
      if (!SCHEMA_MARKER.test(topic)) {
        topics.push(topic);
      }
    }

    const fnSpan = src.slice(fm.index, closeIdx);
    const fields = new Set();
    for (const [structName, structFields] of eventStructs.entries()) {
      if (new RegExp(`\\b${structName}\\b`).test(fnSpan)) {
        for (const field of structFields) fields.add(field);
      }
    }

    for (const topic of topics) {
      const existing = events.get(topic);
      if (existing) {
        for (const f of fields) existing.fields.add(f);
      } else {
        events.set(topic, {
          source: `contract/src/events.rs (${fm[1]})`,
          fields: new Set(fields),
        });
      }
    }
  }

  return events;
}

/**
 * Extracts `#[contractevent(topics = ["..."])]` structs from non-test Rust
 * source files under `contract/src/`.
 */
function parseContractEvents(dir) {
  const events = new Map();
  const entries = readdirSync(dir).sort();

  for (const entry of entries) {
    if (!entry.endsWith(".rs") || entry === "events.rs" || NON_PRODUCTION_FILE.test(entry)) {
      continue;
    }
    const filePath = join(dir, entry);
    const src = stripLineComments(readRequired(filePath));

    const attrRe =
      /#\[contractevent\s*\(\s*topics\s*=\s*\[([^\]]*)\]\s*\)\s*\](?:\s*#\[[^\]]*\]\s*)*\s*pub\s+struct\s+(\w+)\s*\{/g;
    let m;
    while ((m = attrRe.exec(src)) !== null) {
      const topicsList = m[1];
      const structName = m[2];
      const openIdx = m.index + m[0].length - 1;
      const closeIdx = findMatchingBrace(src, openIdx);
      if (closeIdx === -1) continue;

      const literalMatch = /"([^"]+)"/.exec(topicsList);
      if (!literalMatch) continue;
      const topic = literalMatch[1];

      const body = src.slice(openIdx + 1, closeIdx);
      const fields = new Set(extractPubFields(body));
      events.set(topic, {
        source: `contract/src/${entry} (${structName})`,
        fields,
      });
    }
  }

  return events;
}

/**
 * Parses `### <topic>` headings and their section bodies from `docs/EVENTS.md`,
 * ignoring lines inside fenced code blocks.
 */
function parseEventsMd(mdSrc) {
  const lines = mdSrc.split(/\r?\n/);
  const headings = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (/^##\s+/.test(line)) {
      headings.push({ level: 2, text: line.replace(/^##\s+/, "").trim(), line: i });
    } else if (/^###\s+/.test(line)) {
      headings.push({ level: 3, text: line.replace(/^###\s+/, "").trim(), line: i });
    }
  }

  const sections = new Map(); // topic -> body text
  const duplicates = [];

  for (let i = 0; i < headings.length; i++) {
    const current = headings[i];
    if (current.level !== 3) continue;

    const topic = current.text.replace(/^`|`$/g, "").trim();
    const next = headings[i + 1];
    const bodyLines = lines.slice(current.line + 1, next ? next.line : lines.length);
    const body = bodyLines.join("\n");

    if (sections.has(topic)) {
      duplicates.push({ topic, line: current.line + 1 });
    } else {
      sections.set(topic, body);
    }
  }

  return { sections, duplicates };
}

function main() {
  const eventsFromEventsRs = parseEventsRs(readRequired(EVENTS_RS));
  const contractEvents = parseContractEvents(CONTRACT_SRC);

  const codeEvents = new Map(eventsFromEventsRs);
  for (const [topic, meta] of contractEvents.entries()) {
    const existing = codeEvents.get(topic);
    if (existing) {
      for (const f of meta.fields) existing.fields.add(f);
    } else {
      codeEvents.set(topic, meta);
    }
  }

  if (codeEvents.size === 0) {
    console.error("[check-events-doc] No events found in contract/src — check parser or paths.");
    process.exit(1);
  }

  const { sections: docEvents, duplicates } = parseEventsMd(readRequired(EVENTS_MD));
  if (docEvents.size === 0) {
    console.error("[check-events-doc] No event headings (`### <topic>`) found in docs/EVENTS.md.");
    process.exit(1);
  }

  const missingFromDocs = [];
  for (const [topic, meta] of codeEvents.entries()) {
    if (!docEvents.has(topic)) {
      missingFromDocs.push({ topic, source: meta.source });
    }
  }

  const staleInDocs = [];
  for (const topic of docEvents.keys()) {
    if (!codeEvents.has(topic)) {
      staleInDocs.push(topic);
    }
  }

  const missingFields = [];
  for (const [topic, meta] of codeEvents.entries()) {
    const body = docEvents.get(topic);
    if (!body || meta.fields.size === 0) continue;
    const absent = [];
    for (const field of meta.fields) {
      if (!new RegExp(`\\b${field}\\b`).test(body)) {
        absent.push(field);
      }
    }
    if (absent.length > 0) {
      missingFields.push({ topic, source: meta.source, fields: absent.sort() });
    }
  }

  missingFromDocs.sort((a, b) => a.topic.localeCompare(b.topic));
  staleInDocs.sort();
  missingFields.sort((a, b) => a.topic.localeCompare(b.topic));

  let failed = false;

  if (duplicates.length > 0) {
    failed = true;
    console.error("\n[check-events-doc] FAIL — duplicate event headings in docs/EVENTS.md:");
    for (const { topic, line } of duplicates) {
      console.error(`  line ${line}: ### ${topic}`);
    }
  }

  if (missingFromDocs.length > 0) {
    failed = true;
    console.error("\n[check-events-doc] FAIL — events in contract/src missing from docs/EVENTS.md:");
    for (const { topic, source } of missingFromDocs) {
      console.error(`  ${topic}  (${source})`);
    }
    console.error("\n  Add a `### <topic>` entry with trigger, topic keys, payload schema, and JSON example.");
  }

  if (staleInDocs.length > 0) {
    failed = true;
    console.error("\n[check-events-doc] FAIL — stale event headings in docs/EVENTS.md not emitted in contract/src:");
    for (const topic of staleInDocs) {
      console.error(`  ${topic}`);
    }
    console.error("\n  Remove stale entries or update the topic name to match contract/src.");
  }

  if (missingFields.length > 0) {
    failed = true;
    console.error("\n[check-events-doc] FAIL — event struct field names missing from docs/EVENTS.md:");
    for (const { topic, source, fields } of missingFields) {
      console.error(`  ${topic} (${source}): missing field(s) ${fields.join(", ")}`);
    }
    console.error("\n  Update the payload/topic schema in docs/EVENTS.md to list every struct field.");
  }

  if (failed) {
    console.error("");
    process.exit(1);
  }

  console.log(
    `[check-events-doc] OK — ${codeEvents.size} contract event(s) documented in docs/EVENTS.md ` +
      `(${eventsFromEventsRs.size} from events.rs, ${contractEvents.size} from #[contractevent]).`
  );
}

main();
