import init, {
  owner_pk,
  note_commitment,
  nullifier,
  poseidon2_compress,
} from "./poseidon_wasm.js";

export const ready = init;
const hex = (n) => n.toString(16).padStart(64, "0");
const fromHex = (value) => BigInt("0x" + value);
export const owner = (secret) => fromHex(owner_pk(hex(secret)));
export const spentKey = (secret, leaf) =>
  fromHex(nullifier(hex(secret), hex(leaf)));
export function leaf({ ownerPk, amount, unlockAt, salt }) {
  return fromHex(
    note_commitment(hex(ownerPk), hex(amount), hex(unlockAt), hex(salt)),
  );
}

export function tree(leaves, index = 0) {
  if (leaves.length !== 32) throw new Error("Expected 32 leaves.");
  let layer = leaves;
  const pathElements = [];
  for (let depth = 0; depth < 5; depth++) {
    pathElements.push(layer[(index >> depth) ^ 1]);
    const parents = [];
    for (let i = 0; i < layer.length; i += 2) {
      parents.push(
        fromHex(poseidon2_compress(hex(layer[i]), hex(layer[i + 1]))),
      );
    }
    layer = parents;
  }
  return { notesRoot: layer[0], pathElements, pathIndices: BigInt(index) };
}

export function funding(notes) {
  const padding = { ownerPk: 0n, amount: 0n, unlockAt: 0n, salt: 0n };
  const slots = notes.concat(Array(32 - notes.length).fill(padding));
  const leaves = slots.map(leaf);
  const inputs = {
    notesRoot: tree(leaves).notesRoot,
    totalAmount: notes.reduce((sum, n) => sum + n.amount, 0n),
    ownerPk: slots.map((n) => n.ownerPk),
    amount: slots.map((n) => n.amount),
    unlockAt: slots.map((n) => n.unlockAt),
    salt: slots.map((n) => n.salt),
  };
  return { leaves, inputs };
}
