# 0001. Gate high-impact admin changes behind two steps

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

A few admin calls can do contract-wide, hard-to-reverse damage in one transaction: reassigning the admin, changing the protocol fee, changing the grace period, and upgrading the WASM. A typo (`10000` bps instead of `100`), a mistyped admin address that nobody controls, or a single compromised key would take effect immediately, with no chance for anyone to notice.

## Decision

Split each of these operations into two signed calls:

- **Propose → commit, same authority** for fee (`propose_fee` / `commit_fee`), grace period (`propose_grace_period` / `commit_grace_period`) and upgrade (`propose_upgrade` / `commit_upgrade`). The proposal emits a `*_proposed` event before anything changes.
- **Propose → accept, different authority** for the admin role: the current admin calls `transfer_admin(new_admin)`, and only the new address can complete it with `accept_admin()`.

There is no mandatory delay between the two calls. The protection is procedural, not a timelock.

## Consequences

- Fat-fingered values and unreachable admin addresses can be caught and cancelled before they apply.
- An admin transfer proves the new admin can sign, so the contract cannot be locked out by a bad address.
- Propose → commit does not protect against a compromised admin key, since one key can do both steps. A timelock or multisig would be a separate decision.
- Pending proposals are extra storage with their own expiry rules, and tooling (deploy pipeline, upgrade scripts) must make two calls.

Details and state diagrams: [Two-Step Authorization Flows](../architecture/TWO-STEP-AUTH.md).
