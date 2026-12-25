# PayMage

## Tagline

Pay a team on Stellar without publishing who earned what.

## Short description

An employer funds one XLM or USDC total. Employees use private payslips to claim individual notes as they unlock. A public run shows how much the employer funded, how much employees claimed and where each payment went. The employee names and salary list stay off chain.

## Problem

A team may want anyone to check its payroll spending while keeping the salary list private. If a payment identifies an employee, a public amount can reveal that person’s pay. Even a familiar wallet address can give the link away.

## Solution

An employee sends a pay code to the employer. The employer enters salaries and a schedule. PayMage turns each payment into one or more notes, shuffles them and proves that their amounts add up to the funded total.

Each employee gets a private link. Their browser checks the payslip against the funded run and uses their secret to prove they can spend a note. The employee can claim without a wallet, or sign with a fresh test address or their own wallet. A USDC recipient can also choose Base Sepolia.

An employee can also prove income. From a private payslip they create a link that shows a landlord or bank what one run allocated to them. The `/verify` page checks it against Stellar without a wallet or a transaction.

## Claim without a wallet

The payslip offers this by default when the server has a relayer key. The browser makes the proof and sends the claim to the PayMage server, which simulates it and passes it to OpenZeppelin Channels. The relayer pays the fee and submits it, so the employee needs no Stellar wallet or XLM.

It is safe because `claim()` needs no signature and the proof is bound to the contract, run and payout. The server or relayer can drop a claim but cannot redirect it. Secrets and salts stay in the browser.

The server and OpenZeppelin see the request, and the amount and destination remain public. OpenZeppelin caps fees per API key over a 24-hour window, and the app switches to wallet signing when the relayer is unavailable. The server's request limit is counted per instance.

**Claim all ready** claims every ready note one by one, each with its own proof and transaction. Sending them to one address lets observers link them.

## Income proof

Open a payslip, expand **Income proof**, read the disclosure warning, pick notes, enter who the link is for and an expiry date, then create the link and send it.

It needed no new circuit or contract. The claim circuit takes a public `payoutHash`. A claim derives it from the destination; an income proof sets it to a domain-separated hash of the contract, run, recipient name, expiry and nonce. The check page takes the tree root from the chain and runs each proof through the deployed claim verifier in a read-only simulation. The payroll contract computes a different hash for claims, so these proofs cannot move funds.

It proves an allocation, not identity, employment or receipt. Anyone can fund a run, so the reader must confirm the employer's address separately. The link reveals each note's nullifier, can be forwarded and cannot be revoked. Only the check page enforces the expiry, and the reader has to trust the site running it.

## How Stellar is used

The employer signs one funding transaction on Stellar Testnet. A Soroban contract verifies the funding proof and holds the tokens or supplies XLM to Blend. The dashboard adds 0.0001 XLM to Blend deposits to cover rounding.

A claim reaches the contract through OpenZeppelin Channels or a signed transaction. For each one, Soroban checks the proof, unlock time and expiry. It records a single-use marker called a nullifier. It then transfers tokens on Stellar or calls Circle’s TokenMessengerMinter to burn USDC for a Base Sepolia recipient through CCTP. After expiry, anyone can trigger the return of remaining funds to the employer.

## What is innovative

Confidential-token payroll hides amounts while showing recipients. PayMage publishes claim amounts and destination addresses while keeping the link between a claim and an employee off chain. A 5 XLM claim might be one tranche of a 10 XLM salary. The public record gives no employee name or headcount.

The claim proof binds the payout to the contract, run and destination. A different wallet can submit that proof without gaining the ability to redirect the payment. The employer can also recover from an interrupted submission because the browser knows the run ID and saves the payslip links before signing.

## Compared with other Stellar payroll projects

Two projects built for the Stellar Hacks: Real-World ZK hackathon, as described on their own pages on 25 December 2026: [ZK-SDP](https://zk-sdp.pages.dev/) has the employer upload wallet addresses and salaries, deposit USDC and share claim links, using Noir and UltraHonk, and states there is no on-chain amount visibility. [Obscura](https://github.com/berkay1532/confidential-payroll-stellar) stores salaries as encrypted balances with visible employee addresses, settles a team with one batch proof and gives auditors viewing keys, also using Noir and UltraHonk.

PayMage publishes claim amounts and destinations and leaves off the ledger which employee claimed. The employer takes a pay code instead of a wallet address. It uses Circom and Groth16, and the employee chooses who receives an income proof.

## Who it is for

Teams paying employees or contractors in XLM or USDC, especially when pay unlocks in installments. The employer can share the public run for review and send each payslip privately.

## Tech stack

- Stellar Testnet, Soroban contracts in Rust, Varial (formerly Freighter), OpenZeppelin Channels and the Stellar JavaScript SDK.
- Circom circuits, Groth16 proofs over BN254 and Poseidon2 commitments. The fund circuit has 53,949 constraints. The claim circuit has 4,334.
- Next.js, React and TypeScript. A Web Worker runs the Rust prover as WebAssembly and verifies proofs locally. In Chrome on one Mac, funding took about 11 seconds to prove and claiming took about 1.2–1.4 seconds.
- Circle CCTP for USDC transfers to Base Sepolia and Blend for optional XLM yield.

PayMage uses Nethermind’s Stellar privacy-pools reference implementation and Horizen Labs’ Poseidon2 implementation. The dashboard folder started from the ZK Payroll template. [Nethermind](https://github.com/NethermindEth/stellar-private-transactions) · [Horizen Labs](https://github.com/HorizenLabs/poseidon2) · [ZK Payroll dashboard](https://github.com/zkpayroll/zk-payroll-dashboard)

## Links

- [Demo](https://paymage-stellar.vercel.app)
- [Source code](https://github.com/MrSufferer/paymage)
- [Changes since the last commit before the event](https://github.com/MrSufferer/paymage/compare/24d460f8befaa5a3d0ec863599fda738f6cf591f...main)
- [Relayed XLM claim](https://stellar.expert/explorer/testnet/tx/8306fe0724b9d4147c5ed4f5c6b53f7d88ac736afc3747e9f809ec1e5c06657b) · [Relayed USDC claim via CCTP](https://stellar.expert/explorer/testnet/tx/b161d08073db1fd10b9a07e887993427f1f3389caa5304d8035e19f6b227efb8): a relayer channel account is the source and a relayer account pays the fee
- [Payroll contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ)
- [Browser XLM funding with Blend](https://stellar.expert/explorer/testnet/tx/55ffb824c9151e2233f7675c8cd0805f24c6816cb542967177f6e4af9803b4c0) · [XLM claim](https://stellar.expert/explorer/testnet/tx/20c74d167bf34c41adbc8c9bf619de307fa3084dbe0e99bd542c7020cfdacc92)
- [Browser USDC funding](https://stellar.expert/explorer/testnet/tx/b9ca996177951eec9e1bc8b1a18f7f042ae405e78a3a4566410ea4c3b3d6fb07) · [CCTP claim and burn](https://stellar.expert/explorer/testnet/tx/b75ed50ac09133e3d3fe8c1455cadd08d1322929e6d1dd7a0cda2ba3206c7318)
- [Freighter USDC funding](https://stellar.expert/explorer/testnet/tx/7477cdc7bb46d2439c00a090acb53229128b5cd03cee7ffd1ff792eff1ecf95a) · [CCTP claim and burn](https://stellar.expert/explorer/testnet/tx/696a1e77fc7784f96088a3e457ed90a70af9e21c5946c125df8311f4e958d68b) · [Receipt on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5)

In the Freighter USDC run, Circle attested the burn. MetaMask then submitted the receipt on Base Sepolia, and 1 USDC reached the address chosen on the payslip.

## Known limits

- Testnet only. The contracts are unaudited. The proving keys come from a development setup without a multi-party ceremony.
- A run fits 32 notes. Multiple tranches and split amounts use extra slots.
- The employer knows every salary. The employer address, total, claim amounts and destinations are public, and so is the signing wallet when the employee signs. A recognizable amount or address can identify someone.
- Anyone with the employee backup and payslip can claim. The browser stores test wallet keys locally.
- Blend losses can reduce what employees can claim. Testnet RPC retains about seven days of events, so older claims disappear from the app’s list while totals remain.

## Next steps

Test recovery on a second device with employees. Arrange an independent review of the circuits and contracts and a multi-party ceremony for the proving keys.
