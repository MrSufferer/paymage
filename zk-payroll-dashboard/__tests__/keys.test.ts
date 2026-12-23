import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Arkworks serializes the compressed verification key first in ProvingKey.
// Fq2 stores c0 then c1, with the sign determined by the high coefficient.
const prime =
  21888242871839275222246405745257275088696311157297823662689037894645226208583n;
function coordinate(value: string) {
  return Buffer.from(
    BigInt(value).toString(16).padStart(64, "0"),
    "hex",
  ).reverse();
}
function compress([x, y]: [string | string[], string | string[]]) {
  const bytes = Buffer.concat([x].flat().map(coordinate));
  const coefficients = [y].flat().map(BigInt);
  if ((coefficients.reverse().find((v) => v !== 0n) ?? 0n) > prime / 2n) {
    bytes[bytes.length - 1] |= 128;
  }
  return bytes;
}

test.each(["Fund", "Claim"])(
  "%s proving key contains the contract VK",
  (circuit) => {
    const path = "public/zk/payroll" + circuit + "_5";
    const key = readFileSync(path + "_proving_key.bin");
    const vk = JSON.parse(readFileSync(path + "_vk.json", "utf8"));
    const count = Buffer.alloc(8);
    count.writeBigUInt64LE(BigInt(vk.nPublic + 1));
    const expected = Buffer.concat([
      ...[vk.vk_alpha_1, vk.vk_beta_2, vk.vk_gamma_2, vk.vk_delta_2].map(
        compress,
      ),
      count,
      ...vk.IC.map(compress),
    ]);
    expect(key.subarray(0, expected.length)).toEqual(expected);
  },
);
