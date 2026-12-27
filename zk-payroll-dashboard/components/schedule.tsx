import { date } from "@/lib/format";
import { display, parseSlip, type Token, type split } from "@/lib/payroll";
import { contract } from "@/lib/config";
import type { Entry } from "@/lib/journal";

export function Schedule({
  people,
  parts,
  token,
  start,
  fixed,
  step,
  expires,
}: {
  people: { name: string; salary: string }[];
  parts: ReturnType<typeof split>["parts"];
  token: Token;
  start: number;
  fixed: boolean;
  step: number;
  expires: bigint;
}) {
  return (
    <section className="schedule">
      <h2 aria-live="polite">
        {fixed ? "Fixed unlock times" : "Unlock preview"}
      </h2>
      <p>
        {fixed
          ? "The first unlock was set when proof preparation began."
          : "These estimates become fixed after the balance check, when the browser starts preparing the proof. The first unlock is set to that moment."}{" "}
        Claims require confirmed funding. Signing delays can leave several
        payments ready at once.
      </p>
      <small>
        Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Each note
        needs a separate claim.
      </small>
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
                <span>{date(BigInt(start + tranche * step))}</span>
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
