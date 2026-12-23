pragma circom 2.2.2;

// Entry point: PayrollClaim with depth 5 = 32 notes per run.
include "./payrollClaim.circom";

component main {public [notesRoot, nullifier, amount, unlockAt, payoutHash]} = PayrollClaim(5);
