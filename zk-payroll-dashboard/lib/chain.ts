import {
  Account,
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  StrKey,
  xdr,
} from "@stellar/stellar-sdk";
import {
  account,
  builder,
  tokens,
  transactionHash,
  type Wallet,
} from "./wallet";
import {
  submitAndConfirmSorobanTransaction,
  waitForSorobanTransaction,
} from "./stellar/transactions";
import { claimVerifier, contract, rpcUrl } from "./config";
import { toHex } from "./encoding";
import { proofHex, type Token } from "./payroll";

const server = new rpc.Server(rpcUrl);
export type Run = {
  employer: string;
  token: Token;
  notes_root: bigint;
  total: bigint;
  claimed: bigint;
  expires_at: bigint;
  earn: boolean;
  shares: bigint;
  reclaimed: boolean;
};

export const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
export const u256 = (n: bigint) => nativeToScVal(n, { type: "u256" });
export const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
export const address = (value: string) => Address.fromString(value).toScVal();

function struct(entries: Record<string, xdr.ScVal>) {
  return xdr.ScVal.scvMap(
    Object.entries(entries).map(
      ([key, val]) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val }),
    ),
  );
}
function bytes(hex: string) {
  return nativeToScVal(
    Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)),
  );
}
export function proofVal(hex: string) {
  if (!proofHex.safeParse(hex).success) throw Error("Invalid proof.");
  return struct({
    a: bytes(hex.slice(0, 128)),
    b: bytes(hex.slice(128, 384)),
    c: bytes(hex.slice(384)),
  });
}

export function payout(base: boolean, destination: string) {
  if (base) {
    if (!/^0x[\da-fA-F]{40}$/.test(destination) || BigInt(destination) === 0n)
      throw Error("Enter a nonzero Base address starting with 0x.");
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Cctp"),
      struct({
        domain: xdr.ScVal.scvU32(6),
        recipient: bytes(destination.slice(2).padStart(64, "0")),
      }),
    ]);
  }
  if (
    !StrKey.isValidEd25519PublicKey(destination) &&
    !StrKey.isValidContract(destination)
  )
    throw Error("Enter a valid Stellar address.");
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Stellar"),
    address(destination),
  ]);
}

export function operation(method: string, args: xdr.ScVal[]) {
  if (!StrKey.isValidContract(contract))
    throw Error("Invalid testnet payroll contract in lib/config.ts.");
  return new Contract(contract).call(method, ...args);
}

// Nobody signs or submits this one, so its source need not exist.
export function simulationTx(call: xdr.Operation) {
  const source = new Account(Keypair.random().publicKey(), "0");
  return builder(source).addOperation(call).build();
}

export type ClaimCall = {
  run: bigint;
  proof: string;
  nullifier: bigint;
  amount: bigint;
  unlockAt: bigint;
  payout: { base: boolean; destination: string };
};

// The arguments of claim(), for a wallet and for the relay route alike.
export function claimArgs(claim: ClaimCall) {
  return [
    u64(claim.run),
    proofVal(claim.proof),
    u256(claim.nullifier),
    i128(claim.amount),
    u64(claim.unlockAt),
    payout(claim.payout.base, claim.payout.destination),
  ];
}

export function confirmTransaction(hash: string) {
  return waitForSorobanTransaction(server, hash);
}

export class RunMissing extends Error {
  constructor(readonly ledger: number) {
    super("Run not found on Stellar testnet.");
  }
}

export function fundingTransaction(hash: string) {
  return server.getTransaction(hash);
}

export async function read(method: string, ...args: xdr.ScVal[]) {
  const sim = await server.simulateTransaction(
    simulationTx(operation(method, args)),
  );
  if (
    method === "get_run" &&
    rpc.Api.isSimulationError(sim) &&
    /RunNotFound|Error\(Contract, #5\)/.test(sim.error)
  )
    throw new RunMissing(sim.latestLedger);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
    throw Error(
      "Could not read " + method + " on testnet. Check the run and try again.",
    );
  return scValToNative(sim.result.retval);
}

export async function getRun(id: bigint): Promise<Run> {
  const data = await read("get_run", u64(id));
  const token =
    data.token === tokens.XLM
      ? "XLM"
      : data.token === tokens.USDC
        ? "USDC"
        : null;
  if (!token) throw Error("Unknown token in this run.");
  return { ...data, token };
}

export class RunExists extends Error {}

export async function fundingId(
  employer: string,
  root: bigint,
): Promise<bigint> {
  return read("run_id", address(employer), u256(root));
}

// What the app is doing while it proves and submits, in order.
export type Stage = "proof" | "prepare" | "signature" | "ledger";
type SubmitSteps = {
  beforeSign?: (hash: string, maxTime?: string) => void;
  onRejected?: () => void;
  onSigned?: (hash: string) => void;
};

export async function submit(
  wallet: Wallet,
  method: string,
  args: xdr.ScVal[],
  summary: string,
  { beforeSign, onRejected, onSigned }: SubmitSteps = {},
) {
  const { source } = await account(wallet.address);
  const tx = builder(source).addOperation(operation(method, args)).build();
  const prepared = await server.prepareTransaction(tx).catch((error) => {
    if (
      method === "fund" &&
      /RunExists|Error\(Contract, #17\)/.test(String(error))
    ) {
      throw new RunExists("This run was already funded.");
    }
    throw Error(
      "Testnet simulation failed. Check balances, unlock times and run status.",
    );
  });
  const hash = transactionHash(prepared);
  beforeSign?.(hash, prepared.timeBounds?.maxTime);
  const signed = await wallet.sign(prepared, summary).catch((error) => {
    onRejected?.();
    throw error;
  });
  onSigned?.(hash);
  return submitAndConfirmSorobanTransaction(server, signed);
}

export type Claim = {
  ledger: number;
  amount: bigint;
  destination: string;
  domain?: number;
  hash: string;
  nullifier: bigint;
};
export type RunHistory = { fundingHash?: string; claims: Claim[] };

async function retryThrottled<T>(request: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const { response, code } = (error ?? {}) as {
        response?: { status: number };
        code?: number;
      };
      if (attempt >= 2 || (response?.status !== 429 && code !== 429))
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
}

// false: the verifier rejected the proof. Throws when the check could not run.
export async function verifyClaim(proof: string, inputs: bigint[]) {
  const tx = simulationTx(
    new Contract(claimVerifier).call(
      "verify",
      proofVal(proof),
      xdr.ScVal.scvVec(inputs.map(u256)),
    ),
  );
  const sim = await retryThrottled(() => server.simulateTransaction(tx));
  // Contract errors are Groth16Error; Crypto errors are points off the curve.
  if (
    rpc.Api.isSimulationError(sim) &&
    /Error\((Contract|Crypto),/.test(sim.error)
  )
    return false;
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
    throw Error("Could not reach the claim verifier on testnet.");
  return scValToNative(sim.result.retval) === true;
}

// A completed scan returns the maximum event cursor for its last ledger.
// The high 32 bits of the transaction ID hold the ledger sequence.
function scannedThrough(cursor: string, ledger: number) {
  const match = /^(\d+)-4294967295$/.exec(cursor);
  return match && BigInt(match[1]) >> 32n >= BigInt(ledger);
}

function decodeClaim(event: rpc.Api.EventResponse): Claim {
  const { payout, amount, nullifier } = scValToNative(event.value);
  const [kind, value] = payout;
  const destination =
    kind === "Stellar"
      ? value
      : "0x" +
        toHex(value.recipient).slice(value.domain === 6 ? 24 : 0);
  return {
    ledger: event.ledger,
    amount,
    destination,
    domain: kind === "Cctp" ? value.domain : undefined,
    hash: event.txHash,
    nullifier,
  };
}

export async function runHistory(
  id: bigint,
  onPage?: (history: RunHistory) => void,
) {
  let fundingHash: string | undefined;
  const health = await retryThrottled(() => server.getHealth());
  const claims = new Map<string, Claim>();
  function snapshot(): RunHistory {
    return {
      fundingHash,
      claims: [...claims.keys()].sort().map((key) => claims.get(key)!),
    };
  }
  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [contract],
      topics: [
        [
          xdr.ScVal.scvSymbol("run_funded_event").toXDR("base64"),
          u64(id).toXDR("base64"),
          "*",
        ],
        [
          xdr.ScVal.scvSymbol("note_claimed_event").toXDR("base64"),
          u64(id).toXDR("base64"),
        ],
      ],
    },
  ];
  async function scan(startLedger: number, endLedger: number) {
    let cursor = "";
    for (;;) {
      const page = await retryThrottled(() =>
        server.getEvents(
          cursor
            ? { filters, cursor, limit: 100 }
            : { filters, startLedger, endLedger, limit: 100 },
        ),
      );
      for (const event of page.events) {
        // Cursor requests cannot include endLedger and may overlap a newer window.
        if (event.ledger >= endLedger) break;
        if (
          event.inSuccessfulContractCall === false ||
          scValToNative(event.topic[1]) !== id
        )
          continue;
        const name = scValToNative(event.topic[0]);
        if (name === "run_funded_event") fundingHash = event.txHash;
        if (name === "note_claimed_event")
          claims.set(event.id, decodeClaim(event));
      }
      if (page.events.length) onPage?.(snapshot());
      if (
        !page.cursor ||
        scannedThrough(page.cursor, endLedger - 1) ||
        page.events.some((event) => event.ledger >= endLedger)
      )
        return;
      if (cursor === page.cursor)
        throw Error("Event history stalled. Refresh the run.");
      cursor = page.cursor;
    }
  }

  async function scanOldest(end: number) {
    try {
      await scan(health.oldestLedger, end);
    } catch (error) {
      // The retention boundary can advance while we read the newer windows.
      const current = await retryThrottled(() => server.getHealth());
      if (current.oldestLedger <= health.oldestLedger) throw error;
      if (current.oldestLedger < end) await scan(current.oldestLedger, end);
    }
  }

  let end = health.latestLedger + 1;
  while (!fundingHash && end > health.oldestLedger) {
    const batch = [];
    while (batch.length < 4 && end > health.oldestLedger) {
      const start = Math.max(health.oldestLedger, end - 10_000);
      batch.push(
        start === health.oldestLedger ? scanOldest(end) : scan(start, end),
      );
      end = start;
    }
    await Promise.all(batch);
  }
  return snapshot();
}
