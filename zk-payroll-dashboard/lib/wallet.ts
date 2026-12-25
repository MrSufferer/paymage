import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { display, parseAmount, unit, type Token } from "./payroll";

export const networkPassphrase = Networks.TESTNET;
export function transactionHash(tx: Transaction) {
  return Array.from(tx.hash(), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
const horizon = "https://horizon-testnet.stellar.org";
const issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const usdc = new Asset("USDC", issuer);
export const tokens = {
  XLM: Asset.native().contractId(networkPassphrase),
  USDC: usdc.contractId(networkPassphrase),
};

export type Wallet = {
  address: string;
  test: boolean;
  sign(tx: Transaction, summary: string): Promise<Transaction>;
};

export type Approve = (
  title: string,
  description: string,
  action: string,
) => Promise<boolean>;

async function testWallet(
  pair: Keypair,
  approve: Approve,
  fresh: boolean,
): Promise<Wallet> {
  const address = pair.publicKey();
  if (fresh || (await fetch(horizon + "/accounts/" + address)).status === 404) {
    const response = await fetch(
      "https://friendbot.stellar.org/?addr=" + address,
    );
    if (!response.ok)
      throw Error("Friendbot could not fund the wallet. Try again.");
  }
  return {
    address,
    test: true,
    async sign(tx, summary) {
      const details =
        summary +
        "\n\nSigning address\n" +
        address +
        "\nMaximum fee " +
        display(BigInt(tx.fee)) +
        " XLM";
      if (
        !(await approve("Sign on Stellar testnet", details, "Sign transaction"))
      )
        throw Error("Signature rejected.");
      tx.sign(pair);
      return tx;
    },
  };
}

// The one connect error that checking the wallet cannot fix.
export class NotInstalled extends Error {}

export async function connect(
  test: boolean,
  approve: Approve,
): Promise<Wallet> {
  if (test) {
    const key = "paymage:test-wallet";
    const saved = localStorage.getItem(key);
    const pair = saved ? Keypair.fromSecret(saved) : Keypair.random();
    if (!saved) localStorage.setItem(key, pair.secret());
    return testWallet(pair, approve, !saved);
  }

  const freighter = await import("@stellar/freighter-api");
  // requestAccess never settles without the extension, so look for it first.
  // The access request itself is not timed out: the user may be approving it.
  const { isConnected } = await Promise.race([
    freighter.isConnected(),
    new Promise<{ isConnected: false }>((done) =>
      setTimeout(done, 3000, { isConnected: false }),
    ),
  ]);
  if (!isConnected)
    throw new NotInstalled(
      "Varial (formerly Freighter) is not installed. Install it or use a test wallet.",
    );
  const { address, error } = await freighter.requestAccess();
  if (!address || error)
    throw Error("Allow access in the Varial (Freighter) extension on testnet.");
  async function requireTestnet() {
    const network = await freighter.getNetwork();
    if (network.error || network.networkPassphrase !== networkPassphrase)
      throw Error(
        "Varial (Freighter) is on another network. Switch it to Test Net.",
      );
  }
  await requireTestnet();
  return {
    address,
    test,
    async sign(tx) {
      // The network can change after the wallet connects.
      await requireTestnet();
      const signed = await freighter.signTransaction(tx.toXDR(), {
        networkPassphrase,
        address,
      });
      if (signed.error || !signed.signedTxXdr)
        throw Error("Signature rejected.");
      const result = new Transaction(signed.signedTxXdr, networkPassphrase);
      if (transactionHash(result) !== transactionHash(tx))
        throw Error("Varial (Freighter) returned a different transaction.");
      return result;
    },
  };
}

type Balance = {
  asset_code?: string;
  asset_type: string;
  asset_issuer?: string;
  balance: string;
};
const isUsdc = (b: Balance) =>
  b.asset_code === "USDC" && b.asset_issuer === issuer;

export async function account(address: string) {
  const response = await fetch(horizon + "/accounts/" + address, {
    cache: "no-store",
  });
  if (!response.ok)
    throw Error(
      "Could not load the Stellar testnet account. Check it is funded.",
    );
  const data: { sequence: string; balances: Balance[] } = await response.json();
  return {
    source: new Account(address, data.sequence),
    XLM: data.balances.find((b) => b.asset_type === "native")?.balance,
    USDC: data.balances.find(isUsdc)?.balance,
  };
}

// Says why a transfer to this account would fail, before any proof is made.
export async function checkDestination(
  address: string,
  token: Token,
  amount: bigint,
) {
  // Contract addresses need neither an account nor a trustline.
  if (!StrKey.isValidEd25519PublicKey(address)) return;
  const response = await fetch(horizon + "/accounts/" + address, {
    cache: "no-store",
  });
  if (response.status === 404) {
    if (token === "USDC")
      throw Error(
        "This account doesn't exist yet. Fund it and add a Circle USDC trustline before claiming.",
      );
    // An XLM transfer creates the account if it covers the 1 XLM reserve.
    if (amount < unit)
      throw Error(
        "This account doesn't exist yet and a note under 1 XLM can't create it. Claim a larger note first or use a funded account.",
      );
    return;
  }
  if (!response.ok)
    throw Error("Could not check the destination account. Try again.");
  if (token === "XLM") return;
  const { balances }: { balances: Balance[] } = await response.json();
  if (!balances.some(isUsdc))
    throw Error(
      "This account has no Circle USDC trustline. Add the trustline, then claim.",
    );
}

export function builder(source: Account) {
  return new TransactionBuilder(source, {
    networkPassphrase,
    fee: "1000",
  }).setTimeout(180);
}

async function submitClassic(
  wallet: Wallet,
  tx: TransactionBuilder,
  summary: string,
) {
  const signed = await wallet.sign(tx.build(), summary);
  const result = await fetch(horizon + "/transactions", {
    method: "POST",
    body: new URLSearchParams({ tx: signed.toXDR() }),
  });
  if (!result.ok)
    throw Error(
      "Stellar transaction failed. Check your XLM balance and try again.",
    );
}

// An account for the pay itself. No Friendbot: the first transfer of 1 XLM or
// more creates it. The secret is saved before the address is handed out.
export function storedAddress(prefix: string) {
  const pair = Keypair.random();
  localStorage.setItem(prefix + pair.publicKey(), pair.secret());
  return pair.publicKey();
}

export async function freshWallet(
  prefix: string,
  approve: Approve,
  needsUsdc: boolean,
) {
  const pair = Keypair.random();
  const wallet = await testWallet(pair, approve, true);
  if (needsUsdc) await ensureTrustline(wallet);
  localStorage.setItem(prefix + wallet.address, pair.secret());
  return wallet;
}

export async function ensureTrustline(wallet: Wallet) {
  const { source, USDC } = await account(wallet.address);
  if (USDC !== undefined) return;
  const tx = builder(source).addOperation(
    Operation.changeTrust({ asset: usdc }),
  );
  await submitClassic(
    wallet,
    tx,
    "Add a Circle USDC trustline to this fresh test address.",
  );
}

export async function buyUsdc(wallet: Wallet, amount: bigint) {
  const address = wallet.address;
  const { source, USDC } = await account(address);
  const query = new URLSearchParams({
    source_assets: "native",
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: "USDC",
    destination_asset_issuer: issuer,
    destination_amount: display(amount),
  });
  const response = await fetch(horizon + "/paths/strict-receive?" + query);
  if (!response.ok) throw Error("Could not get a testnet DEX quote.");
  const quote = (await response.json())._embedded.records[0];
  if (!quote) throw Error("No testnet DEX path. Try a smaller amount.");
  const sendMax = display(
    (parseAmount(quote.source_amount, "XLM") * 101n + 99n) / 100n,
  );
  const path = quote.path.map(
    (item: { asset_type: string; asset_code: string; asset_issuer: string }) =>
      item.asset_type === "native"
        ? Asset.native()
        : new Asset(item.asset_code, item.asset_issuer),
  );
  const tx = builder(source);
  if (USDC === undefined)
    tx.addOperation(Operation.changeTrust({ asset: usdc }));
  tx.addOperation(
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax,
      destination: address,
      destAsset: usdc,
      destAmount: display(amount),
      path,
    }),
  );
  await submitClassic(
    wallet,
    tx,
    (USDC === undefined ? "Add a Circle USDC trustline. " : "") +
      "Spend up to " +
      sendMax +
      " XLM for " +
      display(amount) +
      " test USDC.",
  );
}
