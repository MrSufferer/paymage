#!/usr/bin/env bash
# Deploy the payroll contract to testnet/futurenet with its two verifiers.
#
# IMPORTANT: The payroll contract requires two Groth16 verifier instances of its
# own, one compiled with the PayrollFund key and one with the PayrollClaim key.
# Do NOT reuse the pool verifier — it embeds a different VK (policy_tx_2_2).
# The verifier addresses are fixed at deploy time.
#
# Prerequisites:
#   - stellar CLI 27.0.0+
#   - Existing payroll VK JSONs in testdata/ for fresh verifier deployments.
#
# Usage:
#   deployments/scripts/deploy-payroll.sh <network> --deployer <name> \
#     [--fund-verifier <id> --claim-verifier <id>] \
#     [--token-messenger <id> --blend-pool <id>]
#
# Supply both verifier IDs to reuse an existing pair. Only testnet has
# defaults for Circle's TokenMessengerMinter and Blend TestnetV2.

set -euo pipefail

die() { echo "deploy-payroll.sh: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "missing '$1'"; }
step() { echo "==> $*" >&2; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
WASM_DIR="$ROOT_DIR/target/stellar"

NETWORK="${1:-}"
shift || true

DEPLOYER=""
FUND_VERIFIER_ID=""
CLAIM_VERIFIER_ID=""
TOKEN_MESSENGER=""
BLEND_POOL=""
if [[ "$NETWORK" == testnet ]]; then
  TOKEN_MESSENGER="CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP"
  BLEND_POOL="CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF"
fi

while [[ $# -gt 0 ]]; do
  [[ $# -ge 2 ]] || die "missing value for $1"
  case "$1" in
    --deployer) DEPLOYER="$2"; shift 2 ;;
    --fund-verifier) FUND_VERIFIER_ID="$2"; shift 2 ;;
    --claim-verifier) CLAIM_VERIFIER_ID="$2"; shift 2 ;;
    --token-messenger) TOKEN_MESSENGER="$2"; shift 2 ;;
    --blend-pool) BLEND_POOL="$2"; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done

[[ -n "$NETWORK" ]] || die "usage: deploy-payroll.sh <network> --deployer <name>"
[[ -n "$DEPLOYER" ]] || die "--deployer required"
[[ "$TOKEN_MESSENGER" =~ ^C[A-Z2-7]{55}$ ]] || die "provide a contract ID for --token-messenger"
[[ "$BLEND_POOL" =~ ^C[A-Z2-7]{55}$ ]] || die "provide a contract ID for --blend-pool"
if [[ -n "$FUND_VERIFIER_ID" || -n "$CLAIM_VERIFIER_ID" ]]; then
  [[ "$FUND_VERIFIER_ID" =~ ^C[A-Z2-7]{55}$ && "$CLAIM_VERIFIER_ID" =~ ^C[A-Z2-7]{55}$ ]] \
    || die "provide contract IDs for both --fund-verifier and --claim-verifier"
else
  FUND_VK_JSON="$ROOT_DIR/testdata/payrollFund_5_vk.json"
  CLAIM_VK_JSON="$ROOT_DIR/testdata/payrollClaim_5_vk.json"
  [[ -f "$FUND_VK_JSON" ]] || die "missing VK JSON: $FUND_VK_JSON"
  [[ -f "$CLAIM_VK_JSON" ]] || die "missing VK JSON: $CLAIM_VK_JSON"
fi
need stellar

resolve_address() {
  local input="$1"
  if [[ "$input" =~ ^[GC][A-Z0-9]{55}$ ]]; then
    echo "$input"
    return
  fi
  if addr="$(stellar keys address "$input" 2>/dev/null)"; then
    echo "$addr"
    return
  fi
  echo "$input"
}

DEPLOYER_ADDR="$(resolve_address "$DEPLOYER")"

PAYROLL_WASM="$WASM_DIR/payroll.wasm"

step "building payroll contract..."
stellar contract build \
  --manifest-path "$ROOT_DIR/Cargo.toml" \
  --out-dir "$WASM_DIR" \
  --optimize \
  --package payroll >/dev/null

[[ -f "$PAYROLL_WASM" ]] || die "missing payroll WASM: $PAYROLL_WASM"

# Builds circom-groth16-verifier with the VK in $1, deploys it, prints its id.
deploy_verifier() {
  VERIFIER_VK_JSON="$1" stellar contract build \
    --manifest-path "$ROOT_DIR/Cargo.toml" \
    --out-dir "$WASM_DIR" \
    --optimize \
    --package circom-groth16-verifier >/dev/null

  local output id
  output="$(stellar contract deploy \
    --wasm "$WASM_DIR/circom_groth16_verifier.wasm" \
    --source-account "$DEPLOYER" \
    --network "$NETWORK" 2>&1)"
  id="$(grep -Eo 'C[A-Z0-9]{55}' <<<"$output" | head -1)"
  [[ -n "$id" ]] || die "failed to parse verifier contract id"
  echo "$id"
}

if [[ -z "$FUND_VERIFIER_ID" ]]; then
  step "deploying fund verifier..."
  FUND_VERIFIER_ID="$(deploy_verifier "$FUND_VK_JSON")"
  step "deploying claim verifier..."
  CLAIM_VERIFIER_ID="$(deploy_verifier "$CLAIM_VK_JSON")"
fi
step "fund verifier: $FUND_VERIFIER_ID"
step "claim verifier: $CLAIM_VERIFIER_ID"

step "deploying payroll with __constructor args..."
PAYROLL_OUTPUT="$(stellar contract deploy \
  --wasm "$PAYROLL_WASM" \
  --source-account "$DEPLOYER" \
  --network "$NETWORK" \
  -- \
  --fund_verifier "$FUND_VERIFIER_ID" \
  --claim_verifier "$CLAIM_VERIFIER_ID" \
  --token_messenger "$TOKEN_MESSENGER" \
  --blend_pool "$BLEND_POOL" 2>&1)"
PAYROLL_ID="$(grep -Eo 'C[A-Z0-9]{55}' <<<"$PAYROLL_OUTPUT" | head -1)"
[[ -n "$PAYROLL_ID" ]] || die "failed to parse payroll contract id"
step "payroll: $PAYROLL_ID"

PAYROLL_DEPLOY_JSON="{\"network\":\"$NETWORK\",\"deployer\":\"$DEPLOYER_ADDR\",\"fund_verifier\":\"$FUND_VERIFIER_ID\",\"claim_verifier\":\"$CLAIM_VERIFIER_ID\",\"token_messenger\":\"$TOKEN_MESSENGER\",\"blend_pool\":\"$BLEND_POOL\",\"payroll\":\"$PAYROLL_ID\",\"vk\":\"payrollFund_5 + payrollClaim_5\"}"

DEPLOYMENTS_DIR="$ROOT_DIR/deployments/$NETWORK"
mkdir -p "$DEPLOYMENTS_DIR"
echo "$PAYROLL_DEPLOY_JSON" >> "$DEPLOYMENTS_DIR/deployments.json"

echo ""
echo "┌─────────────────────────────────────────────────────────────┐"
echo "│                 PAYROLL DEPLOYMENT SUCCESS                   │"
echo "└─────────────────────────────────────────────────────────────┘"
echo "  Network:        $NETWORK"
echo "  Deployer:       $DEPLOYER_ADDR"
echo "  Fund Verifier:  $FUND_VERIFIER_ID"
echo "  Claim Verifier: $CLAIM_VERIFIER_ID"
echo "  Token Messenger: $TOKEN_MESSENGER"
echo "  Blend Pool:     $BLEND_POOL"
echo "  Payroll:        $PAYROLL_ID"
