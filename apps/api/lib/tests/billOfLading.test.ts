import { expect, it } from "vitest";
import { billOfLadingKey } from "../billOfLading";

it("reads a B/L however it is written, and keeps a letter with an accent apart from none (MJ30-3292)", () => {
  expect(billOfLadingKey("CHI/BRV/V01035")).toBe(billOfLadingKey("chi brv-v01035"));
  expect(billOfLadingKey("TESTČ1")).toBe("TESTČ1");
  expect(billOfLadingKey("testč1")).toBe(billOfLadingKey("TEST-Č1"));
  expect(billOfLadingKey("TESTČ1")).not.toBe(billOfLadingKey("TEST1"));
  expect(billOfLadingKey(" - ")).toBe("");
});
