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
              <b>Varial (Freighter)</b> on Stellar Testnet. For Circle USDC,
              open the test wallet menu and choose <b>Swap XLM for USDC</b>.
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
              then choose <b>Prove and fund</b>. After checking the balance, the
              browser fixes the first unlock and all later times as it prepares
              the proof that the notes add up to the payroll.
            </li>
            <li>
              Check the fixed times, then choose <b>Sign transaction</b> or
              approve in Varial (Freighter). Claims require confirmed funding.
              If signing takes time, several payments may be ready when Stellar
              confirms.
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
              Enter a destination address. With <b>Claim without a wallet</b>,
              that is all you need: our server and the OpenZeppelin relayer
              submit the claim and pay the fee. Otherwise choose{" "}
              <b>Use a fresh test address</b> or connect a wallet to sign. No
              address for XLM yet? Choose <b>Use a new address</b>; this browser
              stores its key. Stellar USDC accounts need a trustline. For{" "}
              <Mark name="Base" /> Base, first select{" "}
              <b>Base Sepolia via CCTP</b> under <b>Destination network</b>.
            </li>
            <li>
              Choose <b>Claim</b> beside a ready note, or <b>Claim all ready</b>
              , before expiry. Check the destination first, and the run and
              network when you sign. Each note is a separate claim. For Base,
              this burns USDC on Stellar.
            </li>
            <li>
              Save the Stellar burn hash separately before switching devices.
              The backup contains your pay code and secret. Once the burn leaves
              testnet event history, restoring the backup alone may leave the
              Receive button unavailable.
            </li>
            <li>
              Wait for <Mark name="Circle" /> Circle’s attestation, then choose{" "}
              <b>Receive on Base Sepolia</b> with a Base wallet holding test
              ETH. Check the submitted transaction on BaseScan for confirmation.
            </li>
            <li>
              Check the public receipt with the <b>Run #</b> link. Claim amounts
              and destinations are public, and so is your wallet when you sign.
              A reused address or distinctive amount may identify you.
            </li>
          </ol>
          <Link href="/me" className="button primary">
            Get paid
          </Link>
        </section>
      </article>
      <section className="help">
        <h2>What others can see</h2>
        <p>
          This browser stores test wallet keys, the employee secret and saved
          payslip links in plaintext. Keep access to this browser private.
          Friendbot funding is public, even for a fresh address.
        </p>
        <p>
          The Stellar RPC provider can group the spent checks your browser makes
          when it opens a payslip. The run page lists each claim’s amount and
          destination. One person can have several notes, so the number of
          claims may differ from the number of people.
        </p>
        <h2>If confirmation takes too long</h2>
        <p>
          Reopen Pay a team in the same browser and choose <b>Check run</b>{" "}
          before funding again. Payslip links are saved before signing. If a
          claim is uncertain, use <b>Refresh notes</b> to check its status.
        </p>
        <p>
          After expiry, anyone can submit <b>Reclaim for employer</b> on the run
          page. The employer receives any remaining funds, including leftover
          buffer and yield. Blend losses can leave fractional pool shares that
          delay reclaim.
        </p>
      </section>
      <section className="panel access">
        <h2>Prove your income</h2>
        <p>
          Open your private payslip and expand <b>Income proof</b>. Read the
          warning, pick notes, enter who the link is for and when it expires,
          then choose <b>Create proof link</b>. The reader opens the link and
          needs no wallet.
        </p>
        <p>
          It reuses the claim proof and its verifier on Stellar, so it needs no
          new circuit or contract. The proof is tied to the name and expiry you
          entered instead of a payment destination, so it cannot move funds.
        </p>
        <p>
          It shows what a run allocated to you. It does not prove identity,
          employment or payment, and anyone can fund a run, so the reader should
          confirm the employer’s address. The link lets the reader find each
          note’s claim transaction and destination, can be forwarded and cannot
          be revoked. The reader should check that it opens on a site they
          trust.
        </p>
      </section>
    </>
  );
}
