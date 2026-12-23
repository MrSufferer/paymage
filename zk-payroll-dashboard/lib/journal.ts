import { getRun } from "./chain";
import { contract } from "./config";
import { fragment, type Draft } from "./payroll";

const prefix = "paymage:fund:" + contract + ":";
export type Entry = {
  hash?: string;
  run: string;
  pending?: { employer: string; root: string };
  slips: { name: string; data: string; mine?: boolean }[];
};

export function createEntry(
  run: bigint,
  employer: string,
  root: bigint,
  names: string[],
  drafts: Draft[],
): Entry {
  const slips = drafts.map((draft, i) => ({
    name: names[i],
    data: fragment({ ...draft, contract, run }),
  }));
  return { run: String(run), pending: { employer, root: String(root) }, slips };
}

export function save(entry: Entry) {
  localStorage.setItem(prefix + entry.run, JSON.stringify(entry));
}

export function discard(entry: Entry) {
  localStorage.removeItem(prefix + entry.run);
}

export function entries(): Entry[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => JSON.parse(localStorage.getItem(key)!))
    .filter((entry) => entry?.run !== undefined);
}

export async function checkFunding(entry: Entry) {
  if (!entry.pending) return;
  const run = await getRun(BigInt(entry.run)).catch(() => {
    throw Error(
      "Funding result unknown. Check the saved run again before retrying.",
    );
  });
  if (
    run.employer !== entry.pending.employer ||
    run.notes_root !== BigInt(entry.pending.root)
  )
    throw Error("This run ID belongs to a different payroll.");
  save({ ...entry, pending: undefined });
}
