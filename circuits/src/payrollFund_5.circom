pragma circom 2.2.2;

// Entry point: PayrollFund with depth 5 = 32 notes per run.
include "./payrollFund.circom";

component main {public [notesRoot, totalAmount]} = PayrollFund(5);
