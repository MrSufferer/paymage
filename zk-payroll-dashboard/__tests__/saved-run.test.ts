import { expect, test } from "vitest";
import { liveRun } from "../lib/config";
import { withSaved } from "../lib/saved-run";
import record from "../lib/saved-run.json";

const saved = {
  run: "7",
  fundingHash: "funding",
  claims: [
    { ledger: 20, amount: "5", destination: "B", hash: "b", nullifier: "2" },
    { ledger: 10, amount: "3", destination: "A", hash: "a", nullifier: "1" },
  ],
};
const live = (ledger: number, nullifier: bigint, hash: string) => ({
  ledger,
  nullifier,
  hash,
  amount: 5n,
  destination: "live",
});

test("another run never shows the record", () => {
  const history = { claims: [] };
  expect(withSaved("8", history, saved)).toEqual({
    claims: [],
    saved: new Set(),
  });
});

test("claims RPC no longer returns come from the record, in ledger order", () => {
  const result = withSaved("7", { claims: [] }, saved);
  expect(result.fundingHash).toBe("funding");
  expect(result.claims.map((c) => [c.hash, c.amount, c.nullifier])).toEqual([
    ["a", 3n, 1n],
    ["b", 5n, 2n],
  ]);
  expect(result.saved).toEqual(new Set(["a", "b"]));
});

test("live events win, without duplicates, and later claims stay", () => {
  const result = withSaved(
    "7",
    { fundingHash: "live", claims: [live(20, 2n, "b"), live(30, 3n, "c")] },
    saved,
  );
  expect(result.fundingHash).toBe("live");
  expect(result.claims.map((c) => c.hash)).toEqual(["a", "b", "c"]);
  expect(result.claims[1].destination).toBe("live");
  expect(result.saved).toEqual(new Set(["a"]));
});

test("the committed record is for the featured run", () => {
  expect(record.run).toBe(liveRun);
  expect(new Set(record.claims.map((c) => c.nullifier)).size).toBe(
    record.claims.length,
  );
  expect(record.fundingHash).toMatch(/^[a-f0-9]{64}$/);
});
