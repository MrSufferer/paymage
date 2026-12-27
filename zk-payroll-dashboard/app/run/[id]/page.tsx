"use client";
import { use, useState, useEffect } from "react";
import { RefreshCw } from "lucide-react";
import { OffLedger, Privacy, Totals } from "@/components/receipt";
import { Mark } from "@/components/mark";
import { useClock } from "@/components/hooks";
import { useWallet } from "@/components/shell";
import { date, message } from "@/lib/format";
import { display, uint64 } from "@/lib/payroll";
import {
  runHistory,
  getRun,
  submit,
  u64,
  type RunHistory,
  type Run,
} from "@/lib/chain";
import { contract } from "@/lib/config";
import { withSaved } from "@/lib/saved-run";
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
  const [history, setHistory] = useState<RunHistory>({ claims: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("Reading testnet…");
  const [revision, setRevision] = useState(0);
  function reload() {
    setError("");
    setBusy("Reading testnet…");
    setHistory({ claims: [] });
    setRevision(revision + 1);
  }
  useEffect(() => {
    let active = true;
    async function load() {
      const id = uint64.safeParse(runNumber);
      if (!id.success) throw Error("Invalid run number.");
      const result = await getRun(id.data);
      if (!active) return;
      setRun(result);
      setBusy("Reading recent events…");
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
    if (!run) return;
    if (!wallet)
      return setError("Choose a wallet above to submit the transaction.");
    setError("");
    setBusy("Reclaiming…");
    try {
      await submit(
        wallet,
        "reclaim",
        [u64(BigInt(runNumber))],
        "Return the remaining funds from run #" +
          runNumber +
          " to the employer on Stellar Testnet.\n" +
          run.employer,
      );
      refresh();
      reload();
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  }
  const expired = run && BigInt(time) >= run.expires_at;
  // Only once the scan is over, so a claim RPC still has is never marked saved.
  const {
    claims: events,
    fundingHash,
    saved,
  } = withSaved(busy ? "" : runNumber, history);
  return (
    <>
      <div className="page-title row">
        <div className="actions">
          <RunNumber page id={runNumber} />
        </div>
        <button disabled={!!busy} onClick={reload}>
          <RefreshCw /> Refresh run
        </button>
      </div>
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p role="alert">{error} Check the run number and refresh the run.</p>
      )}
      {!run && <Explorer value={contract}>Payroll contract</Explorer>}
      {run && (
        <>
          <article className="panel split-receipt reveal">
            <section>
              <Totals run={run} expired={!!expired} />
              <div className="amount-line">
                <span>Expiry</span>
                <b>{date(run.expires_at)}</b>
              </div>
              <div className="amount-line">
                <span>
                  <Mark name="Blend" /> Blend yield
                </span>
                <b>{run.earn ? "Enabled" : "Off"}</b>
              </div>
              {run.earn && (
                <small>
                  Funding includes a 0.0001 XLM rounding buffer outside the
                  payroll total.
                </small>
              )}
              {expired &&
                !run.reclaimed &&
                (run.earn ? run.shares > 0n : run.total > run.claimed) && (
                  <>
                    <p>
                      Claims have closed. Anyone can return the balance,
                      including any buffer and yield, to the employer.
                    </p>
                    <button disabled={!!busy} onClick={reclaim}>
                      Reclaim for employer
                    </button>
                  </>
                )}
              {run.reclaimed && (
                <p>
                  The remaining funds went back to the employer. Claims have
                  closed.
                </p>
              )}
            </section>
            <section>
              <OffLedger />
              <Privacy />
              <hr />
              <small>Employer on Stellar</small>
              <code>
                <Explorer value={run.employer} />
              </code>
              <div className="actions">
                <Explorer value={contract}>Payroll contract</Explorer>
                {fundingHash && (
                  <Explorer value={fundingHash}>
                    {history.fundingHash
                      ? "Funding transaction"
                      : "Funding transaction · saved record, check it on Stellar Expert"}
                  </Explorer>
                )}
              </div>
            </section>
          </article>
          <section className="panel timeline">
            <h2>Claims</h2>
            <p>
              Testnet keeps about seven days of events. Open a transaction to
              check the signer and unlock time.
            </p>
            {run.claimed === 0n && events.length === 0 && <p>No claims yet.</p>}
            <ol>
              {events.map((event) => (
                <li key={String(event.nullifier)}>
                  <div className="row">
                    <b>
                      {display(event.amount)} {run.token}
                    </b>
                    <small>Ledger {event.ledger}</small>
                  </div>
                  <code>
                    {event.domain === undefined ? (
                      <>
                        <Mark name="XLM" />{" "}
                        <Explorer value={event.destination} />
                      </>
                    ) : event.domain === 6 ? (
                      <>
                        <Mark name="Base" />{" "}
                        <Explorer base value={event.destination}>
                          Base Sepolia · {event.destination}
                        </Explorer>
                      </>
                    ) : (
                      "Domain " + event.domain + " · " + event.destination
                    )}
                  </code>
                  <Explorer value={event.hash}>
                    {saved.has(event.hash)
                      ? "Saved record, check it on Stellar Expert"
                      : "Claim transaction"}
                  </Explorer>
                </li>
              ))}
            </ol>
            {!busy &&
              events.reduce((total, e) => total + e.amount, 0n) !==
                run.claimed && (
                <p>
                  Some claims are outside the available event history. The
                  claimed total comes from the contract.{" "}
                  <Explorer value={contract}>
                    View the contract on Stellar Expert
                  </Explorer>
                </p>
              )}
          </section>
        </>
      )}
    </>
  );
}
