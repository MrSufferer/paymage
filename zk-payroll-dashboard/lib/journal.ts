import { recover } from "./chain";
import { contract } from "./config";
import { fragment, parseSlip, type Draft } from "./payroll";

const prefix = "paymage:fund:" + contract + ":";
export type Entry = {
  hash: string;
  run?: string;
  slips: { name: string; data: string }[];
};

export function save(hash: string, names: string[], drafts: Draft[]) {
  const slips = drafts.map((draft, i) => ({
    name: names[i],
    data: fragment({ ...draft, contract, run: 0n }),
  }));
  localStorage.setItem(prefix + hash, JSON.stringify({ hash, slips }));
}

export function discard(hash: string) {
  localStorage.removeItem(prefix + hash);
}

export function entries(): Entry[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => JSON.parse(localStorage.getItem(key)!));
}

export async function attach(entry: Entry, run?: bigint) {
  const id = run ?? (await recover(entry.hash));
  if (id === undefined)
    throw Error(
      "Funding result unknown. Check again before funding another run.",
    );
  const slips = entry.slips.map(({ name, data }) => ({
    name,
    data: fragment({ ...parseSlip(data, contract), run: id }),
  }));
  localStorage.setItem(
    prefix + entry.hash,
    JSON.stringify({ ...entry, run: String(id), slips }),
  );
}
