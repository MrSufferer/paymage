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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <h1>Get paid</h1>
      <div className="grid employee">
        <section className="panel">
          <h2>
            <KeyRound /> Your pay code
          </h2>
          <p>Send this code to your employer.</p>
          {person && (
            <>
              <code className="paycode">{person.code}</code>
              <CopyButton label="Copy pay code" value={person.code} />
            </>
          )}
          <hr />
          <h2>Browser backup</h2>
          <p>
            Your secret lives here. Keep your backup private. Anyone with it and
            a payslip can claim your pay.
          </p>
          <div className="actions">
            <button disabled={!person} onClick={backup}>
              <Download />
              Back up
            </button>
            <button onClick={() => file.current?.click()}>
              <Upload />
              Restore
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
        </section>
        <section className="panel">
          <h2>Private payslip</h2>
          {loading && <p role="status">Loading and checking…</p>}
          {error && <p role="alert">{error}</p>}
          {!loading && !hash && (
            <p>
              Open the payslip link from your employer in this browser to see
              your notes.
            </p>
          )}
          {info && person && (
            <Payslip
              key={hash + person.code}
              info={info}
              secret={person.secret}
              reload={reload}
            />
          )}
          {hash && !loading && !info && (
            <button onClick={reload}>Check again</button>
          )}
        </section>
      </div>
    </>
  );
}

function Payslip({
  info,
  secret,
  reload,
}: {
  info: Checked;
  secret: bigint;
  reload: () => void;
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
    if (!signer)
      return setError("Use a fresh test address or choose a wallet above.");
    const note = slip.notes[i];
    const nullifier = nullifiers[i];
    const id = u64(slip.run);
    setError("");
    setBusy("Checking destination…");
    try {
      const recipient = payout(base, destination.trim());
      if (fresh && !base && run.token === "USDC") await ensureTrustline(fresh);
      const payoutHash = await read("payout_hash", id, recipient);
      const path = (await hashes()).tree(slip.leaves, note.index);
      setBusy("Proving in your browser…");
      const proof = await prove("Claim", {
        ...path,
        amount: note.amount,
        unlockAt: note.unlockAt,
        salt: note.salt,
        secret,
        nullifier,
        payoutHash,
      });
      setBusy("Waiting for signature and confirmation…");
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
          " to " +
          destination,
      );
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
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <div className="actions">
        <RunNumber id={String(slip.run)} />
      </div>
      <p>Expires {date(run.expires_at)}</p>
      {!spent.every(Boolean) && BigInt(time) < run.expires_at && (
        <fieldset disabled={!!busy}>
          {run.token === "USDC" && (
            <label>
              Destination network
              <select
                value={base ? "Base" : "Stellar"}
                onChange={(e) => {
                  setBase(e.target.value === "Base");
                  setDestination(
                    e.target.value === "Stellar" && fresh ? fresh.address : "",
                  );
                }}
              >
                <option>Stellar</option>
                <option value="Base">Base Sepolia via CCTP</option>
              </select>
            </label>
          )}
          <label>
            {base ? "Base Sepolia address" : "Stellar address"}
            <input
              value={destination}
              readOnly={!base && !!fresh}
              placeholder={base ? "0x…" : "G… or C…"}
              onChange={(e) => setDestination(e.target.value)}
            />
          </label>
          <div className="actions">
            {!fresh ? (
              <button onClick={createFresh}>Use a fresh test address</button>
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
          {fresh && (
            <p>
              Signing with <code>{fresh.address}</code>
            </p>
          )}
          <p>
            Your signing wallet, claim amount and destination are public. Claim
            to a fresh address for privacy.
            {!base &&
              run.token === "USDC" &&
              " The account needs a Circle USDC trustline."}
          </p>
        </fieldset>
      )}
      {slip.notes.map((note, i) => {
        const left = note.unlockAt - BigInt(time);
        const invalid = note.unlockAt >= run.expires_at;
        const state = spent[i]
          ? "Claimed"
          : invalid
            ? "Unlocks at or after expiry"
            : BigInt(time) >= run.expires_at
              ? "Expired"
              : left > 0n
                ? "Locked · " + left / 60n + "m " + (left % 60n) + "s"
                : "Ready";
        const burn = burns[String(nullifiers[i])];
        return (
          <div className="note" key={note.index}>
            <div className="row">
              <b>
                {display(note.amount)} {run.token}
              </b>
              <span>{state}</span>
              {state === "Ready" && (
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => claim(i)}
                >
                  Claim
                </button>
              )}
            </div>
            <small>Unlocks {date(note.unlockAt)}</small>
            {spent[i] && burn && <Burn hash={burn} />}
          </div>
        );
      })}
      <div role="status">{busy}</div>
      {error && <p role="alert">{error}</p>}
      <button disabled={!!busy} onClick={reload}>
        Refresh notes
      </button>
      {addresses.length > 0 && (
        <section className="note">
          <h2>Fresh test addresses</h2>
          <p>
            Saved in this browser. Keep each secret private to control its
            balance.
          </p>
          {addresses.map((address) => (
            <div key={address}>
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
