import { date } from "./shell";
import { display, parseSlip, type Token, type split } from "@/lib/payroll";
import { contract } from "@/lib/config";
import type { Entry } from "@/lib/journal";

export function Schedule({
  people,
  parts,
  token,
  start,
  step,
  expires,
}: {
  people: { name: string; salary: string }[];
  parts: ReturnType<typeof split>["parts"];
  token: Token;
  start: number;
  step: number;
  expires: bigint;
}) {
  return (
    <section className="schedule">
      <h2>Unlock preview</h2>
      <p>
        Estimated in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Each
        note needs a separate claim.
      </p>
      {people.map((person, index) => {
        const notes = parts.filter((part) => part.person === index);
        return (
          <details key={index} open={people.length === 1}>
            <summary>
              {person.name} · {person.salary} {token} · {notes.length}{" "}
              {notes.length === 1 ? "note" : "notes"}
            </summary>
            {notes.map(({ amount, tranche }, i) => (
              <div key={i} className="amount-line">
                <span>
                  {tranche === 0 && "At funding · "}
                  {date(BigInt(start + tranche * step))}
                </span>
                <b>
                  {display(amount)} {token}
                </b>
              </div>
            ))}
          </details>
        );
      })}
      <p>Expires {date(expires)}</p>
    </section>
  );
}

export function recordedSchedule(entry: Entry) {
  if (!entry.token) return;
  try {
    const notes = entry.slips.map((slip) =>
      parseSlip(slip.data, contract).notes.sort((a, b) =>
        Number(a.unlockAt - b.unlockAt),
      ),
    );
    const total = notes.flat().reduce((sum, n) => sum + n.amount, 0n);
    return { notes, total: display(total) + " " + entry.token };
  } catch {
    // Keep the original links available for older or unreadable records.
    return;
  }
}
