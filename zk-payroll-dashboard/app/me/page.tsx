"use client";
import { useEffect, useRef, useState } from "react";
import { Explorer, RunNumber } from "@/components/explorer";
import { Download, Upload, KeyRound } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { useClock } from "@/components/hooks";
import { useWallet } from "@/components/shell";
import { date, message } from "@/lib/format";
import { Progress } from "@/components/progress";
import { Mark } from "@/components/mark";
import { Burn } from "@/components/burn";
import { IncomeProof } from "@/components/income-proof";
import { contract } from "@/lib/config";
import {
  checkDestination,
  ensureTrustline,
  freshWallet,
  storedAddress,
  type Wallet,
} from "@/lib/wallet";
import {
  runHistory,
  getRun,
  claimArgs,
  payout,
  read,
  submit,
  u64,
  u256,
  type Claim,
  type Run,
} from "@/lib/chain";
import { RelayError, relayAvailable, relayClaim } from "@/lib/relay";
import { TransactionFailed } from "@/lib/stellar/transactions";
import {
  display,
  hashes,
  parseSlip,
  employeeKey,
  identity,
  localIdentity,
  type Identity,
  prove,
  validate,
  type Slip,
} from "@/lib/payroll";

type Checked = {
  slip: Slip;
  run: Run;
  nullifiers: bigint[];
  spent: boolean[];
  burns: Record<string, string>;
};

async function openSlip(hash: string, secret: bigint): Promise<Checked> {
  const slip = parseSlip(hash, contract);
  const run = await getRun(slip.run);
  const nullifiers = validate(
    await hashes(),
    slip,
    secret,
    run.notes_root,
    run.token,
  );
  const spent: boolean[] = [];
  for (const n of nullifiers)
    spent.push(await read("is_spent", u64(slip.run), u256(n)));
  const burns: Record<string, string> = {};
  if (run.token === "USDC" && spent.some(Boolean)) {
    for (const n of nullifiers) {
      const saved = localStorage.getItem(
        "burn:" + contract + ":" + slip.run + ":" + n,
      );
      if (saved) burns[String(n)] = saved;
    }
  }
  return { slip, run, nullifiers, spent, burns };
}

export default function Me() {
  const { approve } = useWallet();
  const [person, setPerson] = useState<Identity>();
  const [hash, setHash] = useState("");
  const [info, setInfo] = useState<Checked>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [backedUp, setBackedUp] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const sync = () => {
      setHash(location.hash);
      setInfo(undefined);
      setError("");
      setLoading(!!location.hash);
    };
    sync();
    localIdentity()
      .then(setPerson)
      .catch(() => {
        setError("Could not load your pay code. Restore a backup.");
        setLoading(false);
      });
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (!hash || !person) return;
    let current = true;
    openSlip(hash, person.secret)
      .then((data) => {
        if (current) setInfo(data);
      })
      .catch((e) => {
        if (current) setError(message(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [person, hash, revision]);

  function reload() {
    setLoading(true);
    setError("");
    setRevision((r) => r + 1);
  }

  async function restore(input: HTMLInputElement) {
    const selected = input.files?.[0];
    if (!selected) return;
    input.value = "";
    try {
      if (selected.size > 1024) throw Error();
      const backup = JSON.parse(await selected.text());
      const next = await identity(backup.secret);
      if (backup.code !== next.code) throw Error();
      // Not the loaded identity: it may be missing while a secret is stored.
      const saved = localStorage.getItem(employeeKey);
      if (
        saved &&
        saved !== String(next.secret) &&
        !(await approve(
          "Replace the current pay code?",
          "Back it up first to keep access to its payslips.",
          "Replace pay code",
        ))
      )
        return;
      localStorage.setItem(employeeKey, String(next.secret));
      setLoading(!!hash);
      setInfo(undefined);
      setPerson(next);
      setBackedUp(true);
      setError("");
    } catch {
      setError("Invalid backup. Choose the original PayMage backup file.");
    }
  }
  function backup() {
    if (!person) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ ...person, secret: String(person.secret) })], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "paymage-backup.json";
    link.click();
    setBackedUp(true);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const access = (
    <>
      <div>
        <h2>
          <Download /> Browser backup
        </h2>
        <p>
          Your secret lives in this browser. Anyone with your backup and payslip
          can claim. Keep them separate.
        </p>
        <div className="actions">
          <button
            className={!backedUp && !hash ? "primary" : undefined}
            disabled={!person}
            onClick={backup}
          >
            <Download /> Back up
          </button>
          <button onClick={() => file.current?.click()}>
            <Upload /> Restore
          </button>
          <input
            aria-label="Backup file"
            ref={file}
            hidden
            type="file"
            accept=".json"
            onChange={(e) => restore(e.currentTarget)}
          />
        </div>
        {backedUp && (
          <p role="status">
            Keep the backup somewhere safe. Share only the pay code.
          </p>
        )}
      </div>
      <div>
        <h2>
          <KeyRound /> Your pay code
        </h2>
        <p>Send this code to your employer for a private payslip.</p>
        {person && (
          <>
            <code className="paycode">{person.code}</code>
            <CopyButton
              label="Copy pay code"
              value={person.code}
              primary={backedUp}
            />
          </>
        )}
      </div>
    </>
  );
  return (
    <>
      <div className="page-title">
        <h1>Get paid</h1>
      </div>
      {loading && <p role="status">Loading and checking…</p>}
      {error && <p role="alert">{error}</p>}
      {info && person ? (
        <>
          <Payslip
            key={hash + person.code}
            info={info}
            secret={person.secret}
            reload={reload}
            loading={loading || !!error}
          />
          <IncomeProof
            key={"income" + hash + person.code}
            slip={info.slip}
            secret={person.secret}
            nullifiers={info.nullifiers}
            token={info.run.token}
          />
          <details className="access panel">
            <summary>Pay code and browser backup</summary>
            <div className="access-grid">{access}</div>
          </details>
        </>
      ) : (
        <>
          {hash && !loading && (
            <div className="actions">
              <button disabled={!person} onClick={reload}>
                Check again
              </button>
              <p>Use Restore below if this browser has a different pay code.</p>
            </div>
          )}
          <section className="panel">
            <div className="access-grid">{access}</div>
            {!hash && (
              <>
                <div className="seam" />
                <h2>Private payslip</h2>
                <p>
                  Open the payslip link from your employer in this browser to
                  see your notes and claim them.
                </p>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}

// A slow or unavailable event scan must not block claims on other notes.
function useClaimHistory(info: Checked) {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ checked: Checked; failed: boolean }>();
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

function Payslip({
  info,
  secret,
  reload,
  loading,
}: {
  info: Checked;
  secret: bigint;
  reload: () => void;
  loading: boolean;
}) {
  const { wallet, refresh, approve } = useWallet();
  const time = useClock();
  const { slip, run, nullifiers, spent, burns } = info;
  const history = useClaimHistory(info);
  const prefix =
    "paymage:fresh:" + contract + ":" + slip.run + ":" + nullifiers[0] + ":";
  const [addresses, setAddresses] = useState(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length)),
  );
  const [fresh, setFresh] = useState<Wallet>();
  const [base, setBase] = useState(false);
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [claimAmount, setClaimAmount] = useState("");
  const [receipts, setReceipts] = useState<Record<number, string>>({});
  const [uncertain, setUncertain] = useState<Checked>();
  const status = useRef<HTMLDivElement>(null);
  const [relay, setRelay] = useState<boolean>();
  const [manual, setManual] = useState(false);
  const relaying = !!relay && !manual;
  // Neither route is offered until the relayer check is back.
  const signing = relay !== undefined && !relaying;
  useEffect(() => {
    relayAvailable().then(setRelay);
  }, []);
  async function createFresh() {
    setBusy("Funding a fresh test address with Friendbot…");
    setError("");
    try {
      const next = await freshWallet(
        prefix,
        approve,
        !base && run.token === "USDC",
      );
      setAddresses((list) => [next.address, ...list]);
      setFresh(next);
      if (!base) setDestination(next.address);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  function newAddress() {
    setError("");
    try {
      const address = storedAddress(prefix);
      setAddresses((list) => [address, ...list]);
      setDestination(address);
    } catch {
      setError(
        "This browser couldn’t save a new key. Allow site storage or enter an address you control.",
      );
    }
  }

  // Claims the notes one at a time and stops at the first error.
  async function claim(indexes: number[]) {
    // A relayed claim has no signer: the contract needs none.
    const signer = relaying ? undefined : (fresh ?? wallet);
    if (!relaying && !signer) {
      setError("Use a fresh test address or choose a wallet above.");
      status.current?.focus();
      return;
    }
    let sent = false; // the current claim may be on the network
    let claimed = 0;
    setError("");
    try {
      const to = destination.trim();
      for (const i of indexes) {
        const note = slip.notes[i];
        const nullifier = nullifiers[i];
        sent = false;
        setClaimAmount(
          (indexes.length > 1
            ? "Note " + (claimed + 1) + " of " + indexes.length + " · "
            : "") +
            display(note.amount) +
            " " +
            run.token,
        );
        setBusy("Checking destination…");
        const recipient = payout(base, to);
        if (fresh && !base && run.token === "USDC")
          await ensureTrustline(fresh);
        if (!base) await checkDestination(to, run.token, note.amount);
        const payoutHash = await read("payout_hash", u64(slip.run), recipient);
        const path = (await hashes()).tree(slip.leaves, note.index);
        setBusy("proof");
        const proof = await prove("Claim", {
          ...path,
          amount: note.amount,
          unlockAt: note.unlockAt,
          salt: note.salt,
          secret,
          nullifier,
          payoutHash,
        });
        const request = {
          run: slip.run,
          proof,
          nullifier,
          amount: note.amount,
          unlockAt: note.unlockAt,
          payout: { base, destination: to },
        };
        const burnKey = "burn:" + contract + ":" + slip.run + ":" + nullifier;
        const earlierBurn = localStorage.getItem(burnKey);
        let burnSaved = false;
        // Saved before confirmation: a lost answer must not lose the hash.
        const saveBurn = (hash: string) => {
          if (!base) return;
          localStorage.setItem(burnKey, hash);
          burnSaved = true;
        };
        const forgetFailedBurn = (error: unknown) => {
          const failed =
            error instanceof TransactionFailed ||
            (error instanceof RelayError && error.kind === "refused");
          // An earlier burn with a lost answer may still have landed.
          if (burnSaved && failed) {
            if (earlierBurn) localStorage.setItem(burnKey, earlierBurn);
            else localStorage.removeItem(burnKey);
          }
          throw error;
        };
        let hash: string;
        if (!signer) {
          setBusy("ledger");
          hash = await relayClaim(request, saveBurn).catch(forgetFailedBurn);
        } else {
          setBusy("prepare");
          ({ hash } = await submit(
            signer,
            "claim",
            claimArgs(request),
            "Claim " +
              display(note.amount) +
              " " +
              run.token +
              " from run #" +
              slip.run +
              " to " +
              (base ? "Base Sepolia via CCTP" : "Stellar Testnet") +
              "\n" +
              to,
            {
              beforeSign: () => setBusy("signature"),
              onSigned: (hash) => {
                saveBurn(hash);
                sent = true;
                setBusy("ledger");
              },
            },
          ).catch(forgetFailedBurn));
        }
        if (!base) localStorage.removeItem(burnKey);
        setReceipts((previous) => ({ ...previous, [i]: hash }));
        claimed++;
      }
      if (fresh) {
        setFresh(undefined);
        setDestination("");
      }
      refresh();
      reload();
    } catch (e) {
      const failure = e instanceof RelayError ? e.kind : undefined;
      // Block further claims until a reload has read is_spent again.
      if (failure ? failure === "unknown" : sent) setUncertain(info);
      else if (claimed || failure === "refused") reload();
      if (failure === "unavailable" || failure === "unknown") setManual(true);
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
  const signer = fresh ?? wallet;
  const blocked =
    !!busy || loading || uncertain === info || relay === undefined;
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
            <fieldset disabled={blocked}>
              <h2>Where should we send your pay?</h2>
              {relaying && (
                <p>
                  <b>Claim without a wallet.</b> No Stellar wallet or network
                  fee needed. Our server and the OpenZeppelin relayer see the
                  request but can’t change the destination. Your signing wallet
                  doesn’t appear on the ledger. The amount and destination stay
                  public.
                </p>
              )}
              {run.token === "USDC" && (
                <>
                  <label>
                    Destination network
                    <span className="token-select">
                      <Mark name={base ? "Base" : "XLM"} />
                      <select
                        value={base ? "Base" : "Stellar"}
                        onChange={(e) => {
                          setBase(e.target.value === "Base");
                          setDestination(
                            e.target.value === "Stellar" && fresh
                              ? fresh.address
                              : "",
                          );
                        }}
                      >
                        <option>Stellar</option>
                        <option value="Base">Base Sepolia via CCTP</option>
                      </select>
                    </span>
                  </label>
                  {base ? (
                    <p>
                      <Mark name="Circle" /> CCTP burns USDC on Stellar. After
                      Circle confirms, use a Base Sepolia wallet with test ETH
                      to receive USDC at the address below.
                    </p>
                  ) : (
                    <p>
                      The receiving account needs a Circle USDC trustline.
                      {signing &&
                        " A fresh address may ask you to sign for one."}
                    </p>
                  )}
                </>
              )}
              {signing && (
                <p>
                  A fresh test address reduces reuse. Friendbot funds it and
                  this browser stores its key.{" "}
                  {base
                    ? "It signs on Stellar. Your Base address receives the USDC."
                    : "It signs and receives this payment."}
                </p>
              )}
              {relaying && run.token === "XLM" && (
                <p>
                  No address yet? A new one is made here and this browser stores
                  its key. Copy the secret below before you clear browser data.
                </p>
              )}
              <div className="actions">
                {/* A new account has no USDC trustline, so XLM only. */}
                {relaying && run.token === "XLM" && (
                  <button
                    className={!destination ? "primary" : undefined}
                    onClick={newAddress}
                  >
                    Use a new address
                  </button>
                )}
                {signing && !fresh && (
                  <button
                    className={!destination && !base ? "primary" : undefined}
                    onClick={createFresh}
                  >
                    Use a fresh test address
                  </button>
                )}
                {signing && fresh && (
                  <button
                    onClick={() => {
                      setFresh(undefined);
                      if (!base) setDestination("");
                    }}
                  >
                    Stop using fresh address
                  </button>
                )}
                {!base && wallet && !fresh && (
                  <button onClick={() => setDestination(wallet.address)}>
                    Use my wallet address
                  </button>
                )}
                {relay && (
                  <button
                    onClick={() => {
                      setManual(!manual);
                      setFresh(undefined);
                    }}
                  >
                    {relaying
                      ? "Sign with a wallet instead"
                      : "Claim without a wallet"}
                  </button>
                )}
              </div>
              <label>
                {base ? "Base Sepolia address" : "Stellar address"}
                <input
                  value={destination}
                  readOnly={!base && !!fresh}
                  placeholder={base ? "0x…" : "G… or C…"}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </label>
              {signing && signer && (
                <p>
                  Signing with <code>{signer.address}</code>
                </p>
              )}
              {signing && !signer && (
                <p>
                  Choose a fresh test address or connect a wallet above to sign.
                </p>
              )}
              {relay !== undefined && (
                <p className="privacy">
                  {relaying
                    ? "Claim amounts and destinations are public. Timing and reused addresses can link claims."
                    : "Claim amounts, destinations and signing wallets are public. Timing and reused wallets can link claims."}
                </p>
              )}
            </fieldset>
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
                    className={
                      destination.trim() && (relaying || signer)
                        ? "primary"
                        : undefined
                    }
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
              <Progress busy={busy} amount={claimAmount} relayed={relaying} />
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
            {ordered.map(({ note, i, burn, receipt, unknown }) => {
              const left = note.unlockAt - current;
              const state = spent[i]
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
                <div className="note" key={note.index}>
                  <div className="row">
                    <b>
                      {display(note.amount)} {run.token}
                    </b>
                    <span
                      className={
                        state === "Ready" || state === "Claimed"
                          ? "tag"
                          : "tag wait"
                      }
                    >
                      <span
                        aria-live="polite"
                        aria-describedby={unknown ? "spent-history" : undefined}
                      >
                        {state}
                      </span>
                      {state === "Locked" &&
                        " · " + left / 60n + "m " + (left % 60n) + "s"}
                    </span>
                    {state === "Ready" && (
                      <button
                        className={
                          destination.trim() && (relaying || signer)
                            ? "primary"
                            : undefined
                        }
                        disabled={blocked}
                        aria-describedby={"amount-" + note.index}
                        onClick={() => claim([i])}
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
                  {spent[i] && burn && <Burn hash={burn} />}
                  {spent[i] && !burn && receipt && (
                    <Explorer value={receipt}>Claim transaction</Explorer>
                  )}
                </div>
              );
            })}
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
      {addresses.length > 0 && (
        <section className="panel access">
          <h2>Addresses saved in this browser</h2>
          <p>
            Keep each secret private to control its balance. The backup file
            does not include them.
          </p>
          {addresses.map((address) => (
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
