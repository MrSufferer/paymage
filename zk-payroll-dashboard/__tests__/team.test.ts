import { test, expect } from "vitest";
import { payCode } from "../lib/payroll";
import { readTeam } from "../lib/team";

test("team paste handles CSV quotes, spreadsheets and blank lines with source row numbers", async () => {
  const code = await payCode(1n);
  const rows = await readTeam(
    'Name,Pay code,Salary\r\n"Lee, ""Al""",' +
      code +
      ",1.02\r\n\nBo\t" +
      code +
      "\t0.0000001",
    "XLM",
    2,
  );
  expect(rows).toEqual([
    { number: 2, person: { name: 'Lee, "Al"', code, salary: "1.02" } },
    { number: 4, person: { name: "Bo", code, salary: "0.0000001" } },
  ]);
});
test("team validation preserves valid rows and flags bad amounts, checksums and columns", async () => {
  const code = await payCode(1n);
  const rows = await readTeam(
    [
      "Good," + code + ",1",
      "A," + code + ",0.0000001",
      "B,bad,10",
      "C," + code + ",10,5",
      '"D,broken,1',
    ].join("\n"),
    "USDC",
    5,
  );
  expect(rows[0].person?.name).toBe("Good");
  expect(rows.slice(1).map((row) => row.error)).toEqual([
    expect.stringContaining("6 decimals"),
    expect.stringContaining("Invalid pay code"),
    expect.stringContaining("three columns"),
    expect.stringContaining("quoted"),
  ]);
});
test("team paste rejects empty and overflowing imports before appending", async () => {
  await expect(readTeam("Name,code,salary\n", "XLM", 0)).rejects.toThrow(
    /32-person/,
  );
  await expect(readTeam("Name,Pay code,Salary\n", "XLM", 1)).rejects.toThrow(
    /at least one/,
  );
  await expect(readTeam("A,B,C\nD,E,F", "XLM", 1)).rejects.toThrow(/Row 2/);
});
