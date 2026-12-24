# PayMage

PayMage lets teams pay employees and contractors in XLM or Circle USDC on Stellar Testnet. The employer funds one total. Each employee gets a private payslip and chooses where to claim each payment.

[Try the demo](https://paymage-stellar.vercel.app) · [Live transactions](#live-transactions) · [Submission](docs/dorahack-submission.md) · [Recording script](docs/demo-video-script.md) · Video `VIDEO_URL`

## What can someone learn from the ledger?

| Public on Stellar | Kept off the ledger |
| --- | --- |
| Employer address, token, payroll total, amount funded, expiry and Blend setting | Employee names, headcount and the employer’s salary list |
| Each claim amount, unlock time, destination and signing wallet | Which employee claimed, which note they spent and which claims make up one salary |
| Run ID, commitment tree root, proofs, spent markers and claimed total | Employee secret, backup, pay code and private payslip link |

The employer knows every salary. A distinctive amount, a known address or a reused signing wallet can identify someone. A single claim can equal a whole salary.

## Try it in two minutes

Use one browser for both roles. The test wallet gets test XLM from Friendbot. You can also connect Freighter on testnet.

1. Open **Pay a team** and choose **Use a test wallet**. Click **Add myself** to fill the pay code for this browser.
2. Enter `Alex` under **Name** and `10` under **Salary**. Keep **Token** set to XLM. Click **Continue to schedule**. Set **Unlock tranches** to `2`, **Interval** to `5` and **Unit** to **Minutes**.
3. Check **Earn yield with Blend while locked**. Click **Review payroll** and check the 10 XLM payroll and the 0.0001 XLM buffer. Click **Prove and fund**, then **Sign transaction**. The wallet pays 10.0001 XLM plus network fees.
4. Click **Open my payslip**. Look for a 5 XLM note marked **Ready** and another marked **Locked** with a countdown.
5. Choose **Use a fresh test address**. Click **Claim** beside the ready note, then **Sign transaction**. Wait for **Claimed**.
6. Follow the **Run #** link. Check the 10 XLM total, 5 XLM claimed and the fresh destination. **Claim transaction** opens Stellar Expert.

For a team, each employee opens **Get paid**, selects **Back up**, then uses **Copy pay code** to send the code to the employer. The employer enters each person’s details, or adds several rows with **Paste team**, and uses **Copy link** to send each payslip privately.

| Employer | Employee | Public run |
| --- | --- | --- |
| [![Two tranches and the Blend buffer](docs/screenshots/pay-1440.png)](docs/screenshots/pay-1440.png) | [![One ready note and one locked note](docs/screenshots/me-1440.png)](docs/screenshots/me-1440.png) | [![Public total, claim and destination](docs/screenshots/run-1440.png)](docs/screenshots/run-1440.png) |

## How it works

```mermaid
sequenceDiagram
    participant E as Employee browser
    participant P as Employer browser
    participant S as Soroban payroll
    E->>P: Pay code
    P->>S: Query run ID with employer and notes root
    S-->>P: Run ID
    P->>P: Save payslip links before signing
    P->>S: Fund with total, root and proof
    P-->>E: Private payslip link
    E->>S: Claim with proof, nullifier and payout
    S->>S: Verify proof and mark note spent
    alt Stellar payout
        S->>Stellar: Transfer to the chosen address
    else Base Sepolia payout
        S->>Circle: Burn USDC for the chosen recipient
    end
```

**Notes.** Each note represents one claim. The employer’s browser commits to the employee’s public key, a random salt, an amount and an unlock time. It shuffles the notes and pads a 32-leaf Poseidon2 Merkle tree with zero amounts. A run can hold up to 32 notes. A tranche can use several notes when the app splits it into standard amounts.

**Funding.** The fund proof ties the tree root to the sum of the notes. The contract derives a 64-bit run ID from the first eight bytes of SHA-256 over the XDR encoding of the contract address, employer and root. The browser can save final payslip links before signing and look up the run after an uncertain result.

**Claiming.** The payslip carries note data and tree leaves in the URL fragment. The employee proves knowledge of the secret for a note in the funded tree. A nullifier is a public marker derived from that secret and the note commitment. The contract rejects a second use in the same run. It also checks the unlock time and expiry. A hash of the contract, run ID and payout binds the proof to the chosen destination.

A Web Worker generates and checks each Groth16 proof locally. Soroban verifies it on chain. On one Mac in Chrome, funding took about 11 seconds to prove and a claim took about 1.2–1.4 seconds.

## Payment options

- **Tranches.** The browser sets the first unlock when it starts preparing the funding proof. Claims open once Stellar confirms the funding. Set the interval in minutes or days. All tranches must unlock before expiry.
- **Circle USDC.** Open the test wallet menu and choose **Swap XLM for USDC**. For a USDC claim, choose Stellar or **Base Sepolia via CCTP**. The contract burns USDC on Stellar. After Circle confirms, a Base Sepolia wallet with test ETH can submit **Receive on Base Sepolia**. The app asks the wallet to add that network if it is missing.
- **Blend.** The dashboard offers yield for XLM. The employer supplies an extra 0.0001 XLM to cover pool rounding. Pool losses can reduce what the run can pay.
- **Reclaim.** After expiry, anyone can submit **Reclaim for employer** when funds remain. The employer receives the balance, including any remaining buffer and yield.

## Testnet contracts

| Contract | Stellar Expert |
| --- | --- |
| Payroll | [`CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ`](https://stellar.expert/explorer/testnet/contract/CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ) |
| Fund verifier | [`CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL`](https://stellar.expert/explorer/testnet/contract/CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL) |
| Claim verifier | [`CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD`](https://stellar.expert/explorer/testnet/contract/CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD) |
| Circle TokenMessengerMinter | [`CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`](https://stellar.expert/explorer/testnet/contract/CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP) |
| Blend pool | [`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) |

## Live transactions

| Testnet run | Funding | Claim |
| --- | --- | --- |
| XLM with Blend in the browser | [Fund XLM](https://stellar.expert/explorer/testnet/tx/55ffb824c9151e2233f7675c8cd0805f24c6816cb542967177f6e4af9803b4c0) | [Claim XLM](https://stellar.expert/explorer/testnet/tx/20c74d167bf34c41adbc8c9bf619de307fa3084dbe0e99bd542c7020cfdacc92) |
| Circle USDC in the browser | [Fund USDC](https://stellar.expert/explorer/testnet/tx/b9ca996177951eec9e1bc8b1a18f7f042ae405e78a3a4566410ea4c3b3d6fb07) | [Claim via CCTP](https://stellar.expert/explorer/testnet/tx/b75ed50ac09133e3d3fe8c1455cadd08d1322929e6d1dd7a0cda2ba3206c7318) |
| Blend | [Fund in ledger 6397329](https://stellar.expert/explorer/testnet/tx/0bafcdf67656d92c736f1291f573d9b92e0fd79aeb4100064a593f01b6a92a8e) | [Claim](https://stellar.expert/explorer/testnet/tx/cdaf22eaf39f5d1b1695cdc35353c99e09f4d4e80a6e6d453e145f870427512f) |
| XLM with Blend, signed in Freighter | [Fund XLM](https://stellar.expert/explorer/testnet/tx/101cb29451e212a8bf67b013f3bbf4bbb01a55c20ff40bd0a76e5c8f35500241) | [Claim XLM](https://stellar.expert/explorer/testnet/tx/d2379ea03ca26d9be673d9ef2d0cfdb66fee6c655f83403172823895526fa35c) |
| Circle USDC, signed in Freighter and MetaMask | [Fund USDC](https://stellar.expert/explorer/testnet/tx/7477cdc7bb46d2439c00a090acb53229128b5cd03cee7ffd1ff792eff1ecf95a) | [Claim via CCTP](https://stellar.expert/explorer/testnet/tx/696a1e77fc7784f96088a3e457ed90a70af9e21c5946c125df8311f4e958d68b) · [Receive on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5) |

A [second employer funded another run in ledger 6397329](https://stellar.expert/explorer/testnet/tx/f771c49cd8a6a2af21a887855d6657a2bb7df557e44c4c891d21008293aa0a16).

In the Freighter USDC run, Circle attested the burn. MetaMask then submitted the [receipt on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5), and 1 USDC reached the address chosen on the payslip.

## Repository layout

| Path | Contents |
| --- | --- |
| [zk-payroll-dashboard](zk-payroll-dashboard/) | Next.js app, wallet code, tests and [browser proof files](zk-payroll-dashboard/public/zk/) |
| [circuits/src](circuits/src/) | Circom note, funding and claim constraints |
| [app/crates/payroll-prover](app/crates/payroll-prover/) | Rust prover compiled to WebAssembly |
| [contracts/payroll](contracts/payroll/) | Soroban funding, claim and reclaim logic |
| [contracts/circom-groth16-verifier](contracts/circom-groth16-verifier/) | Groth16 verification over BN254 |
| [e2e-tests/payroll](e2e-tests/payroll/) | Rust integration tests |

## Run and test

Use Node.js 22.12 or later and npm. Start in the repository root.

```sh
cd zk-payroll-dashboard
npm ci
npm run dev
```

Open [localhost on port 3300](http://localhost:3300). Stop the dev server before running the following checks in the dashboard directory. The browser checks use installed Chrome. Playwright starts the production build on port 3300, intercepts external requests and runs real proofs.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:proof
npm run test:e2e
```

For the payroll contract unit tests, use the [pinned Rust toolchain](rust-toolchain.toml) in the repository root. Offline mode requires cached dependencies.

```sh
cargo test --locked --offline -p payroll
```

## Deploy

For a production dashboard, run `npm run build` and then `npm run start` in the dashboard directory. The [configuration](zk-payroll-dashboard/lib/config.ts) sets the contract and the home page’s run ID.

To deploy a separate **testnet** contract, use Stellar CLI 27.0.0 or later and a funded testnet identity. Replace `payroll-admin` with that identity’s name. Run the [deployment script](deployments/scripts/deploy-payroll.sh) from the repository root to reuse the verifier pair above.

```sh
deployments/scripts/deploy-payroll.sh testnet --deployer payroll-admin \
  --fund-verifier CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL \
  --claim-verifier CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD
```

## Limits

- Testnet only. The contracts are unaudited. The proving keys come from a development setup without a multi-party ceremony.
- Anyone who holds both the employee backup and the payslip can claim. Keep them separate. The browser stores test wallet keys and payslips locally.
- Testnet RPC retains events for about seven days. Older claims disappear from the app’s list. The contract still supplies the totals.

## Credits and licenses

PayMage uses Nethermind’s Stellar privacy-pools reference implementation and Horizen Labs’ Poseidon2 implementation. [Nethermind](https://github.com/NethermindEth/stellar-private-transactions) · [Horizen Labs](https://github.com/HorizenLabs/poseidon2)

[Repository license](LICENSE) · [Dashboard license](zk-payroll-dashboard/LICENSE) · [Circuit licensing and circomlib](circuits/LICENSE) · [Poseidon2 Apache license](poseidon2/LICENSE-APACHE) · [Poseidon2 MIT license](poseidon2/LICENSE-MIT)
