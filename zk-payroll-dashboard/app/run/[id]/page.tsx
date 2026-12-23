"use client";
import { use, useState, useEffect } from "react";
import { Globe2, LockKeyhole } from "lucide-react";
import { date, message, useClock, useWallet } from "@/components/shell";
import { display, earnBuffer, runId } from "@/lib/payroll";
import {
  runHistory,
  getRun,
  submit,
  u64,
  type RunHistory,
  type Run,
} from "@/lib/chain";
import { contract } from "@/lib/config";
import { Explorer, RunNumber } from "@/components/explorer";

export default function PublicRun({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: runNumber } = use(params);
  return <RunDetails key={runNumber} runNumber={runNumber} />;
}

function RunDetails({ runNumber }: { runNumber: string }) {
  const { wallet, refresh } = useWallet();
  const time = useClock();
  const [run, setRun] = useState<Run>();
  const [{ claims: events, fundingHash }, setHistory] = useState<RunHistory>({
    claims: [],
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("Reading testnet…");
  const [revision, setRevision] = useState(0);
  function reload() {
    setError("");
    setBusy("Reading testnet…");
    setRevision(revision + 1);
  }
  useEffect(() => {
    let active = true;
    async function load() {
      const id = runId.safeParse(runNumber);
      if (!id.success) throw Error("Invalid run number.");
      const result = await getRun(id.data);
      if (!active) return;
      setRun(result);
      const update = (history: RunHistory) => {
        if (active) setHistory(history);
      };
      update(await runHistory(id.data, update));
    }
    load()
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setBusy("");
      });
    return () => {
      active = false;
    };
  }, [runNumber, revision]);

  async function reclaim() {
    if (!wallet)
      return setError("Choose a wallet above to submit the transaction.");
    setError("");
    setBusy("Reclaiming…");
    try {
      await submit(
        wallet,
        "reclaim",
        [u64(BigInt(runNumber))],
        "Return the remaining funds to the employer.",
      );
      refresh();
      reload();
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  }
  const expired = run && BigInt(time) >= run.expires_at;
  return (
    <>
      <div className="actions run-title">
        <RunNumber page id={runNumber} />
      </div>
      <div role="status">{busy}</div>
      {error && <p role="alert">{error}</p>}
      {run && (
        <div className="grid">
          <section className="panel">
            <h2>
              <Globe2 /> Public on Stellar
            </h2>
            <p className="amount">
              {display(run.total)} {run.token}
            </p>
            <dl>
              <dt>State</dt>
              <dd>
                {run.reclaimed
                  ? "Reclaimed"
                  : expired
                    ? "Expired"
                    : run.claimed === run.total
                      ? "Fully claimed"
                      : "Active"}
              </dd>
              <dt>Funded</dt>
              <dd>
                {display(run.total + (run.earn ? earnBuffer : 0n))} {run.token}
              </dd>
              <dt>Claimed</dt>
              <dd>
                {display(run.claimed)} {run.token}
              </dd>
              <dt>Expiry</dt>
              <dd>{date(run.expires_at)}</dd>
              <dt>Blend yield</dt>
              <dd>{run.earn ? "Enabled" : "Off"}</dd>
            </dl>
            <p>Employer</p>
            <code>
              <Explorer value={run.employer} />
            </code>
            <div className="actions">
              <Explorer value={contract}>Payroll contract</Explorer>
              {fundingHash && (
                <Explorer value={fundingHash}>Funding transaction</Explorer>
              )}
            </div>
            {expired &&
              !run.reclaimed &&
              (run.earn ? run.shares > 0n : run.total > run.claimed) && (
                <button disabled={!!busy} onClick={reclaim}>
                  Reclaim for employer
                </button>
              )}
            <hr />
            <h2>Claims</h2>
            <p>
              Claim amounts, destination addresses and signing wallets are
              public.
            </p>
            {run.claimed === 0n && <p>No claims yet.</p>}
            {events.map((event) => (
              <div className="note" key={String(event.nullifier)}>
                <b>
                  {display(event.amount)} {run.token}
                </b>
                <code>
                  {event.domain === undefined ? (
                    <Explorer value={event.destination} />
                  ) : event.domain === 6 ? (
                    <Explorer base value={event.destination}>
                      Base Sepolia · {event.destination}
                    </Explorer>
                  ) : (
                    "Domain " + event.domain + " · " + event.destination
                  )}
                </code>
                <Explorer value={event.hash}>Claim transaction</Explorer>
              </div>
            ))}
            {!busy &&
              events.reduce((total, e) => total + e.amount, 0n) !==
                run.claimed && (
                <p>
                  Some claims are outside the available event history. The
                  claimed total comes from the contract.{" "}
                  <Explorer value={contract}>
                    View the contract on Stellar Expert
                  </Explorer>
                  .
                </p>
              )}
          </section>
          <aside className="panel">
            <h2>
              <LockKeyhole /> Kept private
            </h2>
            <ul>
              <li>Names</li>
              <li>Number of people</li>
              <li>Which employee a claim belongs to</li>
              <li>Individual salaries</li>
            </ul>
            <p>
              The contract omits these details. A distinctive amount or a known
              address can still identify someone.
            </p>
          </aside>
        </div>
      )}
      <button disabled={!!busy} onClick={reload}>
        Refresh run
      </button>
    </>
  );
}
