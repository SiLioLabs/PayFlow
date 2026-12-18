#!/usr/bin/env bash
# migrate.sh — Run the FlowPay contract storage migration.
#
# Calls migrate() on a deployed contract to upgrade the storage schema
# to the latest version. Safe to call multiple times (idempotent).
#
# Usage:
#   ./scripts/migrate.sh [testnet|mainnet]
#
# Environment variables:
#   CONTRACT_ID       Deployed contract ID
#   DEPLOYER_SECRET   Stellar secret key for the deployer account

set -euo pipefail

NETWORK="${1:-${SOROBAN_NETWORK:-testnet}}"

echo "==> Running migrate() on $NETWORK (contract: $CONTRACT_ID)..."
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$DEPLOYER_SECRET" \
  --network "$NETWORK" \
  -- migrate

echo "==> Migration complete."
SCHEMA=$(soroban contract invoke \
  --id "$CONTRACT_ID" \
  --network "$NETWORK" \
  -- get_schema_version)
echo "Current schema version: $SCHEMA"
