import { CopyButton } from "./copy-button";
import { Explorer, RunNumber } from "./explorer";
import { recordedSchedule } from "./schedule";
import { date } from "@/lib/format";
import type { Entry } from "@/lib/journal";
import { display } from "@/lib/payroll";

// A run saved in this browser: its payslip links, or a check while it is
// unclear whether Stellar funded it.
export function SavedRun({
  entry,
  expired,
  disabled,
  onCheck,
  onRemove,
}: {
  entry: Entry;
  expired: boolean;
  disabled: boolean;
  onCheck: () => void;
  onRemove: () => void;
}) {
  const recorded = !entry.pending && recordedSchedule(entry);
  return (
    <section className="panel saved" id={"saved-" + entry.run} tabIndex={-1}>
      <div className="row">
        <div className="actions">
          <RunNumber id={entry.run} />
        </div>
        {entry.pending ? (
          <span className="tag wait">
            {expired ? "Funding expired" : "Awaiting funding"}
          </span>
        ) : (
          <span className="tag">
            Funded {recorded && "· " + recorded.total}
          </span>
        )}
      </div>
      {entry.pending ? (
        <>
          <p>
            Check Stellar before retrying. This browser has saved the payslips.
          </p>
          <div className="actions">
            <button disabled={disabled} onClick={onCheck}>
              Check run
            </button>
            {expired && (
              <button disabled={disabled} onClick={onRemove}>
                Remove expired entry and restore form
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="seam" />
          <div className="row">
            <h2>Private payslips</h2>
            {entry.hash && (
              <Explorer value={entry.hash}>Funding transaction</Explorer>
            )}
          </div>
          <p>
            Send each link privately to its owner. These links are saved in this
            browser.
          </p>
          {entry.slips.map(({ name, data, mine }, i) => {
            const url = location.origin + "/me" + data;
            return (
              <div className="delivery" key={i}>
                <div className="row">
                  <b>{name}</b>
                  <div className="actions">
                    <a
                      className={mine ? "button primary" : undefined}
                      href={url}
                    >
                      {mine ? "Open my payslip" : "Open payslip"}
                    </a>
                    <CopyButton value={url} label="Copy link" />
                  </div>
                </div>
                {recorded && (
                  <details>
                    <summary>Recorded unlocks</summary>
                    {recorded.notes[i].map((note) => (
                      <div className="amount-line" key={note.index}>
                        <span>{date(note.unlockAt)}</span>
                        <b>
                          {display(note.amount)} {entry.token}
                        </b>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
