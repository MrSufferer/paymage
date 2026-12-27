"use client";
import { useEffect, useState } from "react";
import { Explorer, RunNumber } from "@/components/explorer";
import { Mark } from "@/components/mark";
import { useClock } from "@/components/hooks";
import { date, message } from "@/lib/format";
import { contract } from "@/lib/config";
import { checkProof, parseProof, type IncomeProof } from "@/lib/income";
import type { Run } from "@/lib/chain";
import { display } from "@/lib/payroll";

export default function Verify() {
  const [hash, setHash] = useState<string>();
  useEffect(() => {
    const sync = () => setHash(location.hash);
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return (
    <>
      <div className="page-title">
        <h1>Income proof</h1>
      </div>
      {hash === "" && (
        <p>Open the whole proof link you received to check it here.</p>
      )}
      {hash && <Check key={hash} hash={hash} />}
    </>
  );
}

type Result =
  | { proof: IncomeProof; run: Run; spent: boolean[] }
  | { invalid: string }
  | { unreachable: true };

async function open(
  hash: string,
  onProgress: (status: string) => void,
): Promise<Result> {
  let proof: IncomeProof;
  try {
    proof = parseProof(hash, contract);
  } catch (e) {
    return { invalid: message(e) };
  }
  const checked = await checkProof(proof, (position) =>
    onProgress("Checking note " + position + " of " + proof.notes.length + "…"),
  );
  return checked
    ? { proof, ...checked }
    : { invalid: "Stellar testnet does not confirm what this link says." };
}

function Check({ hash }: { hash: string }) {
  const [progress, setProgress] = useState("Reading Stellar testnet…");
  const [result, setResult] = useState<Result>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    open(hash, (status) => {
      if (active) setProgress(status);
    })
      .catch((): Result => ({ unreachable: true }))
      .then((next) => {
        if (active) setResult(next);
      });
    return () => {
      active = false;
    };
  }, [hash, attempt]);

  if (!result) return <p role="status">{progress}</p>;
  if ("invalid" in result)
    return <p role="alert">Invalid proof. {result.invalid}</p>;
  if ("unreachable" in result)
    return (
      <>
        <p role="alert">
          Could not check. Stellar testnet did not answer, so this proof is
          neither verified nor rejected.
        </p>
        <button
          onClick={() => {
            setResult(undefined);
            setProgress("Reading Stellar testnet…");
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </>
    );
  return <Verified {...result} />;
}

function Verified({
  proof,
  run,
  spent,
}: {
  proof: IncomeProof;
  run: Run;
  spent: boolean[];
}) {
  const time = BigInt(useClock());
  const expired = run.reclaimed || time >= run.expires_at;
  const total = proof.notes.reduce((sum, note) => sum + note.amount, 0n);
  return (
    <>
      <article className="panel reveal">
        <div className="row">
          <h2>Payroll allocation</h2>
          <span className="tag" role="status">
            Verified
          </span>
        </div>
        <div className="slip-summary">
          <div>
            <small>Total allocated</small>
            <strong className="amount">
              <Mark name={run.token} /> {display(total)} {run.token}
            </strong>
          </div>
          <div>
            <b>
              Prepared for <bdi>{proof.audience}</bdi>
            </b>
            <small>Link expires {date(proof.expiry)}</small>
          </div>
        </div>
        <p>Employer address on Stellar</p>
        <code>
          <Explorer value={run.employer} />
        </code>
        <div className="actions">
          <RunNumber id={String(proof.run)} />
        </div>
        <div className="seam" />
        <h2>Payment notes</h2>
        {proof.notes
          .map((note, i) => ({ note, claimed: spent[i] }))
          .sort((a, b) => Number(a.note.unlockAt - b.note.unlockAt))
          .map(({ note, claimed }) => {
            const state = claimed
              ? "Claimed"
              : expired
                ? "Unclaimed, run expired"
                : note.unlockAt >= run.expires_at
                  ? "Unlocks at or after expiry"
                  : note.unlockAt > time
                    ? "Locked"
                    : "Claimable";
            return (
              <div className="note" key={String(note.nullifier)}>
                <div className="row">
                  <b>
                    {display(note.amount)} {run.token}
                  </b>
                  <span
                    className={
                      state === "Claimed" || state === "Claimable"
                        ? "tag"
                        : "tag wait"
                    }
                  >
                    {state}
                  </span>
                </div>
                <small>Unlocks {date(note.unlockAt)}</small>
              </div>
            );
          })}
      </article>
      <section className="panel access">
        <h2>Before you rely on this</h2>
        <ul>
          <li>
            Anyone can fund a payroll run. Confirm the employer’s address with
            the employer through a channel you trust.
          </li>
          <li>
            This proves that the run allocated these amounts to the person who
            made the link. It does not prove their identity or employment.
          </li>
          <li>
            The link can be forwarded, so holding it does not show who someone
            is.
          </li>
          <li>
            The link holds each note’s nullifier. With it you can find the
            note’s claim transaction and destination wallet on Stellar.
          </li>
        </ul>
      </section>
    </>
  );
}
