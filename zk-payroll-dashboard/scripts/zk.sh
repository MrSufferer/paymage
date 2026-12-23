#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$(brew --prefix rustup)/bin:$HOME/.cargo/bin:$PATH"
source_repo=${1:-../../paymage}
SKIP_CIRCOM_COMPILE=1 cargo build --locked --release --target wasm32-unknown-unknown -p payroll-prover -p poseidon-wasm
mkdir -p public/zk
for module in payroll_prover poseidon_wasm; do
  wasm-bindgen --target web --out-dir public/zk "../target/wasm32-unknown-unknown/release/$module.wasm"
done
for circuit in payrollFund_5 payrollClaim_5; do
  cp "$source_repo/target/circuits-artifacts/release/$circuit".{wasm,r1cs} public/zk/
  cp "$source_repo/testdata/$circuit"_{proving_key.bin,vk.json} public/zk/
done
