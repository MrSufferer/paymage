# PayMage demo recording · 2:30

## Preparation checklist

- [ ] Open the [demo](https://paymage-stellar.vercel.app) in Chrome. Confirm the home page shows **Pay a team**, **Get paid** and **View a live run**. For a local recording, follow the [dashboard instructions](../README.md#how-to-run).
- [ ] Confirm a payslip shows **Claim without a wallet**. It needs `RELAYER_API_KEY` on the server. This script assumes it is set.
- [ ] Use a clean browser profile for the XLM run. Keep the employee and employer in that profile so **Add myself** and **Open my payslip** use the same secret.
- [ ] Prepare a second profile for USDC. Select **Pay a team** and **Use a test wallet**. Open the wallet menu, enter `10` under **Test USDC**, choose **Swap XLM for USDC** and **Sign transaction**. Check the balance.
- [ ] In the USDC profile, select **Add myself**, enter a sample name and a salary of `5`, and select **Circle USDC** under **Token**. Click **Continue to schedule** and keep one tranche. Click **Review payroll**. Choose **Prove and fund**, **Sign transaction**, then **Open my payslip**. Leave the 5 USDC note **Ready**.
- [ ] Have a Base Sepolia recipient address ready. Use a browser without an EVM wallet for the Circle confirmation screen. Keep the address bar, payslip fragments, backups and secrets out of the recording.
- [ ] Allow about 11 seconds for the fund proof in Chrome on the measured Mac. Talk over it or cut the wait. Trim network and Circle polling delays to fit the time slots. Record the actual confirmation before using that shot.

## Screen recording

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:10 | Show the home page. Select **Pay a team**, then **Use a test wallet**. | Here’s a payroll run you can check on Stellar. I’ll pay myself in two parts and show you what anyone can see. |
| 0:10–0:25 | Click **Add myself**. Show the **Pay code** field. Enter `Alex` for **Name** and `10` for **Salary**. Keep XLM. Click **Continue to schedule**. | Usually an employee sends me a pay code. Add myself uses this browser’s code, so I can play both roles. I’ll enter ten XLM for Alex. |
| 0:25–0:40 | Set **Unlock tranches** to `2`, **Interval** to `5` and **Unit** to **Minutes**. Check **Earn yield with Blend while locked**. Point to **Run total**, then click **Review payroll**. | Five XLM unlock now. Five more unlock in five minutes. Blend adds a small rounding buffer to my deposit. Pool losses could leave less money for claims. |
| 0:40–0:57 | Click **Prove and fund**. Show the proof progress, then the signing dialog with 10.0001 XLM. Click **Sign transaction**. | My browser is proving that the notes add up to ten XLM. The contract checks that proof. I sign once for the whole run, including the buffer. |
| 0:57–1:10 | Click **Open my payslip**. Point to **Ready** and **Locked**, then the countdown. | Now I’m Alex. This is my private payslip. My browser checks the notes against the funded run. I can claim the first five XLM now. |
| 1:10–1:27 | Choose **Use a new address**. Show the new **Stellar address**. Select **Claim** on the ready note. Wait for **Claimed**. | I don’t need a wallet to claim. A relayer pays the fee. The destination is public, so I’ll use a new one. My proof lets me spend this note once and binds the payment to this address. |
| 1:27–1:45 | Open the **Run #** link. Point to **Funded**, **Claimed**, the destination and **Claim transaction**. Show **Off the ledger**. | Anyone can check the employer, the total and this five XLM payment. The ledger leaves out Alex’s name and the team size. A familiar address or unusual amount could still give someone away. |
| 1:45–2:02 | Switch to the prepared USDC payslip. Under **Destination network**, select **Base Sepolia via CCTP**. Enter the **Base Sepolia address**. | Here’s a separate payslip for five USDC. I want to receive it on Base Sepolia. I’ll enter the Base address. No Stellar wallet is needed. |
| 2:02–2:15 | Click **Claim**. Show **USDC burn on Stellar** and the transaction link. Cut the polling wait. | The payroll contract sends the USDC to Circle to burn on Stellar. This link shows the burn. Now we wait for Circle to confirm it. |
| 2:15–2:30 | Show the Circle confirmation. Leave **Message and attestation** closed. Open the [recorded Base Sepolia receipt](https://sepolia.basescan.org/tx/0x01c3172692e7da9646357986c978c14566cdec2b163564cbb91953e17188e6f5). End on the demo URL. | Circle confirmed the transfer. A Base Sepolia wallet with test ETH sends the last step. This receipt from an earlier run shows one USDC arriving. You can try the payroll flow at paymage-stellar.vercel.app. |

## Recording boundary

The Base Sepolia receipt belongs to a 1 USDC claim from an earlier Freighter run. Say so when showing it. Its Stellar burn is [here](https://stellar.expert/explorer/testnet/tx/696a1e77fc7784f96088a3e457ed90a70af9e21c5946c125df8311f4e958d68b).
