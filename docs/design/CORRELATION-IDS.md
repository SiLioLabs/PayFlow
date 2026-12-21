# Design: Correlation IDs for Keeper and Indexer Logs

> **Status: Partly implemented** (reviewed against `master` for issue #1683)
>
> The logger prerequisite exists; the `run_id` correlation itself is not implemented.

**What exists**

- `scripts/logger.ts` exposes `Logger.child(context)` with redaction, and `keeper.ts` and `indexer.ts` each create a module-level child logger bound to static fields.
- `scripts/tests/logger-redaction.test.ts` covers the redaction guarantees that this design must preserve.

**What does not exist**

- No `run_id` is generated per keeper cycle (`runCycle`) or per indexer `pollOnce`; `scripts/keeper.ts`, `scripts/indexer.ts`, `scripts/dlq.ts` and `scripts/utils/log.ts` contain no `run_id`.
- `DlqEntry` has no `run_id` field. `dlq.ts` already imports `randomUUID`, but only to assign each entry's own `id`.
- The `log()` shim has no optional `LogContext` parameter.

**Corrections to the design text**

- Tests live in `scripts/tests/` (for example `scripts/tests/logger-redaction.test.ts`), not `scripts/tests/`.

The sections below are the original requirements and design, kept for anyone who picks up the work.

## Requirements

### Introduction

The keeper and indexer scripts emit structured JSON logs, but no shared identifier ties together the log lines that belong to the same charge cycle, batch, or indexer poll. This feature adds a `run_id` (UUID v4, generated via `crypto.randomUUID()`) at the start of each keeper cycle and each indexer poll, injects it as a bound field on a child logger, and carries it into DLQ entries. The result is that every charge attempt, retry, and DLQ write for a single cycle can be correlated by filtering on one field, with no new runtime dependencies and no weakening of the existing redaction guarantees.

### Glossary

- **Keeper**: The `scripts/keeper.ts` process that scans subscribers and submits charge batches.
- **Indexer**: The `scripts/indexer.ts` process that polls the Stellar RPC for contract events and writes them to SQLite.
- **Logger**: The structured logger defined in `scripts/logger.ts`, which exposes `child(context)` for bound fields.
- **run_id**: A UUID v4 string generated at the start of each keeper cycle or each indexer poll and attached to every log line produced during that unit of work.
- **DlqEntry**: The record written to the dead-letter queue file (`dlq/failed-batches.jsonl`) when a charge batch cannot be recovered after retries.
- **Child logger**: A `Logger` instance returned by `Logger.child(context)` that merges `context` into every subsequent log line.
- **Redaction**: The process by which the logger strips Stellar secret keys and other sensitive values before writing any log line.
- **log() shim**: The `log(dryRun, message)` helper in `scripts/utils/log.ts` that prefixes a message with `[DRY-RUN]` or `[LIVE]` and delegates to the root logger.

### Requirements

#### Requirement 1: Keeper cycle run_id generation

**User Story:** As an operator, I want every log line from a single keeper charge cycle to carry the same `run_id`, so that I can filter a log stream to a single cycle without ambiguity.

##### Acceptance Criteria

1. WHEN the Keeper begins a charge cycle (`runCycle`), THE Keeper SHALL generate a UUID v4 `run_id` using `crypto.randomUUID()`.
2. WHEN the Keeper generates a `run_id`, THE Keeper SHALL create a child logger via `logger.child({ run_id })` and pass it to all functions called within that cycle.
3. THE Keeper SHALL emit the `run_id` field on the cycle-start log line.
4. THE Keeper SHALL emit the `run_id` field on the cycle-end summary log line.
5. WHEN a batch within a cycle is processed, THE Keeper SHALL emit the `run_id` field on every log line produced for that batch, including charge attempts, retries, and skip records.

#### Requirement 2: DLQ entry correlation

**User Story:** As an operator, I want DLQ entries to include the `run_id` of the cycle that produced them, so that I can link a failed batch record back to the logs from the same run.

##### Acceptance Criteria

1. THE `DlqEntry` interface SHALL include an optional `run_id` field of type `string`.
2. WHEN `writeDlqEntry` is called during a cycle that has a `run_id`, THE Keeper SHALL populate the `run_id` field of the `DlqEntry` with the cycle's `run_id`.
3. WHEN a `DlqEntry` with a `run_id` is serialised to the DLQ file, THE DLQ file entry SHALL contain the `run_id` field.

#### Requirement 3: Indexer poll run_id generation

**User Story:** As an operator, I want every log line from a single indexer poll to carry the same `run_id`, so that I can trace all RPC calls, upserts, and errors from one poll pass.

##### Acceptance Criteria

1. WHEN the Indexer begins a `pollOnce` invocation, THE Indexer SHALL generate a UUID v4 `run_id` using `crypto.randomUUID()`.
2. WHEN the Indexer generates a `run_id`, THE Indexer SHALL create a child logger via `logger.child({ run_id })` and use it for all log lines within that `pollOnce` invocation.
3. THE Indexer SHALL emit the `run_id` field on every log line produced within the `pollOnce` invocation, including RPC errors and event-upsert records.

#### Requirement 4: run_id field propagation through the child logger

**User Story:** As a developer, I want `run_id` to reach every log line automatically via the child logger mechanism, so that call sites do not need to pass the ID manually.

##### Acceptance Criteria

1. WHEN a child logger is created with `{ run_id }`, THE Logger SHALL include the `run_id` field in every log line emitted by that child logger.
2. WHEN a child logger emits a log line, THE Logger SHALL apply redaction to bound fields including `run_id` before writing the line.
3. WHEN a child logger emits a log line in JSON format, THE Logger SHALL include `run_id` as a top-level key in the JSON object.

#### Requirement 5: Redaction guarantees preserved

**User Story:** As a security reviewer, I want the addition of `run_id` fields to leave all existing redaction behaviour intact, so that secret keys cannot leak through the new code paths.

##### Acceptance Criteria

1. WHEN the Keeper emits a log line that contains a bound `run_id`, THE Logger SHALL still redact any Stellar secret key present in the same log entry.
2. WHEN the Indexer emits a log line that contains a bound `run_id`, THE Logger SHALL still redact any Stellar secret key present in the same log entry.
3. THE `logger-redaction.test.ts` test suite SHALL pass without modification to the existing redaction tests.
4. WHEN new tests for `run_id` propagation are added to `logger-redaction.test.ts`, THE Logger SHALL pass those tests.

#### Requirement 6: Backward-compatible log() shim

**User Story:** As a developer, I want the existing `log()` shim in `utils/log.ts` to remain usable at call sites that have not yet been migrated, so that adding `run_id` does not require a simultaneous refactor of every `log()` call.

##### Acceptance Criteria

1. THE `log()` shim SHALL accept an optional third parameter of type `LogContext` to allow callers to forward structured fields including `run_id`.
2. WHEN `log()` is called without the optional third parameter, THE `log()` shim SHALL behave identically to its current behaviour.
3. WHEN `log()` is called with a `LogContext` third parameter, THE `log()` shim SHALL pass those fields to the underlying logger so they appear in the structured output.

## Design

### Overview

This feature adds a `run_id` correlation field to keeper charge cycles, keeper DLQ entries, and indexer poll invocations. Each unit of work (one cycle, one poll) generates a fresh UUID v4 at its entry point and binds it to a child logger. Every log line produced within that unit of work carries `run_id` as a top-level JSON field. DLQ entries are extended with an optional `run_id` so a failed batch record can be linked back to the logs from the same run.

No new runtime dependencies are required. The existing `Logger.child()` mechanism already merges bound fields into every emitted line and applies redaction, so the propagation path is an existing code path. The only new behaviour is generating the UUID, calling `child()`, and threading the child logger through call sites.

### Architecture

```
crypto.randomUUID()
        │
        ▼
  run_id  (string)
        │
   ┌────┴──────────────────────────────────┐
   │  logger.child({ run_id })             │
   │  ─────────────────────────────────── │
   │  bound fields: { run_id }             │
   │  every emit → { ...bound, ...call }   │
   └────┬──────────────────────────────────┘
        │  child logger flows into:
        ├─► runCycleLegacy / runCycleOptimized
        │       └─► processChargeBatch
        │               └─► writeDlqEntry (receives run_id directly)
        └─► pollOnce
                └─► indexEvents loop
                └─► RPC error handler
```

The design is intentionally shallow: functions that need to log receive the child logger as a parameter (or close over it). No global state is modified; the root `logger` export remains untouched.

### Components and Interfaces

#### 1. `scripts/logger.ts` — no structural changes required

The logger already has `child(context)` which returns a new `Logger` whose every emission merges `context`. `run_id` travels through this mechanism without any changes to the logger itself.

The `LogContext` type (`Record<string, unknown>`) already accommodates `run_id: string`. No type changes are needed in `logger.ts`.

#### 2. `scripts/utils/log.ts` — optional `LogContext` parameter

The `log()` shim currently calls `logger.info(prefix + message)`. Adding an optional third parameter of type `LogContext` lets migrated callers forward structured fields. Unmigrated call sites pass no third argument and are unaffected.

```typescript
import { logger, type LogContext } from "../logger.js";

export function log(
  dryRun: boolean,
  message: string,
  context?: LogContext,
): void {
  const prefix = dryRun ? "[DRY-RUN]" : "[LIVE]";
  if (context !== undefined) {
    logger.info(`${prefix} ${message}`, context);
  } else {
    logger.info(`${prefix} ${message}`);
  }
}
```

#### 3. `scripts/keeper.ts` — cycle run_id and DLQ correlation

##### 3a. `DlqEntry` interface extension

```typescript
interface DlqEntry {
  timestamp: string;
  offset: number;
  limit: number;
  users: string[];
  error: string;
  tx_xdr: string | null;
  attempts: number;
  ledger?: number;
  run_id?: string;   // NEW — optional; populated when cycle run_id is present
}
```

##### 3b. `writeDlqEntry` signature extension

`writeDlqEntry` gains a `runId?: string` parameter. When present it sets `entry.run_id` before serialising:

```typescript
function writeDlqEntry(entry: DlqEntry, runId?: string): void {
  if (runId !== undefined) entry.run_id = runId;
  // … existing write logic …
}
```

##### 3c. `runCycle` — ID generation and child logger creation

```typescript
async function runCycle(): Promise<CycleReport> {
  const run_id = crypto.randomUUID();
  const cycleLogger = logger.child({ run_id });

  cycleLogger.info("Cycle started", { mode: isDryRun ? "dry-run" : "live" });
  // … cycle body passes cycleLogger to subordinate functions …
  cycleLogger.info("Cycle complete", { /* summary fields */ });
}
```

`runCycleOptimized` and `runCycleLegacy` receive `cycleLogger` as a parameter and thread it into `processChargeBatch` calls, replacing direct `log()` calls that need correlation.

##### 3d. `processChargeBatch` — receives child logger

The function signature gains a `cycleLogger: Logger` parameter. Internal `log()` and `logger.*` calls that belong to the batch lifecycle are replaced with `cycleLogger.*` calls. `writeDlqEntry` calls forward `run_id` extracted from `cycleLogger.context.run_id`.

#### 4. `scripts/indexer.ts` — poll run_id

```typescript
export async function pollOnce(
  db: DatabaseSync,
  fromLedger: number,
  dedup: EventDedupCache,
  source: EventSource = server,
): Promise<number> {
  const run_id = crypto.randomUUID();
  const pollLogger = logger.child({ run_id });

  pollLogger.debug("Polling for events", { from_ledger: fromLedger });
  // … all existing logger.* calls inside pollOnce replaced with pollLogger.* …
}
```

The `main` loop that calls `pollOnce` is unchanged; `pollOnce`'s signature does not change, so no callers need updating.

### Data Models

#### DlqEntry (updated)

| Field       | Type            | Required | Description                                   |
|-------------|-----------------|----------|-----------------------------------------------|
| `timestamp` | `string`        | yes      | ISO-8601 wall clock at time of DLQ write      |
| `offset`    | `number`        | yes      | Page offset of the failed batch               |
| `limit`     | `number`        | yes      | Batch size requested                          |
| `users`     | `string[]`      | yes      | Stellar addresses in the batch                |
| `error`     | `string`        | yes      | Error message string                          |
| `tx_xdr`    | `string \| null`| yes      | Serialised transaction XDR if available       |
| `attempts`  | `number`        | yes      | Number of charge attempts made                |
| `ledger`    | `number`        | no       | Ledger sequence at time of failure            |
| `run_id`    | `string`        | no       | UUID v4 of the keeper cycle (new)             |

#### Log line schema (JSON format, representative)

```json
{
  "timestamp": "2025-01-15T12:34:56.789Z",
  "level": "INFO",
  "message": "Cycle complete",
  "run_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "mode": "live",
  "charged": 42,
  "totalVolume": "1234.0000000"
}
```

`run_id` is a top-level key because `child(context)` spreads the bound context at the root of the JSON object (see `writeLine` in `logger.ts`, which does `...context` at the top level of the entry).

#### Updated `log()` signature

```typescript
export function log(
  dryRun: boolean,
  message: string,
  context?: LogContext,
): void;
```

#### Updated `writeDlqEntry` signature

```typescript
function writeDlqEntry(entry: DlqEntry, runId?: string): void;
```

#### Updated `runCycleOptimized` / `runCycleLegacy` signatures

```typescript
async function runCycleOptimized(
  report: CycleReport,
  isDryRun: boolean,
  cycleLogger: Logger,
): Promise<void>;

async function runCycleLegacy(
  report: CycleReport,
  isDryRun: boolean,
  cycleLogger: Logger,
): Promise<void>;
```

#### `processChargeBatch` signature (conceptual — exact name may vary in source)

```typescript
async function processChargeBatch(
  /* existing params */,
  cycleLogger: Logger,
): Promise<BatchResult>;
```

### Error Handling

**UUID generation**: `crypto.randomUUID()` is synchronous and cannot throw in Node.js 19+. No error handling is required.

**Child logger creation**: `logger.child()` is a pure in-memory operation and cannot fail.

**DLQ write failure**: The existing `try/catch` in `writeDlqEntry` is preserved. The `run_id` field is added before the write attempt, so it is present in the JSONL line when the write succeeds, and the error log on write failure will itself carry `run_id` (because it uses the cycle child logger).

**Backward compatibility**: The optional third parameter on `log()` defaults to `undefined`. All existing call sites pass two arguments; none will be affected by the signature change. TypeScript enforces this at compile time.

### Implementation Notes

- `crypto` is a built-in Node.js global since v19 and requires no import in modern TypeScript/Node targets. If the tsconfig targets an older Node version, add `import { randomUUID } from "node:crypto"`.
- The `run_id` is a UUID v4 string, not a bigint or number, so `safeStringify` does not need to special-case it.
- Existing test helpers that call `createRootLogger({ run_id: "test-id" })` will work without modification because the logger already accepts any `LogContext`.
- The child logger's `context` property (`Logger.context`) exposes the bound fields, which allows `processChargeBatch` to extract `run_id` for the DLQ entry without passing it as a separate argument: `String(cycleLogger.context.run_id ?? "")`.

### Testing Strategy

**Dual testing approach**: unit/example tests for specific call-site behaviour; property-based tests for universally quantified invariants.

#### Unit / example tests

Placed alongside existing tests in `scripts/tests/`:

- **`logger-redaction.test.ts`** (extended, not replaced): add a `describe("run_id propagation")` block that:
  - Creates a root logger with `{ run_id: "fixed-id" }` and asserts the parsed JSON output includes `run_id: "fixed-id"` at the top level.
  - Creates a child logger with `{ run_id }` and asserts redaction still removes a secret present in the same log line.
  - Calls `log(false, "msg", { run_id: "x" })` and asserts the JSON output includes both the `[LIVE]` prefix in `message` and `run_id: "x"` in the parsed object.
  - Calls `log(true, "msg")` (two-arg form) and asserts no `run_id` key appears in output.

- **`keeper-dlq.test.ts`** (new): integration-level test with a temp file asserting that a DLQ entry written with a `runId` argument round-trips correctly through `JSON.parse`.

#### Property-based tests

Using Vitest with [fast-check](https://github.com/dubzzz/fast-check) for input generation:

- **Property 1** (`logger-redaction.test.ts`): `fc.string()` for `run_id` and log message; assert every captured JSON line contains `run_id` matching the input.
- **Property 2** (`logger-redaction.test.ts`): `fc.string()` for `run_id`; fixed Stellar secret in message; assert output contains `SECRET_MASK` and the original `run_id`.
- **Property 3** (`keeper-dlq.test.ts`): `fc.uuid()` for `run_id`; assert `JSON.parse` of written line preserves the value.
- **Property 4** (`log-shim.test.ts`): `fc.dictionary(fc.string(), fc.string())` for context; assert all keys present in output JSON.
- **Property 5** (`log-shim.test.ts`): `fc.boolean()` and `fc.string()` for two-arg call; assert no extra context keys in output.
- **Property 6** (`logger-redaction.test.ts`): Assert each `crypto.randomUUID()` result matches `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`.

Minimum 100 iterations per property test.

**Tag format**: `Feature: correlation-ids-keeper-indexer-logs, Property {N}: {property_title}`

### Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

#### Property 1: Child logger propagates run_id to every emitted line

*For any* `run_id` string bound to a child logger via `logger.child({ run_id })`, every log line emitted by that child logger at any level (debug, info, warn, error) must include `run_id` as a top-level key with the same value as the bound field.

**Validates: Requirements 1.2, 1.5, 3.2, 3.3, 4.1, 4.3**

#### Property 2: Child logger preserves redaction alongside run_id

*For any* child logger created with `{ run_id }` as a bound field, emitting a log line that also contains a Stellar secret key (in the message or context) must produce output where the secret is replaced with the redaction mask and the `run_id` field is preserved intact.

**Validates: Requirements 4.2, 5.1, 5.2**

#### Property 3: DLQ entry run_id round-trip

*For any* `run_id` value passed to `writeDlqEntry`, the JSON object serialised to the DLQ JSONL file must contain a `run_id` field whose value equals the input `run_id`. Parsing the written line back with `JSON.parse` must yield an object where `parsed.run_id === run_id`.

**Validates: Requirements 2.2, 2.3**

#### Property 4: log() shim with context forwards all fields

*For any* `LogContext` object passed as the third argument to `log()`, the JSON output must contain every key-value pair from that context object as top-level fields.

**Validates: Requirements 6.1, 6.3**

#### Property 5: log() shim backward compatibility

*For any* boolean `dryRun` value and any string `message`, calling `log(dryRun, message)` (two-argument form) must produce output whose message is `[DRY-RUN] ${message}` or `[LIVE] ${message}` with no additional context fields beyond those already emitted by the root logger.

**Validates: Requirements 6.2**

#### Property 6: UUID v4 validity

*For any* invocation of `crypto.randomUUID()`, the returned string must match the UUID v4 format (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx` where `y ∈ {8,9,a,b}`) and must differ from every other concurrently generated UUID.

**Validates: Requirements 1.1, 3.1**

