"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { PeopleStep, blankPerson } from "@/components/people-step";
import { Progress } from "@/components/progress";
import { RunTotal } from "@/components/run-total";
import { SavedRun } from "@/components/saved-run";
import { Schedule } from "@/components/schedule";
import { ScheduleStep } from "@/components/schedule-step";
import { useHydrated } from "@/components/hooks";
import { useWallet } from "@/components/shell";
import { message } from "@/lib/format";
import {
  depositOf,
  failedMessage,
  fundRun,
  planNotes,
  planTimes,
} from "@/lib/funding";
import {
  checkFunding,
  discard,
  entries,
  type Entry,
  type FundingForm,
} from "@/lib/journal";
import { display, localIdentity, now } from "@/lib/payroll";
import { validatePerson } from "@/lib/team";

const blankForm: FundingForm = {
  people: [blankPerson],
  token: "XLM",
  count: "1",
  interval: "5",
  days: false,
  expiry: "31",
  earn: false,
  myCode: "",
};

export default function Pay() {
  const { wallet, refresh } = useWallet();
  const [form, setForm] = useState(blankForm);
  const { people, token, earn } = form;
  const update = (patch: Partial<FundingForm>) =>
    setForm((current) => ({ ...current, ...patch }));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const hydrated = useHydrated();
  const [saved, setSaved] = useState<Entry[]>();
  const [expired, setExpired] = useState<string[]>([]);
  const [retry, setRetry] = useState<FundingForm>();
  const [stage, setStage] = useState(0);
  const [timing, setTiming] = useState({ start: 0, fixed: false });
  const title = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [confirmed, setConfirmed] = useState("");
  const steps = ["People", "Schedule", "Review"];
  const existing = saved ?? (hydrated ? entries() : []);
  const plan = planNotes(form);

  const deposit = depositOf(plan.total, earn);
  const { step, duration, error: scheduleError } = planTimes(form);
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
        update({
          people: people.map((p) => ({
            ...p,
            code: p.code.trim(),
            name: p.name.trim(),
          })),
        });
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
    setForm(form);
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
      const index = people.findIndex((p) => !p.code && !p.name && !p.salary);
      update({
        myCode: code,
        people:
          index < 0
            ? [...people, { ...blankPerson, code }]
            : people.map((p, i) => (i === index ? { ...p, code } : p)),
      });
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
      const { entry, uncertain } = await fundRun(
        wallet,
        form,
        plan,
        (start) => setTiming({ start, fixed: true }),
        setBusy,
      );
      if (uncertain && !(await check(entry))) return;
      update({ people: [blankPerson] });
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

  async function checkSaved(entry: Entry) {
    setError("");
    setBusy("Checking run…");
    if (await check(entry)) {
      if (pending?.run === entry.run && stage === 2) {
        update({ people: [blankPerson] });
        setStage(0);
      }
      setConfirmed(entry.run);
      refresh();
    }
    setBusy("");
  }

  async function removeExpired(entry: Entry) {
    setBusy("Checking expiry…");
    await check(entry, true);
    setBusy("");
  }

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
        .map((entry) => (
          <SavedRun
            key={entry.run}
            entry={entry}
            expired={expired.includes(entry.run)}
            disabled={!!busy}
            onCheck={() => checkSaved(entry)}
            onRemove={() => removeExpired(entry)}
          />
        ))}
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
              <PeopleStep form={form} update={update} onAddMyself={addMyself} />
            )}
            {stage === 1 && (
              <ScheduleStep
                form={form}
                update={update}
                warning={error ? "" : scheduleError}
              />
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
          <RunTotal form={form} plan={plan}>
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
          </RunTotal>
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
