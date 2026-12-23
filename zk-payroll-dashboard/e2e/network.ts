import { expect, type BrowserContext } from "@playwright/test";
import {
  Networks,
  SorobanDataBuilder,
  Transaction,
  xdr,
  scValToNative,
  Keypair,
} from "@stellar/stellar-sdk";
import { u64, u256, i128 } from "../lib/chain";

const base64 = (val: xdr.ScVal) => val.toXDR("base64");
const bool = xdr.ScVal.scvBool;

function fields(values: Record<string, xdr.ScVal>) {
  return xdr.ScVal.scvMap(
    Object.keys(values)
      .sort()
      .map(
        (key) =>
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(key),
            val: values[key],
          }),
      ),
  );
}

function confirmed(envelopeXdr: string, returnValue: xdr.ScVal) {
  const metaV3 = new xdr.TransactionMetaV3({
    ext: xdr.ExtensionPoint.fromXDR(Buffer.alloc(4)),
    txChangesBefore: [],
    txChangesAfter: [],
    operations: [],
    sorobanMeta: new xdr.SorobanTransactionMeta({
      ext: xdr.SorobanTransactionMetaExt.fromXDR(Buffer.alloc(4)),
      returnValue,
      diagnosticEvents: [],
      events: [],
    }),
  });
  const meta = xdr.TransactionMeta.fromXDR(
    Buffer.concat([Buffer.from([0, 0, 0, 3]), metaV3.toXDR()]),
  );
  const result = new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString("1000"),
    result: xdr.TransactionResultResult.txSuccess([]),
    ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
  });
  return {
    status: "SUCCESS",
    envelopeXdr,
    resultMetaXdr: meta.toXDR("base64"),
    resultXdr: result.toXDR("base64"),
  };
}

export class Ledger {
  run: Record<string, xdr.ScVal> = {};
  transactions = new Map<string, ReturnType<typeof confirmed>>();
  events: object[] = [];
  spent = new Set<bigint>();
  lost = false;
  swaps = 0;
  polls = 0;
  expired = false;
  async intercept(context: BrowserContext) {
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === "http://127.0.0.1:3300") {
        expect(url.searchParams.has("slip")).toBeFalsy();
        expect(JSON.stringify(request.headers()).includes("eyJsZWF2ZXMi")).toBe(
          false,
        );
        return route.continue();
      }
      const reply = (json: unknown) =>
        route.fulfill({
          json,
          headers: { "access-control-allow-origin": "*" },
        });
      if (url.hostname === "friendbot.stellar.org") return reply({});
      if (url.hostname === "horizon-testnet.stellar.org") {
        if (url.pathname === "/paths/strict-receive") {
          expect(url.searchParams.get("destination_asset_issuer")).toBe(
            "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          );
          return reply({
            _embedded: { records: [{ source_amount: "25.0", path: [] }] },
          });
        }
        if (url.pathname === "/transactions") {
          const envelope = new URLSearchParams(request.postData()!).get("tx")!;
          const tx = new Transaction(envelope, Networks.TESTNET);
          expect(tx.operations.map((op) => op.type)).toEqual([
            "changeTrust",
            "pathPaymentStrictReceive",
          ]);
          this.swaps++;
          return reply({});
        }
        return reply({
          sequence: "10",
          balances: [{ asset_type: "native", balance: "10000.0000000" }],
        });
      }
      if (url.hostname === "iris-api-sandbox.circle.com") {
        expect(url.pathname).toBe("/v2/messages/27");
        expect(
          this.transactions.has(url.searchParams.get("transactionHash")!),
        ).toBe(true);
        this.polls++;
        return reply({
          messages:
            this.polls < 2
              ? []
              : [
                  {
                    status: "complete",
                    message: "0xabcd",
                    attestation: "0x1234",
                  },
                ],
        });
      }
      if (url.hostname !== "soroban-testnet.stellar.org") return route.abort();
      const { method, params, id } = request.postDataJSON();
      const respond = (result: unknown) =>
        reply({ id, jsonrpc: "2.0", result });
      if (method === "getHealth")
        return respond({ oldestLedger: 1, latestLedger: 500 });
      if (method === "getEvents") {
        expect(params.filters[0].topics[0]).toEqual([
          base64(xdr.ScVal.scvSymbol("note_claimed_event")),
          base64(u64(7n)),
        ]);
        return respond({ events: this.events });
      }
      if (method === "getTransaction")
        return respond(
          this.transactions.get(params.hash) ?? { status: "NOT_FOUND" },
        );

      const envelope = params.transaction;
      const tx = new Transaction(envelope, Networks.TESTNET);
      const hash = tx.hash().toString("hex");
      const op = tx.operations[0];
      if (op.type !== "invokeHostFunction")
        throw Error("Expected contract invocation");
      const invocation = op.func.invokeContract();
      const fn = invocation.functionName().toString();
      const args = invocation.args();
      let value = xdr.ScVal.scvVoid();
      switch (fn) {
        case "fund":
          value = u64(method === "simulateTransaction" ? 6n : 7n);
          break;
        case "get_run":
          expect(scValToNative(args[0])).toBe(7n);
          value = fields(
            this.expired ? { ...this.run, expires_at: u64(1n) } : this.run,
          );
          break;
        case "is_spent":
          value = bool(this.spent.has(scValToNative(args[1])));
          break;
        case "payout_hash":
          value = u256(987654321n);
          break;
        case "claim":
        case "reclaim":
          break;
        default:
          throw Error("Unexpected function " + fn);
      }
      if (method === "simulateTransaction")
        return respond({
          latestLedger: 500,
          minResourceFee: "100",
          transactionData: new SorobanDataBuilder().build().toXDR("base64"),
          results: [{ xdr: base64(value), auth: [] }],
          events: [],
        });
      expect(method).toBe("sendTransaction");
      expect(
        Keypair.fromPublicKey(tx.source).verify(
          tx.hash(),
          tx.signatures[0].signature(),
        ),
      ).toBeTruthy();
      if (fn === "fund" || fn === "claim") {
        const proof = scValToNative(args[fn === "fund" ? 2 : 1]);
        expect([proof.a.length, proof.b.length, proof.c.length]).toEqual([
          64, 128, 64,
        ]);
      }
      if (fn === "fund") {
        const [employer, token, , notes_root, total, expires_at, earn] = args;
        expect(scValToNative(expires_at)).toBeGreaterThan(
          BigInt(Math.floor(Date.now() / 1000) + 30 * 86400),
        );
        this.run = {
          employer,
          token,
          notes_root,
          total,
          expires_at,
          earn,
          claimed: i128(0n),
          shares: earn.b() ? total : i128(0n),
          reclaimed: bool(false),
        };
      }
      if (fn === "claim") {
        const [run, , nullifier, amount, , payout] = args;
        const n = scValToNative(nullifier);
        expect(this.spent.has(n)).toBe(false);
        this.spent.add(n);
        if (this.run.earn.b())
          this.run.shares = i128(
            BigInt(scValToNative(this.run.shares)) -
              BigInt(scValToNative(amount)),
          );
        this.run.claimed = i128(
          scValToNative(this.run.claimed) + scValToNative(amount),
        );
        this.events.push({
          contractId: scValToNative(
            xdr.ScVal.scvAddress(invocation.contractAddress()),
          ),
          topic: [
            base64(xdr.ScVal.scvSymbol("note_claimed_event")),
            base64(run),
          ],
          inSuccessfulContractCall: true,
          value: base64(fields({ amount, nullifier, payout })),
          type: "contract",
          txHash: hash,
        });
      }
      if (fn === "reclaim") this.run.reclaimed = bool(true);
      this.transactions.set(hash, confirmed(envelope, value));
      if (this.lost) {
        this.lost = false;
        return route.abort();
      }
      return respond({ hash, status: "PENDING" });
    });
  }
}
