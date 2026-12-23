pragma circom 2.2.2;

include "./payrollNote.circom";
include "./merkleProof.circom";

// PayrollClaim(levels): the prover knows the secret of a note in notesRoot.
//   ownerPk   = Poseidon2(1)(secret)               ds 0x10
//   nullifier = Poseidon2(2)(secret, commitment)   ds 0x13
// payoutHash is chosen by the contract from the recipient; squaring it ties it
// into the constraint system, so a proof cannot be replayed with another one.
//
// Public inputs: [notesRoot, nullifier, amount, unlockAt, payoutHash]
template PayrollClaim(levels) {
    signal input notesRoot;
    signal input nullifier;
    signal input amount;
    signal input unlockAt;
    signal input payoutHash;

    signal input secret;
    signal input salt;
    signal input pathElements[levels];
    signal input pathIndices;

    component ownerPk = Poseidon2(1);
    ownerPk.inputs[0] <== secret;
    ownerPk.domainSeparation <== 0x10;

    component note = PayrollNote();
    note.ownerPk <== ownerPk.out;
    note.amount <== amount;
    note.unlockAt <== unlockAt;
    note.salt <== salt;

    component nullifierHash = Poseidon2(2);
    nullifierHash.inputs[0] <== secret;
    nullifierHash.inputs[1] <== note.commitment;
    nullifierHash.domainSeparation <== 0x13;
    nullifier === nullifierHash.out;

    component membership = MerkleProof(levels);
    membership.leaf <== note.commitment;
    membership.pathIndices <== pathIndices;
    for (var i = 0; i < levels; i++) {
        membership.pathElements[i] <== pathElements[i];
    }
    notesRoot === membership.root;

    signal payoutHashSquare <== payoutHash * payoutHash;
}
