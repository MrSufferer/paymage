import { useState } from "react";
import { useClock } from "./shell";
import { now } from "@/lib/payroll";

const phases = {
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
}: {
  busy: string;
  amount: string;
  funding?: boolean;
}) {
  if (!busy) return null;
  const phase = Object.keys(phases).indexOf(busy);
  if (phase < 0) return <p role="status">{busy}</p>;
  return (
    <div className="progress">
      <b>{amount}</b>
      <ol>
        {["Proof", "Prepare", "Sign", "Ledger"].map((name, i) => (
          <li
            key={name}
            aria-current={i === phase ? "step" : undefined}
            className={i <= phase ? "active" : undefined}
          >
            {name}
          </li>
        ))}
      </ol>
      <div role="status">{phases[busy as keyof typeof phases]}</div>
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
