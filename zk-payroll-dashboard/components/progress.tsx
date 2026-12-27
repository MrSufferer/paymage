import { useState } from "react";
import { useClock } from "./hooks";
import type { Stage } from "@/lib/chain";
import { now } from "@/lib/payroll";

const phases: Record<Stage, string> = {
  proof: "Creating proof in this browser",
  prepare: "Checking the transaction with Stellar",
  signature: "Waiting for wallet approval",
  ledger: "Submitting and waiting for Stellar",
};

function Elapsed() {
  const [start] = useState(now);
  const time = useClock();
  return <small>{Math.max(0, time - start)}s elapsed</small>;
}

export function Progress({
  busy,
  amount,
  funding = false,
  relayed = false,
}: {
  busy: string;
  amount: string;
  funding?: boolean;
  relayed?: boolean;
}) {
  if (!busy) return null;
  const phase = Object.keys(phases).indexOf(busy);
  if (phase < 0) return <p role="status">{busy}</p>;
  // A relayed claim has nothing to prepare or sign here.
  const steps = relayed
    ? ["Proof", "Ledger"]
    : ["Proof", "Prepare", "Sign", "Ledger"];
  const step = relayed ? Math.min(phase, 1) : phase;
  return (
    <div className="progress">
      <b>{amount}</b>
      <ol>
        {steps.map((name, i) => (
          <li
            key={name}
            aria-current={i === step ? "step" : undefined}
            className={i <= step ? "active" : undefined}
          >
            {name}
          </li>
        ))}
      </ol>
      <div role="status">{phases[busy as Stage]}</div>
      {busy === "proof" && (
        <>
          <Elapsed />
          <small>
            Keep this tab open.{" "}
            {funding &&
              "Funding took about 11 seconds in one desktop test. Times vary."}
          </small>
        </>
      )}
    </div>
  );
}
