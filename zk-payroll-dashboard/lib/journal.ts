import { fundingTransaction, getRun, RunMissing } from "./chain";
import { contract } from "./config";
import { fragment, type Draft, type Token } from "./payroll";

const prefix = "paymage:fund:" + contract + ":";
export type FundingForm = {
  people: { name: string; code: string; salary: string }[];
  token: Token;
  count: string;
  interval: string;
  days: boolean;
  expiry: string;
  earn: boolean;
  myCode: string;
};
export type Entry = {
  hash?: string;
  token?: Token;
  run: string;
  pending?: {
    employer: string;
    root: string;
    maxTime?: string;
    form?: FundingForm;
  };
  slips: { name: string; data: string; mine?: boolean }[];
};

export function createEntry(
  run: bigint,
  employer: string,
  root: bigint,
  form: FundingForm,
  drafts: Draft[],
) {
  const slips = drafts.map((draft, i) => ({
    name: form.people[i].name,
    mine: !!form.myCode && form.people[i].code === form.myCode,
    data: fragment({ ...draft, contract, run }),
  }));
  return {
    run: String(run),
    token: form.token,
    pending: { employer, root: String(root), form },
    slips,
  };
}

export function save(entry: Entry) {
  localStorage.setItem(prefix + entry.run, JSON.stringify(entry));
}

export function discard(entry: Entry) {
  const key = prefix + entry.run;
  const current: Entry | null = JSON.parse(localStorage.getItem(key) ?? "null");
  if (current?.pending && current.hash === entry.hash)
    localStorage.removeItem(key);
}

export function entries(): Entry[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => JSON.parse(localStorage.getItem(key)!))
    .filter((entry) => entry?.run !== undefined);
}

export async function checkFunding(
  entry: Entry,
): Promise<"funded" | "expired" | "failed"> {
  if (!entry.pending) return "funded";
  let run;
  try {
    run = await getRun(BigInt(entry.run));
  } catch (error) {
    const tx = entry.hash
      ? await fundingTransaction(entry.hash).catch(() => undefined)
      : undefined;
    if (tx?.status === "FAILED") return "failed";
    // Require a closed ledger past the signed time bound and a contract read
    // at least that recent. A local clock or failed RPC cannot prove expiry.
    const maxTime = Number(entry.pending.maxTime);
    if (
      tx?.status === "NOT_FOUND" &&
      maxTime > 0 &&
      tx.latestLedgerCloseTime > maxTime &&
      error instanceof RunMissing &&
      error.ledger >= tx.latestLedger
    )
      return "expired";
    throw Error(
      "Funding result unknown. Check the saved run again before retrying.",
    );
  }
  if (
    run.employer !== entry.pending.employer ||
    run.notes_root !== BigInt(entry.pending.root)
  )
    throw Error("This run ID belongs to a different payroll.");
  save({ ...entry, pending: undefined });
  return "funded";
}
