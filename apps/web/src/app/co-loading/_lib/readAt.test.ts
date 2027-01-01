import { describe, expect, it } from "vitest";
import { readAtWords } from "./readAt";

describe("readAtWords (Council Outlay 19, T3)", () => {
  it("says the time in Prague, and nothing before the first read", () => {
    expect(readAtWords(Date.parse("2027-01-04T07:14:00Z"))).toBe("read 08:14");
    expect(readAtWords(Date.parse("2027-07-05T21:05:00Z"))).toBe("read 23:05");
    expect(readAtWords(0)).toBe("");
  });
});
