"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Explorer, RunNumber } from "@/components/explorer";
import { Plus, Trash2, ArrowRight, Check, UserPlus } from "lucide-react";
import { Mark } from "@/components/mark";
import { TeamImport } from "@/components/team-import";
import { Schedule, recordedSchedule } from "@/components/schedule";
import { Progress } from "@/components/progress";
import { validatePerson } from "@/lib/team";
import { xdr } from "@stellar/stellar-sdk";
import { CopyButton } from "@/components/copy-button";
import { useHydrated } from "@/components/hooks";
import { useWallet } from "@/components/shell";
import { date, message } from "@/lib/format";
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
  const [stage, setStage] = useState(0);
  const [timing, setTiming] = useState({ start: 0, fixed: false });
  const title = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [confirmed, setConfirmed] = useState("");
  const steps = ["People", "Schedule", "Review"];
  const existing = saved ?? (hydrated ? entries() : []);
  const team = people.filter((p) => p.name || p.code || p.salary);
  const plan = preview(people, token, Number(count));

  const deposit = plan.total + (earn ? earnBuffer : 0n);

  const step = Number(interval) * (days ? 86400 : 60);
  const duration = Number(expiry) * 86400;
  const validTimes =
    Number.isInteger(Number(interval)) &&
    Number(interval) >= 1 &&
    Number(interval) <= 5256000 &&
    Number.isInteger(Number(expiry)) &&
    Number(expiry) >= 31 &&
    Number(expiry) <= 3650;
  const scheduleError = !validTimes
    ? "Enter a whole interval from 1 to 5256000 and an expiry from 31 to 3650 days."
    : step * (Number(count) - 1) >= duration
      ? "All tranches must unlock before expiry."
      : "";
  function move(next: number) {
    setError("");
    setTiming({ start: now(), fixed: false });
    setStage(next);
    requestAnimationFrame(() => title.current?.focus());
  }
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function advance() {
    if (busy) return;
    if (stage === 2) return fund();
    setError("");
    if (stage === 0) {
      setBusy("Checking pay codes…");
      try {
        for (const [i, person] of people.entries()) {
          try {
            await validatePerson(person, token);
          } catch (e) {
            setError("Row " + (i + 1) + " · " + message(e));
            return;
          }
        }
        setPeople(
          people.map((p) => ({
            ...p,
            code: p.code.trim(),
            name: p.name.trim(),
          })),
        );
      } finally {
        setBusy("");
      }
    } else if (!plan.parts || scheduleError) {
      setError(plan.error || scheduleError);
      return;
    }
    move(stage + 1);
  }

  function restoreForm(form: FundingForm) {
    setStage(0);
    requestAnimationFrame(() => title.current?.focus());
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
            setTiming({ start: now(), fixed: false });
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
      return setError("Choose Varial (Freighter) or use a test wallet first.");
    if (!plan.parts || scheduleError)
      return setError(plan.error || scheduleError);
    try {
      setSaved(entries());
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
            " plus network fees. Top up the wallet or reduce the payroll.",
        );
      const start = now();
      setTiming({ start, fixed: true });
      const expires = BigInt(start + duration);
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
      setBusy("proof");
      const proof = await prove("Fund", inputs);
      setBusy("prepare");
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
            "\nFirst unlock fixed at " +
            date(BigInt(start)) +
            (Number(count) > 1
              ? ". Signing delays can leave several payments ready at confirmation."
              : ".") +
            " Claims require confirmed funding. Expires " +
            date(expires) +
            ".",
          {
            beforeSign: (hash, maxTime) => {
              pending = {
                ...entry,
                hash,
                pending: { ...entry.pending, maxTime },
              };
              save(pending);
              setBusy("signature");
            },
            onRejected: () => {
              if (pending) discard(pending);
              pending = undefined;
            },
            onSigned: () => setBusy("ledger"),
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
      setStage(0);
      setConfirmed(entry.run);
      requestAnimationFrame(() =>
        document.getElementById("saved-" + entry.run)?.focus(),
      );
      refresh();
    } catch (e) {
      setTiming({ start: now(), fixed: false });
      const detail = message(e);
      setError(
        detail === "Signature rejected."
          ? detail + " Review the amounts and sign again when ready."
          : detail,
      );
    } finally {
      setBusy("");
      setSaved(entries());
    }
  }
  const pending = existing.find(({ pending }) => {
    const form = pending?.form;
    return (
      form &&
      form.token === token &&
      form.people.length === people.length &&
      form.people.every(
        (p, i) => p.code === people[i].code && p.salary === people[i].salary,
      )
    );
  });
  return (
    <>
      <div className="page-title">
        <h1>Pay a team</h1>
      </div>
      {error && (
        <p role="alert" tabIndex={-1} ref={alert}>
          {error}
        </p>
      )}
      {retry && (
        <button disabled={!!busy} onClick={() => restoreForm(retry)}>
          Restore failed payroll
        </button>
      )}
      {existing
        .toSorted(
          (a, b) => Number(b.run === confirmed) - Number(a.run === confirmed),
        )
        .map((entry) => {
          const recorded = !entry.pending && recordedSchedule(entry);
          return (
            <section
              className="panel saved"
              key={entry.run}
              id={"saved-" + entry.run}
              tabIndex={-1}
            >
              <div className="row">
                <div className="actions">
                  <RunNumber id={entry.run} />
                </div>
                {entry.pending ? (
                  <span className="tag wait">
                    {expired.includes(entry.run)
                      ? "Funding expired"
                      : "Awaiting funding"}
                  </span>
                ) : (
                  <span className="tag">
                    Funded {recorded && "· " + recorded.total}
                  </span>
                )}
              </div>
              {entry.pending ? (
                <>
                  <p>
                    Check Stellar before retrying. This browser has saved the
                    payslips.
                  </p>
                  <div className="actions">
                    <button
                      disabled={!!busy}
                      onClick={async () => {
                        setError("");
                        setBusy("Checking run…");
                        if (await check(entry)) {
                          if (pending?.run === entry.run && stage === 2) {
                            setPeople([blank]);
                            setStage(0);
                          }
                          setConfirmed(entry.run);
                          refresh();
                        }
                        setBusy("");
                      }}
                    >
                      Check run
                    </button>
                    {expired.includes(entry.run) && (
                      <button
                        disabled={!!busy}
                        onClick={async () => {
                          setBusy("Checking expiry…");
                          await check(entry, true);
                          setBusy("");
                        }}
                      >
                        Remove expired entry and restore form
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="seam" />
                  <div className="row">
                    <h2>Private payslips</h2>
                    {entry.hash && (
                      <Explorer value={entry.hash}>
                        Funding transaction
                      </Explorer>
                    )}
                  </div>
                  <p>
                    Send each link privately to its owner. These links are saved
                    in this browser.
                  </p>
                  {entry.slips.map(({ name, data, mine }, i) => {
                    const url = location.origin + "/me" + data;
                    return (
                      <div className="delivery" key={i}>
                        <div className="row">
                          <b>{name}</b>
                          <div className="actions">
                            <a
                              className={mine ? "button primary" : undefined}
                              href={url}
                            >
                              {mine ? "Open my payslip" : "Open payslip"}
                            </a>
                            <CopyButton value={url} label="Copy link" />
                          </div>
                        </div>
                        {recorded && (
                          <details>
                            <summary>Recorded unlocks</summary>
                            {recorded.notes[i].map((note) => (
                              <div className="amount-line" key={note.index}>
                                <span>{date(note.unlockAt)}</span>
                                <b>
                                  {display(note.amount)} {entry.token}
                                </b>
                              </div>
                            ))}
                          </details>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </section>
          );
        })}
      <form
        className="grid payroll"
        onSubmit={(e) => {
          e.preventDefault();
          void advance();
        }}
      >
        <fieldset
          className="panel"
          disabled={!!busy}
          onChange={() => {
            if (!pending) setError("");
          }}
        >
          <ol className="steps">
            {steps.map((name, i) => (
              <li key={name} aria-current={stage === i ? "step" : undefined}>
                <span>{stage > i ? <Check size={16} /> : i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
          <div className="reveal" key={stage}>
            <h2 tabIndex={-1} ref={title}>
              {
                ["Who are you paying?", "Payment schedule", "Review payroll"][
                  stage
                ]
              }
            </h2>
            {stage === 0 && (
              <>
                <p>
                  Ask each person to use Copy pay code on Get paid. To try both
                  roles in this browser, add yourself.
                </p>
                <div className="row team-tools">
                  <label>
                    Token
                    <span className="token-select">
                      <Mark name={token} />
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
                    </span>
                  </label>
                  <div className="actions">
                    <button
                      type="button"
                      disabled={
                        team.length >= 32 ||
                        people.some((p) => !!myCode && p.code === myCode)
                      }
                      onClick={addMyself}
                    >
                      <UserPlus /> Add myself
                    </button>
                    <TeamImport
                      token={token}
                      capacity={32 - team.length}
                      onAdd={(rows) => setPeople([...team, ...rows])}
                    />
                  </div>
                </div>
                {token === "USDC" && (
                  <p>
                    Open the test wallet menu and choose Swap XLM for USDC to
                    get test funds.
                  </p>
                )}
                {people.map((person, i) => (
                  <div className="person" key={i}>
                    {(["name", "code", "salary"] as const).map((key) => (
                      <label key={key}>
                        {key === "code"
                          ? "Pay code"
                          : key === "salary"
                            ? "Salary"
                            : "Name"}
                        <span className="entry">
                          <input
                            required
                            maxLength={key === "name" ? 80 : 90}
                            inputMode={key === "salary" ? "decimal" : "text"}
                            value={person[key]}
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
                                  i === j
                                    ? { ...row, [key]: e.target.value }
                                    : row,
                                ),
                              )
                            }
                          />
                          {key === "salary" && (
                            <span aria-hidden="true">{token}</span>
                          )}
                        </span>
                      </label>
                    ))}
                    {people.length > 1 && (
                      <button
                        type="button"
                        aria-label={"Remove person " + (i + 1)}
                        onClick={() =>
                          setPeople(people.filter((_, j) => j !== i))
                        }
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="quiet"
                  disabled={people.length >= 32}
                  onClick={() => setPeople([...people, blank])}
                >
                  <Plus /> Add person
                </button>
              </>
            )}
            {stage === 1 && (
              <>
                <p>
                  Tranches divide each salary into payments, one per interval.
                  Allow at least 31 days for expiry.
                </p>
                <div className="fields">
                  <label>
                    Unlock tranches
                    <input
                      type="number"
                      min="1"
                      max="32"
                      required
                      value={count}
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
                {token === "XLM" && (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={earn}
                        onChange={(e) => setEarn(e.target.checked)}
                      />
                      <Mark name="Blend" /> Earn yield with Blend while locked
                    </label>
                    <small>
                      Blend adds a 0.0001 XLM rounding buffer. Pool losses can
                      reduce payouts. Any leftover buffer and yield return to
                      you on reclaim.
                    </small>
                  </>
                )}
                {scheduleError && !error && (
                  <p className="warning">{scheduleError}</p>
                )}
              </>
            )}
            {stage === 2 && (
              <>
                <p>
                  Check each employee and pay code before signing. The proof
                  confirms the notes add up to the payroll. Names and payslip
                  links stay in this browser.
                </p>
                {people.map((p, i) => (
                  <div key={i} className="review-person">
                    <div className="amount-line">
                      <b>{p.name}</b>
                      <b>
                        {p.salary} {token}
                      </b>
                    </div>
                    <code>{p.code}</code>
                  </div>
                ))}
              </>
            )}
            {stage > 0 && plan.parts && !scheduleError && (
              <Schedule
                people={people}
                parts={plan.parts}
                token={token}
                start={timing.start}
                fixed={timing.fixed}
                step={step}
                expires={BigInt(timing.start + duration)}
              />
            )}
          </div>
        </fieldset>
        <div className="checkout">
          <aside className="panel debit">
            <h2>Run total</h2>
            <div className="amount-line">
              <span>Payroll</span>
              <b>
                {plan.parts ? display(plan.total) + " " + token : "Pending"}
              </b>
            </div>
            {earn && (
              <div className="amount-line">
                <span>Blend buffer</span>
                <b>0.0001 XLM</b>
              </div>
            )}
            <div className="amount-line">
              <span>Network fees</span>
              <b>Extra in XLM</b>
            </div>
            <div className="seam" />
            <div className="debit-total">
              {plan.parts
                ? "Wallet pays " + display(deposit) + " " + token + " plus fees"
                : "Enter salaries to see the debit"}
            </div>
            <div className="meter" aria-hidden="true">
              {Array.from({ length: 32 }, (_, i) => (
                <i
                  key={i}
                  className={i < (plan.parts?.length ?? 0) ? "used" : ""}
                />
              ))}
            </div>
            <b aria-live="polite">{plan.parts?.length ?? "—"} of 32 notes</b>
            {plan.parts ? (
              <p>
                {plan.standard
                  ? "Standard amounts help different claims look alike."
                  : "Using exact tranche amounts. Distinctive amounts may identify someone."}
              </p>
            ) : (
              people.every((p) => p.salary) && (
                <p className="warning">{plan.error}</p>
              )
            )}
            {stage === 2 && (
              <>
                <p>
                  Claim amounts and destinations are public, and so is a wallet
                  that signs a claim.
                </p>
                {!wallet && <p>Choose a wallet above to sign once.</p>}
                {!!pending && (
                  <p>Check the saved run above before funding again.</p>
                )}
              </>
            )}
          </aside>
          <div className="dock">
            <Progress
              busy={busy}
              funding
              amount={display(deposit) + " " + token}
            />
            <div className="actions">
              {stage > 0 && (
                <button
                  disabled={!!busy}
                  type="button"
                  onClick={() => move(stage - 1)}
                >
                  Back
                </button>
              )}
              <span className="compact">
                {plan.parts
                  ? display(deposit) + " " + token + " + fees"
                  : "Pending"}
              </span>
              <button
                disabled={!!busy || (stage === 2 && !!pending)}
                className="primary"
                type="submit"
              >
                {
                  ["Continue to schedule", "Review payroll", "Prove and fund"][
                    stage
                  ]
                }{" "}
                <ArrowRight />
              </button>
            </div>
          </div>
        </div>
      </form>
    </>
  );
}
