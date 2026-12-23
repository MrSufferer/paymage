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
#   - Circuit keys (add REGEN_KEYS=1 after a circuit source change):
#     ONLY_COMPILE_CIRCUITS=payrollFund_5,payrollClaim_5 \
#       ONLY_KEY_CIRCUITS=payrollFund_5,payrollClaim_5 cargo build -p circuits
#
# Usage:
#   deployments/scripts/deploy-payroll.sh <network> --deployer <name>
#
# Networks: testnet, futurenet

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

while [[ $# -gt 0 ]]; do
  case "$1" in
    --deployer) DEPLOYER="$2"; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done

[[ -n "$NETWORK" ]] || die "usage: deploy-payroll.sh <network> --deployer <name>"
[[ -n "$DEPLOYER" ]] || die "--deployer required"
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
FUND_VK_JSON="$ROOT_DIR/testdata/payrollFund_5_vk.json"
CLAIM_VK_JSON="$ROOT_DIR/testdata/payrollClaim_5_vk.json"
[[ -f "$FUND_VK_JSON" ]] || die "missing VK JSON: $FUND_VK_JSON (build the circuit keys first, see the header)"
[[ -f "$CLAIM_VK_JSON" ]] || die "missing VK JSON: $CLAIM_VK_JSON (build the circuit keys first, see the header)"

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

step "deploying fund verifier..."
FUND_VERIFIER_ID="$(deploy_verifier "$FUND_VK_JSON")"
step "fund verifier: $FUND_VERIFIER_ID"

step "deploying claim verifier..."
CLAIM_VERIFIER_ID="$(deploy_verifier "$CLAIM_VK_JSON")"
step "claim verifier: $CLAIM_VERIFIER_ID"

step "deploying payroll with __constructor args..."
PAYROLL_OUTPUT="$(stellar contract deploy \
  --wasm "$PAYROLL_WASM" \
  --source-account "$DEPLOYER" \
  --network "$NETWORK" \
  -- \
  --fund_verifier "$FUND_VERIFIER_ID" \
  --claim_verifier "$CLAIM_VERIFIER_ID" 2>&1)"
PAYROLL_ID="$(grep -Eo 'C[A-Z0-9]{55}' <<<"$PAYROLL_OUTPUT" | head -1)"
[[ -n "$PAYROLL_ID" ]] || die "failed to parse payroll contract id"
step "payroll: $PAYROLL_ID"

PAYROLL_DEPLOY_JSON="{\"network\":\"$NETWORK\",\"deployer\":\"$DEPLOYER_ADDR\",\"fund_verifier\":\"$FUND_VERIFIER_ID\",\"claim_verifier\":\"$CLAIM_VERIFIER_ID\",\"payroll\":\"$PAYROLL_ID\",\"vk\":\"payrollFund_5 + payrollClaim_5\"}"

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
echo "  Payroll:        $PAYROLL_ID"
