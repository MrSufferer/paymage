import { z } from "zod";
import { fromFragment, toFragment } from "./encoding";

export type Token = "XLM" | "USDC";
export const unit = 10_000_000n;
export const earnBuffer = 1_000n;
const limit = 1n << 50n;
export const modulus =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;
export const now = () => Math.floor(Date.now() / 1000);

export function baseUnits(text: string) {
  if (!/^\d{1,12}(\.\d{1,7})?$/.test(text))
    throw Error("Enter a salary with up to 7 decimals.");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * unit + BigInt(fraction.padEnd(7, "0"));
}

export function parseAmount(text: string, token: Token) {
  const amount = baseUnits(text);
  if (!amount) throw Error("Salary must be positive.");
  if (token === "USDC" && amount % 10n)
    throw Error("Use at most 6 decimals for Circle USDC.");
  return amount;
}

export function display(amount: bigint) {
  const fraction = (amount % unit)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");
  return String(amount / unit) + (fraction ? "." + fraction : "");
}

export function split(salaries: bigint[], token: Token, count: number) {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    !salaries.length ||
    salaries.length * count > 32
  ) {
    throw Error("Use 1–32 notes. Reduce people or tranches.");
  }
  const step = token === "USDC" ? 10n : 1n;
  const exact = salaries.flatMap((salary, person) => {
    if (salary % step || salary < step * BigInt(count))
      throw Error("Salary cannot cover these tranches.");
    const units = salary / step;
    return Array.from({ length: count }, (_, tranche) => {
      const extra = BigInt(tranche) < units % BigInt(count) ? 1n : 0n;
      const amount = (units / BigInt(count) + extra) * step;
      if (amount >= limit) throw Error("Tranche too large. Add more tranches.");
      return { person, tranche, amount };
    });
  });
  const standard: typeof exact = [];
  for (const item of exact) {
    let remaining = item.amount;
    for (const denomination of [1000n, 500n, 100n, 50n, 10n, 5n, 1n]) {
      const amount = denomination * unit;
      while (remaining >= amount && standard.length <= 32) {
        standard.push({ ...item, amount });
        remaining -= amount;
      }
    }
    if (remaining || standard.length > 32)
      return { parts: exact, standard: false };
  }
  return { parts: standard, standard: true };
}

function scalar(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  bytes[0] &= 63;
  const value = bytes.reduce((n, byte) => n * 256n + BigInt(byte), 0n);
  return value && value < modulus ? value : scalar();
}

export async function payCode(pk: bigint) {
  const body = "pm1" + pk.toString(16).padStart(64, "0");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return body + new DataView(digest).getUint32(0).toString(16).padStart(8, "0");
}
export async function readCode(code: string) {
  if (/^pm1[a-f0-9]{72}$/.test(code)) {
    const pk = BigInt("0x" + code.slice(3, 67));
    if (pk && pk < modulus && code === (await payCode(pk))) return pk;
  }
  throw Error("Invalid pay code. Copy the whole code from Get paid.");
}

export const employeeKey = "paymage:employee";
export type Identity = { secret: bigint; code: string };

export async function identity(value: string): Promise<Identity> {
  const secret = secretValue.parse(value);
  return { secret, code: await payCode((await hashes()).owner(secret)) };
}

export async function localIdentity() {
  const saved = localStorage.getItem(employeeKey);
  if (saved) return identity(saved);
  const secret = String(scalar());
  localStorage.setItem(employeeKey, secret);
  return identity(secret);
}

const decimal = z
  .string()
  .regex(/^(0|[1-9]\d{0,76})$/)
  .transform(BigInt);
export const field = decimal.pipe(z.bigint().lt(modulus));
export const noteAmount = decimal.pipe(z.bigint().positive().lt(limit));
export const secretValue = field.pipe(z.bigint().positive());
export const uint64 = decimal.pipe(z.bigint().lt(1n << 64n));
// A Groth16 proof as Soroban takes it: A, B and C, uncompressed.
export const proofHex = z.string().regex(/^[a-f0-9]{512}$/);
const slipSchema = z.strictObject({
  contract: z.string(),
  run: uint64,
  leaves: z.array(field).length(32),
  notes: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(31),
        amount: noteAmount,
        unlockAt: uint64,
        salt: secretValue,
      }),
    )
    .min(1)
    .max(32),
});
export type Slip = z.infer<typeof slipSchema>;
export type Draft = Omit<Slip, "run" | "contract">;

export const fragment = (slip: Slip) => toFragment(slip);

export function parseSlip(hash: string, contract: string): Slip {
  try {
    const slip = slipSchema.parse(fromFragment(hash, 16_000));
    if (
      !contract ||
      slip.contract !== contract ||
      new Set(slip.notes.map((n) => n.index)).size !== slip.notes.length ||
      new Set(slip.notes.map((n) => n.salt)).size !== slip.notes.length
    )
      throw Error();
    return slip;
  } catch {
    throw Error(
      "Invalid payslip or wrong payroll contract. Ask for a new link.",
    );
  }
}

type Zk = typeof import("../public/zk/notes.js");
let loading: Promise<Zk> | undefined;
export async function hashes(): Promise<Zk> {
  const url = "/zk/notes.js";
  loading ??= import(/* webpackIgnore: true */ url)
    .then(async (zk) => {
      await zk.ready();
      return zk;
    })
    .catch((error) => {
      loading = undefined; // let the next call try again
      throw error;
    });
  return loading;
}

export function prepare(
  zk: Zk,
  owners: bigint[],
  parts: ReturnType<typeof split>["parts"],
  start: number,
  interval: number,
) {
  const notes = parts.map(({ person, tranche, amount }) => ({
    person,
    amount,
    ownerPk: owners[person],
    salt: scalar(),
    unlockAt: BigInt(start + tranche * interval),
  }));
  // Pad before the shuffle, each with its own salt: identical trailing leaves
  // would tell every employee how many notes in the run are real.
  while (notes.length < 32)
    notes.push({
      person: -1,
      amount: 0n,
      ownerPk: 0n,
      salt: scalar(),
      unlockAt: 0n,
    });
  for (let i = notes.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [notes[i], notes[j]] = [notes[j], notes[i]];
  }
  const { inputs, leaves } = zk.funding(notes);
  const drafts: Draft[] = owners.map((_, person) => ({
    leaves,
    notes: notes.flatMap((note, index) =>
      note.person === person
        ? [
            {
              index,
              salt: note.salt,
              amount: note.amount,
              unlockAt: note.unlockAt,
            },
          ]
        : [],
    ),
  }));
  return { inputs, drafts };
}

export function validate(
  zk: Zk,
  slip: Slip,
  secret: bigint,
  root: bigint,
  token: Token,
) {
  if (zk.tree(slip.leaves).notesRoot !== root)
    throw Error("Payslip does not match this run.");
  const ownerPk = zk.owner(secret);
  return slip.notes.map((note) => {
    const commitment = zk.leaf({ ...note, ownerPk });
    if (commitment !== slip.leaves[note.index])
      throw Error(
        "This payslip belongs to someone else or was changed. Restore the matching backup.",
      );
    if (token === "USDC" && note.amount % 10n)
      throw Error("Invalid Circle amount.");
    return zk.spentKey(secret, commitment) as bigint;
  });
}

export function prove(circuit: "Fund" | "Claim", inputs: object) {
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker("/zk/worker.js", { type: "module" });
    worker.onerror = () => {
      worker.terminate();
      reject(
        Error("Could not start the browser prover. Reload and try again."),
      );
    };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error)
        reject(Error("Local proof failed. Reload and try again."));
      else resolve(data.proof);
    };
    worker.postMessage({ circuit, inputs });
  });
}

// payoutHash decides what the proof is good for: a payout or an income proof.
export async function proveClaim(
  slip: Slip,
  { index, amount, unlockAt, salt }: Slip["notes"][number],
  secret: bigint,
  nullifier: bigint,
  payoutHash: bigint,
) {
  const path = (await hashes()).tree(slip.leaves, index);
  return prove("Claim", {
    ...path,
    amount,
    unlockAt,
    salt,
    secret,
    nullifier,
    payoutHash,
  });
}
