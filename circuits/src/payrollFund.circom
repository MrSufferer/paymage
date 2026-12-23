pragma circom 2.2.2;

include "./payrollNote.circom";
include "./poseidon2/poseidon2_compress.circom";

// PayrollFund(levels): notesRoot is the root of a full tree of 2^levels notes
// whose amounts sum to totalAmount. The whole tree is built here, so the root
// holds exactly the funded notes and every leaf is its own slot. Unused slots
// carry amount 0.
//
// Public inputs: [notesRoot, totalAmount]
template PayrollFund(levels) {
    var n = 1 << levels;

    signal input notesRoot;
    signal input totalAmount;

    signal input ownerPk[n];
    signal input amount[n];
    signal input unlockAt[n];
    signal input salt[n];

    component note[n];
    component hasher[n - 1];
    // Heap layout: nodes[0] is the root, children of i are 2i+1 and 2i+2.
    signal nodes[2 * n - 1];

    var sum = 0;
    for (var i = 0; i < n; i++) {
        note[i] = PayrollNote();
        note[i].ownerPk <== ownerPk[i];
        note[i].amount <== amount[i];
        note[i].unlockAt <== unlockAt[i];
        note[i].salt <== salt[i];
        nodes[n - 1 + i] <== note[i].commitment;
        sum += amount[i];
    }

    for (var i = n - 2; i >= 0; i--) {
        hasher[i] = PoseidonCompress();
        hasher[i].inputs[0] <== nodes[2 * i + 1];
        hasher[i].inputs[1] <== nodes[2 * i + 2];
        nodes[i] <== hasher[i].out;
    }

    notesRoot === nodes[0];
    totalAmount === sum;
}
