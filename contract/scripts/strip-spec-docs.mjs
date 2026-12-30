#!/usr/bin/env node
// Strip rustdoc text from the on-chain contract spec of a built wasm.
//
// soroban-sdk embeds the `///` doc comment of every contract function, type,
// enum case and error into the `contractspecv0` custom section. For FlowPay
// that is ~33 KB, which on its own decides whether the artifact fits under
// Soroban's 128 KiB (131,072-byte) upload limit. The documentation stays in
// the source and in docs/API.md; only the copy embedded in the deployed wasm
// is removed. Behaviour, function signatures, types and error codes are
// untouched: the script decodes every ScSpecEntry, blanks the `doc` fields,
// re-encodes the stream and then verifies that the result differs from the
// original in nothing but docs before writing the file.
//
// Requires the `stellar` CLI (already needed for `stellar contract build`).
//
// Usage: node contract/scripts/strip-spec-docs.mjs [path/to/contract.wasm] [--out <path>]
// Default input: target/wasm32v1-none/release/flowpay.wasm, rewritten in place.
// Exit codes: 0 = stripped (or nothing to strip), 1 = error.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SPEC_SECTION = "contractspecv0";

function readLeb(buf, offset) {
  let result = 0;
  let shift = 0;
  let i = offset;
  for (;;) {
    const byte = buf[i++];
    result += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if ((byte & 0x80) === 0) return [result, i];
  }
}

function encodeLeb(value) {
  const bytes = [];
  let v = value;
  do {
    let byte = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0);
  return Buffer.from(bytes);
}

/** Locate the `contractspecv0` custom section: returns offsets and the payload. */
export function findSpecSection(wasm) {
  let i = 8; // magic + version
  while (i < wasm.length) {
    const sectionStart = i;
    const id = wasm[i++];
    const [size, bodyStart] = readLeb(wasm, i);
    const bodyEnd = bodyStart + size;
    if (id === 0) {
      const [nameLen, nameStart] = readLeb(wasm, bodyStart);
      const name = wasm.subarray(nameStart, nameStart + nameLen).toString("utf8");
      if (name === SPEC_SECTION) {
        return {
          sectionStart,
          bodyEnd,
          nameBytes: wasm.subarray(bodyStart, nameStart + nameLen),
          payload: wasm.subarray(nameStart + nameLen, bodyEnd),
        };
      }
    }
    i = bodyEnd;
  }
  return null;
}

function stellar(args) {
  const r = spawnSync("stellar", args, { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new Error(`cannot run stellar CLI: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 2).join(" ")} failed: ${r.stderr.toString()}`);
  return r.stdout;
}

/** Return a copy of `value` with every `doc` string emptied. */
export function blankDocs(value) {
  if (Array.isArray(value)) return value.map(blankDocs);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, k === "doc" && typeof v === "string" ? "" : blankDocs(v)]),
    );
  }
  return value;
}

function decodeSpec(dir, payload, tag) {
  const bin = join(dir, `${tag}.bin`);
  writeFileSync(bin, payload);
  const out = stellar(["xdr", "decode", "--type", "ScSpecEntry", "--input", "stream", "--output", "json", bin]);
  return out
    .toString("utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

export function stripSpecDocs(wasm) {
  const section = findSpecSection(wasm);
  if (!section) throw new Error(`no ${SPEC_SECTION} custom section found`);

  const dir = mkdtempSync(join(tmpdir(), "flowpay-spec-"));
  try {
    const entries = decodeSpec(dir, section.payload, "orig");
    const blanked = entries.map(blankDocs);
    const jsonl = join(dir, "blank.jsonl");
    writeFileSync(jsonl, blanked.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const encoded = stellar(["xdr", "encode", "--type", "ScSpecEntry", "--input", "json", "--output", "stream", jsonl]);

    // Safety net: the new spec must equal the old one in everything but docs.
    const check = decodeSpec(dir, encoded, "new");
    if (JSON.stringify(check) !== JSON.stringify(blanked)) {
      throw new Error("re-encoded spec does not match the original apart from docs; refusing to write");
    }

    const body = Buffer.concat([section.nameBytes, encoded]);
    const rebuilt = Buffer.concat([
      wasm.subarray(0, section.sectionStart),
      Buffer.from([0]),
      encodeLeb(body.length),
      body,
      wasm.subarray(section.bodyEnd),
    ]);
    return { wasm: rebuilt, entries: entries.length, before: section.payload.length, after: encoded.length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(argv) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const args = argv.slice(2);
  const outIdx = args.indexOf("--out");
  const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
  const input = args[0] ?? join(root, "target", "wasm32v1-none", "release", "flowpay.wasm");

  const original = readFileSync(input);
  const result = stripSpecDocs(original);
  writeFileSync(out ?? input, result.wasm);
  console.log(
    `[strip-spec-docs] ${result.entries} spec entries: ${result.before} -> ${result.after} bytes; ` +
      `wasm ${original.length} -> ${result.wasm.length} bytes (${out ?? input})`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv);
  } catch (error) {
    console.error(`[strip-spec-docs] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
