import { beforeEach, expect, test, vi } from "vitest";
import { getRun, read, verifyClaim } from "../lib/chain";
import {
  audienceLimit,
  checkProof,
  encodeProof,
  incomeHash,
  linkLimit,
  parseProof,
  type IncomeProof,
} from "../lib/income";
import { modulus } from "../lib/payroll";

vi.mock("../lib/chain", async (original) => ({
  ...(await original<typeof import("../lib/chain")>()),
  getRun: vi.fn(),
  read: vi.fn(),
  verifyClaim: vi.fn(),
}));

const contract = "CAXIDK7KL2E3U3K4XTZPKX5EIST7BJ64QHOKG77OYTBDPH3UGQXAK6YZ";
const time = 1_800_000_000;
const note = (nullifier: bigint) => ({
  nullifier,
  amount: 50_000_000n,
  unlockAt: 1_700_000_000n,
  proof: "ab".repeat(256),
});
const link: IncomeProof = {
  version: 1,
  contract,
  run: 7n,
  audience: "Chủ nhà Nguyễn Thị Ánh, quận Bình Thạnh 🏠",
  expiry: BigInt(time + 60),
  nonce: "0f".repeat(16),
  notes: [note(11n), note(12n)],
};
const parse = (hash: string) => parseProof(hash, contract, time);
const text = (hash: string) =>
  Buffer.from(hash.slice(1), "base64url").toString();
const raw = (value: string) => "#" + Buffer.from(value).toString("base64url");

// The chain's answer: only the public inputs of the original link verify.
beforeEach(async () => {
  const payoutHash = await incomeHash(link);
  const valid = new Set(
    link.notes.map((n) =>
      String([99n, n.nullifier, n.amount, n.unlockAt, payoutHash]),
    ),
  );
  vi.mocked(getRun).mockImplementation(
    async (id) => ({ notes_root: id === 7n ? 99n : 100n }) as never,
  );
  vi.mocked(verifyClaim).mockImplementation(async (_, inputs) =>
    valid.has(String(inputs)),
  );
  vi.mocked(read).mockResolvedValue(false);
});

test("a link round-trips non-ASCII text and holds only the public fields", () => {
  const hash = encodeProof(link);
  expect(hash).toMatch(/^#[\w-]+$/);
  expect(parse(hash)).toEqual(link);
  const data = JSON.parse(text(hash));
  expect(Object.keys(data)).toEqual([
    "version",
    "contract",
    "run",
    "audience",
    "expiry",
    "nonce",
    "notes",
  ]);
  expect(Object.keys(data.notes[0])).toEqual([
    "nullifier",
    "amount",
    "unlockAt",
    "proof",
  ]);
});

test("the parser rejects secrets, duplicates, expiry and other contracts", () => {
  const data = JSON.parse(text(encodeProof(link)));
  const [first] = data.notes;
  for (const changed of [
    { secret: "1" },
    { notes: [{ ...first, salt: "1" }] },
    { notes: [first, first] },
    { notes: [] },
    { notes: [{ ...first, proof: "ab" }] },
    { notes: [{ ...first, nullifier: String(modulus) }] },
    { notes: [{ ...first, amount: "0" }] },
    { nonce: "0f" },
    { version: 2 },
  ])
    expect(() => parse(raw(JSON.stringify({ ...data, ...changed })))).toThrow(
      "damaged",
    );
  expect(() => parseProof(encodeProof(link), "C".repeat(56), time)).toThrow(
    "another payroll contract",
  );
  expect(() => parseProof(encodeProof(link), contract, time + 60)).toThrow(
    "expired",
  );
  for (const hash of ["", "#", "#!!", "#" + "a".repeat(linkLimit), raw("{")])
    expect(() => parse(hash)).toThrow("damaged");
});

test("a changed amount, audience, expiry or run does not verify", async () => {
  await expect(checkProof(link)).resolves.toMatchObject({
    spent: [false, false],
  });
  for (const changed of [
    { notes: [{ ...link.notes[0], amount: 60_000_000n }] },
    { audience: link.audience + "." },
    { expiry: link.expiry + 1n },
    { run: 8n },
    { nonce: "1f".repeat(16) },
  ])
    await expect(checkProof({ ...link, ...changed })).resolves.toBeNull();
});

test("an unreachable verifier is an error, not an invalid proof", async () => {
  vi.mocked(verifyClaim).mockRejectedValue(Error("offline"));
  await expect(checkProof(link)).rejects.toThrow("offline");
});

test("the largest link fits the parser limit, 32 notes and 33", () => {
  const largest = (count: number): IncomeProof => ({
    ...link,
    run: (1n << 64n) - 1n,
    // Three UTF-8 bytes per UTF-16 unit is the longest audience encoding.
    audience: "ế".repeat(audienceLimit),
    expiry: (1n << 64n) - 1n,
    notes: Array.from({ length: count }, (_, i) => ({
      nullifier: modulus - 1n - BigInt(i),
      amount: (1n << 50n) - 1n,
      unlockAt: (1n << 64n) - 1n,
      proof: "ab".repeat(256),
    })),
  });
  const size = (count: number) => encodeProof(largest(count)).length;
  console.log("link hash characters: 1 note", size(1), "32 notes", size(32));
  expect(size(32)).toBeLessThanOrEqual(linkLimit);
  expect(parse(encodeProof(largest(32))).notes).toHaveLength(32);
  expect(() => parse(encodeProof(largest(33)))).toThrow("damaged");
});
