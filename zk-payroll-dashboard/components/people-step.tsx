import { Plus, Trash2, UserPlus } from "lucide-react";
import { Mark } from "./mark";
import { TeamImport } from "./team-import";
import type { FundingForm } from "@/lib/journal";
import type { Token } from "@/lib/payroll";

export const blankPerson = { name: "", code: "", salary: "" };

export function PeopleStep({
  form: { people, token, myCode },
  update,
  onAddMyself,
}: {
  form: FundingForm;
  update: (patch: Partial<FundingForm>) => void;
  onAddMyself: () => void;
}) {
  const team = people.filter((p) => p.name || p.code || p.salary);
  return (
    <>
      <p>
        Ask each person to use Copy pay code on Get paid. To try both roles in
        this browser, add yourself.
      </p>
      <div className="row team-tools">
        <label>
          Token
          <span className="token-select">
            <Mark name={token} />
            <select
              value={token}
              onChange={(e) => {
                update({
                  token: e.target.value as Token,
                  earn: false,
                });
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
            onClick={onAddMyself}
          >
            <UserPlus /> Add myself
          </button>
          <TeamImport
            token={token}
            capacity={32 - team.length}
            onAdd={(rows) => update({ people: [...team, ...rows] })}
          />
        </div>
      </div>
      {token === "USDC" && (
        <p>
          Open the test wallet menu and choose Swap XLM for USDC to get test
          funds.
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
                    update({
                      people: people.map((row, j) =>
                        i === j ? { ...row, [key]: e.target.value } : row,
                      ),
                    })
                  }
                />
                {key === "salary" && <span aria-hidden="true">{token}</span>}
              </span>
            </label>
          ))}
          {people.length > 1 && (
            <button
              type="button"
              aria-label={"Remove person " + (i + 1)}
              onClick={() =>
                update({ people: people.filter((_, j) => j !== i) })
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
        onClick={() => update({ people: [...people, blankPerson] })}
      >
        <Plus /> Add person
      </button>
    </>
  );
}
