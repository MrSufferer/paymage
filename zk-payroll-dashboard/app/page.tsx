import Link from "next/link";
import { liveRun } from "@/lib/config";
import { ArrowRight, LockKeyhole, Globe2, Orbit } from "lucide-react";

export default function Home() {
  return (
    <>
      <div className="hero">
        <div>
          <h1>
            Private payroll <br />
            on <em>Stellar.</em>
          </h1>
          <p>
            Pay your team in XLM or USDC while keeping names and individual
            salaries off the public ledger.
          </p>
          <div className="actions">
            <Link className="button primary" href="/pay">
              Pay a team <ArrowRight />
            </Link>
            <Link className="button" href="/me">
              Get paid <ArrowRight />
            </Link>
          </div>
          <Link className="live" href={"/run/" + liveRun}>
            <Globe2 /> View a live run
          </Link>
        </div>
        <div aria-hidden="true" className="illustration">
          <div className="sheet back" />
          <div className="sheet middle" />
          <div className="sheet front">
            <Orbit size={40} />
            <div className="lines">
              <i />
              <i />
              <i />
            </div>
            <div className="tear" />
            <b>••••••</b>
          </div>
          <div className="seal">
            <LockKeyhole size={42} />
          </div>
        </div>
      </div>
      <section className="guide" aria-label="How payroll works">
        <div>
          <h2>How it works</h2>
          <ol>
            <li>Each employee sends their pay code to the employer.</li>
            <li>
              The employer funds one total with a proof from their browser.
            </li>
            <li>Each employee opens a private payslip and claims their pay.</li>
          </ol>
        </div>
        <div>
          <h2>Payment options</h2>
          <ul>
            <li>Unlock pay in scheduled tranches.</li>
            <li>Claim USDC on Base Sepolia through Circle CCTP.</li>
            <li>Earn optional Blend yield while XLM is locked.</li>
          </ul>
        </div>
        <p>
          Claim amounts and destination addresses are public. Names, headcount
          and which employee claimed stay off chain.
        </p>
      </section>
    </>
  );
}
