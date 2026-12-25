// Submits a claim through OpenZeppelin Channels, which pays the fee. claim()
// needs no signature and its proof fixes the payout, so this server can drop a
// claim but cannot redirect it. Claim data is never logged.
import { Account, Keypair, rpc } from "@stellar/stellar-sdk";
import { z } from "zod";
import { claimArgs, operation } from "@/lib/chain";
import { field, noteAmount, runId } from "@/lib/payroll";
import type { RelayFailure } from "@/lib/relay";
import { builder } from "@/lib/wallet";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const relayer = "https://channels.openzeppelin.com/testnet/";
const server = new rpc.Server("https://soroban-testnet.stellar.org", {
  timeout: 10000,
});
const maxBody = 4096;
const claimSchema = z.strictObject({
  run: runId,
  proof: z.string().regex(/^[a-f0-9]{512}$/),
  nullifier: field,
  amount: noteAmount,
  unlockAt: runId,
  payout: z.strictObject({
    base: z.boolean(),
    destination: z.string().max(56),
  }),
});

// Channels error codes that mean nothing was sent to the network.
const notSent = [
  "API_KEY_REQUIRED",
  "ASSEMBLY_FAILED",
  "FEE_LIMIT_EXCEEDED",
  "INVALID_PARAMS",
  "NO_CHANNELS_CONFIGURED",
  "POOL_CAPACITY",
  "RELAYER_UNAVAILABLE",
  "SIMULATION_INVALID_RESPONSE",
  "SIMULATION_NETWORK_ERROR",
  "SIMULATION_RPC_FAILURE",
];
const rejected = [
  "ONCHAIN_FAILED",
  "SIMULATION_FAILED",
  "SIMULATION_SIGNED_AUTH_VALIDATION_FAILED",
];

// shortcut: counts per server instance, so scaling out multiplies the limit.
// Simulation is what protects the quota: only a valid, unspent claim gets to the
// relayer. Move the counter to a shared store if abuse shows up.
const perMinute = 40;
const hits = new Map<string, number>();
let windowStart = 0;
function limited(request: Request) {
  if (Date.now() - windowStart >= 60000) {
    hits.clear();
    windowStart = Date.now();
  }
  const client = request.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  const count = (hits.get(client) ?? 0) + 1;
  hits.set(client, count);
  return count > perMinute;
}

const headers = { "cache-control": "no-store" };
const fail = (error: RelayFailure, status: number, hash?: string) =>
  Response.json({ error, hash }, { status, headers });

// Stops reading at the cap instead of buffering whatever the client sends.
async function readBody(request: Request) {
  const reader = request.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return body;
    body += decoder.decode(value, { stream: true });
    if (body.length > maxBody) throw Error("Body too large.");
  }
}

export function GET() {
  return Response.json(
    { available: !!process.env.RELAYER_API_KEY },
    { headers },
  );
}

export async function POST(request: Request) {
  const key = process.env.RELAYER_API_KEY;
  if (!key) return fail("unavailable", 503);
  if (limited(request)) return fail("unavailable", 429);

  // The contract and the function are ours; the client only supplies arguments.
  let tx;
  try {
    const claim = claimSchema.parse(JSON.parse(await readBody(request)));
    const source = new Account(Keypair.random().publicKey(), "0");
    tx = builder(source)
      .addOperation(operation("claim", claimArgs(claim)))
      .build();
  } catch {
    return fail("bad_input", 400);
  }

  let simulation;
  try {
    simulation = await server.simulateTransaction(tx);
  } catch {
    return fail("unavailable", 503);
  }
  if (
    !rpc.Api.isSimulationSuccess(simulation) ||
    !simulation.result ||
    simulation.result.auth.length
  )
    return fail("refused", 422);

  const call = tx.operations[0];
  if (call.type !== "invokeHostFunction") return fail("bad_input", 400);
  let status: number;
  let reply: {
    success?: boolean;
    data?: {
      hash?: string;
      code?: string;
      details?: { hash?: string | null };
    };
  };
  try {
    const response = await fetch(relayer, {
      method: "POST",
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        params: { func: call.func.toXdr("base64"), auth: [] },
      }),
      // Channels gives up after 30 seconds, so this covers its own answer.
      signal: AbortSignal.timeout(35000),
    });
    status = response.status;
    if ([401, 403, 429].includes(status)) return fail("unavailable", 503);
    reply = await response.json();
  } catch {
    // The request may have arrived, so the claim may still be submitted.
    return fail("unknown", 504);
  }

  const { hash, code = "", details } = reply?.data ?? {};
  if (reply?.success && hash) return Response.json({ hash }, { headers });
  if (rejected.includes(code))
    return fail("refused", 422, details?.hash ?? undefined);
  if (notSent.includes(code)) return fail("unavailable", 503);
  return fail("unknown", 504, details?.hash ?? undefined);
}
