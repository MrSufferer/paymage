# PayMage

## Tagline

Pay a team on Stellar without publishing who earned what.

## Short description

An employer funds one XLM or USDC total. Each employee opens a private payslip link and claims their pay as it unlocks, with or without a wallet. Anyone can check the total and every claim. The ledger does not say which employee made a claim.

## Who it is for

Teams that pay employees or contractors from a Stellar account. Paying people directly puts each address next to its amount. With PayMage, an employee gives the employer a pay code and picks the destination later.

Claim amounts and destinations stay public. A team that must hide amounts should use encrypted balances instead.

## What you can do

- Fund a run with one signature and unlock pay in installments.
- Claim without a wallet. OpenZeppelin Channels submits the claim and pays the fee.
- Receive USDC on Stellar, or on Base Sepolia through Circle CCTP.
- Send a landlord or bank an income proof, which they check at `/verify` without a wallet.
- Earn Blend yield on locked XLM. Pool losses can reduce payouts.

## What is new

The claim proof is bound to a public hash. For a payment, that hash comes from the run and the destination, so a relayer cannot redirect the money. For an income proof, it comes from the run, the reader's name and an expiry date. One circuit and one deployed verifier serve both, and an income proof cannot move funds.

Every run has a public employer, total and expiry. Only employees whose pay codes the employer entered can claim, and unclaimed money can go back to the employer.

## How it uses Stellar

A Soroban contract verifies the funding proof and holds the tokens, or supplies XLM to Blend. For each claim it checks a Groth16 proof, the unlock time and the expiry. It records a nullifier so a note pays once. It then transfers the tokens or calls Circle's TokenMessengerMinter to burn USDC for Base Sepolia.

The proofs are made in the browser. On one Mac in Chrome, a fund proof took about 11 seconds and a claim proof about 1.2–1.4 seconds.

## Check it yourself

- [Demo](https://paymage-stellar.vercel.app): open **Pay a team**, choose **Use a test wallet**, then **Add myself** to play both roles.
- [Source and run instructions](https://github.com/MrSufferer/paymage#how-to-run)
- [Payroll contract](https://stellar.expert/explorer/testnet/contract/CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ)
- [XLM claim with no employee signature](https://stellar.expert/explorer/testnet/tx/8306fe0724b9d4147c5ed4f5c6b53f7d88ac736afc3747e9f809ec1e5c06657b)
- [XLM funding with Blend](https://stellar.expert/explorer/testnet/tx/55ffb824c9151e2233f7675c8cd0805f24c6816cb542967177f6e4af9803b4c0) and a [claim from it](https://stellar.expert/explorer/testnet/tx/20c74d167bf34c41adbc8c9bf619de307fa3084dbe0e99bd542c7020cfdacc92)
- [USDC burn on Stellar](https://stellar.expert/explorer/testnet/tx/696a1e77fc7784f96088a3e457ed90a70af9e21c5946c125df8311f4e958d68b) and its [receipt on Base Sepolia](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5)

## Built during Full Orbit

PayMage existed before the event. Since 14 December we replaced the payroll contract and circuits, moved proving into the browser and rebuilt the app. We also added CCTP, Blend, claims without a wallet and income proofs. [See every change](https://github.com/MrSufferer/paymage/compare/24d460f8befaa5a3d0ec863599fda738f6cf591f...main).

## Limits

- Testnet only. The contracts are unaudited and the proving keys come from a development setup.
- The employer knows every salary. A distinctive amount or a known address can identify someone.
- A run holds up to 32 payments.
- An income proof shows an allocation. It does not prove identity or employment, and the reader must confirm the employer's address separately.
- We made the Freighter and Base receipt transactions on 24 December with an earlier build of the app.

## Credits

PayMage uses Nethermind’s Stellar privacy-pools reference implementation and Horizen Labs’ Poseidon2 implementation. The dashboard folder started from the ZK Payroll template. [Nethermind](https://github.com/NethermindEth/stellar-private-transactions) · [Horizen Labs](https://github.com/HorizenLabs/poseidon2) · [ZK Payroll dashboard](https://github.com/zkpayroll/zk-payroll-dashboard)
