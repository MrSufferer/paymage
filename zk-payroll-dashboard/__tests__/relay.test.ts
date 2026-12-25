import { rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "../app/api/relay/route";
import { contract } from "../lib/config";
import { RelayError, relayClaim } from "../lib/relay";
import { checkDestination } from "../lib/wallet";

const account = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const claim = {
  run: "7",
  proof: "ab".repeat(256),
  nullifier: "11",
  amount: "10000000",
  unlockAt: "100",
  payout: { base: false, destination: account },
};
const hash = "cd".repeat(32);
const relayer = vi.fn();
const simulate = vi.spyOn(rpc.Server.prototype, "simulateTransaction");

function simulation(auth: unknown[] = []) {
  return {
    transactionData: new SorobanDataBuilder(),
    result: { auth, retval: xdr.ScVal.scvVoid() },
  } as unknown as rpc.Api.SimulateTransactionResponse;
}
const answer = (body: unknown, status = 200) =>
  relayer.mockResolvedValue(Response.json(body, { status }));

let client = 0;
function post(body: unknown, ip = "10.0.0." + ++client) {
  return POST(
    new Request("http://localhost/api/relay", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}
async function result(response: Response) {
  return { status: response.status, ...(await response.json()) };
}

beforeEach(() => {
  vi.stubEnv("RELAYER_API_KEY", "test-key");
  vi.stubGlobal("fetch", relayer);
  relayer.mockReset();
  simulate.mockReset().mockResolvedValue(simulation());
  answer({ success: true, data: { hash, status: "confirmed" } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("reports only whether relaying is available", async () => {
  expect(await GET().json()).toEqual({ available: true });
  vi.stubEnv("RELAYER_API_KEY", "");
  expect(await GET().json()).toEqual({ available: false });
});

test("without a key nothing is simulated or sent", async () => {
  vi.stubEnv("RELAYER_API_KEY", "");
  expect(await result(await post(claim))).toMatchObject({
    status: 503,
    error: "unavailable",
  });
  expect(simulate).not.toHaveBeenCalled();
  expect(relayer).not.toHaveBeenCalled();
});

test("builds the claim itself and submits it with the key", async () => {
  expect(await result(await post(claim))).toEqual({ status: 200, hash });
  const [url, request] = relayer.mock.calls[0];
  expect(url).toBe("https://channels.openzeppelin.com/testnet/");
  expect(request.headers.authorization).toBe("Bearer test-key");
  const { params } = JSON.parse(request.body);
  expect(Object.keys(params)).toEqual(["func", "auth"]);
  expect(params.auth).toEqual([]);
  const sent = xdr.HostFunction.fromXdr(params.func, "base64");
  const tx = simulate.mock.calls[0][0] as unknown as {
    operations: { func: xdr.HostFunction }[];
  };
  expect(params.func).toBe(tx.operations[0].func.toXdr("base64"));
  if (sent.type !== "hostFunctionTypeInvokeContract")
    throw Error("Not a contract call.");
  const { contractAddress, functionName, args } = sent.invokeContract;
  const { Address } = await import("@stellar/stellar-sdk");
  expect(Address.fromScAddress(contractAddress).toString()).toBe(contract);
  expect(functionName.toString()).toBe("claim");
  expect(args).toHaveLength(6);
});

test("rejects anything but claim arguments", async () => {
  for (const body of [
    "not json",
    "x".repeat(5000),
    {},
    { ...claim, xdr: "AAAA" },
    { ...claim, contract },
    { ...claim, method: "reclaim" },
    { ...claim, payout: { ...claim.payout, domain: 0 } },
    { ...claim, payout: { base: false, destination: "GABC" } },
    { ...claim, payout: { base: true, destination: account } },
    { ...claim, proof: "ab" },
    { ...claim, amount: "0" },
    { ...claim, run: 7 },
  ]) {
    expect(await result(await post(body))).toMatchObject({
      status: 400,
      error: "bad_input",
    });
  }
  expect(simulate).not.toHaveBeenCalled();
  expect(relayer).not.toHaveBeenCalled();
});

test("a failed simulation or a required signature never reaches the relayer", async () => {
  simulate.mockResolvedValue({
    error: "HostError: Error(Contract, #8)",
  } as unknown as rpc.Api.SimulateTransactionResponse);
  expect(await result(await post(claim))).toMatchObject({
    status: 422,
    error: "refused",
  });
  simulate.mockResolvedValue(simulation([{}]));
  expect(await result(await post(claim))).toMatchObject({ status: 422 });
  simulate.mockRejectedValue(Error("RPC down"));
  expect(await result(await post(claim))).toMatchObject({
    status: 503,
    error: "unavailable",
  });
  expect(relayer).not.toHaveBeenCalled();
});

test.each([
  [400, "FEE_LIMIT_EXCEEDED", "unavailable", 503],
  [503, "POOL_CAPACITY", "unavailable", 503],
  [401, "", "unavailable", 503],
  [429, "", "unavailable", 503],
  [400, "ONCHAIN_FAILED", "refused", 422],
  [400, "SIMULATION_FAILED", "refused", 422],
  [504, "WAIT_TIMEOUT", "unknown", 504],
  [500, "SOMETHING_NEW", "unknown", 504],
])("relayer answers %i %s as %s", async (status, code, error, expected) => {
  answer({ success: false, error: "no", data: { code } }, status);
  expect(await result(await post(claim))).toMatchObject({
    status: expected,
    error,
  });
});

test("a timeout is an unknown result and keeps the hash when there is one", async () => {
  relayer.mockRejectedValue(new DOMException("slow", "TimeoutError"));
  expect(await result(await post(claim))).toEqual({
    status: 504,
    error: "unknown",
  });
  answer(
    { success: false, data: { code: "WAIT_TIMEOUT", details: { hash } } },
    504,
  );
  expect(await result(await post(claim))).toEqual({
    status: 504,
    error: "unknown",
    hash,
  });
});

test("limits repeated requests from one client", async () => {
  let response!: Response;
  for (let i = 0; i < 41; i++) response = await post(claim, "192.0.2.1");
  expect(response.status).toBe(429);
  expect(simulate).toHaveBeenCalledTimes(40);
});

test("the browser keeps the hash of an unconfirmed claim", async () => {
  const request = {
    run: 7n,
    proof: claim.proof,
    nullifier: 11n,
    amount: 10000000n,
    unlockAt: 100n,
    payout: claim.payout,
  };
  const seen: string[] = [];
  answer({ error: "unknown", hash }, 504);
  await expect(relayClaim(request, (h) => seen.push(h))).rejects.toMatchObject({
    kind: "unknown",
  });
  expect(seen).toEqual([hash]);
  relayer.mockRejectedValue(Error("offline"));
  await expect(relayClaim(request, () => {})).rejects.toBeInstanceOf(
    RelayError,
  );
});

test("a destination that cannot receive the note is named before proving", async () => {
  relayer.mockImplementation(async () => new Response("", { status: 404 }));
  await expect(checkDestination(account, "XLM", 9_999_999n)).rejects.toThrow(
    /under 1 XLM/,
  );
  await checkDestination(account, "XLM", 10_000_000n);
  await expect(checkDestination(account, "USDC", 10n)).rejects.toThrow(
    /doesn't exist/,
  );
  answer({ balances: [{ asset_type: "native", balance: "5" }] });
  await expect(checkDestination(account, "USDC", 10n)).rejects.toThrow(
    /no Circle USDC trustline/,
  );
  answer({
    balances: [{ asset_code: "USDC", asset_issuer: account, balance: "0" }],
  });
  await checkDestination(account, "USDC", 10n);
  relayer.mockReset();
  await checkDestination(contract, "USDC", 10n);
  expect(relayer).not.toHaveBeenCalled();
});
