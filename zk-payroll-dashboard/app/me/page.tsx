"use client";
import { useEffect, useRef, useState } from "react";
import { Explorer, RunNumber } from "@/components/explorer";
import { Download, Upload, KeyRound } from "lucide-react";
import {
  CopyButton,
  date,
  message,
  useClock,
  useWallet,
} from "@/components/shell";
import { Progress } from "@/components/progress";
import { Mark } from "@/components/mark";
import { Burn } from "@/components/burn";
import { contract } from "@/lib/config";
import { ensureTrustline, freshWallet, type Wallet } from "@/lib/wallet";
import {
  runHistory,
  getRun,
  i128,
  payout,
  proofVal,
  read,
  submit,
  u64,
  u256,
  type Run,
} from "@/lib/chain";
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
    const events = await runHistory(slip.run)
      .then((history) => history.claims)
      .catch(() => []);
    for (const event of events) {
      if (event.domain === 6) burns[String(event.nullifier)] = event.hash;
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
      if (
        person &&
        person.code !== next.code &&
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
                  see your notes. You can choose a wallet when you claim.
                </p>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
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

  async function claim(i: number) {
    const signer = fresh ?? wallet;
    if (!signer) {
      setError("Use a fresh test address or choose a wallet above.");
      status.current?.focus();
      return;
    }
    let signed = false;
    const note = slip.notes[i];
    setClaimAmount(display(note.amount) + " " + run.token);
    const nullifier = nullifiers[i];
    const id = u64(slip.run);
    setError("");
    setBusy("Checking destination…");
    try {
      const recipient = payout(base, destination.trim());
      if (fresh && !base && run.token === "USDC") await ensureTrustline(fresh);
      const payoutHash = await read("payout_hash", id, recipient);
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
      setBusy("prepare");
      const { hash } = await submit(
        signer,
        "claim",
        [
          id,
          proofVal(proof),
          u256(nullifier),
          i128(note.amount),
          u64(note.unlockAt),
          recipient,
        ],
        "Claim " +
          display(note.amount) +
          " " +
          run.token +
          " from run #" +
          slip.run +
          " to " +
          (base ? "Base Sepolia via CCTP" : "Stellar Testnet") +
          "\n" +
          destination.trim(),
        () => setBusy("signature"),
        undefined,
        () => {
          signed = true;
          setBusy("ledger");
        },
      );
      setReceipts((previous) => ({ ...previous, [i]: hash }));
      if (base)
        localStorage.setItem(
          "burn:" + contract + ":" + slip.run + ":" + nullifier,
          hash,
        );
      if (fresh) {
        setFresh(undefined);
        setDestination("");
      }
      refresh();
      reload();
    } catch (e) {
      if (signed) setUncertain(info);
      setError(
        message(e) +
          (signed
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
    .map((note, i) => ({ note, i }))
    .sort((a, b) => Number(a.note.unlockAt - b.note.unlockAt));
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
  const blocked = !!busy || loading || uncertain === info;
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
                ? "All notes claimed"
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
            Follow the run link for the public record. Check any cross-chain
            transfers below.
          </p>
        )}
        <div className="seam" />
        <div className={available ? "claim-layout" : undefined}>
          {available > 0n && (
            <fieldset disabled={blocked}>
              <h2>Where should we send your pay?</h2>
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
                      The receiving account needs a Circle USDC trustline. A
                      fresh address may ask you to sign for one.
                    </p>
                  )}
                </>
              )}
              <p>
                A fresh test address reduces reuse. Friendbot funds it and this
                browser stores its key.{" "}
                {base
                  ? "It signs on Stellar. Your Base address receives the USDC."
                  : "It signs and receives this payment."}
              </p>
              <div className="actions">
                {!fresh ? (
                  <button
                    className={!destination && !base ? "primary" : undefined}
                    onClick={createFresh}
                  >
                    Use a fresh test address
                  </button>
                ) : (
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
              {signer ? (
                <p>
                  Signing with <code>{signer.address}</code>
                </p>
              ) : (
                <p>
                  Choose a fresh test address or connect a wallet above to sign.
                </p>
              )}
              <p className="privacy">
                Claim amounts, destinations and signing wallets are public.
                Timing and reused wallets can link claims.
              </p>
            </fieldset>
          )}
          <section>
            <h2>Payment notes</h2>
            {available > 0n && <p>Each note needs a separate claim.</p>}
            {!available && next && !expired && (
              <p>Come back at the next unlock to claim.</p>
            )}
            <div ref={status} tabIndex={-1}>
              <Progress busy={busy} amount={claimAmount} />
              {error && <p role="alert">{error}</p>}
            </div>
            {ordered.map(({ note, i }) => {
              const left = note.unlockAt - current;
              const state = spent[i]
                ? "Claimed"
                : note.unlockAt >= run.expires_at
                  ? "Unlocks at or after expiry"
                  : expired
                    ? "Expired"
                    : left > 0n
                      ? "Locked"
                      : "Ready";
              const burn = burns[String(nullifiers[i])];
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
                      <span aria-live="polite">{state}</span>
                      {state === "Locked" &&
                        " · " + left / 60n + "m " + (left % 60n) + "s"}
                    </span>
                    {state === "Ready" && (
                      <button
                        className={
                          destination.trim() && signer ? "primary" : undefined
                        }
                        disabled={blocked}
                        aria-describedby={"amount-" + note.index}
                        onClick={() => claim(i)}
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
                  {spent[i] &&
                    (burn ? (
                      <Burn hash={burn} />
                    ) : (
                      receipts[i] && (
                        <Explorer value={receipts[i]}>
                          Claim transaction
                        </Explorer>
                      )
                    ))}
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
          <h2>Fresh test addresses</h2>
          <p>
            Saved in this browser. Keep each secret private to control its
            balance.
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
