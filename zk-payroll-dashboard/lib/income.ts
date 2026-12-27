import { z } from "zod";
import { getRun, read, RunMissing, u256, u64, verifyClaim } from "./chain";
import { contract } from "./config";
import { fromFragment, toFragment, toHex } from "./encoding";
import {
  modulus,
  noteAmount,
  now,
  proofHex,
  proveClaim,
  secretValue,
  uint64,
  type Slip,
} from "./payroll";

export const audienceLimit = 100;
// 32 notes with the longest audience encode to 29,653 characters.
export const linkLimit = 32_000;

const schema = z.strictObject({
  version: z.literal(1),
  contract: z.string(),
  run: uint64,
  audience: z.string().min(1).max(audienceLimit),
  expiry: uint64,
  nonce: z.string().regex(/^[a-f0-9]{32}$/),
  notes: z
    .array(
      z.strictObject({
        nullifier: secretValue,
        amount: noteAmount,
        unlockAt: uint64,
        proof: proofHex,
      }),
    )
    .min(1)
    .max(32),
});
export type IncomeProof = z.infer<typeof schema>;

// The public input that binds each claim proof to this link.
export async function incomeHash({
  contract,
  run,
  audience,
  expiry,
  nonce,
}: Omit<IncomeProof, "version" | "notes">) {
  // Never claimable: claim() hashes XDR of (contract, run, payout), and this domain string separates the two.
  const data = JSON.stringify([
    "paymage:income:v1",
    contract,
    String(run),
    audience,
    String(expiry),
    nonce,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(data),
  );
  return BigInt("0x" + toHex(new Uint8Array(digest))) % modulus;
}

// chosen holds positions in slip.notes. Each note takes a proof of its own.
export async function createProof(
  {
    slip,
    nullifiers,
    secret,
  }: { slip: Slip; nullifiers: bigint[]; secret: bigint },
  chosen: number[],
  { audience, expiry }: Pick<IncomeProof, "audience" | "expiry">,
  signal: AbortSignal,
  onNote: (position: number) => void,
): Promise<IncomeProof> {
  const header = {
    version: 1 as const,
    contract,
    run: slip.run,
    audience,
    expiry,
    nonce: toHex(crypto.getRandomValues(new Uint8Array(16))),
  };
  const payoutHash = await incomeHash(header);
  const notes = [];
  for (const [i, position] of chosen.entries()) {
    signal.throwIfAborted();
    onNote(i + 1);
    const note = slip.notes[position];
    const nullifier = nullifiers[position];
    const proof = await proveClaim(slip, note, secret, nullifier, payoutHash);
    const { amount, unlockAt } = note;
    notes.push({ nullifier, amount, unlockAt, proof });
  }
  return { ...header, notes };
}

export const encodeProof = (proof: IncomeProof) => toFragment(proof);

export function parseProof(hash: string, contract: string, time = now()) {
  let proof: IncomeProof;
  try {
    proof = schema.parse(fromFragment(hash, linkLimit));
    if (
      proof.contract !== contract ||
      new Set(proof.notes.map((n) => n.nullifier)).size !== proof.notes.length
    )
      throw Error();
  } catch {
    throw Error("This link is damaged or uses another payroll contract.");
  }
  if (proof.expiry <= BigInt(time))
    throw Error("This link has expired. Ask for a new one.");
  return proof;
}

// null: the chain contradicts the link. Throws when the check could not run.
export async function checkProof(
  proof: IncomeProof,
  onNote?: (position: number) => void,
) {
  const run = await getRun(proof.run).catch((error) => {
    if (error instanceof RunMissing) return null;
    throw error;
  });
  if (!run) return null;
  const payoutHash = await incomeHash(proof);
  const spent: boolean[] = [];
  for (const [i, note] of proof.notes.entries()) {
    onNote?.(i + 1);
    const valid = await verifyClaim(note.proof, [
      run.notes_root,
      note.nullifier,
      note.amount,
      note.unlockAt,
      payoutHash,
    ]);
    if (!valid) return null;
    spent.push(await read("is_spent", u64(proof.run), u256(note.nullifier)));
  }
  return { run, spent };
}
