import type { Claim, RunHistory } from "./chain";
import record from "./saved-run.json";

type Saved = {
  run: string;
  fundingHash: string;
  claims: {
    ledger: number;
    amount: string;
    destination: string;
    hash: string;
    nullifier: string;
  }[];
};

// Testnet RPC drops events after about 7 days. saved-run.json holds what it
// returned for the featured run, so that run's page keeps its claim list.
export function withSaved(
  id: string,
  history: RunHistory,
  saved: Saved = record,
) {
  const marked = new Set<string>();
  if (id !== saved.run) return { ...history, saved: marked };
  const live = new Set(history.claims.map((claim) => claim.nullifier));
  const missing = saved.claims
    .filter((claim) => !live.has(BigInt(claim.nullifier)))
    .map((claim): Claim => {
      marked.add(claim.hash);
      return {
        ...claim,
        amount: BigInt(claim.amount),
        nullifier: BigInt(claim.nullifier),
      };
    });
  return {
    fundingHash: history.fundingHash ?? saved.fundingHash,
    claims: [...history.claims, ...missing].sort((a, b) => a.ledger - b.ledger),
    saved: marked,
  };
}
