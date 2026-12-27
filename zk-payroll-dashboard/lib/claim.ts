import {
  claimArgs,
  getRun,
  payout,
  read,
  submit,
  u256,
  u64,
  type Run,
} from "./chain";
import { contract } from "./config";
import {
  display,
  hashes,
  parseSlip,
  proveClaim,
  validate,
  type Slip,
} from "./payroll";
import { RelayError, relayClaim } from "./relay";
import { TransactionFailed } from "./stellar/transactions";
import { checkDestination, type Wallet } from "./wallet";

// A payslip checked against its run on Stellar. nullifiers and spent follow the
// order of slip.notes.
export type OpenPayslip = {
  slip: Slip;
  run: Run;
  nullifiers: bigint[];
  spent: boolean[];
  burns: Record<string, string>;
};

// Holds the Stellar transaction that burned a note's USDC for Base.
const burnKey = (run: bigint, nullifier: bigint) =>
  "burn:" + contract + ":" + run + ":" + nullifier;

export async function openPayslip(
  hash: string,
  secret: bigint,
): Promise<OpenPayslip> {
  const slip = parseSlip(hash, contract);
  const run = await getRun(slip.run);
  const nullifiers = validate(
    await hashes(),
    slip,
    secret,
    run.notes_root,
    run.token,
  );
  const spent: boolean[] = [];
  for (const n of nullifiers)
    spent.push(await read("is_spent", u64(slip.run), u256(n)));
  const burns: Record<string, string> = {};
  if (run.token === "USDC" && spent.some(Boolean)) {
    for (const n of nullifiers) {
      const saved = localStorage.getItem(burnKey(slip.run, n));
      if (saved) burns[String(n)] = saved;
    }
  }
  return { slip, run, nullifiers, spent, burns };
}

// Claims one note and returns the transaction hash. Without a signer the claim
// goes through the relayer: the contract needs no signature. From the "ledger"
// stage on, a failure may still mean the note was paid.
export async function claimNote(
  { slip, run, nullifiers }: OpenPayslip,
  position: number,
  secret: bigint,
  { base, destination }: { base: boolean; destination: string },
  signer: Wallet | undefined,
  onStage: (stage: "proof" | "prepare" | "signature" | "ledger") => void,
) {
  const note = slip.notes[position];
  const nullifier = nullifiers[position];
  const recipient = payout(base, destination);
  if (!base) await checkDestination(destination, run.token, note.amount);
  const payoutHash = await read("payout_hash", u64(slip.run), recipient);
  onStage("proof");
  const proof = await proveClaim(slip, note, secret, nullifier, payoutHash);
  const request = {
    run: slip.run,
    proof,
    nullifier,
    amount: note.amount,
    unlockAt: note.unlockAt,
    payout: { base, destination },
  };

  const key = burnKey(slip.run, nullifier);
  const earlierBurn = localStorage.getItem(key);
  let burnSaved = false;
  // Saved before confirmation: a lost answer must not lose the hash.
  const saveBurn = (hash: string) => {
    if (!base) return;
    localStorage.setItem(key, hash);
    burnSaved = true;
  };
  let hash: string;
  try {
    if (!signer) {
      onStage("ledger");
      hash = await relayClaim(request, saveBurn);
    } else {
      onStage("prepare");
      const summary =
        "Claim " +
        display(note.amount) +
        " " +
        run.token +
        " from run #" +
        slip.run +
        " to " +
        (base ? "Base Sepolia via CCTP" : "Stellar Testnet") +
        "\n" +
        destination;
      ({ hash } = await submit(signer, "claim", claimArgs(request), summary, {
        beforeSign: () => onStage("signature"),
        onSigned: (hash) => {
          saveBurn(hash);
          onStage("ledger");
        },
      }));
    }
  } catch (error) {
    const failed =
      error instanceof TransactionFailed ||
      (error instanceof RelayError && error.kind === "refused");
    // An earlier burn with a lost answer may still have landed.
    if (burnSaved && failed) {
      if (earlierBurn) localStorage.setItem(key, earlierBurn);
      else localStorage.removeItem(key);
    }
    throw error;
  }
  if (!base) localStorage.removeItem(key);
  return hash;
}
