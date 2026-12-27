# PayMage

PayMage pays a team on Stellar without showing which employee received which payment. The employer funds one total in XLM or Circle USDC. Each employee opens a private payslip link and claims their pay as it unlocks, to an address they choose. They can claim without a Stellar wallet.

[Try the demo](https://paymage-stellar.vercel.app) · [Run it locally](#how-to-run) · [Check the transactions](#live-transactions) · [See what stays public](#what-can-someone-learn-from-the-ledger)

Testnet only. The contracts are unaudited and the proving keys come from a development setup.

## Who it is for

PayMage is for teams that pay employees or contractors from a Stellar account. Account history on Stellar is public. Pay ten people directly and anyone can read ten addresses next to ten amounts.

| Way to pay | What outsiders see | Suits a team that |
| --- | --- | --- |
| Direct payments | Each address and what it received | Is happy to publish every salary |
| Encrypted balances, as in [Obscura](https://github.com/berkay1532/confidential-payroll-stellar) | Employee addresses and the total, but not each salary | Must hide the amounts |
| PayMage | The total and each claim's amount and destination, but not which employee made it | Wants a payroll anyone can check, without naming who was paid |

A run holds up to 32 payments, so a larger team needs several runs.

## What is different

- **One circuit, two uses.** The circuit that proves a claim also makes [income proofs](#income-proof). An employee can show a landlord what a run allocated to them, and the same deployed verifier checks it.
- **No wallet to claim.** The proof fixes the destination. A relayer can pay the fee but cannot redirect the money.
- **A payroll with a public total.** Every run names its employer, total and expiry. Only employees whose pay codes the employer entered can claim, and unclaimed money can go back to the employer.

## Try it in two minutes

Use one browser for both roles. The test wallet gets test XLM from Friendbot. Varial (formerly Freighter) on testnet works too.

1. Open **Pay a team**, choose **Use a test wallet**, then **Add myself**. Enter `Alex` and a salary of `10` XLM. Click **Continue to schedule**.
2. Set **Unlock tranches** to `2`, **Interval** to `5` and **Unit** to **Minutes**. Check **Earn yield with Blend while locked** and click **Review payroll**.
3. Click **Prove and fund**, then **Sign transaction**. The wallet pays 10.0001 XLM plus network fees.
4. Click **Open my payslip**. One 5 XLM note is **Ready** and the other is **Locked** with a countdown.
5. Choose **Use a new address**, then **Claim** beside the ready note. No signature is needed. If the server has no relayer key, choose **Use a fresh test address** and sign instead.
6. Follow the **Run #** link to see the total, the 5 XLM claimed and the new destination.

With a real team, each employee sends the pay code from **Get paid** and the employer sends back a payslip link.

| Employer | Employee | Public run |
| --- | --- | --- |
| [![Two tranches and the Blend buffer](docs/screenshots/pay-1440.png)](docs/screenshots/pay-1440.png) | [![One ready note and one locked note](docs/screenshots/me-1440.png)](docs/screenshots/me-1440.png) | [![Public total, claim and destination](docs/screenshots/run-1440.png)](docs/screenshots/run-1440.png) |

## How to run

You need Git, Node.js 22.12 or later and npm. No Rust toolchain or `.env` file is needed, since the browser proof files are committed.

```sh
git clone https://github.com/MrSufferer/paymage.git
cd paymage/zk-payroll-dashboard
npm ci
npm run dev
```

Open [localhost on port 3300](http://localhost:3300) and follow [the two-minute run](#try-it-in-two-minutes).

`npm ci` reports vulnerabilities in development tools. `npm audit --omit=dev`, which covers what the app ships, reports none as of 28 December 2026.

Claiming without a wallet is optional locally. Get a testnet key at `https://channels.openzeppelin.com/testnet/gen`, add `RELAYER_API_KEY=your-testnet-key` to `zk-payroll-dashboard/.env.local` and restart. Only the server reads it. Keep it out of Git and never give it a `NEXT_PUBLIC_` name. Without it, you sign claims with a wallet.

Stop the dev server before running the checks. The browser tests run real proofs against the production build and intercept external requests.

```sh
npx playwright install chromium
npm run typecheck
npm run lint
npm test
npm run build
npm run test:proof
npm run test:e2e
```

The browser tests use port 3300 unless you set `E2E_PORT`. For the contract tests, use the [pinned Rust toolchain](rust-toolchain.toml) in the repository root.

```sh
cargo test --locked -p payroll
```

## Live transactions

| Testnet run | Funding | Claim |
| --- | --- | --- |
| XLM with Blend in the browser | [Fund XLM](https://stellar.expert/explorer/testnet/tx/55ffb824c9151e2233f7675c8cd0805f24c6816cb542967177f6e4af9803b4c0) | [Claim XLM](https://stellar.expert/explorer/testnet/tx/20c74d167bf34c41adbc8c9bf619de307fa3084dbe0e99bd542c7020cfdacc92) |
| Circle USDC in the browser | [Fund USDC](https://stellar.expert/explorer/testnet/tx/b9ca996177951eec9e1bc8b1a18f7f042ae405e78a3a4566410ea4c3b3d6fb07) | [Claim via CCTP](https://stellar.expert/explorer/testnet/tx/b75ed50ac09133e3d3fe8c1455cadd08d1322929e6d1dd7a0cda2ba3206c7318) |
| Blend | [Fund in ledger 6397329](https://stellar.expert/explorer/testnet/tx/0bafcdf67656d92c736f1291f573d9b92e0fd79aeb4100064a593f01b6a92a8e) | [Claim](https://stellar.expert/explorer/testnet/tx/cdaf22eaf39f5d1b1695cdc35353c99e09f4d4e80a6e6d453e145f870427512f) |
| XLM with Blend, signed in Freighter | [Fund XLM](https://stellar.expert/explorer/testnet/tx/101cb29451e212a8bf67b013f3bbf4bbb01a55c20ff40bd0a76e5c8f35500241) | [Claim XLM](https://stellar.expert/explorer/testnet/tx/d2379ea03ca26d9be673d9ef2d0cfdb66fee6c655f83403172823895526fa35c) |
| Circle USDC, signed in Freighter and MetaMask | [Fund USDC](https://stellar.expert/explorer/testnet/tx/7477cdc7bb46d2439c00a090acb53229128b5cd03cee7ffd1ff792eff1ecf95a) | [Claim via CCTP](https://stellar.expert/explorer/testnet/tx/696a1e77fc7784f96088a3e457ed90a70af9e21c5946c125df8311f4e958d68b) · [Receive on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5) |

A [second employer funded another run in ledger 6397329](https://stellar.expert/explorer/testnet/tx/f771c49cd8a6a2af21a887855d6657a2bb7df557e44c4c891d21008293aa0a16).

Two claims went through the relayer, with no employee signature. A relayer channel account is the source of each: [1 XLM claim](https://stellar.expert/explorer/testnet/tx/8306fe0724b9d4147c5ed4f5c6b53f7d88ac736afc3747e9f809ec1e5c06657b) and [1 USDC claim via CCTP](https://stellar.expert/explorer/testnet/tx/b161d08073db1fd10b9a07e887993427f1f3389caa5304d8035e19f6b227efb8), sent to the test address `0x…dEaD`.

In the MetaMask row, 1 USDC reached the Base address chosen on the payslip. The Freighter and MetaMask transactions date from 24 December and used an earlier build of the app with the same contracts.

## What can someone learn from the ledger?

| Public on Stellar | Kept off the ledger |
| --- | --- |
| Employer address, token, payroll total, amount funded, expiry and Blend setting | Employee names, headcount and the employer’s salary list |
| Each claim amount, unlock time and destination, plus the signing wallet if the employee signs | Which employee claimed, which note they spent and which claims make up one salary |
| Run ID, commitment tree root, proofs, spent markers and claimed total | Employee secret, backup, pay code and private payslip link |

The employer knows every salary. A distinctive amount, a known address or a reused signing wallet can identify someone. A single claim can equal a whole salary. A [claim without a wallet](#claim-without-a-wallet) shows the relayer’s accounts instead of an employee wallet.

## How it works

```mermaid
sequenceDiagram
    participant E as Employee browser
    participant P as Employer browser
    participant R as PayMage server and OpenZeppelin relayer
    participant S as Soroban payroll
    E->>P: Pay code
    P->>S: Query run ID with employer and notes root
    S-->>P: Run ID
    P->>P: Save payslip links before signing
    P->>S: Fund with total, root and proof
    P-->>E: Private payslip link
    alt Claim without a wallet
        E->>R: Proof, nullifier, amount, unlock time and payout
        R->>S: Claim, relayer pays the fee
    else Claim with a wallet
        E->>S: Signed claim with the same values
    end
    S->>S: Verify proof and mark note spent
    alt Stellar payout
        S->>Stellar: Transfer to the chosen address
    else Base Sepolia payout
        S->>Circle: Burn USDC for the chosen recipient
    end
```

**Notes.** A note is one claimable payment. It commits to the employee's public key, a random salt, an amount and an unlock time. The employer's browser shuffles the notes into a 32-leaf Poseidon2 Merkle tree and fills empty leaves with zero amounts.

**Funding.** The fund proof ties the tree root to the sum of the notes. The run ID comes from the contract, employer and root, so the browser knows it before signing. It saves the payslip links first and can look up the run if the result is uncertain.

**Claiming.** The payslip link carries the note data in its URL fragment, which browsers do not send to the server. The employee proves they know the secret for a note in the funded tree. The contract checks the unlock time and expiry, and records a nullifier so each note pays once. A hash of the contract, run ID and payout binds the proof to the destination.

A Web Worker makes each Groth16 proof in the browser and Soroban verifies it. On one Mac in Chrome, a fund proof took about 11 seconds and a claim proof about 1.2–1.4 seconds.

## Claim without a wallet

A new employee may have no Stellar wallet and no XLM for fees. When the server has a relayer key, the payslip offers this route by default. The browser makes the proof and sends the claim to the PayMage server. The server simulates it and passes it to [OpenZeppelin Channels](https://docs.openzeppelin.com/relayer/guides/stellar-channels-guide), which pays the fee.

**Why the server cannot take the money.** `claim()` needs no signature, and a changed destination fails verification. The server or relayer can drop a claim but cannot redirect it. The secret and the note's salt stay in the browser. See [the route](zk-payroll-dashboard/app/api/relay/route.ts).

- The PayMage server and OpenZeppelin see the claim request. Our code does not log its contents.
- All users of one deployment share OpenZeppelin's daily fee cap. If the relayer is unavailable, the app switches to signing with a wallet.
- The server allows 40 relay requests a minute per client address, counted per server instance.
- The employee still needs an address. The app can make one for XLM. USDC on Stellar needs an account with a trustline.

## Income proof

A landlord or bank may ask what you earn. Open your payslip, expand **Income proof**, pick the notes, say who the link is for and when it expires, then send the link. It opens `/verify`, which shows the amounts and the employer's address. The reader needs no wallet.

**No new circuit or contract.** One public input of the claim circuit is `payoutHash`. For a claim, the contract derives it from the payout. For an income proof, the browser derives it from the contract, run, reader's name, expiry and a random nonce. The `/verify` page recomputes that hash, reads the tree root from Stellar and asks the deployed verifier to check each proof in a read-only simulation. The payroll contract computes a different hash for claims, so an income proof cannot move funds.

- It proves an allocation. It does not prove identity, employment or that money arrived.
- Anyone can fund a run, including you. The reader has to confirm the employer's address some other way.
- The link leads to each note's claim transaction and destination, including later claims. It can be forwarded and cannot be revoked.
- Only the `/verify` page enforces the expiry date, and a copy on another domain could show anything. The reader should check the address bar.

## Payment options

- **Tranches.** Split each salary into payments that unlock at an interval of minutes or days.
- **Circle USDC.** Claim on Stellar, or choose **Base Sepolia via CCTP**. The contract burns the USDC on Stellar. After Circle confirms, a Base Sepolia wallet with test ETH submits **Receive on Base Sepolia**.
- **Blend.** Locked XLM can earn yield. The employer adds 0.0001 XLM to cover pool rounding. Pool losses can reduce what the run can pay.
- **Reclaim.** After expiry, anyone can submit **Reclaim for employer**. The employer receives what is left, including yield.

## Limits

- Testnet only. The contracts are unaudited. The proving keys come from a development setup without a multi-party ceremony.
- Anyone who holds both the employee backup and the payslip can claim. Keep them separate. The browser stores test wallet keys and payslips locally.
- Testnet RPC retains events for about seven days. Older claims disappear from the app’s list. The contract still supplies the totals.

## Built during Full Orbit

PayMage existed before Full Orbit. The last commit from before the event is [`24d460f`](https://github.com/MrSufferer/paymage/commit/24d460f8befaa5a3d0ec863599fda738f6cf591f), dated 1 September 2026. At that point an admin submitted payroll in batches, and the dashboard had a login, a server proving route and a mock prover. The first commit after it is dated 23 December 2026. [Compare the two](https://github.com/MrSufferer/paymage/compare/24d460f8befaa5a3d0ec863599fda738f6cf591f...main).

| Built since `24d460f` | Where to check |
| --- | --- |
| New payroll contract: any employer can fund a run, notes unlock at set times, unclaimed funds can be reclaimed | [`130bced`](https://github.com/MrSufferer/paymage/commit/130bced) |
| New `PayrollFund` and `PayrollClaim` circuits and testnet deployment | [`1747888`](https://github.com/MrSufferer/paymage/commit/1747888), [`7036eed`](https://github.com/MrSufferer/paymage/commit/7036eed) |
| Base Sepolia payouts through Circle CCTP, and optional Blend yield | [`0bad138`](https://github.com/MrSufferer/paymage/commit/0bad138) |
| Pay codes, tranches and private payslip links | [`2c767c9`](https://github.com/MrSufferer/paymage/commit/2c767c9) |
| Proving moved into the browser; server prover, mock prover and login removed | [`5399d59`](https://github.com/MrSufferer/paymage/commit/5399d59), [`5ea7559`](https://github.com/MrSufferer/paymage/commit/5ea7559) |
| New app pages, browser test wallet and XLM to USDC swap | [`064b19c`](https://github.com/MrSufferer/paymage/commit/064b19c), [`d2b3379`](https://github.com/MrSufferer/paymage/commit/d2b3379) |
| Team CSV paste, schedule review, claim receipts, walkthrough and guide | [`425350e`](https://github.com/MrSufferer/paymage/commit/425350e), [`a52acde`](https://github.com/MrSufferer/paymage/commit/a52acde), [`57fe2a2`](https://github.com/MrSufferer/paymage/commit/57fe2a2) |
| Next.js 16, React 19 and Stellar SDK 17 | [`9405cf4`](https://github.com/MrSufferer/paymage/commit/9405cf4) |
| Browser tests with real proofs, and Rust tests against the real verifiers | [`429964a`](https://github.com/MrSufferer/paymage/commit/429964a), [`4a0b755`](https://github.com/MrSufferer/paymage/commit/4a0b755) |
| [Income proof](#income-proof) links and the `/verify` page | [`bfa74d7`](https://github.com/MrSufferer/paymage/commit/bfa74d7) |
| [Claim without a wallet](#claim-without-a-wallet), including to a new address, and **Claim all ready** | [`bbc1e0f`](https://github.com/MrSufferer/paymage/commit/bbc1e0f), [`d94860f`](https://github.com/MrSufferer/paymage/commit/d94860f), [`691b297`](https://github.com/MrSufferer/paymage/commit/691b297) |
| A 180-day featured run whose claim list outlives RPC events | [`02e9325`](https://github.com/MrSufferer/paymage/commit/02e9325) |
| Steadier browser tests | [PR #7](https://github.com/MrSufferer/paymage/pull/7) |
| Four fixes to backup restore, claiming and saved burn hashes; payroll logic moved from the pages into `lib/` | [PR #8](https://github.com/MrSufferer/paymage/pull/8) |

## Testnet contracts

| Contract | Stellar Expert |
| --- | --- |
| Payroll | [`CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ`](https://stellar.expert/explorer/testnet/contract/CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ) |
| Fund verifier | [`CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL`](https://stellar.expert/explorer/testnet/contract/CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL) |
| Claim verifier | [`CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD`](https://stellar.expert/explorer/testnet/contract/CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD) |
| Circle TokenMessengerMinter | [`CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`](https://stellar.expert/explorer/testnet/contract/CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP) |
| Blend pool | [`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) |

## Other Stellar payroll projects

Two projects from the Stellar Hacks: Real-World ZK hackathon also use zero-knowledge proofs for payroll, as their own pages described them on 25 December 2026.

- [ZK-SDP](https://zk-sdp.pages.dev/): the employer uploads wallet addresses and salaries, deposits USDC and shares claim links. Its page says there is no on-chain amount visibility.
- [Obscura](https://github.com/berkay1532/confidential-payroll-stellar): salaries are encrypted balances and employee addresses stay visible. Auditors decrypt with viewing keys.

## Repository layout

PayMage is built on top of other people's code. The split below comes from comparing file hashes in our first commit, [`410fd76`](https://github.com/MrSufferer/paymage/commit/410fd76), with the public source repositories.

**PayMage's own code**

| Path | Contents |
| --- | --- |
| [zk-payroll-dashboard](zk-payroll-dashboard/) | Next.js app, tests and [browser proof files](zk-payroll-dashboard/public/zk/). It began as a copy of a template, noted below |
| [contracts/payroll](contracts/payroll/) | Soroban payroll contract |
| [circuits/src](circuits/src/), `payroll*.circom` and `test/prove_payroll.rs` only | Payroll circuits and their tests |
| [payroll-prover](app/crates/payroll-prover/), [poseidon-wasm](app/crates/poseidon-wasm/) | Rust prover and hashes compiled to WebAssembly |
| [e2e-tests/payroll](e2e-tests/payroll/), [e2e-tests/verifiers](e2e-tests/verifiers/), [testnet_payroll_e2e.rs](e2e-tests/src/bin/testnet_payroll_e2e.rs) | Rust tests against the real verifiers and a testnet runner |
| [deploy-payroll.sh](deployments/scripts/deploy-payroll.sh), [docs](docs/) except `docs/src` and `docs/book.toml` | Deployment script, submission, recording script and screenshots |
| [marketing-video](marketing-video/) | Video sources from before the event. The app does not use them |

**From Nethermind's [stellar-private-transactions](https://github.com/NethermindEth/stellar-private-transactions)**

In our first commit, 274 of the 307 files outside the dashboard are byte-identical to that repository at `6d9e975` (24 June 2026). Apart from the payroll parts above, their code covers [app](app/) (their privacy pool app), [circuits](circuits/), [contracts](contracts/), [circuit-keys](circuit-keys/), [poseidon2](poseidon2/), [tools](tools/), [vendor](vendor/), [scripts](scripts/), `docs/src`, [deployments](deployments/), the pool tests in [e2e-tests](e2e-tests/), the CI workflows and the root build and license files. Some of these files have changed since.

The payroll flow relies on their Groth16 [verifier contract](contracts/circom-groth16-verifier/), [contract types](contracts/types/), [core prover crates](app/crates/core/), Merkle and Poseidon2 circuit templates and [poseidon2](poseidon2/).

**Dashboard template**

`zk-payroll-dashboard` started as a copy of [zkpayroll/zk-payroll-dashboard](https://github.com/zkpayroll/zk-payroll-dashboard) (MIT). Its pages and libraries have since been replaced. What still follows the template is mostly packaging: the license, Dockerfile, Compose file, ignore files and TypeScript config.

## Deploy

Run `npm run build`, then `npm run start` in the dashboard directory. Set `RELAYER_API_KEY` in the server environment to offer claims without a wallet. The [configuration](zk-payroll-dashboard/lib/config.ts) holds the contract and the home page’s run ID.

To deploy a separate **testnet** contract with the verifiers above, use Stellar CLI 27.0.0 or later and a funded testnet identity in place of `payroll-admin`. Run this from the repository root.

```sh
deployments/scripts/deploy-payroll.sh testnet --deployer payroll-admin \
  --fund-verifier CAAG6NG4JS22CQRB7PHNJVS3LLWZ64CUEZB5UGLS7G5NE3K547Z3AMTL \
  --claim-verifier CDVOIOSB2X2WOPOFRD4CXFX5AFOZ5HNCDR5JVGXYPP6KP3BHF76K5YDD
```

## Credits and licenses

PayMage uses Nethermind’s Stellar privacy-pools reference implementation and Horizen Labs’ Poseidon2 implementation. The dashboard folder started from the ZK Payroll template. [Nethermind](https://github.com/NethermindEth/stellar-private-transactions) · [Horizen Labs](https://github.com/HorizenLabs/poseidon2) · [ZK Payroll dashboard](https://github.com/zkpayroll/zk-payroll-dashboard)

[Repository license](LICENSE) · [Dashboard license](zk-payroll-dashboard/LICENSE) · [Circuit licensing and circomlib](circuits/LICENSE) · [Poseidon2 Apache license](poseidon2/LICENSE-APACHE) · [Poseidon2 MIT license](poseidon2/LICENSE-MIT)
