# Project Structure

A detailed breakdown of the PayFlow repository as tracked in git. Compared against `git ls-files` at documentation time. Generated artifacts (`target/`, `node_modules/`, `dist/`, most WASM) are gitignored and omitted.

> **Naming:** The product display name is **PayFlow**. The Rust/Soroban contract uses the implementation name **FlowPay** in its crate (`flowpay`), struct (`FlowPay`), and compiled artifact (`flowpay.wasm`). These technical identifiers are intentional and must not be renamed. Prose in all documentation uses PayFlow. See [`CONTRIBUTING.md § Naming Convention`](../CONTRIBUTING.md#naming-convention) for the authoritative decision and the full identifier table.

---

## Top-Level Layout

```
PayFlow/
├── .husky/              # Git hooks (pre-commit, pre-push)
├── contract/            # Soroban smart contract (Rust)
├── vesting/             # Academy vesting contract (Rust)
├── deployments/         # deploy-pipeline config + manifest
├── docs/                # Project documentation
├── frontend/            # React + TypeScript UI
├── scripts/             # Operational TypeScript (keeper, indexer, deploy, health)
├── .github/             # CODEOWNERS, issue and PR templates
├── .env.example         # Keeper / indexer env template
├── .gitignore
├── AGENTS.md            # Agent-oriented project map
├── CHANGELOG.md
├── Cargo.toml           # Workspace (flowpay + academy-vesting)
├── Cargo.lock           # Shared Soroban dependency lockfile
├── CONTRIBUTING.md
├── LICENSE              # MIT License
├── README.md
├── SECURITY.md
├── check-doc-links.mjs  # Documentation link checker
├── package.json         # Root npm scripts (frontend typecheck/build, contract test)
└── …                    # Remaining allow-listed root files (see Root files)
```

Checked-in directories: `contract/`, `deployments/`, `docs/`, `frontend/`, `scripts/`, `tests/`, `.husky/`. There is no tracked `.github/` workflow tree in this repository at documentation time.

---

## `contract/`

The Soroban smart contract. Written in Rust, compiled to WASM, deployed to the Stellar network.

```
contract/
├── Cargo.toml           # flowpay workspace member manifest
├── package-lock.json
├── src/                 # Contract modules (see below)
└── test_snapshots/      # soroban-sdk test snapshot JSON
```

Release WASM path (after `stellar contract build` from the repository root):

```text
target/wasm32v1-none/release/flowpay.wasm
```

### `contract/src/`

```
contract/src/
├── lib.rs                   # FlowPay contract entry; re-exports modules
├── admin.rs
├── batch.rs
├── bench.rs
├── charge_exec.rs
├── errors.rs
├── events.rs
├── fee.rs
├── grace.rs
├── limits.rs                 # Limits documentation pointer (validation/batch/spending_limit)
├── merchant_stats.rs
├── migration.rs             # Schema version + migrate(); CURRENT_VERSION = 3
├── min_interval.rs
├── referral.rs
├── spending_limit.rs
├── storage.rs
├── subscription_count.rs
├── subscription_history.rs
├── subscription_metadata.rs
├── token.rs                  # Note on token/vesting (vesting extracted to vesting/)
├── trial.rs
├── upgrade.rs               # propose_upgrade / commit_upgrade / cancel_pending_upgrade
├── validation.rs
├── whitelist.rs
├── test.rs                  # Unit tests
└── test_migration.rs
```

### `vesting/` (Academy Vesting Contract)

Separate Soroban crate documentation: [`vesting/README.md`](../vesting/README.md).

```
vesting/
├── Cargo.toml
└── src/
    ├── lib.rs               # AcademyVestingContract
    └── test.rs              # Unit & smoke tests
```

### `contract/Cargo.toml`

- `soroban-sdk = "21.0.0"` with `alloc`
- `soroban-sdk` `testutils` in `[dev-dependencies]`
- `[profile.release]` — `opt-level = "z"`, `lto = true`, `panic = "abort"`
- `crate-type = ["cdylib"]`

### `contract/src/lib.rs`

The `#[contract]` entry. Logic is split across the modules above. Notable public methods include `initialize(token, admin)`, `subscribe` / `charge` / `pay_per_use` / `cancel`, batch operations, `contract_health_check`, `migrate(users)`, `get_schema_version`, and two-step `propose_upgrade` / `commit_upgrade`. Full ABI: [`API.md`](API.md).

---

## `frontend/`

The React + TypeScript single-page application (Vite).

```
frontend/
├── .env.example
├── .prettierrc
├── eslint.config.js
├── index.html
├── package.json             # npm run dev | build | test | lint
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── index.css
    ├── stellar.ts           # Soroban SDK / RPC wrappers
    ├── stellarBatchCharge.ts
    ├── constants.ts
    ├── types.ts
    ├── setupTests.ts
    ├── components/          # UI (including components/admin/)
    ├── pages/
    │   └── AdminDashboard.tsx
    ├── hooks/
    ├── context/
    ├── services/
    ├── utils/
    └── __tests__/
```

`frontend/src/pages/AdminDashboard.tsx` hosts admin tools (including the admin `SubscriptionRepairPanel`). There are two `SubscriptionRepairPanel.tsx` files: `components/admin/` (admin dashboard) and `components/` (duplicate at the components root). Component-level reference: [`FRONTEND-COMPONENTS.md`](FRONTEND-COMPONENTS.md).

### `frontend/src/stellar.ts`

Contract interaction layer. `@stellar/stellar-sdk` usage is concentrated here. See [`FRONTEND.md`](FRONTEND.md).

### `frontend/src/hooks/`

Wallet, subscription, admin, network, accessibility, and form hooks (`useWallet.ts`, `useAdmin.ts`, `useSubscription.ts`, and others listed in git).

### `frontend/src/services/`

```
frontend/src/services/
├── PollingManager.ts
├── rpcCache.ts
├── scval.ts
├── txQueue.ts
└── wallets/
    ├── WalletAdapter.ts
    ├── FreighterAdapter.ts
    ├── HanaAdapter.ts
    ├── LobstrAdapter.ts
    └── XBullAdapter.ts
```

### `frontend/src/utils/`

`addressValidation.ts`, `subscriptionValidation.ts`, `errors.ts`, `format.ts`, `network.ts`, `notificationPriority.ts`.

### `frontend/src/context/`

`RpcHealthContext.tsx`, `ShortcutRegistry.tsx`.

---

## `scripts/`

Operational TypeScript. Run with `npx tsx` from the repository root (or `cd scripts && npm install` then local `tsx`). Catalog: [`scripts/README.md`](../scripts/README.md).

```
scripts/
├── package.json             # typecheck, keeper, indexer, pre-upgrade-check, tests
├── deploy-pipeline.ts       # Build → stellar contract deploy → initialize → health → fee → whitelist
├── health-check.ts          # Shallow / --deep contract probes
├── pre-upgrade-check.ts
├── migrate-contract.ts
├── testnet-setup.ts
├── keeper.ts
├── indexer.ts
├── soroban-admin.ts
├── Dockerfile
├── docker-compose.yml
├── grafana/
│   ├── dashboards/          # Provisioned dashboard JSON source files
│   └── provisioning/        # Grafana providers and datasource configuration
├── __tests__/               # Vitest (deploy-pipeline, merchant queries, …)
├── data/                    # Benchmarks and testnet fixtures
├── fixtures/
└── …                        # Allowance, analytics, webhook, snapshot, DLQ helpers
```

---

## `deployments/`

Consumed by `scripts/deploy-pipeline.ts`.

```
deployments/
├── config.json              # Checked-in example is testnet
└── manifest.json            # Pipeline step progress and contract ID
```

---

## `docs/`

The task-oriented entry point for everything below is [docs/README.md](README.md).

```
docs/
├── ARCHITECTURE.md     # System design, data model, storage strategy
├── DEPENDENCIES.md     # Dependency management policy
├── DEPLOYMENT.md       # Build, deploy, keeper setup
├── TESTING.md          # How to run and write tests
├── API.md              # Full contract function reference
├── STRUCTURE.md        # This file
└── security/           # SECURITY-MODEL.md (single technical security doc), historical review
├── API.md
├── ARCHITECTURE.md
├── COMPLIANCE.md
├── CONTRIBUTING-CONTRACT.md
├── CONTRIBUTING-FRONTEND.md
├── DAILY-LIMITS.md
├── DEPLOYMENT.md
├── design/                  # Design notes, each with an implementation status
├── ERROR-CODES.md
├── EVENT-DRIVEN-GUIDE.md
├── EVENTS.md
├── FRONTEND-COMPONENTS.md
├── FRONTEND.md
├── GLOSSARY.md
├── INTEGRATION-GUIDE.md
├── KEEPER.md
├── MAINNET-DEPLOYMENT.md
├── MERCHANT-INTEGRATION.md
├── MULTI-TOKEN.md
├── ONBOARDING.md
├── README.md                # Documentation index — start here
├── REFERRALS.md
├── STRUCTURE.md             # This file
├── SUBSCRIBER-LIFECYCLE.md
├── TESTING.md
├── architecture/
│   ├── STORAGE-AND-TTL.md
│   └── TWO-STEP-AUTH.md
├── development/
│   ├── LOCAL-CHECKS.md
│   ├── NETWORK-MATRIX.md
│   ├── PERFORMANCE-BENCHMARKING.md
│   └── TESTING-RUNBOOK.md
├── operations/
│   ├── KEEPER-RUNBOOK.md
│   ├── TROUBLESHOOTING.md
│   └── TWO-STEP-ADMIN-PLAYBOOKS.md
├── security/
│   ├── REVIEW-2026-08-28.md   # Historical point-in-time review (converted from HTML)
│   └── SECURITY-MODEL.md      # Single technical security document
└── spec/
    └── LIFECYCLE-SPEC.md
```

---

## `tests/`

```
tests/
├── alert-failed-charges.test.ts
└── fixtures/
    └── batch-results.json
```

Root `package.json` `npm test` delegates to the `scripts/` Vitest suite.

---

## Root files

| File / path                         | Description                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `.gitignore`                        | Excludes `target/`, `node_modules/`, `dist/`, `.env*`, `.soroban/`, `*.wasm` |
| `.env.example`                      | Keeper/indexer template (`KEEPER_SECRET`, `NETWORK_PASSPHRASE`, …)          |
| `package.json`                      | `typecheck`, `build:frontend`, `backend:test`, `backend:typecheck`          |
| `CONTRIBUTING.md`                   | How to contribute                                                           |
| `LICENSE`                           | MIT                                                                         |
| `SECURITY.md`                       | Vulnerability disclosure policy (technical security docs: `docs/security/SECURITY-MODEL.md`) |
| `config.ts`                        | Config for the root `alert-failed-charges.ts` script (canonical keeper/indexer live in `scripts/`) |
| `SECURITY.md`                       | Security policy (Testnet-only until audit)                                  |
| `AGENTS.md`                         | High-level architecture for agents                                          |
| `CHANGELOG.md`                      | Keep a Changelog release notes                                              |
| `Cargo.toml`, `Cargo.lock`          | Rust workspace and shared lockfile                                          |
| `audit.toml`                        | `cargo audit` allowlist                                                     |
| `check-doc-links.mjs`               | Documentation link and anchor checker (`npm run docs:check-links`)          |
| `package-lock.json`                 | Root npm lockfile                                                           |
| `.gitleaks.toml`                    | Secret-scan configuration used by the pre-commit hook                       |
| `.node-version`, `.nvmrc`           | Pinned Node.js version                                                      |

The root is kept to this fixed set. Design notes belong in `docs/`, deployment records in `deployments/`; commit messages and PR drafts do not belong in the repository. The allowlist is enforced by `scripts/check-root-hygiene.sh`; see [Repository root hygiene](../CONTRIBUTING.md#repository-root-hygiene).

---

## Related docs

- [`DEPLOYMENT.md`](DEPLOYMENT.md) — deploy pipeline and health gates
- [`FRONTEND.md`](FRONTEND.md) — frontend architecture
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — contract design
