import { useEffect, useRef, useState } from "react";
import { ClaimDestination, useClaimRoute } from "./claim-destination";
import { CopyButton } from "./copy-button";
import { Explorer, RunNumber } from "./explorer";
import { useClock } from "./hooks";
import { Mark } from "./mark";
import { PayslipNote } from "./payslip-note";
import { Progress } from "./progress";
import { useWallet } from "./shell";
import { runHistory, type Claim } from "@/lib/chain";
import { claimNote, type OpenPayslip } from "@/lib/claim";
import { contract } from "@/lib/config";
import { date, message } from "@/lib/format";
import { display } from "@/lib/payroll";
import { RelayError } from "@/lib/relay";
import { ensureTrustline } from "@/lib/wallet";

// A slow or unavailable event scan must not block claims on other notes.
function useClaimHistory(info: OpenPayslip) {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    checked: OpenPayslip;
    failed: boolean;
  }>();
  useEffect(() => {
    if (info.run.token !== "USDC" || !info.spent.some(Boolean)) return;
    let current = true;
    runHistory(info.slip.run)
      .then((history) => {
        if (!current) return;
        setClaims(history.claims);
        setResult({ checked: info, failed: false });
      })
      .catch(() => {
        if (current) setResult({ checked: info, failed: true });
      });
    return () => {
      current = false;
    };
  }, [info, attempt]);

  function retry() {
    setResult(undefined);
    setAttempt((previous) => previous + 1);
  }
  return {
    claims,
    retry,
    checking: result?.checked !== info,
    failed: result?.checked === info && result.failed,
  };
}

export function Payslip({
  info,
  secret,
  reload,
  loading,
}: {
  info: OpenPayslip;
  secret: bigint;
  reload: () => void;
  loading: boolean;
}) {
  const { refresh } = useWallet();
  const time = useClock();
  const { slip, run, nullifiers, spent, burns } = info;
  const history = useClaimHistory(info);
  const prefix =
    "paymage:fresh:" + contract + ":" + slip.run + ":" + nullifiers[0] + ":";
  const route = useClaimRoute(prefix, run.token);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [claimAmount, setClaimAmount] = useState("");
  const [receipts, setReceipts] = useState<Record<number, string>>({});
  const [uncertain, setUncertain] = useState<OpenPayslip>();
  const status = useRef<HTMLDivElement>(null);

  async function createFresh() {
    setBusy("Funding a fresh test address with Friendbot…");
    setError("");
    try {
      await route.createFresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  function createAddress() {
    setError("");
    try {
      route.createAddress();
    } catch {
      setError(
        "This browser couldn’t save a new key. Allow site storage or enter an address you control.",
      );
    }
  }

  // Claims the notes one at a time and stops at the first error.
  async function claim(indexes: number[]) {
    const { base, destination, fresh, relaying, signer } = route;
    if (!relaying && !signer) {
      setError("Use a fresh test address or choose a wallet above.");
      status.current?.focus();
      return;
    }
    let sent = false; // the current claim may be on the network
    let claimed = 0;
    setError("");
    try {
      const to = { base, destination: destination.trim() };
      for (const i of indexes) {
        sent = false;
        setClaimAmount(
          (indexes.length > 1
            ? "Note " + (claimed + 1) + " of " + indexes.length + " · "
            : "") +
            display(slip.notes[i].amount) +
            " " +
            run.token,
        );
        setBusy("Checking destination…");
        if (fresh && !base && run.token === "USDC")
          await ensureTrustline(fresh);
        const hash = await claimNote(info, i, secret, to, signer, (stage) => {
          sent = stage === "ledger";
          setBusy(stage);
        });
        setReceipts((previous) => ({ ...previous, [i]: hash }));
        claimed++;
      }
      route.afterClaim();
      refresh();
      reload();
    } catch (e) {
      const failure = e instanceof RelayError ? e.kind : undefined;
      // Block further claims until a reload has read is_spent again.
      if (failure ? failure === "unknown" : sent) setUncertain(info);
      else if (claimed || failure === "refused") reload();
      if (failure === "unavailable" || failure === "unknown")
        route.signInstead();
      setError(
        (claimed
          ? claimed + " of " + indexes.length + " notes claimed. "
          : "") +
          message(e) +
          (failure
            ? ""
            : sent
              ? " Refresh notes before trying again."
              : " Check the destination and try again."),
      );
    } finally {
      setBusy("");
    }
  }
  const current = BigInt(time);
  const expired = current >= run.expires_at || run.reclaimed;
  const ordered = slip.notes
    .map((note, i) => {
      const event = history.claims.find(
        (claim) => claim.nullifier === nullifiers[i],
      );
      const burn =
        burns[String(nullifiers[i])] ??
        (event?.domain === 6 ? event.hash : undefined);
      const receipt = receipts[i] ?? event?.hash;
      const unknown = run.token === "USDC" && spent[i] && !burn && !receipt;
      return { note, i, burn, receipt, unknown };
    })
    .sort((a, b) => Number(a.note.unlockAt - b.note.unlockAt));
  const missingHistory = ordered.some(({ unknown }) => unknown);
  const remaining = ordered.filter(
    ({ i, note }) => !spent[i] && note.unlockAt < run.expires_at,
  );
  const available = expired
    ? 0n
    : remaining.reduce(
        (sum, { note }) => (note.unlockAt <= current ? sum + note.amount : sum),
        0n,
      );
  const next = remaining.find(({ note }) => note.unlockAt > current)?.note;
  const blocked =
    !!busy || loading || uncertain === info || route.relay === undefined;
  // Largest first: an XLM account that doesn't exist needs 1 XLM to start.
  const ready = (expired ? [] : remaining)
    .filter(({ note }) => note.unlockAt <= current)
    .sort((a, b) => Number(b.note.amount - a.note.amount))
    .map(({ i }) => i);
  const complete = spent.every(Boolean);
  return (
    <>
      <article className="panel payslip reveal">
        <div className="row">
          <h2>Private payslip</h2>
          <div className="actions">
            <RunNumber id={String(slip.run)} />
          </div>
        </div>
        <div className="slip-summary">
          <div aria-live="polite">
            <small>
              {complete
                ? run.token === "USDC"
                  ? "All notes claimed on Stellar"
                  : "All notes claimed"
                : expired
                  ? "Claims closed"
                  : "Available now"}
            </small>
            <strong className="amount">
              <Mark name={run.token} />{" "}
              {display(
                complete
                  ? slip.notes.reduce((sum, n) => sum + n.amount, 0n)
                  : available,
              )}{" "}
              {run.token}
            </strong>
          </div>
          <div>
            {next && !expired && <b>Next unlock · {date(next.unlockAt)}</b>}
            <small>
              {expired ? "Expired" : "Expires"} {date(run.expires_at)}
            </small>
          </div>
        </div>
        {expired && !complete && (
          <p>
            Unclaimed notes have expired. Contact your employer about missed
            payments.
          </p>
        )}
        {complete && (
          <p>
            Follow the run link for the public record.{" "}
            {run.token === "USDC" &&
              "A Stellar claim alone does not confirm receipt on Base Sepolia. Check your Base transaction separately."}
          </p>
        )}
        <div className="seam" />
        <div className={available ? "claim-layout" : undefined}>
          {available > 0n && (
            <ClaimDestination
              route={route}
              disabled={blocked}
              onFreshAddress={createFresh}
              onNewAddress={createAddress}
            />
          )}
          <section>
            <h2>Payment notes</h2>
            {available > 0n && <p>Each note needs a separate claim.</p>}
            {!available && next && !expired && (
              <p>Come back at the next unlock to claim.</p>
            )}
            {ready.length > 1 && (
              <>
                <div className="actions">
                  <button
                    className={route.filled ? "primary" : undefined}
                    disabled={blocked}
                    onClick={() => claim(ready)}
                  >
                    Claim all ready ({ready.length})
                  </button>
                </div>
                <p className="privacy">
                  Claiming several notes together to one address lets observers
                  link them.
                </p>
              </>
            )}
            <div ref={status} tabIndex={-1}>
              <Progress
                busy={busy}
                amount={claimAmount}
                relayed={route.relaying}
              />
              {error && <p role="alert">{error}</p>}
            </div>
            {history.failed && (
              <>
                <p role="alert">
                  Could not load recent USDC claim events.{" "}
                  {available > 0n && "You can still claim ready notes."}
                </p>
                <button onClick={history.retry}>Retry event lookup</button>
              </>
            )}
            {missingHistory && (
              <p role="status" id="spent-history">
                {history.checking
                  ? "Checking recent USDC claims…"
                  : "Notes marked “Spent” have no burn record here. Receipt on Base is unverified. If you chose Base Sepolia, check the original browser or your saved Stellar burn hash."}
              </p>
            )}
            {ordered.map(({ note, i, burn, receipt, unknown }) => (
              <PayslipNote
                key={note.index}
                note={note}
                run={run}
                time={current}
                expired={expired}
                spent={spent[i]}
                burn={burn}
                receipt={receipt}
                unknown={unknown}
                highlight={route.filled}
                disabled={blocked}
                onClaim={() => claim([i])}
              />
            ))}
            <button
              disabled={!!busy}
              onClick={() => {
                setError("");
                reload();
              }}
            >
              Refresh notes
            </button>
          </section>
        </div>
      </article>
      {route.addresses.length > 0 && (
        <section className="panel access">
          <h2>Addresses saved in this browser</h2>
          <p>
            Keep each secret private to control its balance. The backup file
            does not include them.
          </p>
          {route.addresses.map((address) => (
            <div className="row" key={address}>
              <code>
                <Explorer value={address} />
              </code>
              <CopyButton
                label="Copy secret"
                value={() => localStorage.getItem(prefix + address)}
              />
            </div>
          ))}
        </section>
      )}
    </>
  );
}
