import init, { generate_proof } from "./payroll_prover.js";

const fields = {
  Fund: ["notesRoot", "totalAmount"],
  Claim: ["notesRoot", "nullifier", "amount", "unlockAt", "payoutHash"],
};
const artifacts = new Map();
const ready = init();

async function load(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("Could not load proof files. Try again.");
  return new Uint8Array(await response.arrayBuffer());
}

self.onmessage = async ({ data: { circuit, inputs } }) => {
  try {
    if (!artifacts.has(circuit)) {
      const base = "./payroll" + circuit + "_5";
      artifacts.set(
        circuit,
        Promise.all(
          ["_proving_key.bin", ".r1cs", ".wasm"].map((s) => load(base + s)),
        ),
      );
    }
    await ready;
    const files = await artifacts.get(circuit);
    const json = JSON.stringify(inputs, (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
    const result = JSON.parse(generate_proof(...files, json));
    const actual = result.public_inputs_hex;
    if (
      actual.length !== fields[circuit].length ||
      fields[circuit].some(
        (key, i) => BigInt("0x" + actual[i]) !== inputs[key],
      ) ||
      !/^[a-f0-9]{512}$/.test(result.proof_hex)
    ) {
      throw new Error("Proof inputs do not match.");
    }
    self.postMessage({ proof: result.proof_hex });
  } catch (error) {
    artifacts.delete(circuit);
    self.postMessage({ error: String(error) });
  }
};
