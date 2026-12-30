# Contributing to PayFlow

Thank you for considering a contribution to PayFlow. This document covers everything you need to know to get your changes merged cleanly.

> **New to the project?** If this is your first contribution, start with [`docs/ONBOARDING.md`](docs/ONBOARDING.md) — a step-by-step walkthrough from environment setup to your first merged PR. Backend/keeper contributors: see [§2.5 Backend / scripts path](docs/ONBOARDING.md#25-backend--scripts-path-keeper--indexer). Come back here as the reference once you're up and running.

---

## Table of Contents

- [Naming Convention](#naming-convention)
- [Code of Conduct](#code-of-conduct)
- [Ways to Contribute](#ways-to-contribute)
- [Good First Issues](#good-first-issues)
- [Development Setup](#development-setup)
- [Local checks](#local-checks)
- [Branching & Workflow](#branching--workflow)
- [Contract Contribution Guidelines](#contract-contribution-guidelines)
- [Frontend Contribution Guidelines](#frontend-contribution-guidelines)
- [Dependency Management](#dependency-management)
- [Commit Style](#commit-style)
- [Generated TypeScript Bindings](#generated-typescript-bindings)
- [Documentation Naming Convention](#documentation-naming-convention)
- [Repository root hygiene](#repository-root-hygiene)
- [Changelog and versioning](#changelog-and-versioning)
- [Pull Request Checklist](#pull-request-checklist)
- [Questions](#questions)

---

## Naming Convention

**PayFlow** is the product and repository display name. Use it in all prose, documentation, commit messages, and user-facing copy (e.g. "Contributing to PayFlow", "the PayFlow protocol").

**FlowPay** / `flowpay` is the Rust/Soroban implementation name. It appears in the following technical identifiers that are intentionally different and must not be renamed:

| Identifier | Value | Why it stays |
| --- | --- | --- |
| Rust crate name (`contract/Cargo.toml`) | `flowpay` | Cargo package identity; renaming requires a breaking crate publish |
| Cargo test invocation | `cargo test -p flowpay` | Follows the crate name |
| WASM artifact path | `target/wasm32v1-none/release/flowpay.wasm` | Produced by the crate name; scripts depend on this path |
| Soroban CLI build flag | `--package flowpay` | Follows the crate name |
| Rust contract struct | `FlowPay` (in `contract/src/lib.rs`) | Rust type identity |

When writing documentation:
- Refer to the product as **PayFlow**.
- Refer to the smart contract implementation as the **FlowPay contract** or use backtick-quoted identifiers (`FlowPay`, `flowpay`) when naming the Rust struct or crate specifically.
- Do not mix the two names interchangeably in a single sentence when the distinction matters (e.g. "the PayFlow protocol uses the `flowpay` Soroban crate").

See also [`docs/STRUCTURE.md`](docs/STRUCTURE.md) for the full list of technical identifiers that use `flowpay`.

---

## Code of Conduct

Be respectful. We welcome contributors of all experience levels. Harassment, gatekeeping, or dismissive behaviour will not be tolerated.

---

## Ways to Contribute

- Fix a bug (open an issue first if it's non-trivial)
- Add a feature from the roadmap
- Improve documentation or fix typos
- Write additional contract tests
- Build a keeper/scheduler service
- Review open pull requests

---

## Good First Issues

These are well-scoped tasks that don't require deep knowledge of the whole codebase:

| Task                                                                | Area     | Difficulty |
| ------------------------------------------------------------------- | -------- | ---------- |
| Add USDC / custom SAC token support                                 | Contract | Medium     |
| Build a Node.js keeper service that calls `charge()` on a schedule  | Backend  | Medium     |
| Add subscription pause/resume functions                             | Contract | Medium     |
| Improve frontend error messages with human-readable contract panics | Frontend | Easy       |
| Add `test_pay_per_use` unit test                                    | Contract | Easy       |
| Add `test_double_initialize` unit test                              | Contract | Easy       |
| Display transaction history using contract events                   | Frontend | Hard       |

---

## Development Setup

### Contract

```bash
# Install Rust
curl https://sh.rustup.rs -sSf | sh

# Add WASM target
rustup target add wasm32v1-none

# Install Soroban CLI
cargo install --locked soroban-cli

# Run all contract tests from the Cargo workspace root
cargo test --workspace

# Or test one contract package
cargo test -p flowpay
cargo test -p academy-vesting
```

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # then fill in VITE_CONTRACT_ID
npm run dev
```

### Scripts (keeper / indexer / ops)

```bash
cd scripts
npm install
cp .env.example .env   # Testnet placeholders only — never commit secrets
npm run typecheck
```

See [`scripts/README.md`](scripts/README.md) and [`docs/ONBOARDING.md`](docs/ONBOARDING.md#25-backend--scripts-path-keeper--indexer).

---

## Local checks

There are no automated pipelines in this repository. Run the complete local
check suite before opening a PR:

```bash
npm run check:all
```

The command prints one summary line per area and exits non-zero if any step
fails. During iteration, `npm run check:all -- --quick` skips the slow contract
tests and WASM build, while `npm run check:all -- --only frontend,docs` limits
the run to selected areas. Use the full command for the final check and paste
its summary into the PR description. The individual commands and common
prerequisites are listed in [`docs/development/LOCAL-CHECKS.md`](docs/development/LOCAL-CHECKS.md).

---

## Branching & Workflow

1. Fork the repository
2. Create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   # or
   git checkout -b fix/bug-description
   ```
3. Make your changes
4. Run tests — they must all pass before opening a PR
5. Push your branch and open a Pull Request against `main`

Branch naming conventions:

- `feat/` — new feature
- `fix/` — bug fix
- `docs/` — documentation only
- `test/` — adding or improving tests
- `refactor/` — code changes with no behaviour change

---

## Contract Contribution Guidelines

- Keep `#![no_std]` — Soroban contracts cannot use the Rust standard library
- Every new public function **must** have at least one test in `test.rs`
- Any function that moves funds or mutates user state **must** call `user.require_auth()`
- Use `env.storage().persistent()` for user data, `env.storage().instance()` for contract-wide config
- Emit an event via `env.events().publish()` for every state-changing action
- Do not introduce floating point — use integer arithmetic in stroops (1 XLM = 10,000,000 stroops)
- Run `cargo clippy` and resolve all warnings before submitting

---

## Frontend Contribution Guidelines

See the full guide: [`docs/CONTRIBUTING-FRONTEND.md`](docs/CONTRIBUTING-FRONTEND.md).

- All contract calls must go through `src/stellar.ts` — React components should never import `@stellar/stellar-sdk` directly
- Do not add external UI component libraries — keep the bundle minimal
- Use TypeScript strictly — no `any` unless absolutely necessary and commented
- Keep components small and focused on a single responsibility
- Run `npm run lint` to check for ESLint errors before submitting
- Run `npm run format` to auto-format all source files with Prettier
- Run `npm run build` to confirm there are no TypeScript errors before submitting

---

## Dependency Management

Dependencies are updated manually. See the [Dependency Management Policy](docs/DEPENDENCIES.md) for details.

### Reviewing a dependency update

1. **Review the changes**: Check the release notes or changelog for breaking changes
2. **Run tests**: Verify all tests pass locally
3. **Update documentation**: If there are API changes, update relevant docs
4. **Open a PR** with the lockfile changes

### Adding New Dependencies

When adding new dependencies:

1. Use exact or pinned versions initially (e.g., `soroban-sdk = "21.0.0"` or `"^12.0.0"`)
2. Document why the dependency is needed in your PR description
3. Ensure it aligns with the project's tech stack (Rust/Soroban for contract, React/TypeScript for frontend)
4. Re-run the local audits (`npm audit`, `cargo audit`) after adding it

See [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) for the full policy.

---

## Commit Style

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add pause/resume subscription functions
fix: prevent double-initialize on contract
docs: expand DEPLOYMENT.md with mainnet steps
test: add pay_per_use unit test
refactor: extract token client helper in lib.rs
```

---

## Generated TypeScript Bindings

FlowPay uses auto-generated TypeScript types derived directly from the Soroban contract ABI. These bindings live at:

```
frontend/src/generated/contract.ts
```

### Purpose

Generated bindings provide compile-time type safety for every contract call made from the frontend. Instead of manually defining TypeScript interfaces that mirror the contract's public API, the `soroban contract bindings typescript` command reads the contract's ABI and produces accurate type definitions automatically.

### Why This Matters — Preventing ABI Drift

When the contract adds a new function, changes a parameter type, or renames a field, the generated bindings update automatically. Without them, the frontend types would silently diverge from the contract (ABI drift), causing runtime errors that TypeScript cannot catch. Regenerating bindings after every contract change ensures the compiler catches mismatches immediately.

### When to Regenerate

Re-run the binding generator whenever:

- You add, remove, or rename a public contract function
- You change the signature (parameters or return type) of any public function
- You modify any struct or enum that appears in the contract's public interface
- You deploy a new version of the contract

To regenerate:

```bash
npm run generate:types
```

This invokes `scripts/generate-types.sh`, which requires either:

- `CONTRACT_ID` env var pointing to a deployed contract, or
- A compiled WASM artifact at `target/wasm32v1-none/release/flowpay.wasm`

### Output Location

All generated files are written to `frontend/src/generated/`. Do not manually edit files in this directory — they will be overwritten on the next generation run.

---

## Documentation Naming Convention

All Markdown files under `docs/` use `UPPER-KEBAB.md`: uppercase letters and digits joined by hyphens, ending in `.md` (e.g. `DEPLOYMENT.md`, `TWO-STEP-AUTH.md`, `TESTING-RUNBOOK.md`). This is enforced by `node check-doc-links.mjs`, which fails on any `docs/**/*.md` file that does not match `^[A-Z0-9]+(-[A-Z0-9]+)*\.md$`.

When adding a new doc:

- Name it `UPPER-KEBAB.md` and place it in the matching subdirectory (`architecture/`, `development/`, `frontend/`, `operations/`, `security/`, `spec/`) or at the top level of `docs/`.
- Link it from [`docs/README.md`](docs/README.md) — files under `docs/` that nothing links to are reported as orphans and also fail the check.
- Rename with `git mv` so history is preserved, then update every link target (the checker validates all relative links and `#anchor`s).

Rationale: one convention keeps links greppable and avoids case-sensitivity surprises across macOS/Windows/Linux checkouts (see issue #1500).

## Repository root hygiene

The repository root holds only project-level files and the top-level directories. Everything else has a home elsewhere:

| What | Where it goes |
| --- | --- |
| Project entry points and policies (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `AGENTS.md`, `LICENSE`) | Repository root |
| Workspace and tooling configuration that tools require at the root (`Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `audit.toml`, `.gitleaks.toml`, `.nvmrc`, `.node-version`, `.env.example`, `.gitignore`) | Repository root |
| Documentation, design notes, design links and specs | `docs/` (see [Documentation Naming Convention](#documentation-naming-convention)); frontend design material in `docs/frontend/` |
| Deployment records and deploy configuration | `deployments/` |
| Scripts, keeper, indexer and CI-style checks | `scripts/` |
| Contract and vesting sources and tests | `contract/`, `vesting/` |
| Commit-message drafts, PR descriptions, helper `git` scripts, scratch notebooks, TODO lists and generated output (for example `deploy-summary.json` from `deploy-pipeline.ts`) | Nowhere in the repository. Keep them local or in the PR itself; generated output is git-ignored. |

`bash scripts/check-root-hygiene.sh` (or `npm run check:root-hygiene`) enforces this with an explicit allowlist of root files and directories. It fails and lists every unexpected tracked or untracked-but-not-ignored entry; ignored build output such as `target/` and `node_modules/` is not flagged.

A new root-level file or directory has to be justified in the PR description (why it cannot live under `docs/`, `scripts/`, `deployments/` or a crate) and added to `ALLOWED_FILES` or `ALLOWED_DIRS` in `scripts/check-root-hygiene.sh` in the same change, together with a row in the root-files table of [`docs/STRUCTURE.md`](docs/STRUCTURE.md#root-files).

## Changelog and versioning

Keep [`CHANGELOG.md`](CHANGELOG.md) in Keep a Changelog format with `[Unreleased]` at the top and category headings for `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security`.

Use SemVer for a release: MAJOR for incompatible contract/ABI changes, MINOR for backward-compatible additions, and PATCH for behavior fixes. Any storage schema or migration change must state the old and current schema versions and whether existing deployments require `migrate(users)`.

Prefix incompatible contract changes with `**BREAKING**`. Include the affected public function or storage field and the required off-chain or deployment action. Update [docs/API.md](docs/API.md) and run `node scripts/check-contract-api.mjs` when public contract functions change.

---

## Pull Request Checklist

Before opening a PR, confirm:

- [ ] `npm run check:all` passes and its summary is included below
- [ ] `cargo test` passes (contract changes)
- [ ] `npm run lint` passes with no errors (frontend changes)
- [ ] `npm run build` passes (frontend changes)
- [ ] `npm run docs:check-all` passes (documentation changes)
- [ ] `bash scripts/check-root-hygiene.sh` passes (no new files at the repository root)
- [ ] New functions have tests
- [ ] No secrets or `.env` files committed
- [ ] PR description explains what changed and why
- [ ] Linked to a relevant issue if one exists
- [ ] Local checks pass (see `docs/development/LOCAL-CHECKS.md`)

For documentation changes, see [Documentation Guards](docs/DOC-GUARDS.md) for details on running checks locally.

---

## Questions

Open a GitHub Discussion or leave a comment on the relevant issue. We're happy to help you get unstuck.
