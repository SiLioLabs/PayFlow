# Local checks (no CI workflows)

This repository has no GitHub Actions workflows. Everything that used to run in CI is run locally; do so before opening a PR.

| Area | Command (from repo root unless noted) | What it covers |
| --- | --- | --- |
| Contract | `cargo fmt --all -- --check && cargo clippy --workspace --all-targets && cargo test --workspace` | Formatting, lints, contract and vesting unit tests (including the benchmark tests in `bench.rs`) |
| Contract snapshots | `node contract/scripts/snapshot-check.mjs` | No orphaned, stale or corrupt files in `contract/test_snapshots/` |
| Scripts | `cd scripts && npm run typecheck && npm test` | Typecheck and Vitest suite for keeper, indexer and CLI tooling |
| Scripts lint | `cd scripts && npm run lint` | Strict typecheck (`--noUnusedLocals --noUnusedParameters`) |
| Frontend | `cd frontend && npm run typecheck && npm run lint && npm test` | Typecheck, ESLint, Vitest suite and bundle-size script test |
| Frontend build | `cd frontend && npm run build:check` | Production build and bundle-size budget |
| Docs | `node check-doc-links.mjs && node scripts/check-error-codes.mjs && node scripts/check-contract-api.mjs && npm run check:env-docs` | Links and anchors, error-code docs, public-function docs, env reference |
| Dependencies | `cargo audit --file Cargo.lock --config audit.toml` and `npm audit --audit-level=high --omit=dev` (root, `frontend/`, `scripts/`) | Known vulnerabilities; high severity or above should block a merge |

See [`SECURITY-AUDITS.md`](SECURITY-AUDITS.md) for how the `cargo audit` allowlist in `audit.toml` works.

## Keeper Docker smoke test

The keeper image can be exercised locally without a workflow: build `scripts/Dockerfile`, start the mock Soroban RPC from `scripts/__tests__/support/mock-rpc.ts`, run a keeper `--dry-run --once` cycle, and send `SIGTERM` to confirm a clean shutdown.
