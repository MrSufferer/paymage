import { expect, test } from "vitest";
import { scValToNative } from "@stellar/stellar-sdk";
import { payout, proofVal } from "../lib/chain";
import { calldata } from "../lib/cctp";

test("Soroban proof bytes preserve A, G2 ordering, C", () => {
  const proof = scValToNative(
    proofVal("01".repeat(64) + "02".repeat(128) + "03".repeat(64)),
  );
  expect(Buffer.from(proof.a).toString("hex")).toBe("01".repeat(64));
  expect(Buffer.from(proof.b).toString("hex")).toBe("02".repeat(128));
  expect(Buffer.from(proof.c).toString("hex")).toBe("03".repeat(64));
});
test("CCTP enum, 32-byte recipient and dynamic ABI offsets", () => {
  const [kind, body] = scValToNative(payout(true, "0x" + "ab".repeat(20)));
  expect(kind).toBe("Cctp");
  expect(body.domain).toBe(6);
  expect(Buffer.from(body.recipient).toString("hex")).toBe(
    "00".repeat(12) + "ab".repeat(20),
  );
  expect(() => payout(true, "0x" + "00".repeat(20))).toThrow();
  const data = calldata({
    message: "0x" + "ff".repeat(33),
    attestation: "0xab",
  });
  expect(data.slice(0, 10)).toBe("0x57ecfd28");
  expect(parseInt(data.slice(74, 138), 16)).toBe(160);
  expect(data.slice(-64)).toBe("ab".padEnd(64, "0"));
});
