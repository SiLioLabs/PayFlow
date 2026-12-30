# Local checks

Run these checks locally before opening a PR or merging one.

**One command for everything:** `npm run check:all` runs every row below (contract, frontend, scripts and docs) and prints a pass/fail summary you can paste into a PR. `npm run check:all -- --quick` skips the slow contract tests and wasm build; `npm run check:all -- --only frontend,docs` limits it to some areas.

| Area | Command (from repo root unless noted) | What it covers |
| --- | --- | --- |
| Contract | `cargo fmt --all -- --check && cargo clippy --workspace --all-targets && cargo test --workspace` | Formatting, lints, contract and vesting unit tests (including the benchmark tests in `bench.rs`) |
| Contract WASM size | `node contract/scripts/check-wasm-size.mjs` (or `npm run check:wasm-size`) | Rebuilds with `stellar contract build`; prints size, 128 KiB limit and headroom, warns above 90%, fails above the limit |
| Contract snapshots | `node contract/scripts/snapshot-check.mjs` | No orphaned, stale or corrupt files in `contract/test_snapshots/` |
| Scripts | `cd scripts && npm run typecheck && npm test` | Typecheck and Vitest suite for keeper, indexer and CLI tooling |
| Scripts lint | `cd scripts && npm run lint` | Strict typecheck (`--noUnusedLocals --noUnusedParameters`) |
| Frontend | `cd frontend && npm run typecheck && npm run lint && npm test` | Typecheck, ESLint, Vitest suite and bundle-size script test |
| Frontend build | `cd frontend && npm run build:check` | Production build and bundle-size budget |
| Docs | `node check-doc-links.mjs && node scripts/check-error-codes.mjs && node scripts/check-contract-api.mjs && npm run check:env-docs` | Links and anchors, error-code docs, public-function entries and first-paragraph summary drift, env reference |
| Root hygiene | `bash scripts/check-root-hygiene.sh` (or `npm run check:root-hygiene`) | Repository root contains only allowlisted files and directories |
| Dependencies | `cargo audit --file Cargo.lock --config audit.toml` and `npm audit --audit-level=high --omit=dev` (root, `frontend/`, `scripts/`) | Known vulnerabilities; high severity or above should block a merge |

For public-API documentation, [`docs/API.md`](../API.md) is the single source of truth for long-form text. Keep `///` comments on `#[contractimpl]` functions to a short summary (they are embedded in the on-chain spec and consume WASM bytes); plain `//` comments in `contract/src/lib.rs` are local implementation notes, not published docs. `check-contract-api.mjs` fails when a documented entrypoint has no API entry or when the `> Summary:` paragraph of its API section no longer matches the first `///` paragraph in source.

See [`SECURITY-AUDITS.md`](SECURITY-AUDITS.md) for how the `cargo audit` allowlist in `audit.toml` works.

## Keeper Docker smoke test

The keeper image can be exercised locally without a workflow: build `scripts/Dockerfile`, start the mock Soroban RPC from `scripts/tests/support/mock-rpc.ts`, run a keeper `--dry-run --once` cycle, and send `SIGTERM` to confirm a clean shutdown.
