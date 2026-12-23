import Link from "next/link";
import { ArrowRight, LockKeyhole, Globe2, Orbit } from "lucide-react";

export default function Home() {
  return (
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
        <Link
          className="live"
          href={"/run/" + (process.env.NEXT_PUBLIC_LIVE_RUN || "0")}
        >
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
  );
}
