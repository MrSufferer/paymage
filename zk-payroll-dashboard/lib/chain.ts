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
import { submitAndConfirmSorobanTransaction } from "./stellar/transactions";
import type { Token } from "./payroll";
import { contract } from "./config";

const server = new rpc.Server("https://soroban-testnet.stellar.org");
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
  if (!/^[a-f0-9]{512}$/.test(hex)) throw Error("Invalid proof.");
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

function operation(method: string, args: xdr.ScVal[]) {
  if (!StrKey.isValidContract(contract))
    throw Error("Invalid testnet payroll contract in lib/config.ts.");
  return new Contract(contract).call(method, ...args);
}

export async function read(method: string, ...args: xdr.ScVal[]) {
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = builder(source).addOperation(operation(method, args)).build();
  const sim = await server.simulateTransaction(tx);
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

export async function submit(
  wallet: Wallet,
  method: string,
  args: xdr.ScVal[],
  summary: string,
  beforeSign?: (hash: string) => void,
  onRejected?: () => void,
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
  beforeSign?.(hash);
  const signed = await wallet.sign(prepared, summary).catch((error) => {
    onRejected?.();
    throw error;
  });
  return submitAndConfirmSorobanTransaction(server, signed);
}

export type Claim = {
  amount: bigint;
  destination: string;
  domain?: number;
  hash: string;
  nullifier: bigint;
};
export async function runHistory(id: bigint) {
  let fundingHash: string | undefined;
  const health = await server.getHealth();
  const result: Claim[] = [];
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
  let cursor = "";
  do {
    const response: rpc.Api.GetEventsResponse = await server.getEvents(
      cursor
        ? { filters, cursor, limit: 100 }
        : {
            filters,
            startLedger: Math.min(health.latestLedger, health.oldestLedger + 1),
            limit: 100,
          },
    );
    for (const event of response.events) {
      if (
        !event.inSuccessfulContractCall ||
        scValToNative(event.topic[1]) !== id
      )
        continue;
      const name = scValToNative(event.topic[0]);
      if (name === "run_funded_event") {
        fundingHash = event.txHash;
        continue;
      }
      if (name !== "note_claimed_event") continue;
      const { payout, amount, nullifier } = scValToNative(event.value);
      const [kind, value] = payout;
      const destination =
        kind === "Stellar"
          ? value
          : "0x" +
            Array.from(value.recipient as Uint8Array, (b) =>
              b.toString(16).padStart(2, "0"),
            )
              .join("")
              .slice(value.domain === 6 ? 24 : 0);
      result.push({
        amount,
        destination,
        domain: kind === "Cctp" ? value.domain : undefined,
        hash: event.txHash,
        nullifier,
      });
    }
    cursor = response.events.length === 100 ? response.cursor : "";
  } while (cursor);
  return { fundingHash, claims: result };
}
