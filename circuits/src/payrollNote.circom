pragma circom 2.2.2;

include "./poseidon2/poseidon2_hash.circom";
include "./circomlib/circuits/bitify.circom";

// Merkle leaf of one payroll note, shared by PayrollFund and PayrollClaim.
//   tag        = Poseidon2(2)(ownerPk, salt)           ds 0x11
//   commitment = Poseidon2(3)(tag, amount, unlockAt)   ds 0x12
// Also enforces amount < 2^50 and unlockAt < 2^64.
template PayrollNote() {
    signal input ownerPk;
    signal input amount;
    signal input unlockAt;
    signal input salt;
    signal output commitment;

    component amountBits = Num2Bits(50);
    amountBits.in <== amount;
    component unlockAtBits = Num2Bits(64);
    unlockAtBits.in <== unlockAt;

    component tag = Poseidon2(2);
    tag.inputs[0] <== ownerPk;
    tag.inputs[1] <== salt;
    tag.domainSeparation <== 0x11;

    component leaf = Poseidon2(3);
    leaf.inputs[0] <== tag.out;
    leaf.inputs[1] <== amount;
    leaf.inputs[2] <== unlockAt;
    leaf.domainSeparation <== 0x12;

    commitment <== leaf.out;
}
