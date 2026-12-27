"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, Users, Wallet } from "lucide-react";
import { Walkthrough } from "@/components/walkthrough";
import { OffLedger, Privacy, Totals } from "@/components/receipt";
import { Mark } from "@/components/mark";
import { useClock } from "@/components/hooks";
import { date } from "@/lib/format";
import { liveRun } from "@/lib/config";
import { getRun, type Run } from "@/lib/chain";
import { now } from "@/lib/payroll";

function Preview() {
  const time = useClock();
  const [result, setResult] = useState<{ run: Run; checked: bigint } | null>();
  useEffect(() => {
    let active = true;
    getRun(BigInt(liveRun))
      .then((run) => {
        if (active) setResult({ run, checked: BigInt(now()) });
      })
      .catch(() => {
        if (active) setResult(null);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section
      className="panel receipt reveal"
      aria-label="Testnet payroll receipt"
    >
      {result ? (
        <>
          <Totals
            run={result.run}
            expired={BigInt(time) >= result.run.expires_at}
          />
          <small>Checked {date(result.checked)}</small>
        </>
      ) : (
        <div className="preview-status" role="status">
          <h2>Public on Stellar</h2>
          <p>
            {result === null
              ? "Run totals unavailable. Open the run to retry."
              : "Reading payroll and claims from Stellar Testnet…"}
          </p>
        </div>
      )}
      <div className="seam" />
      <OffLedger />
      <Link className="live" href={"/run/" + liveRun}>
        View a live run <ArrowUpRight />
      </Link>
    </section>
  );
}

export default function Home() {
  return (
    <>
      <div className="hero">
        <div>
          <h1>Pay your team without publishing who earned what</h1>
          <p className="intro">
            Fund one total in <Mark name="XLM" /> XLM or <Mark name="USDC" />{" "}
            USDC. Each employee can claim from a private payslip without a
            wallet, and show a landlord or bank what the run allocated to them.
          </p>
          <div className="actions">
            <Link className="button primary" href="/pay">
              <Users /> Pay a team
            </Link>
            <Link className="button" href="/me">
              <Wallet /> Get paid
            </Link>
          </div>
          <Privacy />
        </div>
        <Preview />
      </div>
      <Walkthrough />
    </>
  );
}
