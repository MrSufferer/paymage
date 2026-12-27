# PayMage

PayMage lets teams pay employees and contractors in XLM or Circle USDC on Stellar Testnet. The employer funds one total. Each employee gets a private payslip and chooses where to claim each payment, with or without a Stellar wallet.

[Try the demo](https://paymage-stellar.vercel.app) · [Live transactions](#live-transactions) · [Submission](docs/dorahack-submission.md) · [Recording script](docs/demo-video-script.md)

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

## What can someone learn from the ledger?

| Public on Stellar | Kept off the ledger |
| --- | --- |
| Employer address, token, payroll total, amount funded, expiry and Blend setting | Employee names, headcount and the employer’s salary list |
| Each claim amount, unlock time and destination, plus the signing wallet if the employee signs | Which employee claimed, which note they spent and which claims make up one salary |
| Run ID, commitment tree root, proofs, spent markers and claimed total | Employee secret, backup, pay code and private payslip link |

The employer knows every salary. A distinctive amount, a known address or a reused signing wallet can identify someone. A single claim can equal a whole salary. A [claim without a wallet](#claim-without-a-wallet) shows the relayer’s accounts instead of an employee wallet.

## Try it in two minutes

Use one browser for both roles. The test wallet gets test XLM from Friendbot. You can also connect Varial (formerly Freighter) on testnet.

1. Open **Pay a team** and choose **Use a test wallet**. Click **Add myself** to fill the pay code for this browser.
2. Enter `Alex` under **Name** and `10` under **Salary**. Keep **Token** set to XLM. Click **Continue to schedule**. Set **Unlock tranches** to `2`, **Interval** to `5` and **Unit** to **Minutes**.
3. Check **Earn yield with Blend while locked**. Click **Review payroll** and check the 10 XLM payroll and the 0.0001 XLM buffer. Click **Prove and fund**, then **Sign transaction**. The wallet pays 10.0001 XLM plus network fees.
4. Click **Open my payslip**. Look for a 5 XLM note marked **Ready** and another marked **Locked** with a countdown.
5. Choose **Use a new address**, then click **Claim** beside the ready note. Wait for **Claimed**. No signature is needed. If the server has no relayer key, choose **Use a fresh test address**, click **Claim**, then **Sign transaction**.
6. Follow the **Run #** link. Check the 10 XLM total, 5 XLM claimed and the new destination. **Claim transaction** opens Stellar Expert.

For a team, each employee opens **Get paid**, selects **Back up**, then uses **Copy pay code** to send the code to the employer. The employer enters each person’s details, or adds several rows with **Paste team**, and uses **Copy link** to send each payslip privately.

| Employer | Employee | Public run |
| --- | --- | --- |
| [![Two tranches and the Blend buffer](docs/screenshots/pay-1440.png)](docs/screenshots/pay-1440.png) | [![One ready note and one locked note](docs/screenshots/me-1440.png)](docs/screenshots/me-1440.png) | [![Public total, claim and destination](docs/screenshots/run-1440.png)](docs/screenshots/run-1440.png) |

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

**Notes.** Each note represents one claim. The employer’s browser commits to the employee’s public key, a random salt, an amount and an unlock time. It shuffles the notes and pads a 32-leaf Poseidon2 Merkle tree with zero amounts. A run can hold up to 32 notes. A tranche can use several notes when the app splits it into standard amounts.

**Funding.** The fund proof ties the tree root to the sum of the notes. The contract derives a 64-bit run ID from the first eight bytes of SHA-256 over the XDR encoding of the contract address, employer and root. The browser can save final payslip links before signing and look up the run after an uncertain result.

**Claiming.** The payslip carries note data and tree leaves in the URL fragment. The employee proves knowledge of the secret for a note in the funded tree. A nullifier is a public marker derived from that secret and the note commitment. The contract rejects a second use in the same run. It also checks the unlock time and expiry. A hash of the contract, run ID and payout binds the proof to the chosen destination.

A Web Worker generates and checks each Groth16 proof locally. Soroban verifies it on chain. On one Mac in Chrome, funding took about 11 seconds to prove and a claim took about 1.2–1.4 seconds.

## Claim without a wallet

A new employee may have no Stellar wallet and no XLM for fees. When the server has a relayer key, the payslip offers this route by default.

1. Open your private payslip and enter where the money should go.
2. Click **Claim** beside a ready note. The browser makes the proof and sends it, with the run, nullifier, amount, unlock time and destination, to the PayMage server. Your secret and the note's salt stay in the browser.
3. The server simulates the claim, then hands it to [OpenZeppelin Channels](https://docs.openzeppelin.com/relayer/guides/stellar-channels-guide), which pays the fee and submits it.

**Claim all ready** appears when two or more notes are ready. It claims them one by one, largest first, with a separate proof and transaction for each, and stops at the first error. When you sign with a wallet, you approve each one.

**Why the server cannot take the money.** `claim()` needs no signature. The proof is bound to the contract, run and payout, so a changed destination fails verification. The server or relayer can drop a claim but cannot redirect it. The server accepts only the claim arguments and picks the contract and function itself. See [the route](zk-payroll-dashboard/app/api/relay/route.ts).

**Limits**

- The PayMage server and OpenZeppelin see the claim request. Our code does not log its contents.
- The amount and destination stay public on Stellar. Claiming several notes together to one address lets observers link them.
- OpenZeppelin caps fees per API key and resets the cap [24 hours after the key's first transaction](https://docs.openzeppelin.com/relayer/guides/stellar-channels-guide), so all users of one deployment share it. When the relayer is unavailable, the app switches to signing with a wallet.
- The server allows 40 relay requests a minute per client address. Each server instance counts on its own.
- You still need somewhere to receive the money. Circle USDC on Stellar needs an account with a trustline.

## Income proof

A landlord or bank may ask what you earn. Income proof makes a link that shows what one payroll run allocated to you.

1. Open your private payslip and expand **Income proof**.
2. Read the disclosure warning. Tick the notes to include, fill in **Prepared for** and **Link expires**, then click **Create proof link**.
3. Send the link. It opens `/verify`, which shows the total, token, employer address and each note as claimed, locked, claimable or unclaimed after expiry. The reader needs no wallet.

**No new circuit or contract.** The claim circuit already proves that someone knows the secret of a note in a funded run. One of its public inputs is `payoutHash`. For a claim, the contract derives it from the payout destination. For an income proof, the browser sets it to a SHA-256 hash of a domain string, the contract, run, recipient name, expiry and a random nonce. The `/verify` page reads the run's tree root from Stellar, recomputes the hash and asks the deployed claim verifier to check each proof in a read-only simulation. Nothing is signed or submitted. The payroll contract computes a different `payoutHash` for a claim, so these proofs cannot move funds.

**Limits**

- It proves an allocation. It does not prove identity, employment or that money arrived.
- Anyone can fund a run, including you. The reader has to confirm the employer's address some other way.
- The link holds each note's nullifier, which leads to its claim transaction and destination wallet, including claims made later.
- The link can be forwarded and cannot be revoked. Only the `/verify` page enforces the expiry date.
- The reader trusts the page doing the check. A copy of PayMage on another domain could show anything, so check the address bar.
- One link covers one run, up to 32 notes. A 32-note link is about 30,000 characters and some apps may cut it off.

## Payment options

- **Tranches.** The browser sets the first unlock when it starts preparing the funding proof. Claims open once Stellar confirms the funding. Set the interval in minutes or days. All tranches must unlock before expiry.
- **Circle USDC.** Open the test wallet menu and choose **Swap XLM for USDC**. For a USDC claim, choose Stellar or **Base Sepolia via CCTP**. The contract burns USDC on Stellar. After Circle confirms, a Base Sepolia wallet with test ETH can submit **Receive on Base Sepolia**. The app asks the wallet to add that network if it is missing.
- **Blend.** The dashboard offers yield for XLM. The employer supplies an extra 0.0001 XLM to cover pool rounding. Pool losses can reduce what the run can pay.
- **Reclaim.** After expiry, anyone can submit **Reclaim for employer** when funds remain. The employer receives the balance, including any remaining buffer and yield.

## Other Stellar payroll projects

Two projects built for the Stellar Hacks: Real-World ZK hackathon also use zero-knowledge proofs for payroll. This is how their own pages described them on 25 December 2026.

- [ZK-SDP](https://zk-sdp.pages.dev/): the employer uploads a CSV of wallet addresses and salaries, deposits the total into a Soroban contract in USDC and shares claim links. It uses a Noir circuit with UltraHonk, and its page says there is no on-chain amount visibility.
- [Obscura](https://github.com/berkay1532/confidential-payroll-stellar): salaries are stored on-chain as encrypted balances while employee addresses stay visible. One batch proof settles the team, and auditors decrypt with viewing keys. It uses Noir and UltraHonk, with a second track on the OpenZeppelin Confidential Token.

PayMage makes a different trade. Claim amounts and destinations are public. The employer takes a pay code instead of a wallet address, and the employee picks the destination when claiming. The ledger does not say which employee made a claim. It uses Circom and Groth16, pays XLM or Circle USDC, and lets the employee decide who sees an income proof.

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

Two claims went through the relayer, with no employee signature. On Stellar, the source of each is a relayer channel account and a relayer fund account pays the fee: [1 XLM claim](https://stellar.expert/explorer/testnet/tx/8306fe0724b9d4147c5ed4f5c6b53f7d88ac736afc3747e9f809ec1e5c06657b) and [1 USDC claim via CCTP](https://stellar.expert/explorer/testnet/tx/b161d08073db1fd10b9a07e887993427f1f3389caa5304d8035e19f6b227efb8), sent to the test address `0x…dEaD`.

In the Freighter USDC run, Circle attested the burn. MetaMask then submitted the [receipt on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5), and 1 USDC reached the address chosen on the payslip.

The Freighter and MetaMask transactions date from 24 December and used an earlier build of the app with the same contracts.

## Repository layout

PayMage is built on top of other people's code. The split below comes from comparing file hashes in our first commit, [`410fd76`](https://github.com/MrSufferer/paymage/commit/410fd76), with the public source repositories.

**PayMage's own code**

| Path | Contents |
| --- | --- |
| [zk-payroll-dashboard](zk-payroll-dashboard/) | Next.js app, wallet code, tests and [browser proof files](zk-payroll-dashboard/public/zk/). The folder began as a copy of a template, noted below |
| [contracts/payroll](contracts/payroll/) | Soroban funding, claim and reclaim logic |
| [circuits/src](circuits/src/), `payroll*.circom` and `test/prove_payroll.rs` only | Funding, claim and note constraints, with their tests |
| [app/crates/payroll-prover](app/crates/payroll-prover/), [app/crates/poseidon-wasm](app/crates/poseidon-wasm/) | Rust prover and hashes compiled to WebAssembly |
| [e2e-tests/payroll](e2e-tests/payroll/), [e2e-tests/verifiers](e2e-tests/verifiers/), [testnet_payroll_e2e.rs](e2e-tests/src/bin/testnet_payroll_e2e.rs) | Rust tests against the real verifiers and a testnet runner |
| [deploy-payroll.sh](deployments/scripts/deploy-payroll.sh) | Payroll deployment script |
| [docs](docs/), except `docs/src` and `docs/book.toml` | Submission, recording script and screenshots |
| [marketing-video](marketing-video/) | Video sources from before the event. The app does not use them |

**From Nethermind's [stellar-private-transactions](https://github.com/NethermindEth/stellar-private-transactions)**

In our first commit, 274 of the 307 files outside the dashboard are byte-identical to that repository at `6d9e975` (24 June 2026). Their code covers [app](app/) (their privacy pool web app and core crates), [circuits](circuits/) and [contracts](contracts/) apart from the payroll parts above, [circuit-keys](circuit-keys/), [poseidon2](poseidon2/), [tools](tools/), [vendor](vendor/), [scripts](scripts/), `docs/src`, [deployments](deployments/), the pool tests in [e2e-tests](e2e-tests/), the CI workflows and the root build and license files. Some of these files have changed since.

PayMage's payroll flow relies on their Groth16 [verifier contract](contracts/circom-groth16-verifier/), [contract types](contracts/types/), [core prover crates](app/crates/core/), Merkle and Poseidon2 circuit templates and [poseidon2](poseidon2/).

**Dashboard template**

`zk-payroll-dashboard` started as a copy of [zkpayroll/zk-payroll-dashboard](https://github.com/zkpayroll/zk-payroll-dashboard) (MIT). Its pages and libraries have since been replaced. What still follows the template is mostly packaging: the license, Dockerfile, Compose file, ignore files and TypeScript config.

## How to run

You need Git, Node.js 22.12 or later and npm. No Rust toolchain or `.env` file is needed, since the browser proof files are committed.

```sh
git clone https://github.com/MrSufferer/paymage.git
cd paymage/zk-payroll-dashboard
npm ci
npm run dev
```

Open [localhost on port 3300](http://localhost:3300).

`npm ci` reports vulnerabilities in development tools. `npm audit --omit=dev`, which covers what the app ships, reports none as of 28 December 2026.

To claim without a wallet locally, get a testnet key at `https://channels.openzeppelin.com/testnet/gen` and put it in `zk-payroll-dashboard/.env.local`:

```sh
RELAYER_API_KEY=your-testnet-key
```

The key is optional and read only by the server. Keep it out of Git and never give it a `NEXT_PUBLIC_` name. Restart the server after adding it. Without it, claims are signed with a wallet.

Stop the dev server before running the checks in the same directory. The browser tests use Playwright’s own Chromium, which the first command downloads. Playwright starts the production build, intercepts external requests and runs real proofs.

```sh
npx playwright install chromium
npm run typecheck
npm run lint
npm test
npm run build
npm run test:proof
npm run test:e2e
```

The browser tests use port 3300 unless you set `E2E_PORT`, for example `E2E_PORT=3402 npm run test:e2e`.

For the payroll contract unit tests, use the [pinned Rust toolchain](rust-toolchain.toml) in the repository root.

```sh
cargo test --locked -p payroll
```

## Deploy

For a production dashboard, run `npm run build` and then `npm run start` in the dashboard directory. The [configuration](zk-payroll-dashboard/lib/config.ts) sets the contract and the home page’s run ID.

To offer claims without a wallet, set `RELAYER_API_KEY` in the server environment.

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

PayMage uses Nethermind’s Stellar privacy-pools reference implementation and Horizen Labs’ Poseidon2 implementation. The dashboard folder started from the ZK Payroll template. [Nethermind](https://github.com/NethermindEth/stellar-private-transactions) · [Horizen Labs](https://github.com/HorizenLabs/poseidon2) · [ZK Payroll dashboard](https://github.com/zkpayroll/zk-payroll-dashboard)

[Repository license](LICENSE) · [Dashboard license](zk-payroll-dashboard/LICENSE) · [Circuit licensing and circomlib](circuits/LICENSE) · [Poseidon2 Apache license](poseidon2/LICENSE-APACHE) · [Poseidon2 MIT license](poseidon2/LICENSE-MIT)
