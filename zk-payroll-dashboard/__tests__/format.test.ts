import { expect, test } from "vitest";
import { countdown } from "../lib/format";

test.each([
  [59n, "0m 59s"],
  [300n, "5m 0s"],
  [3_599n, "59m 59s"],
  [3_600n, "1h 0m"],
  [86_399n, "23h 59m"],
  [86_400n, "1d 0h"],
  [1_295_979n, "14d 23h"],
])("%s seconds until unlock reads %s", (seconds, text) => {
  expect(countdown(seconds)).toBe(text);
});
