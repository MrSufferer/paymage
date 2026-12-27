"use client";
import { useEffect, useRef, useState } from "react";
import { FileCheck } from "lucide-react";
import { CopyButton } from "./copy-button";
import { date, message } from "@/lib/format";
import { contract } from "@/lib/config";
import { toHex } from "@/lib/encoding";
import { audienceLimit, encodeProof, incomeHash } from "@/lib/income";
import {
  display,
  hashes,
  now,
  prove,
  type Slip,
  type Token,
} from "@/lib/payroll";

// The local calendar day, in the YYYY-MM-DD form a date input uses.
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA");

export function IncomeProof({
  slip,
  secret,
  nullifiers,
  token,
}: {
  slip: Slip;
  secret: bigint;
  nullifiers: bigint[];
  token: Token;
}) {
  const [chosen, setChosen] = useState(() => slip.notes.map((_, i) => i));
  const [audience, setAudience] = useState("");
  const [expiry, setExpiry] = useState(() => day(30));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setLink("");
    const name = audience.trim();
    const end = Math.floor(new Date(expiry + "T23:59:59").getTime() / 1000);
    if (!name) return setError("Enter who this proof is for.");
    if (!(end > now())) return setError("Choose today or a later date.");
    setBusy("Preparing…");
    try {
      const header = {
        version: 1 as const,
        contract,
        run: slip.run,
        audience: name,
        expiry: BigInt(end),
        nonce: toHex(crypto.getRandomValues(new Uint8Array(16))),
      };
      const payoutHash = await incomeHash(header);
      const zk = await hashes();
      const notes = [];
      for (const [position, i] of chosen.entries()) {
        if (!mounted.current) return;
        setBusy(
          "Proving note " +
            (position + 1) +
            " of " +
            chosen.length +
            ". Keep this tab open.",
        );
        const { index, amount, unlockAt, salt } = slip.notes[i];
        const nullifier = nullifiers[i];
        const proof = await prove("Claim", {
          ...zk.tree(slip.leaves, index),
          amount,
          unlockAt,
          salt,
          secret,
          nullifier,
          payoutHash,
        });
        notes.push({ nullifier, amount, unlockAt, proof });
      }
      setLink(location.origin + "/verify" + encodeProof({ ...header, notes }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="access panel">
      <summary>Income proof</summary>
      <p>
        Make a link that shows a landlord or bank what this payroll run
        allocated to you.
      </p>
      <div className="warning">
        <b>Before you create a link</b>
        <ul>
          <li>
            Anyone with the link sees the chosen amounts, the employer’s address
            and the name you enter.
          </li>
          <li>
            They can use each note’s nullifier to find its claim transaction and
            destination wallet, including claims you make later.
          </li>
          <li>
            The link can be forwarded and cannot be revoked. The expiry date
            only stops the PayMage check page from accepting it.
          </li>
        </ul>
      </div>
      <form onSubmit={create}>
        <fieldset disabled={!!busy}>
          <fieldset>
            <legend>Notes to include</legend>
            {slip.notes
              .map((note, i) => ({ note, i }))
              .sort((a, b) => Number(a.note.unlockAt - b.note.unlockAt))
              .map(({ note, i }) => (
                <label className="check" key={note.index}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(i)}
                    onChange={(e) => {
                      setLink("");
                      setChosen(
                        e.target.checked
                          ? [...chosen, i]
                          : chosen.filter((other) => other !== i),
                      );
                    }}
                  />
                  {display(note.amount)} {token} · Unlocks {date(note.unlockAt)}
                </label>
              ))}
          </fieldset>
          <div className="fields">
            <label>
              Prepared for
              <input
                required
                maxLength={audienceLimit}
                value={audience}
                onChange={(e) => {
                  setLink("");
                  setAudience(e.target.value);
                }}
              />
            </label>
            <label>
              Link expires
              <input
                required
                type="date"
                min={day(0)}
                value={expiry}
                onChange={(e) => {
                  setLink("");
                  setExpiry(e.target.value);
                }}
              />
            </label>
          </div>
          <button disabled={!chosen.length}>
            <FileCheck /> Create proof link
          </button>
        </fieldset>
      </form>
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      {link && (
        <>
          <p role="status">Your proof link is ready.</p>
          <div className="actions">
            <a className="button" href={link} target="_blank" rel="noreferrer">
              Open proof
            </a>
            <CopyButton label="Copy proof link" value={link} primary />
          </div>
        </>
      )}
    </details>
  );
}
