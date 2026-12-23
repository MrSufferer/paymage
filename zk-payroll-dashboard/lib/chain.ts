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
import { account, builder, tokens, type Wallet } from "./wallet";
import {
  submitAndConfirmSorobanTransaction,
  TransactionFailed,
} from "./stellar/transactions";
import type { Token } from "./payroll";

export const contract =
  process.env.NEXT_PUBLIC_PAYROLL_CONTRACT ||
  "CAWYAF4ZJTD6AKEBYGRV7NPLAWO6WPRSMROYNNCMGW66HH6QNY56TE7P";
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
    throw Error("Configure NEXT_PUBLIC_PAYROLL_CONTRACT for testnet.");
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
  const prepared = await server.prepareTransaction(tx).catch(() => {
    throw Error(
      "Testnet simulation failed. Check balances, unlock times and run status.",
    );
  });
  const hash = prepared.hash().toString("hex");
  beforeSign?.(hash);
  const signed = await wallet.sign(prepared, summary).catch((error) => {
    onRejected?.();
    throw error;
  });
  try {
    return await submitAndConfirmSorobanTransaction(server, signed);
  } catch (error) {
    if (error instanceof TransactionFailed) onRejected?.();
    throw error;
  }
}

export async function recover(hash: string) {
  const tx = await server.getTransaction(hash);
  if (tx.status === "FAILED") throw Error("Funding failed on testnet.");
  if (tx.status === "SUCCESS" && tx.returnValue)
    return scValToNative(tx.returnValue) as bigint;
}

export type Claim = {
  amount: bigint;
  destination: string;
  hash: string;
  nullifier: bigint;
};
export async function claims(id: bigint): Promise<Claim[]> {
  const health = await server.getHealth();
  const result: Claim[] = [];
  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [contract],
      topics: [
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
      const { payout, amount, nullifier } = scValToNative(event.value);
      const [kind, value] = payout;
      const destination =
        kind === "Stellar"
          ? value
          : "Domain " +
            value.domain +
            " · 0x" +
            Array.from(value.recipient as Uint8Array, (b) =>
              b.toString(16).padStart(2, "0"),
            )
              .join("")
              .slice(value.domain === 6 ? 24 : 0);
      result.push({ amount, destination, hash: event.txHash, nullifier });
    }
    cursor = response.events.length === 100 ? response.cursor : "";
  } while (cursor);
  return result;
}
