import { Globe2, LockKeyhole } from "lucide-react";
import { type Run } from "@/lib/chain";
import { display, earnBuffer } from "@/lib/payroll";
import { Mark } from "./mark";

export function Totals({ run, expired }: { run: Run; expired: boolean }) {
  const closed = expired || run.reclaimed;
  const status = run.reclaimed
    ? "Reclaimed"
    : expired
      ? "Expired"
      : run.claimed === run.total
        ? "Fully claimed"
        : "Active";
  return (
    <>
      <div className="row">
        <h2>
          <Globe2 /> Public on Stellar
        </h2>
        <span className={closed ? "tag wait" : "tag"}>{status}</span>
      </div>
      <div className="row principal">
        <span>Payroll total</span>
        <strong className="amount">
          <Mark name={run.token} /> {display(run.total)} {run.token}
        </strong>
      </div>
      <div className="amount-line">
        <span>Funded</span>
        <b>
          {display(run.total + (run.earn ? earnBuffer : 0n))} {run.token}
        </b>
      </div>
      <div className="amount-line">
        <span>Claimed</span>
        <b>
          {display(run.claimed)} {run.token}
        </b>
      </div>
      <div className="track" aria-hidden="true">
        <div
          style={{
            width:
              (run.total
                ? Number((run.claimed * 10000n) / run.total) / 100
                : 0) + "%",
          }}
        />
      </div>
      {closed && (
        <div className="amount-line">
          <span>Unclaimed payroll</span>
          <b>
            {display(run.total - run.claimed)} {run.token}
          </b>
        </div>
      )}
    </>
  );
}

export function OffLedger() {
  return (
    <div className="off-ledger">
      <h2>
        <LockKeyhole /> Off the ledger
      </h2>
      <p>
        Names, headcount, the salary list and which employee made each claim.
      </p>
    </div>
  );
}

export function Privacy() {
  return (
    <p className="privacy">
      Claim amounts and destinations are public, and so is a wallet that signs a
      claim. The employer knows every salary. A single claim can equal a whole
      salary. Timing, a distinctive amount or a reused address can identify
      someone.
    </p>
  );
}
