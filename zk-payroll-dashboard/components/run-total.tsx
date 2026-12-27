import { depositOf, type planNotes } from "@/lib/funding";
import type { FundingForm } from "@/lib/journal";
import { display } from "@/lib/payroll";

export function RunTotal({
  form: { people, token, earn },
  plan,
  children,
}: {
  form: FundingForm;
  plan: ReturnType<typeof planNotes>;
  children: React.ReactNode;
}) {
  const deposit = depositOf(plan.total, earn);
  return (
    <aside className="panel">
      <h2>Run total</h2>
      <div className="amount-line">
        <span>Payroll</span>
        <b>{plan.parts ? display(plan.total) + " " + token : "Pending"}</b>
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
          <i key={i} className={i < (plan.parts?.length ?? 0) ? "used" : ""} />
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
        people.every((p) => p.salary) && <p className="warning">{plan.error}</p>
      )}
      {children}
    </aside>
  );
}
