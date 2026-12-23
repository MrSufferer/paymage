import Link from "next/link";
import { Mark } from "@/components/mark";
import { Walkthrough } from "@/components/walkthrough";

export default function Guide() {
  return (
    <>
      <div className="page-title">
        <h1>Payroll guide</h1>
      </div>
      <Walkthrough manual />
      <article className="panel instructions">
        <section>
          <h2>Pay a team</h2>
          <ol>
            <li>
              Choose <b>Use a test wallet</b> for test XLM or connect{" "}
              <b>Freighter</b> on Stellar Testnet. For Circle USDC, open the
              test wallet menu and choose <b>Swap XLM for USDC</b>.
            </li>
            <li>
              Select <b>Token</b>. Enter each name, pay code and salary, or use{" "}
              <b>Paste team</b>. For a one-browser demo, select{" "}
              <b>Add myself</b>, enter Alex and 10 XLM.
            </li>
            <li>
              Choose <b>Continue to schedule</b>. For the demo, set{" "}
              <b>Unlock tranches</b> to 2, <b>Interval</b> to 5 and <b>Unit</b>{" "}
              to Minutes. Each payment may split into several notes.
            </li>
            <li>
              Selecting <Mark name="Blend" />{" "}
              <b>Earn yield with Blend while locked</b> adds a 0.0001 XLM buffer
              for rounding. Pool losses can reduce payouts.
            </li>
            <li>
              Select <b>Review payroll</b>. Check each schedule and the debit,
              then <b>Prove and fund</b>. The browser proves that the notes add
              up to the payroll. Keep the tab open and choose{" "}
              <b>Sign transaction</b> or approve in Freighter.
            </li>
            <li>
              Use <b>Copy link</b> to send each private payslip to its owner.
              For the demo, choose <b>Open my payslip</b>.
            </li>
          </ol>
          <Link href="/pay" className="button primary">
            Pay a team
          </Link>
        </section>
        <section>
          <h2>Get paid</h2>
          <ol>
            <li>
              Choose <b>Back up</b>, then <b>Copy pay code</b>. Send the code to
              your employer. Keep the backup separate from your payslip. Anyone
              with both can claim.
            </li>
            <li>
              Open your employer’s private link in this browser. On a different
              device, use <b>Restore</b> with your original backup. Back up the
              current code before replacing it.
            </li>
            <li>
              Choose <b>Use a fresh test address</b> to sign with a new account
              stored here. Or connect a wallet and enter the destination.
              Stellar USDC accounts need a trustline.
            </li>
            <li>
              For <Mark name="Base" /> <b>Base Sepolia via CCTP</b>, enter a
              Base Sepolia address. Claiming burns USDC on Stellar. You’ll need
              a Base wallet with test ETH to complete the transfer.
            </li>
            <li>
              Choose <b>Claim</b> beside a ready note and approve the
              transaction. A proof shows you can spend that note at the chosen
              destination. Repeat for each note before expiry. For CCTP, wait
              for <Mark name="Circle" /> Circle to confirm, then choose{" "}
              <b>Receive on Base Sepolia</b>.
            </li>
            <li>
              Check the public receipt with the <b>Run #</b> link. Claim
              amounts, destinations and signing wallets are public. A reused
              wallet or distinctive amount may identify you.
            </li>
          </ol>
          <Link href="/me" className="button primary">
            Get paid
          </Link>
        </section>
      </article>
      <section className="help">
        <h2>If confirmation takes too long</h2>
        <p>
          Reopen Pay a team in the same browser and choose <b>Check run</b>{" "}
          before funding again. Payslip links are saved before signing. If a
          claim is uncertain, use <b>Refresh notes</b> to check its status.
        </p>
        <p>
          After expiry, anyone can submit <b>Reclaim for employer</b> on the run
          page. The employer receives any remaining funds, including leftover
          buffer and yield.
        </p>
      </section>
    </>
  );
}
