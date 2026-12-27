# PayMage

ZK payroll on Stellar Testnet. See [README.md](README.md) for the product and its limits.

## Layout

- `zk-payroll-dashboard/`: the Next.js app. `lib/` holds chain, payroll and proof logic, `app/` the pages and the `/api/relay` route, `public/zk/` the proof files.
- `contracts/payroll/`: the Soroban payroll contract.
- `circuits/src/payroll*.circom`: the payroll circuits.
- `app/crates/payroll-prover/`, `app/crates/poseidon-wasm/`: Rust compiled to WebAssembly.
- `e2e-tests/payroll/`, `e2e-tests/verifiers/`: Rust tests against the real verifiers.
- Most other directories come from Nethermind's stellar-private-transactions. The root `app/` is their privacy pool app, not the PayMage UI. See "Repository layout" in the README.

## Run and test

In `zk-payroll-dashboard/` with Node.js 22.12 or later:

```sh
npm ci
npm run dev          # http://localhost:3300
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e     # needs `npx playwright install chromium` once and a fresh build; E2E_PORT=3402 to move off port 3300
```

`RELAYER_API_KEY` in `zk-payroll-dashboard/.env.local` is optional. It turns on claiming without a wallet. Playwright blanks it so tests cannot reach the real relayer.

At the repository root, with the toolchain in `rust-toolchain.toml`:

```sh
cargo test --locked -p payroll
```

## Constraints

- Testnet only. The contracts are unaudited and the proving keys come from a development setup.
- The files in `zk-payroll-dashboard/public/zk/` are pinned to the deployed verifiers. Do not regenerate or edit the circuits' proving keys, verification keys, `.r1cs` or `.wasm` without redeploying the verifiers. `npm test` checks that each proving key matches its verification key.
- The deployed contract addresses are in `zk-payroll-dashboard/lib/config.ts` and `deployments/testnet/deployments.json`.
- Employee secrets, note salts and payslip links are private. Never send them to a server, log them or commit them.
- `RELAYER_API_KEY` is a server secret. Never commit it, log it or expose it to the browser. The relay route must not log claim data.
- Browser tests intercept all external requests; keep them that way.
