import { xdr } from "@stellar/stellar-sdk";
import {
  address,
  fundingId,
  i128,
  proofVal,
  RunExists,
  submit,
  u256,
  u64,
  type Stage,
} from "./chain";
import { date, message } from "./format";
import {
  createEntry,
  discard,
  save,
  type Entry,
  type FundingForm,
} from "./journal";
import {
  baseUnits,
  display,
  earnBuffer,
  hashes,
  now,
  parseAmount,
  prepare,
  prove,
  readCode,
  split,
} from "./payroll";
import { TransactionFailed } from "./stellar/transactions";
import { account, tokens, type Wallet } from "./wallet";

export const failedMessage =
  "Funding transaction failed. Review the form and try again.";

export function planNotes({ people, token, count }: FundingForm) {
  try {
    const salaries = people.map((p) => parseAmount(p.salary, token));
    return {
      ...split(salaries, token, Number(count)),
      total: salaries.reduce((sum, n) => sum + n, 0n),
    };
  } catch (e) {
    return { error: message(e), total: 0n, parts: undefined, standard: false };
  }
}
type Parts = ReturnType<typeof split>["parts"];

// Seconds between unlocks and until expiry, and what is wrong with them.
export function planTimes(form: FundingForm) {
  const interval = Number(form.interval);
  const expiry = Number(form.expiry);
  const step = interval * (form.days ? 86400 : 60);
  const duration = expiry * 86400;
  const valid =
    Number.isInteger(interval) &&
    interval >= 1 &&
    interval <= 5256000 &&
    Number.isInteger(expiry) &&
    expiry >= 31 &&
    expiry <= 3650;
  const error = !valid
    ? "Enter a whole interval from 1 to 5256000 and an expiry from 31 to 3650 days."
    : step * (Number(form.count) - 1) >= duration
      ? "All tranches must unlock before expiry."
      : "";
  return { step, duration, error };
}

// What leaves the wallet, before network fees.
export const depositOf = (total: bigint, earn: boolean) =>
  total + (earn ? earnBuffer : 0n);

// Funds a run and saves its payslips before the wallet signs. When uncertain,
// the run may be funded, so check the saved entry before trying again.
export async function fundRun(
  wallet: Wallet,
  form: FundingForm,
  { parts, total }: { parts: Parts; total: bigint },
  onStart: (start: number) => void,
  onStage: (stage: Stage) => void,
): Promise<{ entry: Entry; uncertain: boolean }> {
  const { people, token, earn } = form;
  const { step, duration } = planTimes(form);
  const deposit = depositOf(total, earn);
  const owners = await Promise.all(people.map((p) => readCode(p.code.trim())));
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
  onStart(start);
  const expires = BigInt(start + duration);
  if (start + step * (Number(form.count) - 1) >= expires)
    throw Error("All tranches must unlock before expiry.");
  const { inputs, drafts } = prepare(
    await hashes(),
    owners,
    parts,
    start,
    step,
  );
  const root = inputs.notesRoot;
  const id = await fundingId(wallet.address, root);
  const entry = createEntry(id, wallet.address, root, form, drafts);
  onStage("proof");
  const proof = await prove("Fund", inputs);
  onStage("prepare");
  const summary =
    "Fund run #" +
    id +
    " with " +
    display(deposit) +
    " " +
    token +
    (earn ? " including the 0.0001 XLM Blend buffer." : ".") +
    "\nFirst unlock fixed at " +
    date(BigInt(start)) +
    (Number(form.count) > 1
      ? ". Signing delays can leave several payments ready at confirmation."
      : ".") +
    " Claims require confirmed funding. Expires " +
    date(expires) +
    ".";
  let pending: Entry | undefined;
  try {
    const { hash } = await submit(
      wallet,
      "fund",
      [
        address(wallet.address),
        address(tokens[token]),
        proofVal(proof),
        u256(root),
        i128(total),
        u64(expires),
        xdr.ScVal.scvBool(earn),
      ],
      summary,
      {
        beforeSign: (hash, maxTime) => {
          pending = { ...entry, hash, pending: { ...entry.pending, maxTime } };
          save(pending);
          onStage("signature");
        },
        onRejected: () => {
          if (pending) discard(pending);
          pending = undefined;
        },
        onSigned: () => onStage("ledger"),
      },
    );
    save({ ...entry, hash, pending: undefined });
    return { entry, uncertain: false };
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
    return { entry: pending, uncertain: true };
  }
}
