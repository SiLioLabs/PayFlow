---
verified_against: 0.1.0
---

# Deployment Guide

Covers building the FlowPay contract, deploying to Testnet with `scripts/deploy-pipeline.ts`, post-deployment health gates, upgrades, and rollback. For the Mainnet audit gate and phased checklist, see [`MAINNET-DEPLOYMENT.md`](MAINNET-DEPLOYMENT.md). New here? Start with the copy-paste [`TESTNET-QUICKSTART.md`](TESTNET-QUICKSTART.md) (deploy → subscribe → charge → withdraw in ~10 minutes).

---

## Prerequisites

| Tool             | Version | Install                                     |
| ---------------- | ------- | ------------------------------------------- |
| Rust             | 1.78+   | `curl https://sh.rustup.rs -sSf \| sh`      |
| wasm32 target    | —       | `rustup target add wasm32v1-none`  |
| Stellar CLI      | current | used by the pipeline as `stellar contract deploy` |
| Soroban CLI      | 21.x    | `cargo install --locked soroban-cli` (invokes and reads) |
| Node.js          | 18+     | [nodejs.org](https://nodejs.org/)           |
| Freighter Wallet | —       | [freighter.app](https://www.freighter.app/) |

Verify your setup:

```bash
rustc --version    # 1.78+
stellar --version  # required for live `stellar contract deploy`
soroban --version  # 21.x (optional; used for manual invoke/read)
node --version     # v18+
```

Install script dependencies from the repository root before running TypeScript tools:

```bash
cd scripts && npm install && cd ..
```

---

## Build

From the repository root:

```bash
npm run build:wasm   # stellar contract build + strip embedded spec docs
```

The artifact used by [`deployments/config.json`](../deployments/config.json) and `scripts/deploy-pipeline.ts` is:

```text
target/wasm32v1-none/release/flowpay.wasm
```

The pipeline also runs this build as its first step unless `deployments/manifest.json` already records `steps.build = true`.

**Size limit.** Soroban rejects contract uploads above 128 KiB (131,072 bytes). The contract is built in two steps, which `npm run build:wasm` runs for you:

1. `stellar contract build` compiles and optimises the wasm.
2. `node contract/scripts/strip-spec-docs.mjs` removes the rustdoc text that soroban-sdk embeds in the on-chain contract spec (about 33 KB). Function signatures, types, error codes and behaviour are unchanged; the script decodes every spec entry, blanks only the `doc` fields, re-encodes, and refuses to write unless the result differs from the original in nothing but docs. The documentation remains in the source and in [API.md](API.md).

Deploy the stripped artifact (`flowpay.wasm` is about 116 KiB after stripping, roughly 152 KB before). Check the size before deploying:

```bash
node contract/scripts/check-wasm-size.mjs   # or: npm run check:wasm-size
```

The guard rebuilds the contract, prints the artifact size, limit and headroom, warns above 90% of the limit, and exits non-zero when the artifact is over the limit. Background: [ADR 0005](adr/0005-KEEP-CONTRACT-SPEC-DOCS-SHORT.md); profiling procedure: [PERFORMANCE-BENCHMARKING.md](development/PERFORMANCE-BENCHMARKING.md#profiling-release-wasm-size).

---

## Deploy pipeline (Testnet)

Scripted deploy is [`scripts/deploy-pipeline.ts`](../scripts/deploy-pipeline.ts). It reads [`deployments/config.json`](../deployments/config.json) (checked-in values are **testnet**) and writes progress to [`deployments/manifest.json`](../deployments/manifest.json).

### Configuration

Edit `deployments/config.json` before a live run. Required fields:

| Field               | Role                                      |
| ------------------- | ----------------------------------------- |
| `network`           | Network name (checked-in: `testnet`)      |
| `networkPassphrase` | Must match the target network             |
| `rpcUrl`            | Soroban RPC                               |
| `tokenAddress`      | SAC token passed to `initialize`          |
| `adminAddress`      | Admin passed to `initialize`              |
| `feeBps`            | Protocol fee (proposed then committed)    |
| `feeCollector`      | Fee collector address                     |
| `initialMerchants`  | Optional list for `whitelist_batch_add`   |
| `wasmPath`          | Path to `flowpay.wasm`                   |

If `NETWORK_PASSPHRASE` or `VITE_NETWORK_PASSPHRASE` is set, it must equal `networkPassphrase` in the config file.

### Environment (live deploy only)

| Variable              | Required | Role                                      |
| --------------------- | -------- | ----------------------------------------- |
| `DEPLOYER_SECRET_KEY` | yes      | Signs `stellar contract deploy`           |
| `ADMIN_SECRET_KEY`    | yes      | Signs post-deploy admin invokes           |
| `RPC_URL` / `VITE_RPC_URL` | no  | Optional RPC override for related scripts |
| `NETWORK_PASSPHRASE` / `VITE_NETWORK_PASSPHRASE` | no | Must match config if set |

`--dry-run` does not require the secret keys.

### Commands (from the repository root)

```bash
# 1. Validate config and print the steps that would run (no RPC deploy)
npx tsx scripts/deploy-pipeline.ts --dry-run

# 2. Live deploy (requires DEPLOYER_SECRET_KEY and ADMIN_SECRET_KEY)
npx tsx scripts/deploy-pipeline.ts
```

The pipeline, in order:

1. **Build** — `npm run build:wasm` from the repository root.
2. **Deploy** — `stellar contract deploy --wasm <wasmPath> --source <DEPLOYER_SECRET_KEY> --rpc-url <rpcUrl> --network-passphrase <networkPassphrase>`. Parses a `C…` contract ID from stdout.
3. **Initialize** — `initialize(token, admin)` unless `contract_health_check` already reports `admin_configured` and `token_configured`.
4. **Health gate (in-pipeline)** — re-reads `contract_health_check` and aborts if token/admin are not configured.
5. **Fee** — `propose_fee` then `commit_fee` when the on-chain fee does not already match config.
6. **Merchants** — `whitelist_batch_add` for addresses in `initialMerchants` that are not yet whitelisted.

It does **not** set fee bounds or the global volume cap. Those are operator-only follow-ups (see [`MAINNET-DEPLOYMENT.md`](MAINNET-DEPLOYMENT.md) and [`LIMITS.md` — Global Hourly Volume Cap](LIMITS.md#global-hourly-volume-cap)).

Save the printed contract ID.

### WASM size check and constructor deploys

The pipeline adds a `wasm-size` gate for `--wasm`. It runs before anything is uploaded and compares the file with Soroban's 128 KiB upload limit:

- **pass**: prints the size and the headroom, for example `WASM is 100.00 KiB of 128.00 KiB (28.00 KiB headroom)`.
- **warn**: less than 5% headroom (about 6.4 KiB) remains.
- **fail**: the file is over the limit; the message says by how much and the pipeline stops with a non-zero exit before any upload. The summary records `wasmSizeBytes` and `wasmHeadroomBytes`.

With `--deploy` (plus `--wasm`, `--source`, `--init-token` and `--init-admin`) the pipeline uploads and deploys after every gate passes:

```bash
npx tsx scripts/deploy-pipeline.ts --wasm target/wasm32-unknown-unknown/release/flowpay.wasm \
  --source <identity> --init-token <token contract id> --init-admin <admin address> --deploy
```

- If the WASM exports `__constructor`, the init arguments are passed to `stellar contract deploy` (after `--`), so the contract is never live and uninitialized.
- Otherwise it deploys and immediately calls `initialize`. If that call fails the pipeline fails and reports the contract id as **uninitialized**; initialize it right away or abandon that id. `initMethod` and `deployedContractId` are written to the summary.

The `stellar` CLI must be on `PATH`. Tests replace it with a mock runner (`tests/wasm-deploy.test.ts`).

### Frontend env after deploy

Copy [`frontend/.env.example`](../frontend/.env.example) to `frontend/.env` and set:

```bash
VITE_CONTRACT_ID=<CONTRACT_ID>
VITE_RPC_URL=https://soroban-testnet.stellar.org
VITE_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
```

---

## Mainnet

> **Warning:** FlowPay has not been formally audited. Do not manage real funds on Mainnet until an independent security audit is complete.

FlowPay is currently deployed on **Testnet only**. Use the same build, WASM size check (`<= 64 KB`), and deploy/initialize pipeline commands after pointing `deployments/config.json` at Mainnet RPC, passphrase, SAC, and keys. Do not reuse the checked-in testnet config for Mainnet.

Frontend Mainnet env:

```bash
VITE_CONTRACT_ID=<CONTRACT_ID>
VITE_RPC_URL=https://soroban-mainnet.stellar.org
VITE_NETWORK_PASSPHRASE=Public Global Stellar Network ; September 2015
```

## Mainnet Readiness Checklist

Before deploying or depositing real funds on Mainnet, verify every item below (see also [`security/SECURITY-MODEL.md`](security/SECURITY-MODEL.md#audit-preparation)):

- [ ] **Audit gate:** Independent security audit completed and all high/critical findings resolved.
- [ ] **Reproducible build & WASM size:** `npm run build:wasm` succeeds cleanly and the WASM is within the Soroban size limit (`<= 128 KiB`, checked by `npm run check:wasm-size`).
- [ ] **Security gates:** Fee bounds (`MinFeeBps` / `MaxFeeBps`), volume cap, and `health-check.ts` verified on Testnet.
- [ ] **Constructor / initialize:** `initialize()` called once with the Mainnet admin, fee collector, and token addresses; subsequent `initialize()` calls fail with `AlreadyInitialized (1)`.
- [ ] **Post-deploy verification:** `health-check.ts` exits `0`, `get_schema_version` matches, and admin/operator keys are hardware-backed or multisig.
- [ ] **Frontend & CSP:** Mainnet `VITE_CONTRACT_ID`, `VITE_RPC_URL`, and `VITE_NETWORK_PASSPHRASE` set; CSP headers verified.

---

## Post-deployment health gates

There is no separate shell verifier. Confirm health with on-chain `contract_health_check` and [`scripts/health-check.ts`](../scripts/health-check.ts).

The public ABI name is `contract_health_check` (not `health_check` / `get_health`). Auth: none.

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- contract_health_check
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_protocol_stats
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_schema_version
```

Expected `contract_health_check` snapshot (`is_healthy` is true when all of the following hold):

| Field               | Expected                         |
| ------------------- | -------------------------------- |
| `is_healthy`        | `true`                           |
| `contract_paused`   | `false`                          |
| `token_configured`  | `true`                           |
| `admin_configured`  | `true`                           |
| `schema_version`    | Matches release / `CURRENT_VERSION` (3) |

### Off-chain script

From the repository root. `CONTRACT_ID` is required (`VITE_CONTRACT_ID` is accepted). Optional: `RPC_URL` / `VITE_RPC_URL`, `NETWORK=mainnet` to select `Networks.PUBLIC`.

```bash
# Shallow (default): simulates get_schema_version and get_active_count
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/health-check.ts

# Deep: also simulates contract_health_check and get_batch_charge_estimate
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/health-check.ts --deep

# Machine-readable
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/health-check.ts --deep --json
```

Exit `0` = healthy; exit `1` = unhealthy. `HEALTH_DEEP=true` enables deep mode without `--deep`.

You can also run from `scripts/` (same file):

```bash
cd scripts
CONTRACT_ID=<CONTRACT_ID> npx tsx health-check.ts
```

---

## State Migration

The migration is **resumable** and has two admin steps. `migrate(users)` processes accounts in batches. `finalize_migration(expected_total)` completes the upgrade. Current target is `CURRENT_VERSION` **3** in [`contract/src/migration.rs`](../contract/src/migration.rs).

- `migrate(users)` is admin-only and batch-safe. Each account is processed once, even if a batch is re-sent. It **does not advance `schema_version`**, so new subscriptions stay blocked (error 42) until `finalize_migration` succeeds.
- `get_migration_progress()` returns `migrated_accounts`, the number of distinct accounts processed. An interrupted run resumes from that position in the operator's account list.
- `finalize_migration(expected_total)` is admin-only. It advances the version only when `migrated_accounts >= expected_total`, and returns `MigrationIncomplete` (52) otherwise. It is idempotent after completion.

Recommended operator workflow after a WASM upgrade that changes storage layout:

1. Upgrade WASM (`propose_upgrade` / `commit_upgrade`). `schema_version` stays at the pre-upgrade value until `finalize_migration` succeeds.
2. Build the complete list of legacy subscriber addresses from a snapshot. Keep the order stable and remove duplicates. The total is the list length.
3. Read progress with `get_migration_progress`, then call `migrate` with the next batches of up to 50 addresses, starting at `migrated_accounts`.
4. When `migrated_accounts` equals the list length, call `finalize_migration(<list length>)`.
5. Confirm `get_schema_version() == 3` before accepting new subscription writes.

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- get_migration_progress

soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- migrate --users '["<USER_ADDRESS>"]'

soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- finalize_migration --expected_total 1200

soroban contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- get_schema_version
```

Helper: [`scripts/migrate-contract.ts`](../scripts/migrate-contract.ts). It reads progress, resumes at `migrated_accounts`, and simulates each batch and the final `finalize_migration`. It is given the account list with `--accounts <file.json>` and uses `CONTRACT_ID` / `VITE_CONTRACT_ID`. It **never submits** a transaction, because signing needs the admin key. Submit the batches with your admin tooling, then re-run the script to finalize. Prefer the CLI invokes above unless you have validated the script in your environment.

If subscription writes fail with **error 42**, follow [SchemaMigrationRequired (error 42)](#schemamigrationrequired-error-42) — do not treat it as a random subscribe bug.

### Migration History

| Version | Changes                                                                                  |
| ------- | ---------------------------------------------------------------------------------------- |
| v1      | Initial schema (`Subscription` without `paused`)                                         |
| v2      | Adds `paused`; writes `SchemaVersion`                                                    |
| v3      | Backfills `referrer` from `DataKey::Referral` (`CURRENT_VERSION`)                        |

---

## SchemaMigrationRequired (error 42)

Canonical operator note for the schema-version **write-denial** safety rail. Error-code lookup: [`ERROR-CODES.md` — 42](ERROR-CODES.md#42--schemamigrationrequired).

### Invariant

After a WASM upgrade, on-chain code knows the current `Subscription` shape (`CURRENT_VERSION` = 3), but unmigrated slots may still hold v1/v2 blobs. The intended rail is: **refuse new subscription-blob writes until `get_schema_version() == CURRENT_VERSION`**, so operators paging through `migrate()` never mix freshly written current-version blobs with stale ones.

This is the comment on `migration::require_current_version` in [`contract/src/migration.rs`](../contract/src/migration.rs):

> Invariant guard: panics with `ContractError::SchemaMigrationRequired` when `schema_version < CURRENT_VERSION`. Call this at the top of any entrypoint that writes new subscription blobs (e.g. `subscribe_inner`) so that mixed-version storage can never be created after a WASM upgrade.

`require_current_version` panics with **code 42** when `get_schema_version() < 3`. The helper is the source of the typed error. Intended write surfaces are **`subscribe` / `subscribe_with_metadata`** (they share `subscribe_inner`). `migrate` does **not** call this guard.

### How to recognize it

- User or integrator `subscribe` / `subscribe_with_metadata` panics with `SchemaMigrationRequired` / Soroban error **42** (GitHub issue discussions may call this “#42”).
- `get_schema_version` returns `0`, `1`, or `2` (unset defaults to **0**).
- `contract_health_check` / `get_protocol_stats` report a `schema_version` below 3.

This is **intentional**, not a keeper or wallet defect.

### Remedy (order)

1. Confirm version: `get_schema_version` (and optional `contract_health_check`).
2. Keep **admin** access — you still need it for `migrate` and `finalize_migration`.
3. Run the [paged `migrate(users)` procedure](#state-migration), then `finalize_migration`, until `get_schema_version() == 3`.
4. Retry the subscription write.

Do not redeploy a new contract ID solely because of 42. Do not skip paging on a large `SubscriberIndex`.

### Admin paths while the rail is active

`require_current_version` is not applied to administrative entrypoints. While schema is stale, operators can still:

| Still available (not gated by 42) | Role |
| --------------------------------- | ---- |
| `migrate(users)`                  | The catch-up entrypoint (admin) |
| `propose_upgrade` / `commit_upgrade` / `cancel_pending_upgrade` | WASM ceremony |
| `pause_contract` / `unpause_contract` | Incident control |
| Whitelist / freeze / fee propose-commit | Merchant and fee admin |
| `get_schema_version`, `get_subscriber_page`, `contract_health_check`, `get_protocol_stats` | Reads |

Keepers charging **existing** subscriptions are a separate path: they do not go through `require_current_version`. After a layout-changing upgrade, still migrate before relying on new fields (`paused`, `referrer`).
There is also [`scripts/migrate-contract.ts`](../scripts/migrate-contract.ts) (`npx tsx scripts/migrate-contract.ts [--dry-run]`), which reads `VITE_CONTRACT_ID` / `VITE_RPC_URL` / `VITE_NETWORK_PASSPHRASE`. Prefer the CLI invoke above unless you have validated that script against your environment.

### Migration History

| Version | Changes                                                                                         |
| ------- | ----------------------------------------------------------------------------------------------- |
| v1      | Initial schema (`Subscription` without `paused`)                                                |
| v2      | Adds `paused`; writes `SchemaVersion`                                                           |
| v3      | Backfills `referrer` from `DataKey::Referral` onto each subscription (`CURRENT_VERSION`)        |

---

## Contract Upgrade (WASM)

Production upgrades are **two-step**: `propose_upgrade` then `commit_upgrade`. Direct `upgrade()` exists only under `#[cfg(test)]`. Full ceremony: [`operations/TWO-STEP-ADMIN-PLAYBOOKS.md`](operations/TWO-STEP-ADMIN-PLAYBOOKS.md).

### Pre-upgrade health gate

[`scripts/pre-upgrade-check.ts`](../scripts/pre-upgrade-check.ts) is a standalone preflight (schema version, optional WASM path, admin, `get_active_count`, `get_fee`, simulated `migrate`). From the repository root:

```bash
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/pre-upgrade-check.ts
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/pre-upgrade-check.ts --wasm target/wasm32v1-none/release/flowpay.wasm
```

From `scripts/`: `npm run pre-upgrade-check` → `tsx pre-upgrade-check.ts`.

Optional snapshot/diff:

```bash
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/subscription-snapshot.ts --file addresses.txt --out before.json
# … upgrade …
CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/subscription-snapshot.ts --file addresses.txt --out after.json
npx tsx scripts/snapshot-diff.ts before.json after.json
```

### Upload and two-step swap

```bash
# 1. Upload new WASM (record the hash)
soroban contract upload \
  --source admin \
  --network testnet \
  --wasm target/wasm32v1-none/release/flowpay.wasm

# 2. Propose
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- propose_upgrade --new_wasm_hash <NEW_WASM_HASH>

# 3. Verify pending hash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_pending_upgrade

# 3. Run paged migration if storage layout changed (see State Migration)
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network <NETWORK> \
  -- migrate --users '["<USER_ADDRESS>"]'
# 4. Commit (admin; irreversible WASM swap)
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- commit_upgrade

# 5. Page migrate if storage layout changed (see State Migration)
```

An `upg_proposed` event is emitted on propose; `upgraded` on commit.

---

## Rollback Procedure

FlowPay does not support automatic rollback. To revert to a previous WASM, run the same two-step upgrade with the **previous** WASM hash (retrieve it from the last `upgraded` event, indexer DB, or a retained artifact):

1. **Retrieve the previous WASM hash** from the `upgraded` event emitted at the time of the last deployment (use `soroban events` or your indexer DB).
2. **Re-upload the previous WASM** if needed (if the hash is still on-chain, skip this step):
   ```bash
   soroban contract upload --source deployer --network <NETWORK> --wasm <previous.wasm>
   ```
3. **Upgrade back to the previous hash**:
   ```bash
   soroban contract invoke \
     --id <CONTRACT_ID> \
     --source deployer \
     --network <NETWORK> \
     -- upgrade <PREVIOUS_WASM_HASH>
   ```
4. **Run migration** if the restored WASM still requires schema catch-up (paged `migrate(users)`, then `finalize_migration(<total>)` — [State Migration](#state-migration)):
   ```bash
   soroban contract invoke --id <CONTRACT_ID> --source admin --network <NETWORK> -- migrate --users '["<USER_ADDRESS>"]'
1. **Re-upload the previous WASM** if the hash is no longer on-chain:
   ```bash
   soroban contract upload --source admin --network testnet --wasm <previous.wasm>
   ```
2. **Propose** the previous hash, verify `get_pending_upgrade`, then **commit**.
3. **Run `migrate` and then `finalize_migration`** only if the restored WASM still requires schema catch-up for current storage.
4. **Verify** with `contract_health_check` and `CONTRACT_ID=<CONTRACT_ID> npx tsx scripts/health-check.ts --deep`.

To abort a bad proposal **before** commit:

```bash
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- cancel_pending_upgrade
```

> Note: Storage written by the newer WASM remains on-chain. If the rollback WASM reads keys introduced by the newer version, those reads will return `None` or the default value — existing subscription data is unaffected unless you also migrate/reshape it.

---

## Frontend Environment Variables

| Variable                  | Required | Default                               | Description                |
| ------------------------- | -------- | ------------------------------------- | -------------------------- |
| `VITE_CONTRACT_ID`        | Yes      | `""`                                  | Deployed contract ID       |
| `VITE_RPC_URL`            | No       | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint       |
| `VITE_NETWORK_PASSPHRASE` | No       | Testnet passphrase                    | Stellar network passphrase |

Source: [`frontend/.env.example`](../frontend/.env.example).

---

## Error reporting (optional, disabled by default)

The root `ErrorBoundary` in `main.tsx` accepts an optional `onError` reporter. It is **disabled by default** — no error data leaves the browser unless you explicitly opt in.

### Opt-in

Set `VITE_ERROR_REPORT_URL` in `frontend/.env` (or your host environment):

```bash
VITE_ERROR_REPORT_URL=https://errors.example.com/report
```

When set, the boundary POSTs a JSON payload to that URL whenever a React component tree crash is caught:

```json
{
  "message": "Cannot read properties of undefined (reading 'amount')",
  "name": "TypeError",
  "componentStack": "\n    at SubscriptionCard\n    at Dashboard\n    ...",
  "timestamp": "2025-01-15T15:04:05.000Z"
}
```

### Privacy — what is redacted before sending

Before the payload is built, the boundary runs `redactError` on `message` and `componentStack`. The following patterns are replaced with `[redacted]`:

| Pattern | Example | Replaced by |
| ------- | ------- | ----------- |
| Stellar secret key (`S` + 55 base32 chars) | `SABC...XYZ` | `[redacted]` |
| Contract ID (`C` + 55 base32 chars) | `CABC...XYZ` | `[redacted]` |
| Public key (`G` + 55 base32 chars) | `GABC...XYZ` | `[redacted]` |

Secret keys are matched first so they cannot be mis-classified as public keys. No wallet address or signing key ever appears in a report.

### Pluggable reporter interface

The reporter is any function matching `(report: ErrorReport) => void`. To use a custom reporter instead of the built-in `fetch`-based one, pass it directly to `<ErrorBoundary onError={myReporter}>` in `main.tsx`:

```tsx
import ErrorBoundary, { type ErrorReporter } from "./components/ErrorBoundary";

const myReporter: ErrorReporter = (report) => {
  // e.g. send to Sentry, Datadog, or a custom backend
  mySdk.captureError(report);
};

// In main.tsx:
<ErrorBoundary onError={myReporter}>
  <App />
</ErrorBoundary>
```

Errors thrown inside the reporter are silently swallowed so a broken reporting endpoint cannot affect the user experience.

---

## Content-Security-Policy and hardening headers

`frontend/index.html` ships a `<meta http-equiv="Content-Security-Policy">` tag that is active in every deployment regardless of host. It restricts:

| Directive       | Allowed values                                                                 | Reason |
| --------------- | ------------------------------------------------------------------------------ | ------ |
| `default-src`   | `'self'`                                                                       | Baseline; everything not listed falls back here |
| `script-src`    | `'self'` `'wasm-unsafe-eval'` `'sha256-…'`                                    | `'wasm-unsafe-eval'` is required by `@stellar/stellar-sdk` (WASM compilation); the sha256 hash covers the inline theme-detection script |
| `style-src`     | `'self'` `'unsafe-inline'`                                                     | Vite injects CSS custom-property overrides as inline styles at dev time; `'unsafe-inline'` retains that behaviour |
| `connect-src`   | `'self'` testnet/mainnet Soroban RPC and Horizon                               | All outbound XHR/fetch must go to Stellar network endpoints |
| `img-src`       | `'self'` `data:`                                                               | Vite inlines small assets as `data:` URIs |
| `font-src`      | `'self'`                                                                       | Fonts are bundled |
| `object-src`    | `'none'`                                                                       | Disables Flash and other plugins |
| `base-uri`      | `'self'`                                                                       | Prevents `<base>` injection attacks |
| `form-action`   | `'self'`                                                                       | No form submissions to third-party origins |
| `frame-ancestors` | `'none'`                                                                     | Clickjacking protection |

### Updating the inline-script hash

The `script-src` hash covers the exact bytes of the theme-detection `<script>` block in `index.html`. If you edit that script, recompute and replace the hash:

```bash
python3 -c "
import hashlib, base64, re
s = open('frontend/index.html').read()
body = re.search(r'<script>(.*?)</script>', s, re.DOTALL).group(1)
print('sha256-' + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode())
"
```

Replace the `'sha256-…'` value in the `content` attribute of the CSP meta tag.

### Custom RPC endpoint

If `VITE_RPC_URL` is set to a non-default value (e.g. a self-hosted Soroban RPC node), add that origin to `connect-src` in `frontend/index.html`:

```html
connect-src 'self'
  https://soroban-testnet.stellar.org
  https://soroban-mainnet.stellar.org
  https://horizon-testnet.stellar.org
  https://horizon.stellar.org
  https://your-custom-rpc.example.com;
```

### Host-level headers (recommended)

The `<meta>` tag covers script and connection enforcement but cannot set `Strict-Transport-Security`, `X-Frame-Options`, or `Permissions-Policy`. Add these at your hosting layer:

**Nginx** (`nginx.conf` or a `location` block):

```nginx
add_header Content-Security-Policy "
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' 'sha256-GSgQJZCJKkjIOS/6vRkl/pq9HbmXgpBjpmLwAw80yIg=';
  style-src 'self' 'unsafe-inline';
  connect-src 'self'
    https://soroban-testnet.stellar.org
    https://soroban-mainnet.stellar.org
    https://horizon-testnet.stellar.org
    https://horizon.stellar.org;
  img-src 'self' data:;
  font-src 'self';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
" always;
add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "payment=(), geolocation=(), camera=()" always;
```

**Vercel** (`vercel.json`):

```json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        {
          "key": "Content-Security-Policy",
          "value": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-GSgQJZCJKkjIOS/6vRkl/pq9HbmXgpBjpmLwAw80yIg='; style-src 'self' 'unsafe-inline'; connect-src 'self' https://soroban-testnet.stellar.org https://soroban-mainnet.stellar.org https://horizon-testnet.stellar.org https://horizon.stellar.org; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
        },
        { "key": "Strict-Transport-Security", "value": "max-age=63072000; includeSubDomains; preload" },
        { "key": "X-Content-Type-Options",    "value": "nosniff" },
        { "key": "X-Frame-Options",           "value": "DENY" },
        { "key": "Referrer-Policy",           "value": "strict-origin-when-cross-origin" },
        { "key": "Permissions-Policy",        "value": "payment=(), geolocation=(), camera=()" }
      ]
    }
  ]
}
```

**Netlify** (`netlify.toml`):

```toml
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-GSgQJZCJKkjIOS/6vRkl/pq9HbmXgpBjpmLwAw80yIg='; style-src 'self' 'unsafe-inline'; connect-src 'self' https://soroban-testnet.stellar.org https://soroban-mainnet.stellar.org https://horizon-testnet.stellar.org https://horizon.stellar.org; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
    Strict-Transport-Security = "max-age=63072000; includeSubDomains; preload"
    X-Content-Type-Options    = "nosniff"
    X-Frame-Options           = "DENY"
    Referrer-Policy           = "strict-origin-when-cross-origin"
    Permissions-Policy        = "payment=(), geolocation=(), camera=()"
```

> **Note:** `frame-ancestors 'none'` in a `<meta>` CSP tag is ignored by most browsers — the tag cannot prevent framing. Use the `X-Frame-Options: DENY` and CSP `frame-ancestors` **HTTP header** to reliably prevent clickjacking. The meta tag remains useful as a defence-in-depth baseline for environments where response headers cannot be customised.

---

## Related operations

- Keeper bot setup and cadence: [`docs/KEEPER.md`](KEEPER.md)
- Advanced keeper scenarios (DLQ replay, multi-instance locks, RPC failover, incident pause): [`docs/operations/KEEPER-RUNBOOK.md`](operations/KEEPER-RUNBOOK.md)
- Two-step upgrade and fee ceremonies: [`docs/operations/TWO-STEP-ADMIN-PLAYBOOKS.md`](operations/TWO-STEP-ADMIN-PLAYBOOKS.md)
- Script catalog: [`scripts/README.md`](../scripts/README.md)
