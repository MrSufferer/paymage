import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import * as zk from "../public/zk/notes";
import { createEntry } from "../lib/journal";
import { contract } from "../lib/config";
import {
  display,
  parseAmount,
  split,
  readCode,
  payCode,
  fragment,
  parseSlip,
  prepare,
  validate,
} from "../lib/payroll";

beforeAll(async () => {
  await zk.ready({
    module_or_path: readFileSync("public/zk/poseidon_wasm_bg.wasm"),
  });
});

test("Rust Poseidon2 payroll vector, including zero padding and depth-five tree", () => {
  const ownerPk = zk.owner(42n);
  const { leaves, inputs } = zk.funding([
    { ownerPk, amount: 5000000n, unlockAt: 0n, salt: 7n },
  ]);
  expect(ownerPk).toBe(
    7106361538534145207883538307431220288439050468234966857349521515037278983909n,
  );
  expect(leaves[0]).toBe(
    18901802291434391849888057279975808639171610353448561214957756799336367696563n,
  );
  expect(leaves[31]).toBe(
    20974157950694572588069604107919907172131097767080188872484120148118271152406n,
  );
  expect(inputs.notesRoot).toBe(
    17628619026387046589503626663328858452417164782435473370481301088733484826587n,
  );
  expect(zk.spentKey(42n, leaves[0])).toBe(
    16682576531651190770607401007795034714183256452582562511059878545560724199591n,
  );
  expect(zk.tree(leaves, 1).pathElements[0]).toBe(leaves[0]);
});

test("the pre-signature journal holds final links through the u64 boundary", () => {
  const { inputs, drafts } = prepare(
    zk,
    [zk.owner(42n)],
    split([100n], "USDC", 1).parts,
    100,
    60,
  );
  const max = (1n << 64n) - 1n;
  const entry = createEntry(
    max,
    "employer",
    inputs.notesRoot,
    {
      people: [{ name: "Name", code: "code", salary: "0.00001" }],
      token: "USDC",
      count: "1",
      interval: "1",
      days: false,
      expiry: "31",
      earn: false,
      myCode: "code",
    },
    drafts,
  );
  expect(entry.run).toBe("18446744073709551615");
  expect(entry.pending.form.people[0].salary).toBe("0.00001");
  expect(entry.slips[0].mine).toBe(true);
  const slip = parseSlip(entry.slips[0].data, contract);
  expect(slip.run).toBe(max);
  expect(() =>
    parseSlip(fragment({ ...slip, run: max + 1n }), contract),
  ).toThrow();
});

test("exact decimal parsing and formatting", () => {
  expect(display(parseAmount("1234567890.0000001", "XLM"))).toBe(
    "1234567890.0000001",
  );
  expect(parseAmount("0.0000010", "USDC")).toBe(10n);
  for (const bad of [
    "0",
    "-1",
    "1e2",
    "NaN",
    " 1",
    "0.0000001",
    "1.00000001",
    "1.2.3",
  ]) {
    expect(() => parseAmount(bad, "USDC")).toThrow();
  }
});

test.each(["USDC", "XLM"] as const)(
  "split %s with exact sums, standard and fallback amounts",
  (token) => {
    const salary = parseAmount("100.000001", token);
    for (let count = 1; count <= 32; count++) {
      const { parts } = split([salary], token, count);
      expect(parts.length).toBeLessThanOrEqual(32);
      expect(parts.reduce((sum, p) => sum + p.amount, 0n)).toBe(salary);
      if (token === "USDC")
        expect(parts.every((p) => p.amount % 10n === 0n)).toBe(true);
    }
    expect(
      split([16660000000n], token, 1).parts.map((p) => display(p.amount)),
    ).toEqual(["1000", "500", "100", "50", "10", "5", "1"]);
    expect(split([990000000n, 990000000n], token, 9).standard).toBe(false);
    expect(() => split([40n, 40n], token, 17)).toThrow();
    expect(() => split([1n << 50n], token, 1)).toThrow();
    expect(() => split([1n], token, 2)).toThrow();
  },
);

test("pay code version, checksum and range", async () => {
  const code = await payCode(zk.owner(42n));
  expect(await readCode(code)).toBe(zk.owner(42n));
  for (const bad of [
    "",
    code.replace("pm1", "pm2"),
    code.slice(0, -1) + "x",
    await payCode(0n),
    await payCode(1n << 255n),
    code.slice(0, 10) + "ff" + code.slice(12),
  ]) {
    await expect(readCode(bad)).rejects.toThrow();
  }
});

test("payslips isolate owners and reject tampering, malformed numbers and duplicate slots", () => {
  const { inputs, drafts } = prepare(
    zk,
    [zk.owner(1n), zk.owner(2n)],
    split([50n, 100n], "USDC", 2).parts,
    100,
    60,
  );
  const slip = { ...drafts[0], run: 0n, contract: "expected" };
  const parsed = parseSlip(fragment(slip), "expected");
  expect(validate(zk, parsed, 1n, inputs.notesRoot, "USDC")).toHaveLength(2);
  expect(new Set(drafts.flatMap((d) => d.notes.map((n) => n.salt))).size).toBe(
    4,
  );
  expect(() => validate(zk, parsed, 2n, inputs.notesRoot, "USDC")).toThrow(
    /someone else/,
  );
  expect(() => validate(zk, parsed, 1n, 0n, "USDC")).toThrow(/match/);
  const n = slip.notes[0];
  for (const patch of [
    { index: 32 },
    { amount: 0n },
    { amount: 1n << 50n },
    { unlockAt: 1n << 64n },
    { index: -1 },
    { salt: 0n },
    { extra: true },
  ]) {
    expect(() =>
      parseSlip(fragment({ ...slip, notes: [{ ...n, ...patch }] }), "expected"),
    ).toThrow();
  }
  for (const hash of [
    fragment(slip).replace(/.$/, "!"),
    "#%%%",
    "#" + "a".repeat(20000),
    "#e30",
    fragment({ ...slip, contract: "other" }),
    fragment({ ...slip, leaves: [] }),
    fragment({ ...slip, notes: [n, n] }),
  ]) {
    expect(() => parseSlip(hash, "expected")).toThrow();
  }
  parsed.notes[0].amount++;
  expect(() => validate(zk, parsed, 1n, inputs.notesRoot, "USDC")).toThrow();
});

test("padding leaves are salted, so one real note cannot be told apart", () => {
  const { inputs, drafts } = prepare(
    zk,
    [zk.owner(1n)],
    split([5n], "XLM", 1).parts,
    100,
    60,
  );
  expect(new Set(drafts[0].leaves).size).toBe(32);
  expect(inputs.totalAmount).toBe(5n);
  expect(drafts[0].notes).toHaveLength(1);
});

test("padding is shuffled among real notes and belongs to nobody", () => {
  const random = crypto.getRandomValues.bind(crypto);
  // A shuffle that always picks index 0 rotates the slots left by one.
  const spy = vi
    .spyOn(crypto, "getRandomValues")
    .mockImplementation((array) =>
      array instanceof Uint32Array ? array.fill(0) : random(array!),
    );
  const owners = [zk.owner(1n), zk.owner(2n)];
  const { inputs, drafts } = prepare(
    zk,
    owners,
    split([5n, 7n], "XLM", 1).parts,
    100,
    60,
  );
  spy.mockRestore();
  expect(inputs.totalAmount).toBe(12n);
  expect(drafts.map((d) => d.notes.map((n) => [n.index, n.amount]))).toEqual([
    [[31, 5n]],
    [[0, 7n]],
  ]);
  for (const [person, draft] of drafts.entries())
    for (const note of draft.notes)
      expect(zk.leaf({ ...note, ownerPk: owners[person] })).toBe(
        draft.leaves[note.index],
      );
});
