# Design: Post-Deploy Smoke Tests

> **Status: Partly implemented** (reviewed against `master` for issue #1683)
>
> `scripts/deploy-pipeline.ts` runs several verification gates, but not the post-deploy smoke phase or rollback guidance this design specified.

**What exists** (`scripts/deploy-pipeline.ts`, tests in `scripts/tests/deploy-pipeline.test.ts`)

- Gates: RPC health, WASM size, WASM hash (`computeWasmHash` / `fetchOnChainWasmHash` via `getLedgerEntries`), schema version (`get_schema_version`) and contract version (`get_version`).
- `--dry-run` skips all network calls and marks every gate `skip`.
- `deployments/manifest.json` records `contractVersion`, `buildVersion` and `lastUpdatedAt` after a real run.
- A failed gate writes the JSON summary and exits non-zero.

**What does not exist**

- A distinct post-deploy smoke phase that runs after the upgrade is committed.
- `get_config` and `get_admin` read checks.
- Rollback guidance printed to stderr on failure (previous WASM hash, contract id, redeploy command).
- A `smokeTestsPassed` field in `PipelineSummary`.
- The guarantee that the manifest is written only after every check passes, including `wasmHash` and `deployedAt`. Today only the version fields are written.

**Corrections to the design text**

- Tests live in `scripts/tests/deploy-pipeline.test.ts`, not `scripts/tests/`.
- The shipped gates run before and around the deploy step as pre-deploy checks. Treat the "post-deploy" wording below as the target design, not current behavior.

The sections below are the original requirements and design, kept for anyone who picks up the work.

## Requirements

### Introduction

This feature extends `scripts/deploy-pipeline.ts` with a post-deploy smoke-test phase that runs after a WASM upgrade has been committed to the network. The smoke tests verify on-chain contract state by reading `get_version`, `get_schema_version`, `get_config`, and `get_admin`, comparing the live WASM hash against the expected value recorded in `deployments/manifest.json`. If any check fails, the pipeline prints actionable rollback steps and exits with a non-zero code. The manifest is only updated after all verifications pass.

### Glossary

- **Pipeline**: The `deploy-pipeline.ts` script that orchestrates pre-deploy gates and the new post-deploy smoke tests.
- **Smoke Test**: A lightweight read-only on-chain check run after deployment to confirm the upgrade succeeded.
- **WASM Hash**: The SHA-256 hex digest of the compiled contract `.wasm` binary; used as the unique identifier for a deployed contract version.
- **Manifest**: `deployments/manifest.json`; the machine-readable record of the last successful deployment, including `contractId`, `deployedAt`, `network`, `deployer`, `steps`, `wasmHash`, and `lastUpdatedAt`.
- **Rollback Guidance**: A human-readable set of remediation steps printed to stderr when a smoke test fails, telling the operator how to restore the previous contract version.
- **SchemaVersion**: An integer stored on-chain that tracks the contract's data-migration generation, read via `get_schema_version`.
- **OnChainWasmHash**: The WASM hash currently recorded in the contract's ledger instance entry, fetched via `getLedgerEntries`.
- **ExpectedWasmHash**: The WASM hash the operator provided at pipeline invocation time (via `--wasm` path or `--expected-wasm-hash` flag) and that gets written to the manifest on success.
- **GateResult**: The existing `{ gate, status, message, detail? }` record type used to report individual gate outcomes.
- **SmokeResult**: A `GateResult`-compatible record produced by each smoke-test check.
- **MultiEndpointServer**: The `scripts/rpc-client.ts` class that wraps Soroban RPC with failover and retry logic.

### Requirements

#### Requirement 1: Post-Deploy Smoke-Test Phase

**User Story:** As a DevOps engineer, I want the pipeline to automatically verify on-chain contract state after a WASM upgrade, so that I catch a broken deployment before it affects users.

##### Acceptance Criteria

1. WHEN the Pipeline completes all pre-deploy gates with no failures and a deploy step is requested, THE Pipeline SHALL execute a post-deploy smoke-test phase before writing the Manifest.
2. THE Pipeline SHALL read the on-chain WASM hash using `getLedgerEntries` via MultiEndpointServer and compare it to the ExpectedWasmHash.
3. THE Pipeline SHALL call `get_schema_version` via `simulateTransaction` and record the returned SchemaVersion in the smoke-test results.
4. THE Pipeline SHALL call `get_version` via `simulateTransaction` and record the returned version string in the smoke-test results.
5. THE Pipeline SHALL call `get_config` via `simulateTransaction` and confirm the call succeeds without a simulation error.
6. THE Pipeline SHALL call `get_admin` via `simulateTransaction` and confirm the call succeeds without a simulation error.
7. WHEN any smoke-test check fails, THE Pipeline SHALL record the failed SmokeResult with `status: "fail"` and include a descriptive `message` field.
8. WHEN all smoke-test checks pass, THE Pipeline SHALL record each SmokeResult with `status: "pass"`.

---

#### Requirement 2: WASM Hash Verification

**User Story:** As a DevOps engineer, I want the pipeline to confirm the deployed WASM hash matches the expected build artifact, so that I detect accidental deployment of the wrong binary.

##### Acceptance Criteria

1. WHEN the on-chain WASM hash equals the ExpectedWasmHash (case-insensitive comparison), THE Pipeline SHALL record the WASM-hash smoke check as `status: "pass"`.
2. WHEN the on-chain WASM hash does not equal the ExpectedWasmHash, THE Pipeline SHALL record the WASM-hash smoke check as `status: "fail"` with a message containing both the on-chain hash and the expected hash.
3. IF the on-chain WASM hash cannot be retrieved, THEN THE Pipeline SHALL record the WASM-hash smoke check as `status: "fail"` with a message describing the retrieval error.

---

#### Requirement 3: Rollback Guidance on Failure

**User Story:** As a DevOps engineer, I want the pipeline to print step-by-step rollback instructions when a smoke test fails, so that I can restore a working contract version without referring to external documentation.

##### Acceptance Criteria

1. WHEN at least one smoke-test check has `status: "fail"`, THE Pipeline SHALL print rollback guidance to stderr before exiting.
2. THE Rollback Guidance SHALL include the previous on-chain WASM hash as recorded in the Manifest at pipeline start.
3. THE Rollback Guidance SHALL include the `contractId` targeted by the failed deployment.
4. THE Rollback Guidance SHALL include the `stellar contract deploy` or equivalent CLI command the operator can run to restore the previous version.
5. THE Rollback Guidance SHALL be printed as a clearly delimited block (e.g. a header line and numbered steps) so it is visually distinct from normal pipeline output.

---

#### Requirement 4: Non-Zero Exit on Smoke-Test Failure

**User Story:** As a CI system, I want the pipeline process to exit with a non-zero code when a smoke test fails, so that the pipeline stage is marked as failed and blocks further automation.

##### Acceptance Criteria

1. WHEN at least one smoke-test check has `status: "fail"`, THE Pipeline SHALL exit with code `1`.
2. WHEN all smoke-test checks have `status` of `"pass"`, `"warn"`, or `"skip"`, THE Pipeline SHALL exit with code `0`.
3. WHILE operating in `--dry-run` mode, THE Pipeline SHALL skip all smoke-test network calls and treat the smoke-test phase as `status: "skip"`.

---

#### Requirement 5: Manifest Written Only After Verification Passes

**User Story:** As a DevOps engineer, I want `deployments/manifest.json` to only be updated when every verification passes, so that the manifest always reflects a known-good deployment state.

##### Acceptance Criteria

1. WHEN all pre-deploy gates and all smoke-test checks pass (no `status: "fail"`), THE Pipeline SHALL write the Manifest with the updated `contractId`, `deployedAt`, `wasmHash`, `network`, `deployer`, and `lastUpdatedAt` fields.
2. WHEN at least one pre-deploy gate or smoke-test check has `status: "fail"`, THE Pipeline SHALL leave the existing Manifest file unchanged.
3. THE Pipeline SHALL set `manifest.lastUpdatedAt` to the ISO 8601 UTC timestamp at the moment the Manifest is written.
4. THE Pipeline SHALL set `manifest.wasmHash` to the ExpectedWasmHash when writing a successful Manifest.
5. IF the Manifest file does not exist at pipeline start, THEN THE Pipeline SHALL create the Manifest file only after all checks pass.

---

#### Requirement 6: Smoke-Test Results in Summary Artifact

**User Story:** As a CI system, I want smoke-test outcomes recorded in the JSON summary artifact alongside pre-deploy gate results, so that the full pipeline history is captured in one file.

##### Acceptance Criteria

1. THE Pipeline SHALL include each SmokeResult in the `gates` array of `PipelineSummary`, appended after the pre-deploy gate entries.
2. THE Pipeline SHALL add a `smokeTestsPassed` boolean field to `PipelineSummary` that is `true` when all SmokeResults have `status` of `"pass"`, `"warn"`, or `"skip"`, and `false` otherwise.
3. WHEN the Pipeline writes the summary artifact via `writeSummary`, THE Pipeline SHALL include the updated `smokeTestsPassed` field and all SmokeResults.

---

#### Requirement 7: Tests and Documentation Updated

**User Story:** As a contributor, I want new Vitest tests covering the smoke-test phase and rollback guidance logic, so that regressions are caught automatically.

##### Acceptance Criteria

1. THE test suite SHALL include a test verifying that a matching on-chain WASM hash produces a `status: "pass"` SmokeResult.
2. THE test suite SHALL include a test verifying that a mismatched on-chain WASM hash produces a `status: "fail"` SmokeResult containing both hash values.
3. THE test suite SHALL include a test verifying that rollback guidance is emitted to stderr when any smoke-test check fails.
4. THE test suite SHALL include a test verifying that the Manifest is not written when a smoke-test check fails.
5. THE test suite SHALL include a test verifying that the Manifest is written with the correct `wasmHash` and `lastUpdatedAt` when all checks pass.
6. THE test suite SHALL include a test verifying that `smokeTestsPassed` is `false` in the summary when a smoke-test check fails.
7. WHEN new tests are added to `scripts/tests/deploy-pipeline.test.ts`, THE test suite SHALL continue to pass all existing tests without modification.

## Design

### Overview

This design extends `scripts/deploy-pipeline.ts` with a post-deploy smoke-test phase. After all pre-deploy gates pass, the pipeline calls four read-only contract methods via `simulateTransaction`, verifies the live on-chain WASM hash against the expected value, prints rollback guidance on failure, and writes the manifest only after every check passes. The feature also adds a `smokeTestsPassed` boolean to `PipelineSummary` and appends each `SmokeResult` to `PipelineSummary.gates`.

---

### Architecture

The pipeline remains a single-file orchestrator (`deploy-pipeline.ts`). The post-deploy phase is introduced as a new function `runSmokeTests` that runs sequentially after the existing three pre-deploy gates. All smoke-test checks produce `GateResult`-compatible `SmokeResult` values (same type, different `gate` names).

```
parseArgs → resolveConfig
         → dry-run branch (all gates skipped, return early)
         → Gate 1: runHealthGate
         → Gate 2: runWasmHashGate
         → Gate 3: runSchemaVersionGate
         → [NEW] runSmokeTests (4 checks)
                 ├── smoke:wasm-hash       (getLedgerEntries)
                 ├── smoke:schema-version  (simulateTransaction → get_schema_version)
                 ├── smoke:version         (simulateTransaction → get_version)
                 ├── smoke:config          (simulateTransaction → get_config)
                 └── smoke:admin           (simulateTransaction → get_admin)
         → emitRollbackGuidance (if any smoke check failed)
         → writeManifest        (only if ALL gates + ALL smoke checks passed)
         → writeSummary
         → exit 0 | 1
```

---

### Components and Interfaces

#### `SmokeResult` (type alias)

`SmokeResult` is a `GateResult` (same `{ gate, status, message, detail? }` shape). No new type is needed; using the existing `GateResult` keeps the `gates` array homogeneous.

#### `runSmokeTests` (new export)

```typescript
export async function runSmokeTests(
  contractId: string,
  server: MultiEndpointServer,
  networkPassphrase: string,
  sourceAccount: string,
  expectedWasmHash: string | null
): Promise<GateResult[]>
```

Runs five checks in sequence; short-circuit logic is intentionally absent so all five results are always collected. Returns the array of `GateResult` records so callers can decide whether to continue.

Internal helper called by each check:

```typescript
async function simulateSmoke(
  contract: Contract,
  server: MultiEndpointServer,
  account: Account,
  networkPassphrase: string,
  method: string
): Promise<xdr.ScVal>
```

#### `emitRollbackGuidance` (new export)

```typescript
export function emitRollbackGuidance(
  contractId: string,
  previousWasmHash: string | null,
  stderr: NodeJS.WritableStream
): void
```

Writes a delimited remediation block to the supplied `stderr` stream. The stream parameter makes the function unit-testable without touching `process.stderr` directly.

#### `writeManifest` (new export)

```typescript
export function writeManifest(
  manifestPath: string,
  contractId: string,
  wasmHash: string,
  network: string,
  deployer: string | null,
  timestamp: string
): void
```

Reads any existing manifest, merges the updated fields, and writes the result atomically. Called only when `summary.passed && summary.smokeTestsPassed`.

#### `PipelineSummary` (updated interface)

```typescript
export interface PipelineSummary {
  timestamp: string;
  dryRun: boolean;
  contractId: string;
  rpcUrl: string;
  wasmPath: string | null;
  wasmHash: string | null;
  onChainHash: string | null;
  schemaVersion: number | null;
  rpcHealthy: boolean;
  gates: GateResult[];        // smoke results appended after pre-deploy gates
  passed: boolean;
  smokeTestsPassed: boolean;  // NEW
}
```

---

### Data Models

#### Manifest shape (augmented)

```json
{
  "contractId": "CABC...",
  "deployedAt": "2026-01-01T00:00:00.000Z",
  "network": "testnet",
  "deployer": null,
  "steps": {
    "build": false,
    "deploy": false,
    "initialize": false,
    "fee": false,
    "merchants": false
  },
  "wasmHash": "d4e5f6...",
  "lastUpdatedAt": "2026-01-01T00:00:00.000Z"
}
```

`wasmHash` and `lastUpdatedAt` are the two fields added by this feature; both are already present in the manifest's existing shape at the JSON level (the manifest was missing them in earlier pipeline runs). `deployedAt` is set equal to `lastUpdatedAt` on first write.

#### `ParsedArgs` (updated)

```typescript
interface ParsedArgs {
  // existing fields ...
  manifestOut?: string;        // NEW: --manifest-out <path>, default: deployments/manifest.json
  expectedWasmHash?: string;   // NEW: --expected-wasm-hash <hex> (alternative to --wasm)
}
```

---

### Interfaces

#### `runSmokeTests` inputs / outputs

| Parameter | Type | Description |
|---|---|---|
| `contractId` | `string` | Deployed contract address |
| `server` | `MultiEndpointServer` | RPC wrapper with failover |
| `networkPassphrase` | `string` | Stellar network passphrase |
| `sourceAccount` | `string` | Dummy source for simulation (no auth required) |
| `expectedWasmHash` | `string \| null` | Hash to compare against on-chain |
| **returns** | `Promise<GateResult[]>` | One result per smoke check |

#### `emitRollbackGuidance` inputs

| Parameter | Type | Description |
|---|---|---|
| `contractId` | `string` | The contract that was just deployed |
| `previousWasmHash` | `string \| null` | Previous hash from manifest (may be absent) |
| `stderr` | `NodeJS.WritableStream` | Target stream (defaults to `process.stderr` at call-site) |

---

### Smoke-Test Logic

#### WASM Hash Check (`smoke:wasm-hash`)

```typescript
let onChainHash: string;
try {
  onChainHash = await fetchOnChainWasmHash(contractId, server);
} catch (err) {
  return { gate: "smoke:wasm-hash", status: "fail", message: `Could not fetch on-chain WASM hash: ${err.message}` };
}

if (onChainHash.toLowerCase() !== (expectedWasmHash ?? "").toLowerCase()) {
  return { gate: "smoke:wasm-hash", status: "fail",
           message: `WASM hash mismatch: on-chain=${onChainHash}, expected=${expectedWasmHash}` };
}
return { gate: "smoke:wasm-hash", status: "pass", message: `WASM hash verified: ${onChainHash}` };
```

Key properties:
- Comparison is **case-insensitive** (`toLowerCase()`).
- Fails **closed** when the hash cannot be fetched.

#### Schema Version Check (`smoke:schema-version`)

Calls `get_schema_version` via `simulateSmoke`. On success, records the returned `u32` in `detail.schemaVersion`. Never blocks the pipeline on its own (a warn status is acceptable), but records a `"fail"` if the simulation itself errors.

#### Version Check (`smoke:version`)

Calls `get_version` via `simulateSmoke`. Records the returned `Bytes`/`String` value in `detail.version`. Same error handling pattern.

#### Config Check (`smoke:config`)

Calls `get_config` via `simulateSmoke`. Only checks for the absence of a simulation error; the return value is not inspected. A simulation error yields `status: "fail"`.

#### Admin Check (`smoke:admin`)

Calls `get_admin` via `simulateSmoke`. Same pattern as `smoke:config`.

---

### Rollback Guidance Format

Printed to stderr as a clearly delimited block when any smoke check has `status: "fail"`:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 ⚠  ROLLBACK GUIDANCE — smoke tests failed
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Contract  : <contractId>
Prev hash : <previousWasmHash | "(none recorded)">

Steps to restore the previous version:
  1. stellar contract deploy \
       --wasm <path-to-previous.wasm> \
       --source-account <deployer> \
       --network <network>
  2. Verify on-chain hash matches prev hash above.
  3. Re-run any post-deploy migrations if applicable.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

---

### Error Handling

| Scenario | Behaviour |
|---|---|
| `getLedgerEntries` throws during WASM hash smoke check | `smoke:wasm-hash` → `"fail"` (fail closed) |
| `simulateTransaction` returns `{ error: "..." }` | Affected smoke check → `"fail"` |
| `simulateTransaction` returns no `retval` | `smoke:version` / `smoke:schema-version` → `"fail"` |
| `get_config` / `get_admin` returns `scvVoid` without error | Treated as `"pass"` (no value inspection) |
| Manifest path's parent directory is missing | `writeManifest` creates it (`mkdirSync recursive`) |
| Manifest file doesn't exist at pipeline start | `writeManifest` creates it on success; nothing is touched on failure |
| Any smoke check fails | Rollback guidance printed; manifest not written; `smokeTestsPassed: false`; exit 1 |
| Dry-run mode | All smoke checks skip; manifest not written; exit 0 |

---

### Pipeline Integration (`runPipeline` changes)

1. After Gate 3 (schema version), read the current manifest from `args.manifestOut` (default `deployments/manifest.json`) to capture `previousWasmHash`.
2. Call `await runSmokeTests(...)` and push all results into `summary.gates`.
3. Compute `summary.smokeTestsPassed = results.every(r => r.status !== "fail")`.
4. If any smoke result is `"fail"`, call `emitRollbackGuidance(contractId, previousWasmHash, process.stderr)`.
5. Set `summary.passed = preDeployGatesPassed && summary.smokeTestsPassed`.
6. Write manifest only when `summary.passed` is `true`.
7. Call `writeSummary` unconditionally.

**Dry-run shortcut** (existing path, extended): append five `"skip"` smoke results to `summary.gates` before returning, and set `smokeTestsPassed: true`.

---

### Testing Strategy

All tests live in `scripts/tests/deploy-pipeline.test.ts`. Each new test block uses mocked `MultiEndpointServer` and `simulateTransaction` to avoid network calls.

#### Unit Tests

- `runSmokeTests`: matching hash → all pass; mismatched hash → wasm check fails; `getLedgerEntries` throws → wasm check fails with error in message; simulate error on `get_schema_version` → schema check fails.
- `emitRollbackGuidance`: captures stderr output; verifies delimiter lines, contractId, previousWasmHash, and CLI command are present.
- `writeManifest`: writes correct fields; `lastUpdatedAt` is a valid ISO timestamp; `wasmHash` equals expected hash; does not write when called manually with failure (the pipeline-level guard ensures this).

#### Integration-style Tests (mocked network)

- `runPipeline` smoke pass: all gates + all smoke pass → `smokeTestsPassed: true`, manifest written.
- `runPipeline` smoke fail: wasm mismatch → `smokeTestsPassed: false`, manifest not written, stderr contains rollback block.
- `runPipeline` dry-run: `smokeTestsPassed: true`, all smoke results `"skip"`, manifest not written.

---

### Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

#### Property 1: Case-Insensitive WASM Hash Matching

*For any* 64-character hex WASM hash, comparing it to any casing variant of itself (upper, lower, or mixed case) SHALL produce a `status: "pass"` smoke result; comparing it to any distinct hash SHALL produce `status: "fail"` with both hashes present in the message.

**Validates: Requirements 2.1, 2.2**

---

#### Property 2: Smoke Results Recorded for Any Return Value

*For any* integer schema version or version string returned by `simulateTransaction`, the corresponding `SmokeResult` SHALL record the returned value in its `detail` field and carry `status: "pass"`.

**Validates: Requirements 1.3, 1.4**

---

#### Property 3: Failing Smoke Checks Carry Error Information

*For any* error message thrown or returned by `simulateTransaction`, the resulting `SmokeResult` SHALL have `status: "fail"` and a non-empty `message` field that contains a description of the error.

**Validates: Requirements 1.7, 2.3**

---

#### Property 4: Rollback Guidance Contains Pipeline Context

*For any* `contractId` and any previous `wasmHash` stored in the manifest, when at least one smoke check fails the rollback block printed to stderr SHALL contain the `contractId`, the previous `wasmHash`, and a CLI command string.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

---

#### Property 5: `smokeTestsPassed` Reflects Smoke Result Set

*For any* collection of `SmokeResult` values, `smokeTestsPassed` SHALL be `true` if and only if no result has `status: "fail"`; it SHALL be `false` if at least one result has `status: "fail"`.

**Validates: Requirements 4.1, 4.2, 6.2**

---

#### Property 6: Manifest Written Iff All Checks Pass

*For any* pipeline run, the manifest file on disk SHALL contain the new `wasmHash` and a valid ISO 8601 `lastUpdatedAt` if and only if every gate and every smoke check in that run has `status` of `"pass"`, `"warn"`, or `"skip"`.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4**

---

#### Property 7: Smoke Results Appear in Summary Gates Array

*For any* set of N smoke checks executed in a pipeline run, all N `SmokeResult` entries SHALL appear in `PipelineSummary.gates`, appended after the pre-deploy gate entries, with their original `gate`, `status`, and `message` values preserved.

**Validates: Requirements 6.1, 6.3**

