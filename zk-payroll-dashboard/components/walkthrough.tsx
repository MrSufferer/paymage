"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import { useHydrated } from "./shell";
import { employeeKey } from "@/lib/payroll";

const seen = "paymage:walkthrough";
const steps = [
  [
    "Employer · Prepare the team",
    "Ask each person for a pay code, or use Add myself to try both roles here. Enter a salary in XLM or USDC.",
  ],
  [
    "Employer · Fund one total",
    "Choose when pay unlocks. Review the wallet debit, create a proof and sign. Send each private payslip link to its owner.",
  ],
  [
    "Employee · Set up access",
    "On Get paid, back up your secret. Share only your pay code with your employer. Open their link in the same browser.",
  ],
  [
    "Employee · Claim a note",
    "Choose a destination and claim each ready note. Claim amounts and destinations are public, and so is a wallet that signs a claim. Follow the run link to check the receipt.",
  ],
];

export function Walkthrough({ manual = false }: { manual?: boolean }) {
  const hydrated = useHydrated();
  return hydrated ? <Steps manual={manual} /> : null;
}

function Steps({ manual }: { manual: boolean }) {
  const [step, setStep] = useState<number | null>(() => {
    if (manual || location.hash) return null;
    try {
      if (
        localStorage.getItem(seen) ||
        localStorage.getItem(employeeKey) ||
        localStorage.getItem("paymage:test-wallet") ||
        Object.keys(localStorage).some((key) => key.startsWith("paymage:fund:"))
      )
        return null;
      return 0;
    } catch {
      return null;
    }
  });
  const reopen = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step === null) return;
    try {
      localStorage.setItem(seen, "1");
    } catch {
      // The guide remains available even when the browser blocks storage.
    }
  }, [step]);

  const interacted = useRef(false);
  useLayoutEffect(() => {
    if (interacted.current)
      (step === null ? reopen : heading).current?.focus({
        preventScroll: true,
      });
  }, [step]);
  function show(index: number | null) {
    interacted.current = true;
    setStep(index);
  }
  if (step === null)
    return (
      <button className="quiet" ref={reopen} onClick={() => show(0)}>
        <BookOpen /> Start walkthrough
      </button>
    );
  return (
    <section className="tour" aria-label="Payroll walkthrough">
      <div aria-live="polite">
        <h2 tabIndex={-1} ref={heading}>
          {steps[step][0]}
        </h2>
        <p>{steps[step][1]}</p>
      </div>
      <div className="actions">
        <small>
          {step + 1} of {steps.length}
        </small>
        <button className="quiet" onClick={() => show(null)}>
          Skip
        </button>
        {step > 0 && <button onClick={() => show(step - 1)}>Previous</button>}
        <button
          onClick={() => show(step === steps.length - 1 ? null : step + 1)}
        >
          {step === steps.length - 1 ? "Finish" : "Next"}
          <ChevronRight />
        </button>
      </div>
    </section>
  );
}
