# Deployment Scripts

Shell scripts for building, deploying, and migrating the FlowPay contract.

For a full deployment walkthrough (prerequisites, testnet setup, mainnet
checklist) see [docs/DEPLOYMENT.md](../DEPLOYMENT.md).

---

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/deploy.sh` | Build the WASM and deploy the contract to Testnet or Mainnet. |
| `scripts/migrate.sh` | Run the contract storage migration after a WASM upgrade. |

---

## deploy.sh

Builds the contract, deploys the compiled WASM, and calls `initialize()` with
the configured token address. Wraps the three manual steps described in
[docs/DEPLOYMENT.md](../DEPLOYMENT.md) into a single command.

**Environment variables:**

| Variable | Required | Description |
| --- | --- | --- |
| `DEPLOYER_SECRET` | Yes | Stellar secret key for the deployer account. |
| `TOKEN_ADDRESS` | Yes | SAC token address to initialize the contract with. |
| `SOROBAN_NETWORK` | No | `testnet` (default) or `mainnet`. Overridden by the CLI argument. |

**Deploy to Testnet:**
```bash
export DEPLOYER_SECRET=S...
export TOKEN_ADDRESS=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
./scripts/deploy.sh testnet
```

**Deploy to Mainnet:**
```bash
./scripts/deploy.sh mainnet
```

The script prints the `CONTRACT_ID` on success. Copy this value into your
`frontend/.env` as `VITE_CONTRACT_ID`.

---

## migrate.sh

Calls `migrate()` on a deployed contract to upgrade persistent storage to the
latest schema version. Run this once after deploying a new WASM that
introduces storage layout changes.

**Environment variables:**

| Variable | Required | Description |
| --- | --- | --- |
| `CONTRACT_ID` | Yes | Deployed FlowPay contract ID. |
| `DEPLOYER_SECRET` | Yes | Stellar secret key for the deployer account. |
| `SOROBAN_NETWORK` | No | `testnet` (default) or `mainnet`. |

**Run migration:**
```bash
export CONTRACT_ID=C...
export DEPLOYER_SECRET=S...
./scripts/migrate.sh testnet
```

The script prints the schema version after migration completes. `migrate()` is
idempotent — subsequent calls are safe no-ops.

---

## Migration History

| Schema Version | Changes |
| --- | --- |
| v1 | Initial schema. |
| v2 | Added `SchemaVersion` tracking, `Referral`, `SubscriptionMeta`, `ChargeHistory` keys. |

See [docs/UPGRADING.md](../UPGRADING.md) for the full integrator upgrade guide.
