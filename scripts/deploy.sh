#!/usr/bin/env bash
# deploy.sh — Build and deploy the FlowPay contract to Testnet or Mainnet.
#
# Usage:
#   ./scripts/deploy.sh [testnet|mainnet]
#
# Environment variables:
#   DEPLOYER_SECRET      Stellar secret key for the deployer account
#   TOKEN_ADDRESS        SAC token address to initialize the contract with
#   SOROBAN_NETWORK      Network alias (testnet or mainnet); overridden by arg
#
# See docs/scripts/deployment.md for a full walkthrough.

set -euo pipefail

NETWORK="${1:-${SOROBAN_NETWORK:-testnet}}"

echo "==> Building contract for $NETWORK..."
cd "$(dirname "$0")/../contract"
cargo build --release --target wasm32-unknown-unknown

WASM_PATH="target/wasm32-unknown-unknown/release/flowpay.wasm"

echo "==> Deploying to $NETWORK..."
CONTRACT_ID=$(soroban contract deploy \
  --wasm "$WASM_PATH" \
  --source "$DEPLOYER_SECRET" \
  --network "$NETWORK")

echo "Contract deployed: $CONTRACT_ID"

echo "==> Initializing contract..."
soroban contract invoke \
  --id "$CONTRACT_ID" \
  --source "$DEPLOYER_SECRET" \
  --network "$NETWORK" \
  -- initialize \
  --token "$TOKEN_ADDRESS"

echo "==> Done. CONTRACT_ID=$CONTRACT_ID"
