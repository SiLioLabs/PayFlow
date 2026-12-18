# Upgrading FlowPay

This guide covers breaking changes, deprecated names, ABI changes, required
migration calls, and frontend/script changes for each contract version.

Read the section for your current version before deploying a new WASM. If you
are upgrading across multiple versions, apply each section in order.

For deployment mechanics (WASM upload, `migrate()` call) see
[docs/DEPLOYMENT.md](DEPLOYMENT.md) and [docs/scripts/deployment.md](scripts/deployment.md).

---

## Table of Contents

- [Version 2 — Current release](#version-2--current-release)
- [Version 1 — Initial release](#version-1--initial-release)
- [Next version template](#next-version-template)

---

## Version 2 — Current release

**Schema version key:** `2`  
**Run migration:** Yes — call `migrate()` once after deploying the v2 WASM.

### Breaking changes

#### Error codes above 50 live in a second enum

Contract panics that previously used a single flat error list are now split
across two enums:

| Enum | Error code range | Purpose |
| --- | --- | --- |
| `FlowPayError` | 1 – 50 | Core subscription errors |
| `FlowPayAdminError` | 51 – 100 | Admin and configuration errors |

**What to change:**

- If your frontend or indexer matches on numeric error codes, update any
  match arms for codes > 50 to reference `FlowPayAdminError` instead of
  `FlowPayError`.
- The Soroban SDK surfaces these as `Error` values in XDR. The human-readable
  variant names are unchanged; only the enum container differs.

```rust
// Before (v1):
FlowPayError::MerchantNotWhitelisted  // code 51

// After (v2):
FlowPayAdminError::MerchantNotWhitelisted  // code 51 — same number, new enum
```

**Deprecated:** Matching on `FlowPayError` for codes ≥ 51. These variants
compile but will be removed in v3.

---

#### Long function doc comments removed from contract spec

The `soroban contract inspect` and auto-generated TypeScript bindings no
longer include inline doc comments for contract functions. Documentation is
now maintained exclusively in [docs/API.md](API.md).

**What to change:**

- Do not rely on `contractSpec.getFunction('subscribe').doc` in frontend
  tooling — it returns an empty string in v2.
- Reference [docs/API.md](API.md) directly for parameter descriptions.

---

#### Constructor-based initialisation (proposed)

> **Status: proposal — not yet merged.** This section documents the expected
> breaking change so integrators can prepare.

The `initialize(token)` function is planned for replacement with a
constructor argument passed at deploy time via `soroban contract deploy
--constructor-args`. Once merged:

- `initialize()` will no longer exist as a callable entry point.
- The contract will be initialised atomically at deploy time, closing the
  window between deploy and init that currently exists.

**Migration path (when this lands):**

```bash
# Old (v1/v2):
soroban contract deploy --wasm flowpay.wasm ...
soroban contract invoke -- initialize --token <TOKEN>

# New (v3+):
soroban contract deploy --wasm flowpay.wasm \
  --constructor-args '{"token":"<TOKEN_ADDRESS>"}'
```

Frontend and scripts that call `initialize()` will need to remove that call.
Watch the [CHANGELOG.md](../CHANGELOG.md) for the merge.

---

#### Aliases deprecated

The following short-form aliases introduced in early development are
deprecated and will be removed in v3:

| Deprecated name | Replacement | Notes |
| --- | --- | --- |
| `sub()` | `subscribe()` | Use the full name. |
| `chg()` | `charge()` | Use the full name. |
| `ppu()` | `pay_per_use()` | Use the full name. |
| `get_sub()` | `get_subscription()` | Use the full name. |

The deprecated aliases still compile in v2 but emit a contract event
`("deprecated_alias_called", function_name)` to aid detection. Remove all
uses before upgrading to v3.

---

### ABI and schema changes

| Key added | Storage tier | Description |
| --- | --- | --- |
| `DataKey::Referral(user)` | persistent | Referrer address per subscriber. |
| `DataKey::SubscriptionMeta(user)` | persistent | Optional label string per subscription. |
| `DataKey::ChargeHistory(user)` | persistent | Last 12 charge timestamps. |
| `DataKey::SchemaVersion` | instance | Current schema version integer. |
| `DataKey::MerchantMaxPerUse(merchant)` | persistent | Per-transaction spending cap set by merchant. |
| `DataKey::UsedNonce(user, nonce)` | temporary | Idempotency store for `pay_per_use_with_nonce`. |

Old keys from v1 (`DataKey::Subscription`, `DataKey::Token`, `DataKey::ActiveCount`,
`DataKey::MerchantRevenue`, `DataKey::DailyLimit`, `DataKey::DailySpent`) are
unchanged and require no migration.

---

### Required migration calls

After deploying the v2 WASM, run `migrate()` exactly once:

```bash
./scripts/migrate.sh testnet
# or
soroban contract invoke \
  --id <CONTRACT_ID> \
  --source <DEPLOYER_SECRET> \
  --network testnet \
  -- migrate
```

`migrate()` is idempotent — subsequent calls are no-ops. Confirm with:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_schema_version
# → 2
```

---

### Frontend changes required

| Area | Change |
| --- | --- |
| Error handling | Update error code matching for codes ≥ 51 (now `FlowPayAdminError`). |
| `stellar.ts` | Add `buildPayPerUseWithNonceTx`, `buildSkipNextChargeTx`, `buildRefundLastChargeTx` builder functions. |
| `stellar.ts` | Add `getChargesDueBetween` and `getMerchantMaxPerUse` view calls. |
| `Dashboard.tsx` | Add "Skip next payment" button wired to `skip_next_charge`. |
| `MerchantDashboard.tsx` | Add "Charge due subscribers" button using `get_charges_due_between` + `batch_charge`. |
| `MerchantDashboard.tsx` | Add "Refund last charge" per subscriber row. |

---

### Script changes required

| Script | Change |
| --- | --- |
| `scripts/keeper.js` | Update to call `get_charges_due_between` for pre-filtering before `batch_charge`. |
| Any script matching error codes | Update for the two-enum split described above. |

---

## Version 1 — Initial release

**Schema version key:** N/A (pre-versioning)  
**Run migration:** No.

The initial release. No prior version to upgrade from.

### Functions available

`initialize`, `subscribe`, `charge`, `pay_per_use`, `cancel`,
`get_subscription`, `batch_charge`, `get_active_count`, `get_merchant_revenue`,
`set_daily_limit`, `get_daily_limit`, `get_daily_spent`,
`extend_subscription_ttl`, `pause`, `resume`, `next_charge_at`.

### Storage keys

`Subscription(Address)`, `Token`, `ActiveCount`, `MerchantRevenue(Address)`,
`DailyLimit(Address)`, `DailySpent(Address)`, `GracePeriod`,
`MerchantWhitelist(Address)`, `WhitelistEnabled`, `FeeCollector`, `FeeBps`.

---

## Next version template

> Copy this section when preparing a new release. Replace `N` with the version
> number and fill in the details before tagging.

---

### Version N — Unreleased

**Schema version key:** `N`  
**Run migration:** [Yes / No]

#### Breaking changes

_List every change that requires integrators to update their code, scripts, or
frontend before deploying this version._

#### Deprecated functions and their replacements

| Deprecated | Replacement | Removed in |
| --- | --- | --- |
| `old_function()` | `new_function()` | vN+1 |

#### ABI and schema changes

| Key | Storage tier | Added / Removed / Changed |
| --- | --- | --- |
| `DataKey::NewKey` | persistent | Added — description |

#### Required migration calls

```bash
./scripts/migrate.sh testnet
```

Confirm schema version:

```bash
soroban contract invoke --id <CONTRACT_ID> --network testnet -- get_schema_version
# → N
```

#### Frontend changes required

_List every file in `frontend/src/` that must be updated._

#### Script changes required

_List every file in `scripts/` that must be updated._
