# 0005. Keep contract spec docs short to stay under the WASM size limit

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Soroban rejects contract uploads larger than 128 KiB (131,072 bytes), and `flowpay.wasm` is about 116 KB. Rustdoc `///` comments on `#[contractimpl]` functions and on exported types are compiled into the on-chain contract spec, so they count toward that limit. Every new entry point adds code and spec bytes, so long doc comments on the public API spend headroom that features need.

## Decision

- On exported items, keep `///` to a short summary: what the function does, who must authorize it, and what it returns.
- Put published long-form explanations (rationale, examples, edge cases) in [API.md](../API.md), the single source of truth; plain `//` comments in the source are local implementation notes and are not published. `scripts/check-contract-api.mjs` guards the API entry and its first-paragraph summary.
- Check the WASM size after `stellar contract build` before deploying (`node contract/scripts/check-wasm-size.mjs`).

## Consequences

- Room is kept for new features without hitting the upload limit.
- Generated bindings and explorers show brief descriptions only, so `docs/API.md` is the place for full behaviour and must stay in sync.
- Reviewers should push back on long `///` blocks on `#[contractimpl]` functions.

See the size note in the [Deployment Guide](../DEPLOYMENT.md).
