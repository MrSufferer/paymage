import { useRef, useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { readTeam } from "@/lib/team";
import type { FundingForm } from "@/lib/journal";
import type { Token } from "@/lib/payroll";

export function TeamImport({
  token,
  capacity,
  onAdd,
}: {
  token: Token;
  capacity: number;
  onAdd: (people: FundingForm["people"]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Awaited<ReturnType<typeof readTeam>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = rows?.flatMap((row) => (row.person ? [row.person] : [])) ?? [];
  async function preview() {
    setBusy(true);
    try {
      setRows(await readTeam(text, token, capacity));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your rows.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={!capacity || busy}
        onClick={() => {
          setRows(undefined);
          setError("");
          dialog.current?.showModal();
        }}
      >
        <ClipboardPaste /> Paste team
      </button>
      <dialog ref={dialog} aria-labelledby="import-title">
        <h2 id="import-title">Paste team</h2>
        <p>
          Enter name, pay code and salary in {token}, one person per line. Use
          commas or tabs. A header is optional.
        </p>
        <label>
          Team rows
          <textarea
            rows={5}
            value={text}
            spellCheck={false}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              setRows(undefined);
              setError("");
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {rows && (
          <div aria-live="polite">
            {rows.map((row) => (
              <p key={row.number} role={row.error ? "alert" : undefined}>
                Row {row.number} ·{" "}
                {row.error ??
                  row.person.name + " · " + row.person.salary + " " + token}
              </p>
            ))}
          </div>
        )}
        <div className="actions">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          {rows && rows.length === valid.length ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                onAdd(valid);
                setText("");
                dialog.current?.close();
              }}
            >
              Add to payroll
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || !!rows}
              onClick={preview}
            >
              Preview rows
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
