import { Mark } from "./mark";
import type { FundingForm } from "@/lib/journal";

export function ScheduleStep({
  form: { token, count, interval, days, expiry, earn },
  update,
  warning,
}: {
  form: FundingForm;
  update: (patch: Partial<FundingForm>) => void;
  warning: string;
}) {
  return (
    <>
      <p>
        Tranches divide each salary into payments, one per interval. Allow at
        least 31 days for expiry.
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
            onChange={(e) => update({ count: e.target.value })}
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
            onChange={(e) => update({ interval: e.target.value })}
          />
        </label>
        <label>
          Unit
          <select
            value={days ? "Days" : "Minutes"}
            onChange={(e) => update({ days: e.target.value === "Days" })}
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
            onChange={(e) => update({ expiry: e.target.value })}
          />
        </label>
      </div>
      {token === "XLM" && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={earn}
              onChange={(e) => update({ earn: e.target.checked })}
            />
            <Mark name="Blend" /> Earn yield with Blend while locked
          </label>
          <small>
            Blend adds a 0.0001 XLM rounding buffer. Pool losses can reduce
            payouts. Any leftover buffer and yield return to you on reclaim.
          </small>
        </>
      )}
      {warning && <p className="warning">{warning}</p>}
    </>
  );
}
