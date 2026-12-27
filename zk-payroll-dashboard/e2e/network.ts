import { createHash } from "node:crypto";
import { claimVerifier, contract } from "../lib/config";
import { expect, type BrowserContext } from "@playwright/test";
import {
  Account,
  Networks,
  SorobanDataBuilder,
  Transaction,
  xdr,
  scValToNative,
  Keypair,
} from "@stellar/stellar-sdk";
import {
  u64,
  u256,
  i128,
  claimArgs,
  operation,
  type ClaimCall,
} from "../lib/chain";
import { builder } from "../lib/wallet";

const base64 = (val: xdr.ScVal) => val.toXDR("base64");
const issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const bool = xdr.ScVal.scvBool;
const latestLedger = 170_960;
const oldestLedger = latestLedger - 120_960 + 1;
function eventCursor(ledger: number, event: number) {
  const transaction =
    (BigInt(ledger) << 32n) + (event === 0xffffffff ? 0xffffffffn : 1n);
  return (
    String(transaction).padStart(19, "0") +
    "-" +
    String(event).padStart(10, "0")
  );
}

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

function simulated(value: xdr.ScVal) {
  return {
    latestLedger,
    minResourceFee: "100",
    transactionData: new SorobanDataBuilder().build().toXDR("base64"),
    results: [{ xdr: base64(value), auth: [] }],
    events: [],
  };
}

function confirmed(
  envelopeXdr: string,
  returnValue: xdr.ScVal,
  failed = false,
) {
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
    result: failed
      ? xdr.TransactionResultResult.txFailed([])
      : xdr.TransactionResultResult.txSuccess([]),
    ext: xdr.TransactionResultExt.fromXDR(Buffer.alloc(4)),
  });
  return {
    status: failed ? "FAILED" : "SUCCESS",
    envelopeXdr,
    resultMetaXdr: meta.toXDR("base64"),
    resultXdr: result.toXDR("base64"),
  };
}

export class Ledger {
  id = 0n;
  employer = "";
  xlm = "10000.0000000";
  funded = new Set<string>();
  trustlines = new Set<string>();
  signers: string[] = [];
  alreadyFunded = false;
  missingReads = 0;
  reads = 0;
  run: Record<string, xdr.ScVal> = {};
  transactions = new Map<string, ReturnType<typeof confirmed>>();
  events: { ledger: number; id: string; [field: string]: unknown }[] = [];
  windows: number[] = [];
  throttle = false;
  fundingPage?: Promise<void>;
  confirmation?: Promise<void>;
  spent = new Set<bigint>();
  // Set to stand in for the relay route; unset, the real keyless route answers.
  // Each POST takes the next outcome. "lost" pays, then reports "unknown".
  relay?: ("unavailable" | "lost" | undefined)[];
  relayed: { amount: string; destination: string }[] = [];
  // Accounts Horizon does not know yet.
  missing = new Set<string>();
  // Proof to the only public inputs the mock claim verifier accepts for it.
  proofs = new Map<string, bigint[]>();
  verified = 0;
  verifierUnavailable = false;
  lost = false;
  failFunding = false;
  failClaim = false;
  dropFunding = false;
  readUnavailable = false;
  historyUnavailable = false;
  latestLedgerCloseTime = Math.floor(Date.now() / 1000);
  maxTime = 0;
  swaps = 0;
  polls = 0;
  expired = false;
  async intercept(context: BrowserContext) {
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === "http://127.0.0.1:" + (process.env.E2E_PORT ?? "3300")) {
        expect(url.searchParams.has("slip")).toBeFalsy();
        expect(JSON.stringify(request.headers()).includes("eyJsZWF2ZXMi")).toBe(
          false,
        );
        if (url.pathname !== "/api/relay" || !this.relay)
          return route.continue();
        if (request.method() === "GET")
          return route.fulfill({ json: { available: true } });
        const outcome = this.relay.shift();
        if (outcome === "unavailable")
          return route.fulfill({ status: 503, json: { error: outcome } });
        const hash = this.recordRelay(request.postDataJSON());
        return outcome === "lost"
          ? route.fulfill({ status: 504, json: { error: "unknown" } })
          : route.fulfill({ json: { hash } });
      }
      const reply = (json: unknown) =>
        route.fulfill({
          json,
          headers: { "access-control-allow-origin": "*" },
        });
      if (url.hostname === "friendbot.stellar.org") {
        this.funded.add(url.searchParams.get("addr")!);
        return reply({});
      }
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
          expect(
            Keypair.fromPublicKey(tx.source).verify(
              tx.hash(),
              tx.signatures[0].signature,
            ),
          ).toBe(true);
          const [trust, swap] = tx.operations;
          expect(trust.type).toBe("changeTrust");
          if (trust.type === "changeTrust") {
            expect(trust.line.toString()).toBe("USDC:" + issuer);
            this.trustlines.add(tx.source);
          }
          if (swap) {
            expect(swap.type).toBe("pathPaymentStrictReceive");
            this.swaps++;
          }
          return reply({});
        }
        const address = url.pathname.split("/").pop()!;
        if (this.missing.has(address))
          return route.fulfill({
            status: 404,
            json: {},
            headers: { "access-control-allow-origin": "*" },
          });
        expect(this.funded.has(address)).toBe(true);
        return reply({
          sequence: this.trustlines.has(address) ? "11" : "10",
          balances: [
            { asset_type: "native", balance: this.xlm },
            ...(this.trustlines.has(address)
              ? [
                  {
                    asset_type: "credit_alphanum4",
                    asset_code: "USDC",
                    asset_issuer: issuer,
                    balance:
                      address === this.employer || !this.employer
                        ? "20.0000000"
                        : "0.0000000",
                  },
                ]
              : []),
          ],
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
      if (method === "getHealth" && this.historyUnavailable)
        return route.abort();
      if (method === "getHealth")
        return respond({ oldestLedger, latestLedger });
      if (method === "getEvents") {
        expect(params.filters[0].topics).toEqual([
          [
            base64(xdr.ScVal.scvSymbol("run_funded_event")),
            base64(u64(this.id)),
            "*",
          ],
          [
            base64(xdr.ScVal.scvSymbol("note_claimed_event")),
            base64(u64(this.id)),
          ],
        ]);
        const cursor = params.pagination.cursor;
        const start = cursor
          ? Number(BigInt(cursor.split("-")[0]) >> 32n)
          : params.startLedger;
        const end = Math.min(
          params.endLedger ?? latestLedger + 1,
          start + 10_000,
          latestLedger + 1,
        );
        if (cursor) {
          expect(params.startLedger).toBeUndefined();
          expect(params.endLedger).toBeUndefined();
        } else {
          this.windows.push(start);
        }
        const events = this.events.filter(
          (event) =>
            event.ledger >= start &&
            event.ledger < end &&
            (!cursor || event.id > cursor),
        );
        if (events.length && this.throttle) {
          this.throttle = false;
          return route.fulfill({
            status: 429,
            json: {},
            headers: { "access-control-allow-origin": "*" },
          });
        }
        // Truncate a scan before the funding ledger, even with no matches.
        if (events.length && events[0].ledger === latestLedger - 41_500) {
          if (!cursor)
            return respond({
              events: [],
              cursor: eventCursor(events[0].ledger - 1, 0xffffffff),
            });
          await this.fundingPage;
        }
        // A response byte limit can also end a page below pagination.limit.
        if (events.length > 1)
          return respond({ events: events.slice(0, 1), cursor: events[0].id });
        return respond({ events, cursor: eventCursor(end - 1, 0xffffffff) });
      }
      if (method === "getTransaction") {
        await this.confirmation;
        if (this.lost) expect(this.reads).toBeGreaterThan(0);
        return respond({
          latestLedger,
          latestLedgerCloseTime: this.latestLedgerCloseTime,
          status: "NOT_FOUND",
          ...this.transactions.get(params.hash),
        });
      }
      const envelope = params.transaction;
      const tx = new Transaction(envelope, Networks.TESTNET);
      const hash = Buffer.from(tx.hash()).toString("hex");
      const op = tx.operations[0];
      if (
        op.type !== "invokeHostFunction" ||
        op.func.type !== "hostFunctionTypeInvokeContract"
      )
        throw Error("Expected contract invocation");
      const invocation = op.func.invokeContract;
      const fn = invocation.functionName.toString();
      const args = invocation.args;
      const current = xdr.ScVal.scvAddress(invocation.contractAddress);
      if (scValToNative(current) === claimVerifier) {
        expect([method, fn]).toEqual(["simulateTransaction", "verify"]);
        if (this.verifierUnavailable) return route.abort();
        const { a, b, c } = scValToNative(args[0]);
        const proof = Buffer.concat([a, b, c]).toString("hex");
        if (String(scValToNative(args[1])) !== String(this.proofs.get(proof)))
          return respond({
            latestLedger,
            error: "HostError: Error(Contract, #0)",
          });
        this.verified++;
        return respond(simulated(bool(true)));
      }
      expect(scValToNative(current)).toBe(contract);
      function derive(employer: xdr.ScVal, root: xdr.ScVal) {
        const payload = xdr.ScVal.scvVec([current, employer, root]).toXDR();
        return createHash("sha256").update(payload).digest().readBigUInt64BE(0);
      }
      let value: xdr.ScVal = xdr.ScVal.scvVoid();
      if (fn !== "run_id" && fn !== "fund")
        expect(scValToNative(args[0])).toBe(this.id);
      switch (fn) {
        case "run_id":
          this.id = derive(args[0], args[1]);
          this.employer = scValToNative(args[0]);
          value = u64(this.id);
          break;
        case "fund":
          expect(derive(args[0], args[3])).toBe(this.id);
          expect(tx.source).toBe(this.employer);
          value = u64(this.id);
          if (this.alreadyFunded || this.run.total) {
            this.recordFund(args, hash);
            return respond({ error: "HostError: Error(Contract, #17)" });
          }
          break;
        case "get_run":
          this.reads++;
          if (this.readUnavailable)
            return respond({ latestLedger, error: "RPC unavailable" });
          if (!this.run.total || this.reads <= this.missingReads)
            return respond({
              latestLedger,
              error: "HostError: Error(Contract, #5)",
            });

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
      if (method === "simulateTransaction") return respond(simulated(value));
      expect(method).toBe("sendTransaction");
      expect(
        Keypair.fromPublicKey(tx.source).verify(
          tx.hash(),
          tx.signatures[0].signature,
        ),
      ).toBeTruthy();
      if (fn === "fund" || fn === "claim") {
        const proof = scValToNative(args[fn === "fund" ? 2 : 1]);
        expect([proof.a.length, proof.b.length, proof.c.length]).toEqual([
          64, 128, 64,
        ]);
      }
      if (fn === "fund") {
        this.maxTime = Number(tx.timeBounds?.maxTime);
        if (this.dropFunding) return route.abort();
        if (!this.failFunding) this.recordFund(args, hash);
      }
      if (fn === "claim") {
        this.signers.push(tx.source);
        if (!this.failClaim) this.recordClaim(args, hash);
      }
      if (fn === "reclaim") this.run.reclaimed = bool(true);
      this.transactions.set(
        hash,
        confirmed(
          envelope,
          value,
          (fn === "fund" && this.failFunding) ||
            (fn === "claim" && this.failClaim),
        ),
      );
      if (this.lost) {
        return route.abort();
      }
      return respond({ hash, status: "PENDING" });
    });
  }

  private recordClaim(args: xdr.ScVal[], hash: string) {
    const [run, , nullifier, amount, , payout] = args;
    const n = scValToNative(nullifier);
    expect(this.spent.has(n)).toBe(false);
    this.spent.add(n);
    if (scValToNative(this.run.earn))
      this.run.shares = i128(
        BigInt(scValToNative(this.run.shares)) -
          BigInt(scValToNative(amount)),
      );
    this.run.claimed = i128(
      scValToNative(this.run.claimed) + scValToNative(amount),
    );
    this.events.push({
      ledger: latestLedger,
      id: eventCursor(latestLedger, this.events.length),
      contractId: contract,
      topic: [
        base64(xdr.ScVal.scvSymbol("note_claimed_event")),
        base64(run),
      ],
      value: base64(fields({ amount, nullifier, payout })),
      type: "contract",
      txHash: hash,
    });
  }

  // What the relayer does: a channel account submits the claim, nobody signs.
  private recordRelay(body: Record<string, string> & Pick<ClaimCall, "payout">) {
    const args = claimArgs({
      run: BigInt(body.run),
      proof: body.proof,
      nullifier: BigInt(body.nullifier),
      amount: BigInt(body.amount),
      unlockAt: BigInt(body.unlockAt),
      payout: body.payout,
    });
    expect(BigInt(body.run)).toBe(this.id);
    const channel = new Account(Keypair.random().publicKey(), "0");
    const tx = builder(channel)
      .addOperation(operation("claim", args))
      .build();
    const hash = Buffer.from(tx.hash()).toString("hex");
    this.recordClaim(args, hash);
    this.transactions.set(
      hash,
      confirmed(tx.toXDR(), xdr.ScVal.scvVoid()),
    );
    this.relayed.push({
      amount: body.amount,
      destination: body.payout.destination,
    });
    return hash;
  }

  private recordFund(args: xdr.ScVal[], hash: string) {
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
      shares: scValToNative(earn)
        ? i128(BigInt(scValToNative(total)) + 1000n)
        : i128(0n),
      reclaimed: bool(false),
    };

    this.events.push({
      ledger: latestLedger - 41_500,
      id: eventCursor(latestLedger - 41_500, 0),
      contractId: contract,
      topic: [
        base64(xdr.ScVal.scvSymbol("run_funded_event")),
        base64(u64(this.id)),
        base64(employer),
      ],
      inSuccessfulContractCall: true,
      value: base64(fields({ total, notes_root, token, expires_at, earn })),
      type: "contract",
      txHash: hash,
    });
  }
}
