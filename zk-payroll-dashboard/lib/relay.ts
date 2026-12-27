import { confirmTransaction, type ClaimCall } from "./chain";
import { serialize } from "./encoding";
import { TransactionFailed } from "./stellar/transactions";

const messages = {
  bad_input:
    "The server rejected the claim request. Check the destination and try again.",
  refused:
    "The claim was refused and this request paid nothing. The note may already have been claimed, or be locked or expired. Refresh notes to check.",
  unavailable:
    "Claiming without a wallet isn't available right now. Sign with a wallet instead, or try again later.",
  unknown:
    "We couldn't confirm whether this claim was paid. Refresh notes before trying again.",
};
export type RelayFailure = keyof typeof messages;

export class RelayError extends Error {
  constructor(readonly kind: RelayFailure) {
    super(messages[kind]);
  }
}

export async function relayAvailable() {
  try {
    const response = await fetch("/api/relay", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return (await response.json()).available === true;
  } catch {
    return false;
  }
}

// onHash runs as soon as a transaction may have paid, confirmed or not.
export async function relayClaim(
  claim: ClaimCall,
  onHash: (hash: string) => void,
) {
  let reply: { hash?: string; error?: RelayFailure };
  try {
    const response = await fetch("/api/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: serialize(claim),
      signal: AbortSignal.timeout(60000),
    });
    reply = await response.json();
  } catch {
    throw new RelayError("unknown");
  }
  if (reply.hash && reply.error !== "refused") onHash(reply.hash);
  if (reply.error || !reply.hash)
    throw new RelayError(reply.error ?? "unknown");
  try {
    await confirmTransaction(reply.hash);
  } catch (error) {
    throw new RelayError(
      error instanceof TransactionFailed ? "refused" : "unknown",
    );
  }
  return reply.hash;
}
