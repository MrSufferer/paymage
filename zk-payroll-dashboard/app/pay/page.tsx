"use client";
import { useCallback, useEffect, useState } from "react";
import { Explorer, RunNumber } from "@/components/explorer";
import { Plus, Trash2, ArrowRight, LockKeyhole } from "lucide-react";
import { xdr } from "@stellar/stellar-sdk";
import {
  CopyButton,
  date,
  message,
  useHydrated,
  useWallet,
} from "@/components/shell";
import {
  display,
  baseUnits,
  earnBuffer,
  hashes,
  localIdentity,
  now,
  parseAmount,
  prepare,
  prove,
  readCode,
  split,
  type Token,
} from "@/lib/payroll";
import {
  address,
  fundingId,
  RunExists,
  i128,
  proofVal,
  submit,
  u64,
  u256,
} from "@/lib/chain";
import { tokens, account } from "@/lib/wallet";
import { TransactionFailed } from "@/lib/stellar/transactions";
import {
  checkFunding,
  createEntry,
  discard,
  entries,
  save,
  type Entry,
  type FundingForm,
} from "@/lib/journal";

const blank = { name: "", code: "", salary: "" };
const failedMessage =
  "Funding transaction failed. Review the form and try again.";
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
  const hydrated = useHydrated();
  const [saved, setSaved] = useState<Entry[]>();
  const [expired, setExpired] = useState<string[]>([]);
  const [retry, setRetry] = useState<FundingForm>();
  const [myCode, setMyCode] = useState("");
  const plan = preview(people, token, Number(count));

  const deposit = plan.total + (earn ? earnBuffer : 0n);

  function restoreForm(form: FundingForm) {
    setPeople(form.people);
    setToken(form.token);
    setCount(form.count);
    setInterval(form.interval);
    setDays(form.days);
    setExpiry(form.expiry);
    setEarn(form.earn);
    setMyCode(form.myCode);
    setRetry(undefined);
    setError("");
  }

  const check = useCallback(
    (entry: Entry, removeExpired = false) =>
      checkFunding(entry)
        .then((status) => {
          if (status === "funded") return true;
          if (status === "failed") {
            discard(entry);
            setRetry(entry.pending?.form);
            setError(failedMessage);
          } else if (removeExpired) {
            discard(entry);
            if (entry.pending?.form) restoreForm(entry.pending.form);
          } else {
            setExpired((ids) =>
              ids.includes(entry.run) ? ids : [...ids, entry.run],
            );
          }
          return false;
        })
        .catch((e) => {
          setExpired((ids) => ids.filter((id) => id !== entry.run));
          setError(message(e));
          return false;
        })
        .finally(() => setSaved(entries())),
    [],
  );

  useEffect(() => {
    for (const entry of entries()) if (entry.pending) void check(entry);
  }, [check]);

  async function addMyself() {
    setBusy("Getting your pay code…");
    setError("");
    try {
      const { code } = await localIdentity();
      setMyCode(code);
      const index = people.findIndex((p) => !p.code && !p.name && !p.salary);
      setPeople(
        index < 0
          ? [...people, { ...blank, code }]
          : people.map((p, i) => (i === index ? { ...p, code } : p)),
      );
    } catch {
      setError(
        "Could not create your pay code. Check browser storage or restore your backup on Get paid.",
      );
    } finally {
      setBusy("");
    }
  }

  async function fund() {
    setError("");
    setRetry(undefined);
    if (!wallet)
      return setError("Choose Freighter or use a test wallet first.");
    if ("error" in plan) return setError(plan.error!);
    try {
      setBusy("Checking pay codes…");
      const owners = await Promise.all(
        people.map((p) => readCode(p.code.trim())),
      );
      const balance = (await account(wallet.address))[token];
      if (!balance || baseUnits(balance) < deposit)
        throw Error(
          "Insufficient balance. Funding requires " +
            display(deposit) +
            " " +
            token +
            " plus network fees.",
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
      const id = await fundingId(wallet.address, inputs.notesRoot);
      const entry = createEntry(
        id,
        wallet.address,
        inputs.notesRoot,
        { people, token, count, interval, days, expiry, earn, myCode },
        drafts,
      );
      setBusy("Proving in your browser…");
      const proof = await prove("Fund", inputs);
      setBusy("Waiting for signature and confirmation…");
      let pending: Entry | undefined;
      try {
        const { hash } = await submit(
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
          "Fund run #" +
            id +
            " with " +
            display(deposit) +
            " " +
            token +
            (earn ? " including the 0.0001 XLM Blend buffer." : ".") +
            " Expires " +
            date(expires) +
            ".",
          (hash, maxTime) => {
            pending = {
              ...entry,
              hash,
              pending: { ...entry.pending, maxTime },
            };
            save(pending);
          },
          () => {
            if (pending) discard(pending);
            pending = undefined;
          },
        );
        save({ ...entry, hash, pending: undefined });
      } catch (error) {
        if (error instanceof RunExists) {
          save(entry);
          pending = entry;
        }
        if (!pending) throw error;
        if (error instanceof TransactionFailed) {
          discard(pending);
          throw Error(failedMessage);
        }
        if (!(await check(pending))) return;
      }
      setPeople([blank]);
      refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
      setSaved(entries());
    }
  }
  return (
    <>
      <h1>Pay a team</h1>
      {retry && (
        <button disabled={!!busy} onClick={() => restoreForm(retry)}>
          Restore failed payroll
        </button>
      )}
      {(saved ?? (hydrated ? entries() : [])).map((entry) => (
        <section className="panel saved" key={entry.run}>
          {entry.pending ? (
            <>
              <div className="actions">
                {expired.includes(entry.run)
                  ? "Funding expired"
                  : "Awaiting funding"}{" "}
                · <RunNumber id={entry.run} />
              </div>
              <button
                disabled={!!busy}
                onClick={async () => {
                  setError("");
                  if (await check(entry)) refresh();
                }}
              >
                Check run
              </button>
              {expired.includes(entry.run) && (
                <button disabled={!!busy} onClick={() => check(entry, true)}>
                  Remove expired entry and restore form
                </button>
              )}
            </>
          ) : (
            <>
              <h2>Private payslips</h2>
              <div className="actions">
                <RunNumber id={entry.run} />
                {entry.hash && (
                  <Explorer value={entry.hash}>Funding transaction</Explorer>
                )}
              </div>
              <p>
                Send each link privately to its owner. These links are saved in
                this browser.
              </p>
              {entry.slips.map(({ name, data, mine }, i) => {
                const url = location.origin + "/me" + data;
                return (
                  <div className="row" key={i}>
                    <b>{name}</b>
                    <a
                      className={mine ? "button primary" : undefined}
                      href={url}
                    >
                      {mine ? "Open my payslip" : "Open payslip"}
                    </a>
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
            <div className="actions">
              <button
                type="button"
                disabled={people.length >= 32}
                onClick={() => setPeople([...people, blank])}
              >
                <Plus />
                Add person
              </button>
              <button
                type="button"
                disabled={
                  people.length >= 32 ||
                  people.some((p) => !!myCode && p.code === myCode)
                }
                onClick={addMyself}
              >
                Add myself
              </button>
            </div>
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
            {display(plan.total)} {token}
          </strong>
          {earn && (
            <>
              <p>
                Blend adds a 1,000 stroop buffer (0.0001 XLM) for rounding. The
                remainder returns to you on reclaim.
              </p>
              <b>Wallet pays {display(deposit)} XLM plus fees</b>
            </>
          )}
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
