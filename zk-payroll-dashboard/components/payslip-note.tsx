import { Burn } from "./burn";
import { Explorer } from "./explorer";
import type { Run } from "@/lib/chain";
import { date } from "@/lib/format";
import { display, type Slip } from "@/lib/payroll";

export function PayslipNote({
  note,
  run,
  time,
  expired,
  spent,
  burn,
  receipt,
  unknown,
  highlight,
  disabled,
  onClaim,
}: {
  note: Slip["notes"][number];
  run: Run;
  time: bigint;
  expired: boolean;
  spent: boolean;
  burn?: string;
  receipt?: string;
  unknown: boolean; // spent, but this browser cannot tell how
  highlight: boolean;
  disabled: boolean;
  onClaim: () => void;
}) {
  const left = note.unlockAt - time;
  const state = spent
    ? unknown
      ? "Spent"
      : "Claimed"
    : note.unlockAt >= run.expires_at
      ? "Unlocks at or after expiry"
      : expired
        ? "Expired"
        : left > 0n
          ? "Locked"
          : "Ready";
  return (
    <div className="note">
      <div className="row">
        <b>
          {display(note.amount)} {run.token}
        </b>
        <span
          className={
            state === "Ready" || state === "Claimed" ? "tag" : "tag wait"
          }
        >
          <span
            aria-live="polite"
            aria-describedby={unknown ? "spent-history" : undefined}
          >
            {state}
          </span>
          {state === "Locked" && " · " + left / 60n + "m " + (left % 60n) + "s"}
        </span>
        {state === "Ready" && (
          <button
            className={highlight ? "primary" : undefined}
            disabled={disabled}
            aria-describedby={"amount-" + note.index}
            onClick={onClaim}
          >
            Claim
          </button>
        )}
      </div>
      <small id={"amount-" + note.index}>
        <span className="sr-only">
          {display(note.amount)} {run.token} ·{" "}
        </span>
        Unlocks {date(note.unlockAt)}
      </small>
      {spent && burn && <Burn hash={burn} />}
      {spent && !burn && receipt && (
        <Explorer value={receipt}>Claim transaction</Explorer>
      )}
    </div>
  );
}
