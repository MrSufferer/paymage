"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, ArrowRight, LockKeyhole } from "lucide-react";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { CopyButton, message, useWallet } from "@/components/shell";
import {
  display,
  hashes,
  now,
  parseAmount,
  prepare,
  prove,
  readCode,
  split,
  type Token,
} from "@/lib/payroll";
import { address, i128, proofVal, submit, u64, u256 } from "@/lib/chain";
import { tokens } from "@/lib/wallet";
import { attach, discard, entries, save, type Entry } from "@/lib/journal";

const blank = { name: "", code: "", salary: "" };
function preview(people: (typeof blank)[], token: Token, count: number) {
  try {
    const salaries = people.map((p) => parseAmount(p.salary, token));
    return {
      ...split(salaries, token, count),
      total: salaries.reduce((sum, n) => sum + n, 0n),
    };
  } catch (e) {
    return { error: message(e), total: 0n, parts: undefined, standard: false };
  }
}

export default function Pay() {
  const { wallet, refresh } = useWallet();
  const [people, setPeople] = useState([blank]);
  const [token, setToken] = useState<Token>("XLM");
  const [count, setCount] = useState("1");
  const [interval, setInterval] = useState("5");
  const [days, setDays] = useState(false);
  const [expiry, setExpiry] = useState("31");
  const [earn, setEarn] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Entry[]>([]);
  const plan = preview(people, token, Number(count));

  async function check(entry: Entry) {
    setError("");
    try {
      await attach(entry);
      setSaved(entries());
      refresh();
    } catch (e) {
      setError(message(e));
    }
  }
  useEffect(() => {
    const list = entries();
    setSaved(list);
    for (const entry of list)
      if (entry.run === undefined) {
        attach(entry)
          .then(() => setSaved(entries()))
          .catch((e) => setError(message(e)));
      }
  }, []);

  async function fund() {
    setError("");
    if (!wallet)
      return setError("Choose Freighter or use a test wallet first.");
    if ("error" in plan) return setError(plan.error!);
    let pending = "";
    try {
      setBusy("Checking pay codes…");
      const owners = await Promise.all(
        people.map((p) => readCode(p.code.trim())),
      );
      const start = now();
      const expires = BigInt(start + Number(expiry) * 86400);
      const step = Number(interval) * (days ? 86400 : 60);
      if (start + step * (Number(count) - 1) >= expires)
        throw Error("All tranches must unlock before expiry.");
      const { inputs, drafts } = prepare(
        await hashes(),
        owners,
        plan.parts,
        start,
        step,
      );
      setBusy("Proving in your browser…");
      const proof = await prove("Fund", inputs);
      setBusy("Waiting for signature and confirmation…");
      const { result } = await submit(
        wallet,
        "fund",
        [
          address(wallet.address),
          address(tokens[token]),
          proofVal(proof),
          u256(inputs.notesRoot),
          i128(plan.total),
          u64(expires),
          xdr.ScVal.scvBool(earn),
        ],
        "Fund " + display(plan.total) + " " + token + " on Stellar testnet.",
        (hash) => {
          save(
            hash,
            people.map((p) => p.name),
            drafts,
          );
          pending = hash;
        },
        () => {
          discard(pending);
          pending = "";
        },
      );
      await attach(
        entries().find((e) => e.hash === pending)!,
        scValToNative(result.returnValue as xdr.ScVal),
      );
      setPeople([blank]);
      refresh();
    } catch (e) {
      setError(
        pending
          ? "Funding result unknown. Check the saved transaction before trying again."
          : message(e),
      );
    } finally {
      setBusy("");
      setSaved(entries());
    }
  }
  return (
    <>
      <h1>Pay a team</h1>
      {saved.map((entry) => (
        <section className="panel saved" key={entry.hash}>
          {entry.run === undefined ? (
            <>
              <h2>Saved before signing</h2>
              <code>{entry.hash}</code>
              <button onClick={() => check(entry)}>Check transaction</button>
            </>
          ) : (
            <>
              <h2>
                Private payslips ·{" "}
                <Link href={"/run/" + entry.run}>Run #{entry.run}</Link>
              </h2>
              <p>
                Send each link privately to its owner. These links are saved in
                this browser.
              </p>
              {entry.slips.map(({ name, data }, i) => {
                const url = location.origin + "/me" + data;
                return (
                  <div className="row" key={i}>
                    <b>{name}</b>
                    <a href={url}>Open payslip</a>
                    <CopyButton value={url} label="Copy link" />
                  </div>
                );
              })}
            </>
          )}
        </section>
      ))}
      <form
        className="grid"
        onSubmit={(e) => {
          e.preventDefault();
          fund();
        }}
      >
        <fieldset disabled={!!busy} className="stack">
          <section className="panel">
            <h2>People</h2>
            {people.map((p, i) => (
              <div className="person" key={i}>
                {(["name", "code", "salary"] as const).map((key) => (
                  <label key={key}>
                    {key === "code"
                      ? "Pay code"
                      : key === "salary"
                        ? "Salary"
                        : "Name"}
                    <input
                      required
                      maxLength={key === "name" ? 80 : 90}
                      inputMode={key === "salary" ? "decimal" : "text"}
                      value={p[key]}
                      placeholder={
                        key === "name"
                          ? "Full name"
                          : key === "code"
                            ? "pm1…"
                            : "0.00"
                      }
                      onChange={(e) =>
                        setPeople(
                          people.map((row, j) =>
                            i === j ? { ...row, [key]: e.target.value } : row,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                {people.length > 1 && (
                  <button
                    type="button"
                    aria-label={"Remove person " + (i + 1)}
                    onClick={() => setPeople(people.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              disabled={people.length >= 32}
              onClick={() => setPeople([...people, blank])}
            >
              <Plus />
              Add person
            </button>
          </section>
          <section className="panel">
            <h2>Payment schedule</h2>
            <div className="fields">
              <label>
                Token
                <select
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value as Token);
                    setEarn(false);
                  }}
                >
                  <option>XLM</option>
                  <option value="USDC">Circle USDC</option>
                </select>
              </label>
              <label>
                Unlock tranches
                <input
                  type="number"
                  min="1"
                  max="32"
                  value={count}
                  required
                  onChange={(e) => setCount(e.target.value)}
                />
              </label>
              <label>
                Interval
                <input
                  type="number"
                  min="1"
                  max="5256000"
                  required
                  value={interval}
                  onChange={(e) => setInterval(e.target.value)}
                />
              </label>
              <label>
                Unit
                <select
                  value={days ? "Days" : "Minutes"}
                  onChange={(e) => setDays(e.target.value === "Days")}
                >
                  <option>Minutes</option>
                  <option>Days</option>
                </select>
              </label>
              <label>
                Expires in days
                <input
                  type="number"
                  min="31"
                  max="3650"
                  required
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                />
              </label>
            </div>
            <p>
              The first tranche unlocks at funding. Allow at least 31 days for
              expiry.
            </p>
            {token === "XLM" ? (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={earn}
                    onChange={(e) => setEarn(e.target.checked)}
                  />
                  Earn yield with Blend while locked
                </label>
                <p>Pool losses would reduce what this run can pay.</p>
              </>
            ) : (
              <p>Open your test wallet above to swap XLM for Circle USDC.</p>
            )}
          </section>
        </fieldset>
        <aside className="panel">
          <h2>Run total</h2>
          <strong className="amount">
            {display(plan.total ?? 0n)} {token}
          </strong>
          <div className="meter" aria-hidden="true">
            {Array.from({ length: 32 }, (_, i) => (
              <i
                key={i}
                className={i < (plan.parts?.length ?? 0) ? "used" : ""}
              />
            ))}
          </div>
          <b aria-live="polite">{plan.parts?.length ?? 0} of 32 notes</b>
          {plan.parts ? (
            <p>
              {plan.standard
                ? "Standard amounts help different claims look alike."
                : "Using exact tranche amounts. Distinctive amounts may identify someone."}
            </p>
          ) : (
            people.every((p) => p.salary) && <p role="alert">{plan.error}</p>
          )}
          <hr />
          <p>
            <LockKeyhole /> Names and payslips stay in this browser.
          </p>
          <button disabled={!!busy} className="primary wide">
            Prove and fund <ArrowRight />
          </button>
          {!wallet && <p>Choose a wallet above to sign once.</p>}
          <div role="status">{busy}</div>
          {error && <p role="alert">{error}</p>}
        </aside>
      </form>
    </>
  );
}
