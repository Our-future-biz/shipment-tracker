import { describe, expect, it } from "vitest";
import { pieceCount } from "./survey";

describe("pieceCount (WC-0355)", () => {
  it("caps a typed count at the record's colli", () => {
    expect(pieceCount("12", 10)).toBe(10);
  });
  it("keeps a count within the colli and drops the fraction", () => {
    expect(pieceCount("7", 10)).toBe(7);
    expect(pieceCount("3,9", 10)).toBe(3);
  });
  it("turns a negative or empty entry into 0", () => {
    expect(pieceCount("-3", 10)).toBe(0);
    expect(pieceCount("", 10)).toBe(0);
    expect(pieceCount("abc", 10)).toBe(0);
  });
  it("does not cap when the colli are unknown", () => {
    expect(pieceCount("12", 0)).toBe(12);
  });
});
