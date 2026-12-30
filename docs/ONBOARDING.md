# Contributor Onboarding: First Issue to First PR

Welcome! This guide walks you from "I just heard about FlowPay" to "my first PR is open," assuming only general Rust and TypeScript experience — no prior Soroban, Stellar, or smart-contract background required.

For a copy-paste path from zero to a charged subscription (deploy, subscribe, charge, withdraw with expected outputs), see [`docs/TESTNET-QUICKSTART.md`](TESTNET-QUICKSTART.md). For reference material once you're up and running, see:

- [`CONTRIBUTING.md`](../CONTRIBUTING.md) — full contribution reference (branching, commit style, PR checklist)
- [`docs/CONTRIBUTING-CONTRACT.md`](CONTRIBUTING-CONTRACT.md) — contract/Rust conventions in depth
- [`docs/CONTRIBUTING-FRONTEND.md`](CONTRIBUTING-FRONTEND.md) — frontend/React conventions in depth
- [`docs/TESTING.md`](TESTING.md) — full testing guide

---

## Table of Contents

- [1. Environment Setup](#1-environment-setup)
- [2. First Run](#2-first-run)
  - [2.5 Backend / scripts path (keeper & indexer)](#25-backend--scripts-path-keeper--indexer)
- [3. Choosing an Issue](#3-choosing-an-issue)
- [4. Making a Change](#4-making-a-change)
- [5. Submitting a PR](#5-submitting-a-pr)
- [6. Troubleshooting](#6-troubleshooting)

---

## 1. Environment Setup

FlowPay has two halves: a Rust/Soroban smart contract (`contract/`) and a React/TypeScript frontend (`frontend/`), plus a handful of Node.js operational scripts (`scripts/`). You'll want the full toolchain even if you only plan to touch one side, since CI runs both.

### 1.1 Install Rust

```bash
curl https://sh.rustup.rs -sSf | sh
```

Follow the prompts (the default install option is fine), then restart your shell or run:

```bash
source "$HOME/.cargo/env"
```

Verify:

```bash
rustc --version
cargo --version
```

Expected output (your exact version may be newer):

```text
rustc 1.95.0 (59807616e 2026-04-14)
cargo 1.95.0 (f2d3ce0bd 2026-03-21)
```

### 1.2 Add the WASM compilation target

Soroban contracts compile to WebAssembly, so you need the `wasm32v1-none` target in addition to your native Rust toolchain:

```bash
rustup target add wasm32v1-none
```

Expected output:

```text
info: downloading component 'rust-std' for 'wasm32v1-none'
info: installing component 'rust-std' for 'wasm32v1-none'
```

(If it's already installed, you'll instead see `info: component rust-std for target wasm32v1-none is up to date` — that's fine too.)

### 1.3 Install the Soroban / Stellar CLI

```bash
cargo install --locked soroban-cli
```

This is a real compile-from-source install and can take several minutes. Verify with:

```bash
soroban --version
```

Expected output:

```text
stellar 26.0.0 (60f7458e7ecffddf2f2d91dc6d0d2db4fab03ecc)
stellar-xdr 26.0.0 (dd7a165a193126fd37a751d867bee1cb8f3b55a6)
xdr curr (cff714a5ebaaaf2dac343b3546c2df73f0b7a36e)
```

Don't be surprised that the CLI identifies itself as `stellar` rather than `soroban` — the tool was renamed upstream (Soroban CLI → Stellar CLI) but the `soroban` command name still works as an alias, and this repo's docs still refer to it as "the Soroban CLI." Both `soroban <args>` and `stellar <args>` invoke the same binary.

### 1.4 Install Node.js

PayFlow requires **Node.js ≥ 22.13.0** (and npm ≥ 10). The minimum is set by
`node:sqlite`, which no longer requires an experimental flag starting in Node
22.13.0. The repo
ships a `.nvmrc` / `.node-version` file at the root so that `nvm`, `fnm`,
`volta`, and similar tools pick the right version automatically.

```bash
# With nvm
nvm install       # reads .nvmrc
nvm use

# Or download from nodejs.org
# https://nodejs.org/en/download
```

Verify:

```bash
node --version
npm --version
```

Expected output (any Node ≥22.13 / npm ≥10 is fine):

```text
v22.13.0
10.8.2
```

### 1.5 Verify your setup end-to-end

```bash
rustc --version && cargo --version && rustup target list --installed | grep wasm32 && soroban --version && node --version && npm --version
```

If every command prints a version with no errors, you're ready for [First Run](#2-first-run).

---

## 2. First Run

### 2.1 Clone the repository

If you haven't already, fork the repo on GitHub, then clone your fork:

```bash
git clone https://github.com/<your-username>/PayFlow.git
cd PayFlow
```

### 2.2 Run the contract test suite

```bash
cd contract
cargo test
```

The first run compiles every dependency from scratch and will take a minute or two. Expect output ending in something like:

```text
test test::test_subscriber_page_limit_capped_at_50 ... ok

test result: ok. 223 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 12.87s
```

(The exact test count will drift as the suite grows — what matters is `0 failed`.)

### 2.3 Run the frontend test suite

```bash
cd ../frontend
npm install
npm run test
```

Expected output:

```text
 Test Files  34 passed (34)
      Tests  214 passed (214)
```

If both suites are green, your environment is correctly set up end-to-end.

### 2.4 (Optional) Run the frontend locally

```bash
cp .env.example .env.local
npm run dev
```

You'll need a `VITE_CONTRACT_ID` in `.env.local` pointing at a deployed testnet contract to interact with real data — see [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) if you want to deploy your own testnet instance. For contract-only or frontend-UI-only contributions, you generally don't need this step.

For a complete reference of all environment variables and how RPC, passphrase, and contract ID must align across frontend, scripts, and contract tests, see [`docs/development/NETWORK-MATRIX.md`](development/NETWORK-MATRIX.md).

### 2.5 Backend / scripts path (keeper & indexer)

If your first contribution targets **keeper**, **indexer**, or other TypeScript ops code under `scripts/`, you can skip the Soroban CLI until you touch contract tests. You still need **Node 22.13+** (matches the project engine requirement).

#### Setup

```bash
cd scripts
npm install
cp .env.example .env
```

Edit `.env` with **Testnet-only** placeholders:

- `CONTRACT_ID` — deployed FlowPay contract (`C…`)
- `RPC_URL` — default testnet RPC is fine for dry-run
- `NETWORK_PASSPHRASE` — `Test SDF Network ; September 2015`

**Never commit `.env`, secret keys, or Mainnet credentials.** Keep `KEEPER_SECRET` / `ADMIN_SECRET_KEY` out of git; use your shell environment or a local secrets manager. `.env.example` documents variable names only.

#### Run the preflight doctor (recommended first step)

Once `.env` is filled in, run the preflight check before anything else:

```bash
cd scripts
npm run doctor
```

`doctor` runs the individual checks in order — config, RPC reachability, account balance, contract version, allowances and Node version — and prints a pass/fail table with a remediation hint for every failure. It never prints secret values (only whether a secret is present), and it exits non-zero if any check fails, so it is safe to use in CI and before a keeper run.

Expected output on a healthy testnet setup:

```text
✔ config            CONTRACT_ID, RPC_URL and NETWORK_PASSPHRASE are set
✔ rpc               RPC reachable (testnet)
✔ balance           account funded (>= 1 XLM)
✔ contract-version  contract version matches expected
✔ allowances        keeper allowance sufficient
✔ node              Node v22.13.0 (>= v22.13.0)

All checks passed.
```

How to interpret failures:

| Failing check | What it means | Fix |
| --- | --- | --- |
| `config` | A required variable is missing or malformed (e.g. `CONTRACT_ID` is not a `C…` address) | Re-check `.env` against `.env.example` and the [network matrix](development/NETWORK-MATRIX.md) |
| `rpc` | `RPC_URL` is unreachable or the network passphrase doesn't match the endpoint | Verify `RPC_URL` / `NETWORK_PASSPHRASE`; try the default testnet RPC |
| `balance` | The keeper account has no (or too little) XLM | Fund the account from the testnet friendbot |
| `contract-version` | The deployed contract doesn't match the version this repo expects | Redeploy per [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) or point `CONTRACT_ID` at the right deployment |
| `allowances` | The keeper's allowance is below the required threshold | Run `npm run check-allowances` and top up the allowance |
| `node` | Node.js is older than the supported minimum | Install Node ≥ 22.13.0 (see [1.4](#14-install-nodejs)) |

Re-run `npm run doctor` after fixing anything; it should exit 0 before you move on to a dry-run.

#### Safe dry-run keeper (no transactions)

Dry-run simulates charge cycles via RPC and writes JSON reports — it does **not** submit transactions or spend XLM:

```bash
cd scripts
CONTRACT_ID=C... \
KEEPER_PUBLIC_KEY=G... \
DRY_RUN=true \
tsx keeper.ts --once
```

Expected: log lines prefixed with `[DRY-RUN]`, exit 0, and an optional report under `scripts/data/benchmarks/keeper-dryrun-report-*.json`. You do **not** need `KEEPER_SECRET` in dry-run mode.

Verify contract reachability without signing:

```bash
CONTRACT_ID=C... npm run pre-upgrade-check
# or
CONTRACT_ID=C... tsx health-check.ts
```

Full ops reference: [`scripts/README.md`](../scripts/README.md), [`docs/KEEPER.md`](KEEPER.md).

#### Suggested first tasks (scripts/backend)

| Task | Where to start |
| --- | --- |
| Improve keeper logging or dry-run report fields | `scripts/keeper.ts` |
| Add indexer query or dedup coverage | `scripts/indexer.ts`, `scripts/query-events.ts` |
| Harden RPC failover usage | `scripts/rpc-client.ts` (`MultiEndpointServer`) |
| Document or test an ops script | `scripts/README.md` + the script under test |
| Wire a new read-only health probe | `scripts/health-check.ts` |

Before opening a PR, run:

```bash
cd scripts
npm run typecheck
```

Run this before every scripts PR (see `CONTRIBUTING.md`).

---

## 3. Choosing an Issue

### Finding a good first issue

Start with the [Good First Issues](../CONTRIBUTING.md#good-first-issues) table in `CONTRIBUTING.md` — it lists well-scoped tasks (adding a unit test, improving an error message) that don't require understanding the whole codebase. Beyond that table, look at the repository's open issues for labels like `good first issue` or `documentation`.

### What "complexity" and "points" mean

Issues in this project are often labeled with a complexity tier (Low / Medium / High) and a point value (e.g., "200 points"). Treat these as a rough proxy for scope, not difficulty in an absolute sense:

- **Low/Easy** — a single, well-defined change in one file; usually a few hours (e.g., adding one unit test).
- **Medium** — touches a few files or requires understanding one subsystem end-to-end (e.g., adding a new contract function with its test, event, and docs).
- **High** — spans multiple files/subsystems, or is a substantial writing/design task (e.g., a new architectural document, a new cross-cutting feature). "200 points, High complexity" does **not** mean it requires deep prior expertise — it means it requires more time, more careful reading of existing conventions, and more thorough validation before it's mergeable.

If you're new, don't be scared off by "High" — read the issue's **Acceptance Criteria** and **Implementation Guidelines** sections carefully; they're written to make even a high-complexity task tractable by spelling out exactly what "done" looks like.

### Claiming an issue

Comment on the issue saying you'd like to work on it, and wait for a maintainer to assign it to you (or confirm it's unclaimed) before starting substantial work — this avoids two people duplicating effort on the same issue.

---

## 4. Making a Change

### 4.1 Create a branch

Branch off `master`, following the naming convention in [`CONTRIBUTING.md`](../CONTRIBUTING.md#branching--workflow):

```bash
git checkout -b docs/my-change      # or feat/, fix/, test/, refactor/
```

If the issue you claimed specifies a branch name, use that one.

### 4.2 The edit–compile–test loop

**Contract changes:**

```bash
cd contract
# edit src/*.rs
cargo check          # fast — type-checks without full codegen
cargo test            # run the full suite
cargo test test_name  # run one test while iterating
```

**Frontend changes:**

```bash
cd frontend
# edit src/**/*.tsx
npm run test          # run the Vitest suite (when package.json defines it)
npm run lint
npm run build
```

**Backend / scripts changes:**

```bash
cd scripts
# edit *.ts
npm run typecheck     # tsc --noEmit
tsx keeper.ts --once  # optional smoke with DRY_RUN=true
```

Keep this loop tight: make a small change, run the relevant tests, repeat. Don't write a large batch of changes before running tests for the first time — it makes failures much harder to isolate.

### 4.3 Run type checks and linters before you consider a change done

**Contract:**

```bash
cd contract
cargo clippy -- -D warnings   # must produce zero warnings
cargo check
```

**Frontend:**

```bash
cd frontend
npm run lint      # ESLint — keep it at zero errors (warnings are currently tolerated in this repo)
npm run format    # Prettier auto-format
npm run build     # tsc + vite build — catches TypeScript errors lint might miss
```

### 4.4 If you touched contract event/error/API surface

Cross-check [`docs/CONTRIBUTING-CONTRACT.md`](CONTRIBUTING-CONTRACT.md) — it has specific rules (every state-changing function emits an event, every new function needs a test covering happy path / auth / error / event, error variants need sequential discriminants, etc.) that reviewers will check for.

---

## 5. Submitting a PR

### What to include in the PR description

- **What changed and why** — one or two sentences of intent, not just a restatement of the diff.
- **Link to the issue** it addresses (e.g., "Closes #123").
- **How you validated it** — which commands you ran and that they passed (`cargo test`, `npm run test`, `npm run lint`, etc.).
- Anything a reviewer should pay special attention to (e.g., "I changed a storage key layout — flagging for extra review").

### Run the complete check suite

This repository has no hosted CI, so the final local check is the source of
truth for a PR. From the repository root, run:

```bash
npm run check:all
```

It runs the contract, frontend, scripts, and documentation checks and prints a
summary that can be pasted into the PR. For a faster feedback loop, use
`npm run check:all -- --quick` to skip slow contract tests and the WASM build,
or `npm run check:all -- --only frontend,docs` to run selected areas. These
focused modes do not replace the full run before submission.

If a step fails, read the final lines printed for that step and check the
prerequisites in [`docs/development/LOCAL-CHECKS.md`](development/LOCAL-CHECKS.md).
Common causes are missing Rust targets, dependencies not installed in
`frontend/` or `scripts/`, and a stale documentation link. Fix the first
reported cause, then run the same command again.

### How the review process works

1. Open the PR against `master` on the upstream repository (not your fork's `master`).
2. Run the local checks in [`docs/development/LOCAL-CHECKS.md`](development/LOCAL-CHECKS.md) (`cargo test`, `npm run typecheck`) and make sure they pass before a maintainer reviews in depth.
3. A maintainer reviews for correctness, adherence to the conventions in `CONTRIBUTING*.md`, and test coverage.
4. Expect review feedback — this is normal, not a sign your PR was bad. Address comments with new commits (don't force-push over review history mid-review unless asked to).

### Common review feedback

- Missing a test for a new code path (happy path, auth failure, or event emission).
- A new contract function that doesn't call `user.require_auth()` before mutating state.
- Frontend component importing `@stellar/stellar-sdk` directly instead of going through `src/stellar.ts`.
- Documentation added without updating the corresponding reference doc (e.g., a new event not added to [`docs/EVENTS.md`](EVENTS.md)).
- PR description too thin to understand _why_ the change was made.

### PR checklist

Before opening, run through [`CONTRIBUTING.md`](../CONTRIBUTING.md#pull-request-checklist) — it's short and catches most of the above before a reviewer has to ask.

---

## 6. Troubleshooting

For environment variable alignment issues (RPC URL, network passphrase, contract ID mismatch between frontend/scripts), see the [network matrix](development/NETWORK-MATRIX.md).

| Problem                                                                              | Likely cause                                                                                                        | Fix                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error[E0463]: can't find crate for 'core'` (or similar) when building the contract  | Missing the `wasm32v1-none` target                                                                         | `rustup target add wasm32v1-none`                                                                                                                                                                                                                     |
| `cargo test` fails with `unresolved import` or dependency errors right after cloning | Stale/partial `Cargo.lock` or first-time dependency download interrupted                                            | `cd contract && cargo clean && cargo test`                                                                                                                                                                                                                     |
| `npm run test` / `npm run build` fails immediately with module-not-found errors      | `npm install` wasn't run, or was run in the wrong directory                                                         | Make sure you're in `frontend/` (not repo root) before running `npm install`                                                                                                                                                                                   |
| `cargo clippy -- -D warnings` fails on code you didn't touch                         | You're on a stale `master` that predates a clippy/toolchain update                                                  | `git fetch origin && git rebase origin/master`                                                                                                                                                                                                                 |
| Frontend dev server starts but the UI shows contract errors / can't fetch data       | `VITE_CONTRACT_ID` not set (or points at a contract that isn't deployed on the network your `VITE_RPC_URL` targets) | Follow [`docs/DEPLOYMENT.md`](DEPLOYMENT.md) to deploy a testnet contract, then set `.env.local` accordingly — or skip running the live UI if your change doesn't need it. Also check the [network matrix](development/NETWORK-MATRIX.md) for alignment rules. |

If you hit something not covered here, open a GitHub Discussion or comment on your issue — see [Questions](../CONTRIBUTING.md#questions) in `CONTRIBUTING.md`.
