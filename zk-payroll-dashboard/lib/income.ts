import { z } from "zod";
import { getRun, read, RunMissing, u256, u64, verifyClaim } from "./chain";
import { modulus, now, runId, secretValue, serialize } from "./payroll";

export const audienceLimit = 100;
// 32 notes with the longest audience encode to 29,653 characters.
export const linkLimit = 32_000;

const schema = z.strictObject({
  version: z.literal(1),
  contract: z.string(),
  run: runId,
  audience: z.string().min(1).max(audienceLimit),
  expiry: runId,
  nonce: z.string().regex(/^[a-f0-9]{32}$/),
  notes: z
    .array(
      z.strictObject({
        nullifier: secretValue,
        amount: runId.pipe(
          z
            .bigint()
            .positive()
            .lt(1n << 50n),
        ),
        unlockAt: runId,
        proof: z.string().regex(/^[a-f0-9]{512}$/),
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
  const hex = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return BigInt("0x" + hex) % modulus;
}

export function encodeProof(proof: IncomeProof) {
  const bytes = new TextEncoder().encode(serialize(proof));
  return (
    "#" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("/", "_")
      .replaceAll("+", "-")
      .replace(/=+$/, "")
  );
}

export function parseProof(hash: string, contract: string, time = now()) {
  let proof: IncomeProof;
  try {
    if (hash.length > linkLimit || !/^#[\w-]+$/.test(hash)) throw Error();
    const binary = atob(
      hash.slice(1).replaceAll("_", "/").replaceAll("-", "+"),
    );
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (c) => c.charCodeAt(0)),
    );
    proof = schema.parse(JSON.parse(text));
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
