# 0004. Split the error enum at Soroban's 50-case limit

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Contract errors are returned as numeric codes, and those numbers are the wire contract: `frontend/src/utils/errors.ts`, the scripts and integrators map them to messages and recovery steps. Soroban limits an exported `#[contracterror]` enum to 50 cases, and `ContractError` reached that limit. Renumbering or merging existing errors would break every client.

## Decision

Keep `ContractError` as is and add a second exported enum, `ContractErrorExt`, for new codes (`contract/src/errors.rs`):

- Codes are unique across both enums and continue one numbering (`ContractError` holds 1–50 and 54; `ContractErrorExt` holds 51–53 and 55+).
- Both are raised the same way, with `env.panic_with_error`, and both appear in the contract spec.
- Clients treat the two enums as one catalog.

## Consequences

- No existing code changed meaning, so deployed clients keep working.
- Contributors must pick the next free number across both enums, not just the enum they edit. The frontend test (`errors.test.ts`) parses `errors.rs` and fails if a code is missing or duplicated in the message map.
- When `ContractErrorExt` reaches 50 cases, the same approach applies again with a third enum.

Full catalog: [Error Codes Reference](../ERROR-CODES.md).
