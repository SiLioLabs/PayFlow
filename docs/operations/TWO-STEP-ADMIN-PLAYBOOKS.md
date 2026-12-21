# Two-Step Admin Operator Playbooks

Step-by-step runbooks for **contract WASM upgrade** and **protocol fee rotation** ceremonies. These flows use temporary storage with a **17,280-ledger TTL** (`PENDING_PROPOSAL_TTL_LEDGERS`, ~24 hours at ~5 s/ledger). If step 2 is not submitted before the TTL expires, the pending proposal disappears. `commit_fee` reports the distinct `PendingProposalExpired` (63) using its `PendingFeeExpiresAt` instance marker; `commit_upgrade` reports `NoPendingProposal` (23).

For security rationale and state diagrams, see [`architecture/TWO-STEP-AUTH.md`](../architecture/TWO-STEP-AUTH.md). Implementation references: [`contract/src/upgrade.rs`](../../contract/src/upgrade.rs), [`contract/src/fee.rs`](../../contract/src/fee.rs), [`scripts/soroban-admin.ts`](../../scripts/soroban-admin.ts), [`scripts/rotate-fee-collector.ts`](../../scripts/rotate-fee-collector.ts), [`scripts/pre-upgrade-check.ts`](../../scripts/pre-upgrade-check.ts).

## Playbook C — Admin rotation

The two-step `transfer_admin(new_admin)` → `accept_admin()` flow only accepts a distinct, usable address. `transfer_admin` rejects both the current admin and the contract's own address with `InvalidAdminAddress` (54), preventing a no-op handoff and a handoff that the contract cannot accept. Select a reachable Stellar account or multisig, stage the transfer, and have that address call `accept_admin`.

---

## Timing budget

| Constant | Value | Wall-clock estimate |
| --- | --- | --- |
| `PENDING_PROPOSAL_TTL_LEDGERS` (`PENDING_UPGRADE_TTL_LEDGERS` alias) | 17,280 | ~24 h |
| `PendingFee` TTL (same on every `propose_fee`) | 17,280 | ~24 h |

All propose/commit TTLs come from the single `PENDING_PROPOSAL_TTL_LEDGERS` constant in [`caps.rs`](../../contract/src/caps.rs); do not hard-code a different window in scripts or runbooks.

**Operator rule:** complete propose → verify → commit within **one working day**. Budget time as:

| Phase | Suggested budget | Notes |
| --- | --- | --- |
| Pre-flight reads | 15 min | `get_fee`, `get_pending_upgrade`, `contract_health_check`, `pre-upgrade-check` |
| Step 1 (propose) | 5 min | Admin signature; emits `fee_proposed` or `upg_proposed` |
| Independent verification | 1–4 h | Reproducible WASM build / hash compare; fee bounds review |
| Step 2 (commit) | 5 min | Admin signature; irreversible for upgrade |
| Post-commit verification | 15 min | Re-read committed state; optional `migrate()` after upgrade |

If verification cannot finish before ~20 h after propose, **do not commit** — either abort (see below) or re-propose to refresh the TTL.

---

## Shared verification commands

Set once per session (Testnet example):

```bash
export CONTRACT_ID="<CONTRACT_ID>"
export NETWORK="testnet"   # or mainnet
export ADMIN_KEY="admin"   # soroban identity name
```

| Check | Command | Healthy signal |
| --- | --- | --- |
| Protocol fee (committed) | `soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_fee` | Expected `(collector, bps)` or `null` if unset |
| Pending WASM hash | `soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_pending_upgrade` | Matches intended hash before commit; `null` when none |
| Fee bounds (Mainnet) | `soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_fee_bounds` | Pending bps must fit `[min, max]` at commit |
| Contract health | `soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- contract_health_check` | `is_healthy: true` before/after ceremony |
| Pre-upgrade script | `cd scripts && CONTRACT_ID="$CONTRACT_ID" npm run pre-upgrade-check` | Schema version and active count reviewed |

TypeScript helpers (`scripts/soroban-admin.ts`) expose `readContractValue`, `invokeContract`, and `simulateRead` for the same reads when you prefer SDK simulation over CLI.

---

## Playbook A — Contract WASM upgrade

### When to use

Replacing production WASM via `propose_upgrade` / `commit_upgrade` (not the test-only single-step `upgrade`).

### Pre-flight (required)

1. Run [`scripts/pre-upgrade-check.ts`](../../scripts/pre-upgrade-check.ts) and record `get_schema_version`, `get_active_count`, and admin address.
2. **Pause keepers** or expect charge failures during the swap window ([`KEEPER.md`](../KEEPER.md)).
3. Build release WASM locally; record SHA256 hash. It must match the hash passed to `propose_upgrade`.
4. Optional: `contract_health_check` — confirm `is_healthy` and note `schema_version`.

### Step 1 — Propose

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- propose_upgrade --new_wasm_hash <WASM_HASH_HEX>
```

**Verify immediately:**

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_pending_upgrade
# Expected: Some(<WASM_HASH_HEX>)
```

Watch for `upg_proposed` in your indexer or `scripts/watch-events.ts`.

### Step 2 — Independent verification (do not skip)

- Rebuild WASM from the tagged release commit; compare hash to `get_pending_upgrade`.
- Re-run `npm run pre-upgrade-check` if subscriber count or schema changed since step 1.
- Confirm no unintended admin proposals are pending.

### Step 3 — Commit

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- commit_upgrade
```

**Post-commit verification:**

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_pending_upgrade
# Expected: null

soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- contract_health_check
# Expected: is_healthy true (unless intentionally paused)

soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_schema_version
# If layout changed: run migrate() in batches (admin), then finalize_migration(total) (admin), then re-check version == CURRENT_VERSION (3)
```

Restart keepers; drain any DLQ per [`KEEPER-RUNBOOK.md`](KEEPER-RUNBOOK.md).

### Abort / cancel paths (upgrade)

| Situation | Action |
| --- | --- |
| Wrong hash proposed | `cancel_pending_upgrade()` (admin) — clears pending without swapping WASM |
| Verification failed | Do **not** call `commit_upgrade`; use `cancel_pending_upgrade()` or wait for TTL expiry |
| TTL expired | `get_pending_upgrade` returns `null`; `commit_upgrade` → `NoPendingProposal`. Re-run step 1 |
| Emergency | Admin: `pause_contract_with_reason(reason)` → investigate → `cancel_pending_upgrade()` or commit fix → `unpause_contract()` |

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- cancel_pending_upgrade
```

---

## Playbook B — Fee collector rotation (preserve BPS)

Rotates the protocol fee **collector** while keeping the current basis points. Uses `propose_fee` / `commit_fee` ([`fee.rs`](../../contract/src/fee.rs)). The helper script [`scripts/rotate-fee-collector.ts`](../../scripts/rotate-fee-collector.ts) wraps the same flow: read `get_fee`, propose with existing `fee_bps`, commit, verify `get_fee`.

### Pre-flight

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_fee
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_fee_bounds
```

Record current `(collector, bps)`. Confirm new collector ≠ contract address and pending bps will satisfy bounds at commit.

### Step 1 — Propose

```bash
CURRENT_BPS=250   # from get_fee

soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- propose_fee --collector <NEW_COLLECTOR> --bps "$CURRENT_BPS"
```

There is no `get_pending_fee` view; confirm via `fee_proposed` event or proceed promptly to commit after manual review.

### Step 2 — Commit

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- commit_fee
```

**Verify:**

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_fee
# Expected: (NEW_COLLECTOR, CURRENT_BPS)
```

Or use the script:

```bash
cd scripts
cp .env.example .env   # set CONTRACT_ID, ADMIN_SECRET_KEY, RPC_URL
tsx rotate-fee-collector.ts --new-collector <NEW_COLLECTOR>
```

### Abort / cancel paths (fee)

| Situation | Action |
| --- | --- |
| Wrong collector or bps proposed | Call `propose_fee` again with corrected values (overwrites `PendingFee`, resets `PendingFeeExpiresAt`, and **resets TTL** to 17,280 ledgers) |
| Decided not to change | Wait for TTL expiry (~24 h) — committed `get_fee` unchanged; `commit_fee` after expiry fails with `PendingProposalExpired` (63), not `NoPendingProposal` (23) |
| Bounds tightened after propose | `commit_fee` → `FeeOutOfBoundsAtCommit` (35). Re-propose with in-range bps or adjust bounds (admin) |
| Emergency stop | Do not call `commit_fee`; overwrite or let TTL expire. No dedicated `cancel_pending_fee` entrypoint |

---

## Keeper coordination

During upgrade ceremonies, keepers should be **stopped or paused** before `commit_upgrade` and restarted only after `contract_health_check` and optional `migrate()` succeed. Fee rotation does not require a keeper halt unless you also change BPS during high traffic (charges use live fee config at commit time).

See [`KEEPER.md`](../KEEPER.md) and [`MAINNET-DEPLOYMENT.md`](../MAINNET-DEPLOYMENT.md#rollback--upgrade).

---


---

## Playbook C — Admin address rotation (transfer_admin / accept_admin)

Rotates the protocol admin via a two-step hand-off. Unlike the upgrade and fee flows, this uses `PendingAdmin` instance storage with no independent TTL — the entry persists until `accept_admin()` is called or it is overwritten by a fresh `transfer_admin()`.

### When to use

Replacing the protocol admin key (key compromise, key rotation policy, ownership transfer).

### Pre-flight

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_admin
# Record current admin.

soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_pending_admin
# Should return null before proposing.
```

### Step 1 — Propose (current admin)

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- transfer_admin --new_admin <NEW_ADMIN_ADDRESS>
```

Verify: `get_pending_admin` now returns `<NEW_ADMIN_ADDRESS>`.

The dashboard's **Admin Transfer** panel also allows the current admin to propose when connected with the admin wallet.

### Step 2 — Accept (new admin)

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$NEW_ADMIN_KEY" \
  --network "$NETWORK" \
  -- accept_admin
```

After this call:
- `get_admin` returns `<NEW_ADMIN_ADDRESS>`.
- `get_pending_admin` returns `null`.
- An `admin_transferred` event is emitted.

The dashboard's **Admin Transfer** panel shows an **Accept admin transfer** button when the connected wallet matches the pending admin.

### Error: NoPendingAdmin (code 45)

If `accept_admin` is called without a staged transfer, the contract returns error code 45 (`NoPendingAdmin`). The frontend maps this to:

> "No pending admin transfer exists. The current admin must propose one first."

### Abort / cancel paths

| Situation | Action |
| --- | --- |
| Wrong address proposed | Call `transfer_admin` again with the correct address (overwrites `PendingAdmin`) |
| Decided not to rotate | Call `transfer_admin` with the current admin's own address, then have it call `accept_admin`, or deploy a new upgrade that clears `PendingAdmin` |
| New admin key lost | Current admin can overwrite `PendingAdmin` with a different address at any time |

There is no dedicated `cancel_pending_admin()` entrypoint. Overwriting via a new `transfer_admin()` call is the standard abort path.

---

## Playbook C — Admin address rotation (transfer_admin / accept_admin)

Rotates the protocol admin via a two-step hand-off. Unlike the upgrade and fee flows, `PendingAdmin` has no independent TTL — the entry persists until `accept_admin()` is called or it is overwritten by another `transfer_admin()` call.

### When to use

Replacing the protocol admin key (key compromise, key rotation policy, ownership transfer).

### Pre-flight

```bash
soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_admin
# Record current admin.

soroban contract invoke --id "$CONTRACT_ID" --network "$NETWORK" -- get_pending_admin
# Should return null before proposing.
```

### Step 1 — Propose (current admin)

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ADMIN_KEY" \
  --network "$NETWORK" \
  -- transfer_admin --new_admin <NEW_ADMIN_ADDRESS>
```

Verify: `get_pending_admin` now returns `<NEW_ADMIN_ADDRESS>`.

The dashboard's **Admin Transfer** panel also allows the current admin to propose when connected with the admin wallet.

### Step 2 — Accept (new admin)

```bash
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$NEW_ADMIN_KEY" \
  --network "$NETWORK" \
  -- accept_admin
```

After this call:
- `get_admin` returns `<NEW_ADMIN_ADDRESS>`.
- `get_pending_admin` returns `null`.
- An `admin_transferred` event is emitted.

The dashboard's **Admin Transfer** panel shows an **Accept admin transfer** button when the connected wallet matches the pending admin.

### Error: NoPendingAdmin (code 45)

If `accept_admin` is called without a staged transfer, the contract returns error code 45 (`NoPendingAdmin`). The frontend maps this to:

> "No pending admin transfer exists. The current admin must propose one first."

### Abort / cancel paths

| Situation | Action |
|---|---|
| Wrong address proposed | Call `transfer_admin` again with the correct address (overwrites `PendingAdmin`) |
| Decided not to rotate | Call `transfer_admin` targeting the current admin's own address, then call `accept_admin`, or just leave it — there is no `cancel_pending_admin` entrypoint |
| New admin key lost before accept | Current admin overwrites `PendingAdmin` with a different address via a fresh `transfer_admin` |

---

## Related

- [`architecture/TWO-STEP-AUTH.md`](../architecture/TWO-STEP-AUTH.md) — pattern reference
- [`API.md`](../API.md) — `propose_upgrade`, `commit_upgrade`, `get_pending_upgrade`, `propose_fee`, `commit_fee`, `get_fee`
- [`ERROR-CODES.md`](../ERROR-CODES.md) — `NoPendingProposal` (23), `FeeOutOfBoundsAtCommit` (35)
- [`DEPLOYMENT.md`](../DEPLOYMENT.md) — Testnet deploy and migration
- [`MAINNET-DEPLOYMENT.md`](../MAINNET-DEPLOYMENT.md) — Mainnet gates and rollback
