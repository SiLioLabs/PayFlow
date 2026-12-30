# Documentation Guards

PayFlow includes automated scripts to ensure documentation quality and consistency. These guards validate links, error codes, limits, and table formatting.

## Overview

PayFlow includes automated guard scripts to validate documentation links, error codes, events, limits, table formatting, and the contract ABI:

| Guard | File | Purpose |
|-------|------|---------|
| **check-doc-links** | `check-doc-links.mjs` | Validates Markdown links, anchors, and documentation filenames |
| **lint-duplicates** | `scripts/lint-duplicates.ts` | Parses scripts and checks duplicate declarations, object keys, JSON keys, and imports |
| **check-error-codes** | `scripts/check-error-codes.mjs` | Ensures error codes in docs match contract definitions |
| **check-quicklinks** | `scripts/check-quicklinks.mjs` | Verifies core documentation files exist and common references are valid |
| **test-limits-claims** | `scripts/test-limits-claims.mjs` | Checks that documented limits match contract constants |
| **test-caps-table** | `scripts/test-caps-table.mjs` | Validates markdown table structure and formatting |
| **check-events-doc** | `scripts/check-events-doc.mjs` | Verifies every contract event topic and struct field is documented in `docs/EVENTS.md` |
| **check-doc-freshness** | `scripts/check-doc-freshness.mjs` | Warns about docs whose `verified_against` marker is older than the contract version, or missing |
| **check-abi** | `contract/scripts/check-abi.mjs` | Rebuilds release WASM and checks its JSON interface against `contract/abi/flowpay.abi.json` |

## Running Locally

### Run All Guards

```bash
npm run docs:check-all
```

This runs the link checker, the events documentation guard, and then the freshness check. If the link checker or events guard fails, the command exits with code 1. Freshness findings are warnings only.

### Run Individual Guards

Run the documentation link guard from the repository root with
`npm run docs:check-links`; its canonical implementation is
`check-doc-links.mjs`. Run the scripts duplicate guard with
`cd scripts && npm run lint:duplicates`; it is the single implementation for
duplicate checks.

```bash
# Check for broken documentation links
npm run docs:check-links

# Check error codes against contract
npm run docs:check-errors

# Check quicklinks and core files
npm run docs:check-quicklinks

# Check documented limits
npm run docs:test-limits

# Check table formatting
npm run docs:test-tables

# Check contract events against docs/EVENTS.md
npm run docs:check-events

# Check "verified against" markers (warnings only)
npm run docs:check-freshness

# Check contract ABI snapshot drift (requires stellar CLI)
node contract/scripts/check-abi.mjs
```

## Running the guards

Run `npm run docs:check-all` locally whenever you change documentation or the code it describes:

## Guard Details

### check-doc-links

**What it checks:**
- All markdown links point to existing files
- All anchor links to target files exist
- Relative paths resolve correctly from the current directory

**What it ignores:**
- External links (`http://`, `https://`)
- Anchor-only links within the same file

**Example failure:**

```
❌ Broken link in docs/API.md:42
   Link: [Architecture Overview](ARCHITECTURE.md)
   File not found: docs/ARCHITECTURE.md
```

**Fix:** Correct the file path or create the referenced file.

---

### check-error-codes

**What it checks:**
- Error codes mentioned in docs are defined in `contract/src/errors.rs`
- Warns about undocumented error references

**What it ignores:**
- Common false positives (HTTP, UUID, API, SDK, etc.)
- External error specifications

**Example warning:**

```
⚠️  Potential undocumented error in docs/API.md:15
    Code reference: ERR_INVALID_TOKEN
    This code may not be defined in contract/src/errors.rs
```

**Fix:** Either define the error in the contract or remove it from docs. This is informational and does not block PRs.

---

### check-quicklinks

**What it checks:**
- Core documentation files exist
- Common references to standard files are valid

**Example failure:**

```
❌ Missing expected documentation: docs/TESTING.md
```

**Fix:** Create the missing file or update references to point to an existing file.

---

### test-limits-claims

**What it checks:**
- Documented limits are consistent with `contract/src/limits.rs`
- Claims about max amounts, thresholds, and retention periods are accurate

**What it ignores:**
- If `limits.rs` doesn't exist (planned dependencies)
- General number mentions in prose

**Example warning:**

```
⚠️  Documentation references different limit values than contract defines
```

**Fix:** Update docs to match the contract, or update the contract and re-run.

---

### test-caps-table

**What it checks:**
- All markdown tables have valid structure (pipes and dashes)
- Header/separator/body row column counts match
- Separator uses valid markdown (dashes with optional colons: `-`, `:-`, `-:`, `:-:`)

**Example failure:**

```
❌ Table error in docs/API.md:10
   Row 1 has 3 cells but header has 4
```

**Fix:** Add or remove cells to match the header count, or fix the header itself.

---

### check-doc-freshness

Pages under `docs/` can record which contract version they were last checked against, in YAML front matter at the very top of the file:

```markdown
---
verified_against: 0.1.0
---

# Page title
```

The value is the version `get_version` returns, which is the `[package] version` in `contract/Cargo.toml`.

**What it checks:**
- Pages whose `verified_against` is older than the current contract version (stale)
- Pages whose marker is not a `MAJOR.MINOR.PATCH` version
- Pages with no marker

**When to update the marker:** after you have re-read a page against the current contract, API and scripts, and fixed anything that drifted. Do not bump it without checking the page; the marker is a claim that someone did.

**Example warning:**

```
⚠️  STALE (1): marker older than 0.2.0
  docs/API.md (verified against 0.1.0)
```

**Fix:** Review the page against the current contract and set `verified_against` to the current version. This check never fails the build.

### Marker workflow

When updating a page, first re-read it against the current contract, API, and
scripts. Then run the relevant documentation guards and update the marker only
after the page matches the current implementation. Keep the marker at the top
of the file in the YAML front matter shown above. A marker records a completed
review, so it must not be bumped just to suppress a warning.

---

### check-events-doc

**What it checks:**
- Every event topic emitted from `contract/src/events.rs` (excluding trailing schema markers such as `"v2"` and `"v3"`) and every `#[contractevent]` struct in non-test modules under `contract/src/` has a matching `### <topic>` heading in `docs/EVENTS.md`
- No `### <topic>` heading in `docs/EVENTS.md` is stale (absent from contract sources) or duplicated
- Every field name on `*EventData` and `#[contractevent]` structs appears inside its documented section

**Example failure:**

```
[check-events-doc] FAIL — events in contract/src missing from docs/EVENTS.md:
  my_new_event  (contract/src/events.rs (publish_my_new_event))
```

**Fix:** Add or remove the `### <topic>` entry in `docs/EVENTS.md` (with trigger, topic keys, payload schema, and JSON example) and re-run `npm run docs:check-events`.

---

### check-abi

**What it checks:**
- Rebuilds the release WASM via `stellar contract build` (unless `--no-build` is passed)
- Extracts the public interface JSON via:
  ```bash
  stellar contract info interface --wasm target/wasm32v1-none/release/flowpay.wasm --output json-formatted
  ```
- Compares every function signature, struct field, enum variant, error number, union, and event against the committed snapshot at `contract/abi/flowpay.abi.json` (preserving array order so reordered variants/fields are caught)
- Exits with code `1` and lists added, removed, and changed entries (with changed sub-fields) on any drift or when the snapshot file is missing

**Update workflow (when making an intentional ABI change):**

1. Make your contract changes and verify tests pass (`cd contract && cargo test`).
2. Regenerate the committed ABI snapshot from the release WASM:
   ```bash
   node contract/scripts/check-abi.mjs --update
   ```
   (If you already built the release WASM, you can add `--no-build`, or specify a custom artifact with `--wasm <path>`.)
3. Inspect the diff carefully before committing:
   ```bash
   git diff contract/abi/flowpay.abi.json
   ```
4. Confirm the check passes cleanly:
   ```bash
   node contract/scripts/check-abi.mjs --no-build
   ```
5. Commit `contract/abi/flowpay.abi.json` alongside the contract change (and note any breaking signature or enum change in the PR description and `docs/API.md` / `docs/ERROR-CODES.md`).

**Requires:** the `stellar` CLI and the `wasm32v1-none` Rust target. Because building a WASM artifact is required, `check-abi` is run locally or in contract release CI rather than as part of `npm run docs:check-all`.

---

## Common Issues & Solutions

### "Broken link: File not found"

**Cause:** You linked to a file that doesn't exist.

**Solution:** 
- Verify the file path is correct (case-sensitive on Linux/Mac)
- Create the file if it's supposed to exist
- Fix the link if the file is at a different path

### "Broken anchor: Anchor not found"

**Cause:** You linked to a heading that doesn't exist or has a typo.

**Solution:**
- Check the exact heading text in the target file
- Anchors are auto-generated from heading text: lowercase, spaces → hyphens, special chars removed
- Example: `## API Reference` → anchor is `#api-reference`

### "Table error: Row X has Y cells but header has Z"

**Cause:** Your markdown table has inconsistent column counts.

**Solution:**
- Count pipes `|` in the header row
- Ensure every data row has the same number of pipes
- Add `|` separators or empty cells to match

### "Missing expected documentation"

**Cause:** Core docs are missing (e.g., `docs/TESTING.md`).

**Solution:**
- Create the missing file, or
- Update references if the file was renamed

## Continuous Improvement

These guards can be extended with new checks:

1. Add a new script in `scripts/` following the existing patterns
2. Add an npm script entry in `package.json`
3. Document it in this file

Example new guard idea: checking that code examples in docs are syntactically valid.

## Disabling a Guard (Rare)

If a guard is producing false positives and needs fixes:

1. **Fix the guard:** Update the script logic
2. **Verify:** Run `npm run docs:check-all` locally

Do not merge PRs that disable guards permanently without discussion.

## References

- Guard scripts: `scripts/check-*.mjs`, `scripts/test-*.mjs`
- Local npm scripts: `package.json` (search for `docs:`)
